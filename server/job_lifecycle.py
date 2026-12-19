"""Persist job state transitions, receipts and trace boundaries. Scheduling owns the lock."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import secrets
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from . import job_failure, job_trace

log = logging.getLogger(__name__)


def make_job(task_type: str, args: list[str], output: Path, lock_doc: str, job_id: str,
             complete_file: Path, cleanup: list[Path] | None = None, **meta: Any) -> dict[str, Any]:
    return {"id": job_id, "taskType": task_type, "args": args, "output": str(output), "lock_doc": lock_doc,
            "completeFile": str(complete_file), "cleanup": [str(path) for path in cleanup or []],
            "state": "queued", "lines": [], "started": time.time(),
            "progress": {"phase": "queued", "completed": 0, "total": 1, "label": "等待运行"}, **meta}


def job_elapsed(job: dict[str, Any]) -> int:
    return int((time.time() - job.get("runStarted", job["started"])) * 1000)


def job_active(job: dict[str, Any]) -> bool:
    return job["state"] in {"queued", "running"}


def published_count(job: dict[str, Any]) -> int:
    """Completion means the worker finished, not that it published questions."""
    if job["state"] != "done" or job["taskType"] not in {"generate", "review"}:
        return 0
    count = job.get("progress", {}).get("written")
    if type(count) is int:
        return max(0, count)
    # Legacy generators only recorded the number in their final log line.
    for line in reversed(job.get("lines", [])):
        match = re.match(r"^✓ 写入 .*：(\d+) 道题 /", line)
        if match:
            return int(match[1])
    return 0


def reviewable(job: dict[str, Any]) -> bool:
    return job["taskType"] == "generate" and bool(job.get("topicId")) and not job_active(job)


def retry_candidate(job: dict[str, Any]) -> bool:
    return job['state'] == 'fail' and reviewable(job)


def generation_blocker(peers: list[dict[str, Any]], topics: set[str | int],
                       previous: dict[str, Any] | None = None) -> str | None:
    """One admission rule for manual generation, refills, retries and retry buttons."""
    for job in peers:
        if job_active(job) and (job['taskType'] != 'generate' or not job.get('topicId') or job['topicId'] in topics):
            return '所选主题已有任务，或文档正在划分。'
        if not previous:
            continue
        if job.get('retryOfJobId') == previous['id']:
            return '已为这个任务创建重试任务。'
        if (job.get('topicId') == previous['topicId'] and job.get('planId') == previous.get('planId')
                and job['started'] >= previous['started'] and published_count(job)):
            return '这个主题之后已经成功出题，无需重试旧任务。'
    return None


def job_status(job: dict[str, Any], peers: list[dict[str, Any]] | None = None, *,
               plan_for: Callable[[str], str] | None = None) -> dict[str, Any]:
    # Only failed generation jobs need a manifest lookup. Lists can cache it per request.
    current_plan = plan_for(job['lock_doc']) if plan_for and retry_candidate(job) else ''
    result = {
        "id": job["id"],
        "state": job["state"],
        "canReview": reviewable(job),
        "canRetry": bool(current_plan) and job.get('planId') == current_plan
                    and generation_blocker(peers or [], {job['topicId']}, job) is None,
        "taskType": job["taskType"],
        "title": job["title"],
        "bankId": job["lock_doc"],
        "ms": job.get("ms", job_elapsed(job) if job["state"] == "running" else 0),
        "planId": job.get("planId"),
        "topic": job.get("topic"),
        "topicId": job.get("topicId"),
        "name": job.get("name"),
        "tail": "\n".join(job["lines"][-6:]),
        "progress": job.get("progress", {"phase": "starting", "completed": 0, "total": 1}),
    }
    if job["state"] == "done" and job["taskType"] != "plan":
        result["progress"] = {**result["progress"], "written": published_count(job)}
    if job.get("traceId"):
        result["traceId"] = job["traceId"]
    if job.get("retryOfJobId"):
        result["retryOfJobId"] = job["retryOfJobId"]
    if job.get("trigger"):
        result["trigger"] = "study-refill"
    if job["state"] == "fail":
        result["failure"] = job_failure.for_job(job)
    if job.get("activity"):
        result["activity"] = list(job["activity"])
    return result


def complete_progress(job: dict[str, Any]) -> dict[str, Any]:
    if job["taskType"] == "review":
        verdict = json.loads(Path(job["output"]).read_text(encoding="utf-8"))["verdict"]
        label = {"pass": "审核通过，已入库", "reject": "审核未通过", "pending": "仍待审核"}[verdict]
        return {"phase": "review", "completed": 1, "total": 1, "label": label, "written": int(verdict == "pass")}
    progress = job.get("progress", {})
    total = progress.get("total", 1)
    label = progress.get("label", "本轮未新增题目") if progress.get("phase") == "complete" else "文件已完整写入"
    return {**progress, "phase": "complete", "completed": total, "total": total, "label": label}


def save_job(directory: Path, job: dict[str, Any]) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / f"{job['id']}.json"
    temporary = target.with_suffix(".tmp")
    saved = {key: value for key, value in job.items() if not key.startswith("_")}
    temporary.write_text(json.dumps(saved, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, target)


def load_jobs(directory: Path) -> list[dict[str, Any]]:
    saved_jobs = []
    for file in directory.glob("job-*.json"):
        try:
            job = json.loads(file.read_text(encoding="utf-8"))
            job.pop("modelOutput", None)
            legacy_kind = job.pop("kind", None)
            task_type = job.get("taskType", legacy_kind)
            job["taskType"] = "generate" if task_type in {"gen", "update"} else task_type
            job.pop("bankId", None)
            saved_jobs.append(job)
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return sorted(saved_jobs, key=lambda job: job.get("started", 0))

def completion_valid(job: dict[str, Any]) -> bool:
    try:
        receipt = json.loads(Path(job["completeFile"]).read_text(encoding="utf-8"))
        output = Path(job["output"])
        return receipt["output"] == str(output) and hashlib.sha256(output.read_bytes()).hexdigest() == receipt["sha256"]
    except (OSError, ValueError, KeyError, TypeError):
        return False


def cleanup_job_files(job: dict[str, Any]) -> None:
    # Temporary files are best-effort. A locked file must not hide a committed job.
    for path in job.get("cleanup", []):
        try:
            Path(path).unlink(missing_ok=True)
        except OSError as exc:
            log.warning("Job %s temporary file cleanup failed (%s)", job["id"], type(exc).__name__)


def finish_trace(directory: Path, job: dict[str, Any], outcome: str, *, finished: bool = True) -> None:
    execution = job.get("traceExecution")
    if not execution:
        return
    trace_id = job["traceId"]
    job_trace.lifecycle(directory, job, "worker", execution["spanId"], "end", parent=trace_id[:16],
                        outcome=outcome, since=execution["startedAt"])
    if finished:
        job_trace.lifecycle(directory, job, "job", trace_id[:16], "end", outcome=outcome,
                            since=job["traceStartedAt"], executions=execution["attempt"],
                            **({"failureStage": job["failure"]["stage"], "failureCode": job["failure"]["code"]}
                               if outcome == "error" and job.get("failure") else {}))


def start(directory: Path, job: dict[str, Any]) -> None:
    job["state"] = "running"
    job.pop("activity", None)
    job.pop("failure", None)
    job["progress"] = {"phase": "starting", "completed": 0, "total": 1, "label": "开始运行"}
    job.setdefault("runStarted", time.time())
    job_trace.ensure(directory, job)
    job["traceExecution"] = {"spanId": secrets.token_hex(8), "startedAt": job_trace.now_ms(),
                             "attempt": job.get("traceExecution", {}).get("attempt", 0) + 1}
    execution = job["traceExecution"]
    job_trace.lifecycle(directory, job, "worker", execution["spanId"], "start", parent=job["traceId"][:16],
                        attempt=execution["attempt"], queueMs=max(0, execution["startedAt"] - job.get("traceQueuedAt", job["traceStartedAt"])))
    save_job(directory, job)


def finish(directory: Path, job: dict[str, Any], *, completed: bool) -> None:
    job["ms"] = job_elapsed(job)
    job["state"] = "done" if completed else "fail"
    if completed:
        job["progress"] = complete_progress(job)
    else:
        job["failure"] = job_failure.for_job(job)
    job.pop("pid", None)
    job.pop("_process", None)
    job.pop("_thread", None)
    cancelled = job.pop("_cancel_requested", False)
    finish_trace(directory, job, "ok" if completed else "error")
    save_job(directory, job)
    if not cancelled:
        cleanup_job_files(job)


def restore(directory: Path, job: dict[str, Any]) -> None:
    if job["state"] != "running":
        return
    if completion_valid(job):
        finish(directory, job, completed=True)
        return
    finish_trace(directory, job, "interrupted", finished=False)
    job["state"] = "queued"
    job["traceQueuedAt"] = job_trace.now_ms()
    job.pop("pid", None)
    save_job(directory, job)
