from __future__ import annotations

import hashlib
from copy import deepcopy
import json
import logging
import os
import re
import secrets
import signal
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal
from urllib.parse import unquote

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse, Response
from pydantic import BaseModel, Field, StrictBool, StrictInt, StrictStr, ValidationInfo, field_validator, model_validator
from starlette.concurrency import run_in_threadpool

from tools.pdf_toc import DirectoryError, PdfTocError

from . import answer_store, job_failure, job_trace, model_probe, pdf_document, question_source

ROOT = Path(__file__).resolve().parent.parent
PACKS, DIST = ROOT / "packs", ROOT / "dist"
DESKTOP = os.environ.get("COG_DESKTOP") == "1"
DEVELOPMENT = os.environ.get("COG_DEV") == "1"
STORE = (Path(os.environ["COG_DESKTOP_DATA"]).resolve() if DESKTOP else
         Path(os.environ.get("COG_SOURCE_DATA") or ROOT / "data" / "service").resolve())
GEN_BANKS, DOCS, PLANS = STORE / "banks", STORE / "docs", STORE / "plans"
JOBS = STORE / "jobs"
ANSWERS = STORE / "answers"
CONFIG_FILE = STORE / "gen.json"
WORKERS = ROOT / ("workers" if DESKTOP else ".cache")
POOL_HELPER = WORKERS / "runpool.mjs"

with (ROOT / "pyproject.toml").open("rb") as project_file:
    PROJECT_VERSION = tomllib.load(project_file)["project"]["version"]

app = FastAPI(docs_url=None, redoc_url=None, version=PROJECT_VERSION)
log = logging.getLogger(__name__)
jobs: dict[str, dict[str, Any]] = {}
job_lock = threading.Lock()
document_mutations: set[str] = set()
MAX_FINISHED_JOBS = 30
MAX_SEQ = (1 << 63) - 1
STUDY_REFILL_RETRY_SEC = 10
study_refill_wakeup = threading.Event()
service_stop = threading.Event()
refill_thread: threading.Thread | None = None


class BankIdInput(BaseModel):
    id: str


class QuestionDraft(BaseModel):
    stem: str = Field(min_length=1, max_length=8192)
    options: list[str] = Field(min_length=2, max_length=4)
    answer: StrictInt = Field(ge=0, le=3)
    explain: str = Field(default="", max_length=8192)
    noShuffle: StrictBool = False

    @field_validator("stem", "explain")
    @classmethod
    def normalize_question_text(cls, value: str) -> str:
        return value.replace("\r\n", "\n").replace("\r", "\n").strip()

    @field_validator("options")
    @classmethod
    def normalize_options(cls, values: list[str]) -> list[str]:
        options = [cls.normalize_question_text(value) for value in values]
        if any(not 0 < len(value) <= 8192 for value in options) or len(set(options)) != len(options):
            raise ValueError("选项不能为空或重复，每个选项最多 8192 字符。")
        return options

    def fields(self) -> dict[str, Any]:
        if not self.stem or self.answer >= len(self.options):
            raise HTTPException(400, "请填写题干，并选择有效的正确选项。")
        return self.model_dump()


class QuestionChange(BaseModel):
    draft: QuestionDraft | None = None
    disabled: StrictBool | None = None


class CandidateReviewInput(BaseModel):
    draft: QuestionDraft | None = None


class ConfigInput(BaseModel):
    baseUrl: str = ''
    key: str = ''
    model: str = ''


class PlanInput(BaseModel):
    docId: str
    mode: Literal['auto', 'toc', 'fixed', 'agentic'] = 'auto'
    size: StrictInt = 4000
    agenticWindow: StrictInt = Field(default=8000, ge=2000, le=20000)
    agenticOverlapChars: StrictInt = Field(default=800, ge=0)
    summaries: bool = True

    @field_validator("agenticOverlapChars")
    @classmethod
    def overlap_fits_window(cls, value: int, info: ValidationInfo) -> int:
        window = info.data.get("agenticWindow")
        if window is not None and value > window:
            raise ValueError("重叠字符数不能超过窗口字符数")
        return value


class GenerateInput(BaseModel):
    docId: str
    plan: str = ''
    per: StrictInt | None = None
    topics: list[StrictStr | StrictInt] = Field(min_length=1)


class ImportTopicsInput(BaseModel):
    plan: str


class AnswerEventInput(BaseModel):
    id: str
    type: Literal['answer', 'reset', 'archive']
    topic: str = ''
    qid: str = ''
    runId: str | None = None
    right: StrictBool | None = None
    choice: StrictInt | None = Field(default=None, ge=1, le=4)
    historyOnly: StrictBool = False
    optionOrder: list[StrictInt] | None = Field(default=None, min_length=2, max_length=4)
    refill: StrictBool = False
    review: StrictBool = False
    answeredAt: StrictInt | None = Field(default=None, ge=0, le=253402300799999)
    cycleAt: StrictInt | None = Field(default=None, ge=0, le=253402300799999)
    archived: StrictBool = False

    @model_validator(mode='after')
    def check_option_order(self):
        if self.historyOnly and (self.type != 'answer' or not self.runId or self.refill or self.review):
            raise ValueError('仅对局重答可以只保存历史。')
        order = self.optionOrder
        if order is not None and (self.type != 'answer' or self.choice is None or self.choice > len(order)
                                  or sorted(order) != list(range(len(order)))):
            raise ValueError('选项顺序必须完整且不重复。')
        return self

    @model_validator(mode="before")
    @classmethod
    def read_legacy_refill(cls, value: Any) -> Any:
        if isinstance(value, dict) and value.get("completedTopicSize") is not None:
            size = value["completedTopicSize"]
            if type(size) is not int or size < 1:
                raise ValueError("旧版补题数量必须是正整数。")
            if value.get("refill", False) is False:
                return {**value, "refill": True}
        return value


class AnswersInput(BaseModel):
    v: Literal[2, 3, 4, 5]
    bankId: str = Field(min_length=1)
    events: list[AnswerEventInput] = Field(max_length=600)


def saved_config() -> dict[str, str]:
    try:
        saved = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        saved = {}
    if not isinstance(saved, dict):
        saved = {}
    return saved


def config() -> dict[str, str]:
    saved = saved_config()
    return {"baseUrl": os.environ.get("GEN_BASE_URL") or saved.get("baseUrl", ""), "key": os.environ.get("GEN_API_KEY") or saved.get("key", ""), "model": os.environ.get("GEN_MODEL") or saved.get("model", "")}


def banks() -> list[dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    builtin = PACKS / "words.md"
    if builtin.is_file():
        found["words"] = {"file": builtin, "kind": "pack", "id": "words"}
    for file in GEN_BANKS.glob("*.md") if GEN_BANKS.exists() else []:
        found[file.stem] = {"file": file, "kind": "generated", "id": file.stem}
    return list(found.values())


def recover_bank_transaction(output: Path | None = None) -> None:
    if output is None:
        for directory in (GEN_BANKS, PLANS):
            root = directory / ".gen-transaction"
            for transaction in list(root.iterdir()) if root.is_dir() else []:
                recover_bank_transaction(directory / transaction.name)
        return
    root = output.parent / ".gen-transaction"
    if not root.is_dir():
        return
    transactions = [root / output.name] if output else list(root.iterdir())
    for transaction in transactions:
        manifest = transaction / "commit.json"
        if not manifest.is_file():
            continue
        for item in json.loads(manifest.read_text(encoding="utf-8")):
            staged, target = Path(item["staged"]), Path(item["target"])
            expected = item["sha256"]
            if staged.exists():
                if hashlib.sha256(staged.read_bytes()).hexdigest() != expected:
                    raise RuntimeError(f"生成事务暂存文件校验失败：{staged.name}")
                target.parent.mkdir(parents=True, exist_ok=True)
                os.replace(staged, target)
            elif not target.is_file() or hashlib.sha256(target.read_bytes()).hexdigest() != expected:
                raise RuntimeError(f"生成事务文件缺失或校验失败：{target.name}")
        shutil.rmtree(transaction)
    if root.is_dir() and not any(root.iterdir()):
        root.rmdir()


def bank_row(bank: dict[str, Any]) -> dict[str, Any]:
    text = bank["file"].read_text(encoding="utf-8")
    match = re.search(r"^#[ \t]+(.+?)[ \t]*$", text, re.M)
    return {"id": bank["id"], "name": match.group(1) if match else bank["id"], "kind": bank["kind"], "bytes": bank["file"].stat().st_size}


def slug(name: str) -> str:
    stem = re.sub(r"\.(md|markdown|txt|pdf)$", "", name, flags=re.I)
    stem = re.sub(r"[^A-Za-z0-9_-]+", "-", stem).strip("-")[:40] or "doc"
    return f"{stem}-{hashlib.sha1(name.encode()).hexdigest()[:8]}"


def npm() -> str:
    return shutil.which("npm.cmd") or shutil.which("npm") or "npm"


def node() -> str:
    if DESKTOP:
        return str(ROOT / "runtime" / "node" / "node.exe")
    return shutil.which("node.exe") or shutil.which("node") or "node"


def job_files(job: dict[str, Any]) -> list[Path]:
    job_id = job["id"]
    paths = [JOBS / f"{job_id}.json", JOBS / f"{job_id}.tmp",
             STORE / "feedback" / f"{job_id}.json", STORE / "feedback" / f"{job_id}.tmp"]
    paths.extend(Path(value) for value in (job.get("completeFile"), *job.get("cleanup", [])) if value)
    if job["taskType"] == "review":
        paths.append(Path(job["output"]))
    if job.get("traceId"):
        paths.append(job_trace.path_for(JOBS, job["traceId"]))
    return paths


def trim_jobs() -> None:
    with job_lock:
        finished = sorted(
            (key for key, value in jobs.items()
             if value["state"] in {"done", "fail"} and value["lock_doc"] not in document_mutations),
            key=lambda key: jobs[key]["started"],
        )
        for key in finished[:-MAX_FINISHED_JOBS]:
            for path in job_files(jobs[key]):
                path.unlink(missing_ok=True)
            del jobs[key]


def complete_progress(job: dict[str, Any]) -> dict[str, Any]:
    if job["taskType"] == "review":
        verdict = json.loads(Path(job["output"]).read_text(encoding="utf-8"))["verdict"]
        label = {"pass": "审核通过，已入库", "reject": "审核未通过", "pending": "仍待审核"}[verdict]
        return {"phase": "review", "completed": 1, "total": 1, "label": label, "written": int(verdict == "pass")}
    progress = job.get("progress", {})
    total = progress.get("total", 1)
    label = progress.get("label", "本轮未新增题目") if progress.get("phase") == "complete" else "文件已完整写入"
    return {**progress, "phase": "complete", "completed": total, "total": total, "label": label}


def save_job(job: dict[str, Any]) -> None:
    JOBS.mkdir(parents=True, exist_ok=True)
    target = JOBS / f"{job['id']}.json"
    temporary = target.with_suffix(".tmp")
    saved = {key: value for key, value in job.items() if not key.startswith("_")}
    temporary.write_text(json.dumps(saved, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, target)


def stop_process_tree(pid: int) -> None:
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True, timeout=10)
    else:
        try:
            os.killpg(pid, signal.SIGTERM)
        except ProcessLookupError:
            return
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            try:
                os.killpg(pid, 0)
            except ProcessLookupError:
                return
            time.sleep(0.05)
        try:
            os.killpg(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


def terminate_job_process(process: subprocess.Popen[str]) -> None:
    if process.poll() is not None:
        return
    if DEVELOPMENT and os.name != "nt":
        process.terminate()
    else:
        stop_process_tree(process.pid)
    try:
        process.wait(timeout=3)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=3)


def process_command_line(pid: int) -> str | None:
    if os.name == "nt":
        result = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
             "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
             f"$p = Get-CimInstance Win32_Process -Filter 'ProcessId = {pid}'; if ($p) {{ [Console]::Write($p.CommandLine) }}"],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10,
        )
        return result.stdout if result.returncode == 0 and result.stdout else None
    result = subprocess.run(
        ["ps", "-p", str(pid), "-o", "command="],
        capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10,
    )
    return result.stdout.strip() if result.returncode == 0 and result.stdout.strip() else None


def process_matches_job(job: dict[str, Any]) -> bool:
    try:
        pid = int(job["pid"])
        if pid <= 0:
            return False
        # A reused PID cannot identify a worker; its unique receipt argument can.
        marker = re.escape(f'--complete={job["completeFile"]}')
        command = process_command_line(pid) or ""
        flags = re.IGNORECASE if os.name == "nt" else 0
        return bool(re.search(rf'(?:^|\s)(?:"{marker}"|{marker})(?:\s|$)', command, flags))
    except (KeyError, OSError, subprocess.TimeoutExpired, TypeError, ValueError):
        return False


def completion_valid(job: dict[str, Any]) -> bool:
    try:
        receipt = json.loads(Path(job["completeFile"]).read_text(encoding="utf-8"))
        output = Path(job["output"])
        return receipt["output"] == str(output) and hashlib.sha256(output.read_bytes()).hexdigest() == receipt["sha256"]
    except (OSError, ValueError, KeyError, TypeError):
        return False


def document_transaction_root() -> Path:
    return STORE / ".document-operations"


def transaction_path(path: Path) -> str:
    resolved = path.resolve()
    if not resolved.is_relative_to(STORE.resolve()):
        raise ValueError(f"Document artifact is outside the service data directory: {path}")
    return str(resolved.relative_to(STORE.resolve()))


def write_json_atomically(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".transaction-tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, path)


def document_artifacts(doc_id: str, document_jobs: list[dict[str, Any]], *, delete_source: bool) -> list[Path]:
    bank = GEN_BANKS / f"{doc_id}.md"
    paths = [bank, bank.with_suffix(".md.checkpoint.json"), GEN_BANKS / ".gen-transaction" / bank.name,
             STORE / "memory" / doc_id, STORE / "sections" / doc_id, DOCS / f"{doc_id}.tmp"]
    paths.extend(GEN_BANKS.glob(f"{doc_id}.md.*.tmp"))
    paths.extend(path for path in PLANS.glob(f"{doc_id}-*.json")
                 if delete_source or path.name != f"{doc_id}-directory.json")
    paths.extend(PLANS.glob(f"{doc_id}-*.json.*.tmp"))
    paths.extend((PLANS / ".gen-transaction").glob(f"{doc_id}-*.json"))
    for job in document_jobs:
        paths.extend(job_files(job))
    if delete_source:
        paths.extend(DOCS / f"{doc_id}{suffix}" for suffix in (".md", ".pdf", ".upload.md", ".upload.pdf"))
    paths.append(DOCS / f"{doc_id}.json")

    return list(dict.fromkeys(path for path in paths if path.exists()))


def prepare_document_transaction(transaction_id: str, paths: list[Path]) -> tuple[Path, list[str]]:
    root = document_transaction_root() / transaction_id
    entries = [transaction_path(path) for path in paths]
    # Record the move order before changing live data. An interrupted move can be replayed backwards.
    write_json_atomically(root / "journal.json", entries)
    return root, entries


def apply_document_transaction(root: Path, entries: list[str]) -> None:
    for index, entry in enumerate(entries):
        target = STORE / entry
        transaction_path(target)
        os.replace(target, root / f"backup-{index}")


def recover_document_transaction(root: Path, *, committed: bool) -> None:
    journal = root / "journal.json"
    if not committed and journal.is_file():
        entries = json.loads(journal.read_text(encoding="utf-8"))
        for index, entry in reversed(list(enumerate(entries))):
            backup = root / f"backup-{index}"
            if backup.exists():
                target = STORE / entry
                transaction_path(target)
                os.replace(backup, target)
    if root.exists():
        shutil.rmtree(root)


def recover_document_transactions() -> None:
    root = document_transaction_root()
    root.mkdir(parents=True, exist_ok=True)
    for transaction in list(root.iterdir()):
        if not transaction.is_dir():
            transaction.unlink(missing_ok=True)
            continue
        committed = answer_store.document_operation_committed(ANSWERS, transaction.name)
        recover_document_transaction(transaction, committed=committed)
        if committed:
            answer_store.finish_document_operation(ANSWERS, transaction.name)
    for transaction_id in answer_store.document_operations(ANSWERS):
        if not (root / transaction_id).exists():
            answer_store.finish_document_operation(ANSWERS, transaction_id)


def make_job(task_type: str, args: list[str], output: Path, lock_doc: str, job_id: str,
             complete_file: Path, cleanup: list[Path] | None = None, **meta: Any) -> dict[str, Any]:
    return {"id": job_id, "taskType": task_type, "args": args, "output": str(output), "lock_doc": lock_doc,
            "completeFile": str(complete_file), "cleanup": [str(path) for path in cleanup or []],
            "state": "queued", "lines": [], "started": time.time(),
            "progress": {"phase": "queued", "completed": 0, "total": 1, "label": "等待运行"}, **meta}


def dispatch_jobs() -> None:
    # 调用者持有 job_lock。同一文档的任务共享题库、记忆与检查点，必须串行提交。
    if service_stop.is_set():
        return
    running_docs = {job["lock_doc"] for job in jobs.values() if job["state"] == "running"}
    for job in jobs.values():
        doc_id = job["lock_doc"]
        if job["state"] != "queued" or doc_id in document_mutations or doc_id in running_docs:
            continue
        job["state"] = "running"
        job.pop("activity", None)
        job.pop("failure", None)
        job["progress"] = {"phase": "starting", "completed": 0, "total": 1, "label": "开始运行"}
        job.setdefault("runStarted", time.time())
        job_trace.ensure(JOBS, job)
        job["traceExecution"] = {"spanId": secrets.token_hex(8), "startedAt": job_trace.now_ms(),
                                 "attempt": job.get("traceExecution", {}).get("attempt", 0) + 1}
        execution = job["traceExecution"]
        job_trace.lifecycle(JOBS, job, "worker", execution["spanId"], "start", parent=job["traceId"][:16],
                            attempt=execution["attempt"], queueMs=max(0, execution["startedAt"] - job.get("traceQueuedAt", job["traceStartedAt"])))
        save_job(job)
        worker = threading.Thread(target=run_job, args=(job,), daemon=True)
        job["_thread"] = worker
        running_docs.add(doc_id)
        worker.start()


def enqueue_job(job: dict[str, Any]) -> None:
    # Called with job_lock held, after checking the document and requested topics.
    job_trace.ensure(JOBS, job)
    save_job(job)
    jobs[job["id"]] = job


def run_job(job: dict[str, Any]) -> None:
    task_type = job["taskType"]
    output = Path(job["output"])
    completed = False
    process = None
    try:
        with job_lock:
            if job.get("_cancel_requested"):
                raise InterruptedError("文档任务已取消。")
        if task_type == 'generate' and job.get('pdfDirectory'):
            prepare_pdf_topic(job)
        if task_type == 'generate' and job.get('topicId'):
            started = job_trace.now_ms()
            span = secrets.token_hex(8)
            worker = job["traceExecution"]["spanId"]
            job_trace.lifecycle(JOBS, job, "feedback", span, "start", parent=worker)
            try:
                prepare_feedback(job)
            except Exception:
                job_trace.lifecycle(JOBS, job, "feedback", span, "end", parent=worker, outcome="error", since=started)
                raise
            job_trace.lifecycle(JOBS, job, "feedback", span, "end", parent=worker, outcome="ok", since=started)
        if task_type == 'review' and job.get('reviewFeedback'):
            prepare_feedback(job)
        with job_lock:
            if job.get("_cancel_requested"):
                raise InterruptedError("文档任务已取消。")
        cfg = config()
        env = os.environ.copy()
        env.update(GEN_API_KEY=cfg["key"], GEN_BASE_URL=cfg["baseUrl"], GEN_MODEL=cfg["model"],
                   COG_TRACE_ID=job["traceId"], COG_JOB_ID=job["id"],
                   COG_PARENT_SPAN_ID=job["traceExecution"]["spanId"])
        script = POOL_HELPER if task_type == "review" else WORKERS / ("plan.mjs" if task_type == "plan" else "gen.mjs")
        process = subprocess.Popen([node(), str(script), *job["args"]], cwd=ROOT, env=env,
                                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                   encoding="utf-8", errors="replace",
                                   start_new_session=os.name != "nt" and not DEVELOPMENT,
                                   creationflags=(subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW)
                                   if os.name == "nt" else 0)
        with job_lock:
            job["_process"] = process
            job["pid"] = process.pid
            cancelled = job.get("_cancel_requested", False)
            save_job(job)
        if cancelled:
            terminate_job_process(process)
        assert process.stdout is not None
        for line in process.stdout:
            line = line.strip()
            event, _, payload = line.partition(" ")
            if event == "@@trace":
                job_trace.accept_child(JOBS, job, payload)
                continue
            if event in {"@@progress", "@@activity", "@@failure"}:
                try:
                    data = json.loads(payload)
                except json.JSONDecodeError:
                    continue
                if not isinstance(data, dict):
                    continue
                with job_lock:
                    if event == "@@progress":
                        job["progress"] = data
                    elif event == "@@activity":
                        activity = job.setdefault("activity", [])
                        activity.append({**data, "ms": job_elapsed(job)})
                        del activity[:-8]
                    elif failure := job_failure.from_worker(data):
                        job["failure"] = failure
                    save_job(job)
                continue
            job["lines"].append(line)
            del job["lines"][:-200]
            save_job(job)
        code = process.wait()
        recover_bank_transaction(Path(job.get("bankOutput", job["output"])))
        completed = not job.get("_cancel_requested") and code == 0 and output.exists() and completion_valid(job)
        if completed:
            job["progress"] = complete_progress(job)
    except Exception as exc:
        completed = False
        job["lines"].append(str(exc))
    finally:
        if process is not None and process.poll() is None:
            terminate_job_process(process)
        if process is not None and process.stdout is not None:
            process.stdout.close()
        with job_lock:
            job["ms"] = job_elapsed(job)
            job["state"] = "done" if completed else "fail"
            if not completed:
                job["failure"] = job_failure.for_job(job)
            job.pop("pid", None)
            job.pop("_process", None)
            job.pop("_thread", None)
            cancelled = job.pop("_cancel_requested", False)
            finish_trace(job, "ok" if completed else "error")
            save_job(job)
            if not cancelled:
                for path in job["cleanup"]:
                    try:
                        Path(path).unlink(missing_ok=True)
                    except OSError:
                        pass
            dispatch_jobs()
            study_refill_wakeup.set()
        trim_jobs()


def finish_trace(job: dict[str, Any], outcome: str, *, finished: bool = True) -> None:
    execution = job.get("traceExecution")
    if not execution:
        return
    trace_id = job["traceId"]
    job_trace.lifecycle(JOBS, job, "worker", execution["spanId"], "end", parent=trace_id[:16],
                        outcome=outcome, since=execution["startedAt"])
    if finished:
        job_trace.lifecycle(JOBS, job, "job", trace_id[:16], "end", outcome=outcome,
                            since=job["traceStartedAt"], executions=execution["attempt"],
                            **({"failureStage": job["failure"]["stage"], "failureCode": job["failure"]["code"]}
                               if outcome == "error" and job.get("failure") else {}))


@app.on_event("startup")
def startup() -> None:
    global service_stop, refill_thread
    service_stop = threading.Event()
    for directory in (GEN_BANKS, DOCS, PLANS, JOBS, ANSWERS):
        directory.mkdir(parents=True, exist_ok=True)
    with answer_store.connect(ANSWERS):
        pass
    recover_document_transactions()
    if DESKTOP:
        required = [DIST / "index.html", Path(node()), POOL_HELPER, WORKERS / "plan.mjs", WORKERS / "gen.mjs",
                    PACKS / "words.md", ROOT / "tools" / "pdf2md.py"]
        missing = [str(path.relative_to(ROOT)) for path in required if not path.is_file()]
        if missing:
            raise RuntimeError("完整版文件缺失，请完整解压： " + ", ".join(missing))
    else:
        result = subprocess.run([npm(), "run", "service:build"], cwd=ROOT, capture_output=True, text=True)
        if result.returncode:
            raise RuntimeError("无法构建服务任务：" + result.stderr[-1200:])
    saved_jobs = []
    for file in JOBS.glob("job-*.json"):
        try:
            job = json.loads(file.read_text(encoding="utf-8"))
            job.pop("modelOutput", None)
            legacy_kind = job.pop("kind", None)
            task_type = job.get("taskType", legacy_kind)
            job["taskType"] = "generate" if task_type in {"gen", "update"} else task_type
            job.pop("bankId", None)
            saved_jobs.append(job)
            if job.get("state") == "running" and not completion_valid(job) and process_matches_job(job):
                if DEVELOPMENT and os.name != "nt":
                    os.kill(int(job["pid"]), signal.SIGKILL)
                else:
                    stop_process_tree(int(job["pid"]))
        except (OSError, ValueError, KeyError, TypeError):
            continue
    recover_bank_transaction()
    with job_lock:
        for job in sorted(saved_jobs, key=lambda job: job.get("started", 0)):
            try:
                if job["state"] == "running":
                    if completion_valid(job):
                        job["progress"] = complete_progress(job)
                        job["state"] = "done"
                        finish_trace(job, "ok")
                        job["ms"] = int((time.time() - job.get("runStarted", job["started"])) * 1000)
                        for path in job.get("cleanup", []):
                            Path(path).unlink(missing_ok=True)
                    else:
                        finish_trace(job, "interrupted", finished=False)
                        job["state"] = "queued"
                        job["traceQueuedAt"] = job_trace.now_ms()
                    job.pop("pid", None)
                    save_job(job)
                jobs[job["id"]] = job
            except (OSError, ValueError, KeyError, TypeError):
                continue
        dispatch_jobs()
    trim_jobs()
    refill_thread = threading.Thread(target=run_study_refill_recovery, args=(service_stop,), daemon=True)
    refill_thread.start()


@app.on_event("shutdown")
def shutdown() -> None:
    # Stop dispatch before waiting: a finishing worker must not start the next
    # queued request after the last window was closed. Keep queued jobs on disk.
    with job_lock:
        service_stop.set()
        study_refill_wakeup.set()
        workers = [(job, job["_thread"]) for job in jobs.values() if "_thread" in job]
    if refill_thread is not None:
        refill_thread.join()
    deadline = time.monotonic() + 3
    for _, worker in workers:
        worker.join(timeout=max(0, deadline - time.monotonic()))
    for job, worker in workers:
        with job_lock:
            if "_thread" not in job:
                continue
            job["_cancel_requested"] = True
            job["lines"].append("应用退出，未完成的任务已停止。")
            process = job.get("_process")
        if process is not None:
            terminate_job_process(process)
        worker.join()


@app.get("/api/health")
def health() -> dict[str, Any]:
    with job_lock:
        rows = banks()
    cfg = config()
    return {"ok": True, "version": app.version, "apiVersion": 1, "desktop": DESKTOP, "banks": len(rows), "generated": sum(row["kind"] == "generated" for row in rows), "canGenerate": bool(cfg["key"]), "model": cfg["model"], "baseUrl": cfg["baseUrl"]}


@app.get("/api/banks")
def list_banks() -> list[dict[str, Any]]:
    with job_lock:
        rows = [bank_row(bank) for bank in banks()]
    rows.sort(key=lambda row: (row["kind"] != "pack", row["id"]))
    return rows


@app.get("/api/banks/{bank_id}")
def get_bank(bank_id: str, study: bool = False) -> Response:
    with job_lock:
        bank = next((bank for bank in banks() if bank["id"] == bank_id), None)
        if not bank:
            raise HTTPException(404, f"没有这份题库：{bank_id}")
        text = bank['file'].read_text(encoding='utf-8')
        if study:
            directory = STORE / 'memory' / bank_id
            agent_questions = {path.name.split('.')[0]: agent_uses(bank_id, path.name.split('.')[0])
                               for path in directory.glob('t_*.progress.json')}
    if study:
        return Response(json.dumps({'text': text, 'agentQuestions': agent_questions}, ensure_ascii=False),
                        media_type='application/json', headers={'Cache-Control': 'no-store'})
    return PlainTextResponse(text, media_type="text/markdown")


@app.get("/api/banks/{bank_id}/topics/{topic_id}/questions/{qid}/source")
def get_question_source(bank_id: str, topic_id: str, qid: str, section: str | None = None) -> dict[str, Any]:
    with job_lock:
        return read_question_source(bank_id, topic_id, qid, section)


def read_question_source(bank_id: str, topic_id: str, qid: str, section: str | None) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", bank_id):
        raise HTTPException(400, "题库编号无效。")
    empty = {"source": None} if section is None else {"section": None}
    if not re.fullmatch(r"t_[a-f0-9]{24}", topic_id) or not 0 < len(qid) <= 128:
        return empty
    doc = question_source.read_object(DOCS / f"{bank_id}.json")
    if not doc or doc.get("docId") != bank_id or doc.get("kind") not in ("md", "pdf"):
        return empty
    name = doc.get("name")
    if not isinstance(name, str) or not (name := re.split(r"[/\\]", name)[-1].strip()):
        return empty
    catalog, index = question_source.topic_files(STORE / "memory" / bank_id, topic_id)
    saved = question_source.saved_question(catalog, qid)
    ids = saved.get("sectionIds")
    if not isinstance(ids, list) or not ids:
        return empty
    if section is not None and (not re.fullmatch(r"sec_[a-f0-9]{16}", section) or section not in ids):
        return empty
    try:
        text = (GEN_BANKS / f"{bank_id}.md").read_text(encoding="utf-8")
    except FileNotFoundError:
        return empty

    # The catalog can outlive a deleted/regenerated pack. Confirm the current question
    # with the same DSL parser used by the game, not a second interpretation of Markdown.
    try:
        result = subprocess.run(
            [node(), str(POOL_HELPER)], cwd=ROOT,
            input=json.dumps({"action": "find-question", "text": text, "topic": topic_id, "qid": qid}),
            capture_output=True, text=True, encoding="utf-8", timeout=5, check=True,
        )
        current = json.loads(result.stdout)["question"]
    except (OSError, subprocess.SubprocessError, ValueError, KeyError) as exc:
        raise HTTPException(503, "暂时无法核对题目出处。") from exc
    if not current or any(current.get(key) != saved.get(key) for key in ("stem", "options", "answer")):
        return empty
    sections = question_source.sections_for(STORE / "sections" / bank_id, index, ids, doc, only=section)
    if section is not None:
        return {"section": sections[0]} if sections else empty
    return {"source": {"documentName": name, "sections": sections}} if sections else empty


@app.post("/api/banks/{bank_id}/topics/{topic_id}/questions/{qid}")
def edit_question(bank_id: str, topic_id: str, qid: str, body: QuestionChange) -> dict[str, Any]:
    if not re.fullmatch(r"t_[a-f0-9]{24}", topic_id) or not 0 < len(qid) <= 128:
        raise HTTPException(404, "没有这道题。")
    if (body.draft is None) == (body.disabled is None):
        raise HTTPException(400, "请选择编辑题目或变更停用状态。")
    draft = body.draft.fields() if body.draft is not None else None
    with job_lock:
        require_idle_document(bank_id)
        bank = GEN_BANKS / f"{bank_id}.md"
        if not bank.is_file():
            raise HTTPException(404, "没有这份题库。")
        try:
            recover_bank_transaction(bank)
            result = subprocess.run([node(), str(POOL_HELPER)], cwd=ROOT, capture_output=True, text=True,
                                    encoding="utf-8", timeout=15, check=True, input=json.dumps({
                "action": "edit-question", "text": bank.read_text(encoding="utf-8"), "topic": topic_id, "qid": qid,
                "draft": draft, "disabled": body.disabled, "output": str(bank), "memory": str(STORE / "memory" / bank_id),
            }))
            edit = json.loads(result.stdout)
        except (OSError, subprocess.SubprocessError, ValueError, RuntimeError) as exc:
            raise HTTPException(503, "暂时无法保存题目，请刷新题库后重试。") from exc
        if "error" in edit:
            raise HTTPException(400, edit["error"])
    return {"ok": True, **edit}


@app.post("/api/banks/delete")
def delete_bank(body: BankIdInput) -> dict[str, Any]:
    bank_id = body.id
    if bank_id == "words":
        raise HTTPException(400, "英语内置题库不能删除。")
    if not re.fullmatch(r"[A-Za-z0-9_-]+", bank_id):
        raise HTTPException(400, "题库编号无效。")
    target = GEN_BANKS / f"{bank_id}.md"
    with job_lock:
        if not target.is_file():
            raise HTTPException(404, "题库不存在或已删除。")
        if document_busy(bank_id):
            raise HTTPException(409, "这份文档还有任务在处理。")
        target.unlink(missing_ok=True)
        answer_store.discard_study_refills(ANSWERS, bank_id)
    return {"ok": True, "id": bank_id}


def model_settings(body: ConfigInput) -> dict[str, str]:
    old = config()
    base = model_probe.endpoint(body.baseUrl)
    key = body.key.strip()
    model = body.model.strip()
    if not key and old['key'] and base != old['baseUrl'].strip().rstrip('/'):
        raise HTTPException(400, '更换接口地址后，请重新填写密钥。')
    if (os.environ.get('GEN_BASE_URL') and base != old['baseUrl'].strip().rstrip('/')
            or os.environ.get('GEN_MODEL') and model != old['model']
            or os.environ.get('GEN_API_KEY') and (key or base != old['baseUrl'].strip().rstrip('/'))):
        raise HTTPException(400, '当前配置由 GEN_* 环境变量指定，请先修改对应环境变量。')
    if key and (not key.isascii() or not key.isprintable()):
        raise HTTPException(400, '密钥中包含无效字符，请检查粘贴内容。')
    return {'baseUrl': base, 'key': key or old['key'], 'model': model}


@app.post('/api/config/models')
def list_models(body: ConfigInput) -> dict:
    return model_probe.probe(model_settings(body), listing=True)


@app.post('/api/config/test')
def test_connection(body: ConfigInput) -> dict:
    return model_probe.probe(model_settings(body), listing=False)


@app.post("/api/config")
def save_config(body: ConfigInput) -> dict[str, Any]:
    saved = model_settings(body)
    if not saved['model']:
        raise HTTPException(400, '请先选择或填写模型名称。')
    if os.environ.get('GEN_API_KEY'):
        previous = saved_config()
        saved['key'] = previous.get('key', '') if previous.get('baseUrl') == saved['baseUrl'] else ''
    STORE.mkdir(parents=True, exist_ok=True)
    CONFIG_FILE.write_text(json.dumps(saved, ensure_ascii=False, indent=2), encoding="utf-8")
    saved = config()
    if saved["key"]:
        study_refill_wakeup.set()
    return {"ok": True, "canGenerate": bool(saved["key"]), "model": saved["model"], "baseUrl": saved["baseUrl"]}


def document(doc_id: str) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", doc_id):
        raise HTTPException(400, "文档编号无效。")
    path = DOCS / f"{doc_id}.json"
    if not path.is_file():
        raise HTTPException(404, "文档不存在。")
    row = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(row, dict):
        raise ValueError("Invalid document manifest")
    return row


def imported_plan(row: dict[str, Any]) -> str:
    # 旧版保存的计划直接作为已导入主题继续使用。
    return row.get("importedPlanId", row.get("planId", ""))


@app.get("/api/docs")
def list_documents() -> list[dict[str, Any]]:
    with job_lock:
        rows = [json.loads(path.read_text(encoding="utf-8")) for path in DOCS.glob("*.json")]
    return sorted(({**row, "importedPlanId": imported_plan(row)} for row in rows),
                  key=lambda row: row["createdAt"], reverse=True)


@app.get("/api/docs/{doc_id}")
def get_document(doc_id: str) -> dict[str, Any]:
    with job_lock:
        row = document(doc_id)
        running = next((job_status(job) for job in jobs.values()
                        if job["taskType"] == "plan" and job["lock_doc"] == doc_id
                        and job["state"] in {"running", "queued"}), None)
        plan = json.loads((PLANS / f"{row['planId']}.json").read_text(encoding="utf-8")) if row.get("planId") else None
    return {**row, "importedPlanId": imported_plan(row), "plan": plan, "job": running}


def require_idle_document(doc_id: str) -> dict[str, Any]:
    # Caller holds job_lock, so this check is atomic with job submission.
    row = document(doc_id)
    if document_busy(doc_id):
        raise HTTPException(409, "这份文档还有任务在处理。")
    return row


def document_busy(doc_id: str) -> bool:
    return doc_id in document_mutations or any(
        job.get("lock_doc") == doc_id and job.get("state") in {"queued", "running"}
        for job in jobs.values()
    )


def stop_document_jobs(doc_id: str) -> None:
    """Prevent new work, stop owned worker trees, and wait for their cleanup handlers."""
    with job_lock:
        document(doc_id)
        if doc_id in document_mutations:
            raise HTTPException(409, "这份文档正在重置或删除。")
        document_mutations.add(doc_id)
        running = next((job for job in jobs.values()
                        if job["lock_doc"] == doc_id and job["state"] == "running"), None)
        if running is None:
            return
        worker = running["_thread"]
        running["_cancel_requested"] = True
        process = running.get("_process")
    try:
        if process is not None:
            terminate_job_process(process)
        worker.join(timeout=15)
        if worker.is_alive():
            raise HTTPException(503, "文档任务停止超时，请稍后重试。")
    except Exception:
        with job_lock:
            document_mutations.discard(doc_id)
            dispatch_jobs()
            study_refill_wakeup.set()
        raise


def change_document(doc_id: str, *, delete_source: bool) -> dict[str, Any]:
    stop_document_jobs(doc_id)
    try:
        transaction_id = f"document-{uuid.uuid4().hex}"
        with job_lock:
            saved = document(doc_id)
            document_jobs = [job for job in jobs.values() if job.get("lock_doc") == doc_id]
            paths = document_artifacts(doc_id, document_jobs, delete_source=delete_source)
            root, entries = prepare_document_transaction(transaction_id, paths)
            try:
                staged_manifest = root / "reset-manifest.json"
                if not delete_source:
                    if not saved.get("pdfDirectory"):
                        saved["planId"] = ""
                        saved["importedPlanId"] = ""
                    write_json_atomically(staged_manifest, saved)
                apply_document_transaction(root, entries)
                if not delete_source:
                    os.replace(staged_manifest, DOCS / f"{doc_id}.json")
                answer_store.commit_document_operation(ANSWERS, transaction_id, doc_id)
            except Exception:
                if not answer_store.document_operation_committed(ANSWERS, transaction_id):
                    recover_document_transaction(root, committed=False)
                    raise
            for job in document_jobs:
                jobs.pop(job["id"], None)
            try:
                recover_document_transaction(root, committed=True)
                answer_store.finish_document_operation(ANSWERS, transaction_id)
            except (OSError, sqlite3.Error) as exc:
                log.warning("Committed document operation cleanup will retry at startup (%s)", type(exc).__name__)
        return {"ok": True, "docId": doc_id}
    finally:
        with job_lock:
            document_mutations.discard(doc_id)
            dispatch_jobs()
            study_refill_wakeup.set()


@app.post("/api/docs/{doc_id}/reset")
def reset_document(doc_id: str) -> dict[str, Any]:
    return change_document(doc_id, delete_source=False)


@app.delete("/api/docs/{doc_id}")
def delete_document(doc_id: str) -> dict[str, Any]:
    return change_document(doc_id, delete_source=True)


@app.post("/api/docs/{doc_id}/topics")
def import_topics(doc_id: str, body: ImportTopicsInput) -> dict[str, Any]:
    with job_lock:
        row = document(doc_id)
        if document_busy(doc_id):
            raise HTTPException(409, "请等待文档任务完成。")
        read_plan(row, body.plan)
        row["importedPlanId"] = body.plan
        path = DOCS / f"{doc_id}.json"
        temporary = path.with_suffix(".tmp")
        temporary.write_text(json.dumps(row, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(temporary, path)
    return {"ok": True}


# Staged previews are not documents. Confirmation consumes the exact bytes and
# server-generated tree together; the client never supplies a plan or a file path.
_previews: dict[str, tuple[float, tempfile.TemporaryDirectory, dict]] = {}
_preview_lock = threading.Lock()


def expire_preview(token: str) -> None:
    with _preview_lock:
        item = _previews.pop(token, None)
    if item:
        item[1].cleanup()


@app.post("/api/docs/parse-toc")
async def parse_document_toc(request: Request) -> dict[str, Any]:
    name = unquote(request.headers.get("x-doc-name", "document.pdf"))
    digest = hashlib.sha256()
    temp = tempfile.TemporaryDirectory(prefix="cogni-toc-")
    try:
        incoming = Path(temp.name) / "source.pdf"
        with incoming.open("wb") as target:
            async for chunk in request.stream():
                if target.tell() + len(chunk) > 160 * 1024 * 1024:
                    raise HTTPException(413, "PDF 目录预览上限为 160 MB")
                target.write(chunk)
                digest.update(chunk)
        toc = await run_in_threadpool(pdf_document.preview, incoming, name, digest.hexdigest())
        plan = pdf_document.make_plan(toc, name)
        token = secrets.token_hex(24)
        with _preview_lock:
            if len(_previews) >= 12:
                _, old, _ = _previews.pop(next(iter(_previews)))
                old.cleanup()
            _previews[token] = (time.monotonic() + 900, temp, plan)
        temp = None  # ownership passes to the preview cache
        timer = threading.Timer(900, expire_preview, args=(token,))
        timer.daemon = True
        timer.start()
        return {**toc, 'previewId': token, 'topics': plan['topics'], 'maxLevel': plan['maxLevel'],
                'offsetGroups': pdf_document.offset_groups(plan['pdf']), **pdf_views(plan)}
    except DirectoryError as exc:
        raise HTTPException(422, f'{exc}未导入该文件。') from exc
    except PdfTocError as exc:
        raise HTTPException(400, str(exc)) from exc
    finally:
        if temp:
            temp.cleanup()


def save_pdf_directory(path: Path, plan: dict) -> dict:
    name = plan['name']
    doc_id = f"{slug(name)}-{secrets.token_hex(6)}"
    plan_id = f"{doc_id}-directory"
    row = dict(docId=doc_id, name=name, kind='pdf', chars=0, pdfDirectory=True,
               createdAt=datetime.now(timezone.utc).isoformat(), planId=plan_id, importedPlanId=plan_id)
    DOCS.mkdir(parents=True, exist_ok=True)
    pdf = DOCS / f'{doc_id}.pdf'
    directory = PLANS / f'{plan_id}.json'
    try:
        shutil.copyfile(path, pdf)
        write_json_atomically(directory, plan)
        write_json_atomically(DOCS / f'{doc_id}.json', row)
    except Exception:
        pdf.unlink(missing_ok=True)
        directory.unlink(missing_ok=True)
        raise
    return {'ok': True, **row}


class PdfPageAnchor(BaseModel):
    printed: StrictInt = Field(ge=1)
    pdf: StrictInt = Field(ge=1)


def pdf_views(plan):
    structure = plan['pdf']['structure']
    options = {str(level): pdf_document.topics_for_level(structure, level)
               for level in range(1, plan['maxLevel'] + 1)}
    return {'levelOptions': options, 'missingPages': pdf_document.missing_pages(plan)}


class PdfAdjustments(BaseModel):
    previewId: str
    offsets: dict[str, StrictInt] = Field(default_factory=dict)
    overrides: dict[str, StrictInt] = Field(default_factory=dict)


def adjusted_preview(body: PdfAdjustments):
    with _preview_lock:
        item = _previews.get(body.previewId)
        if not item or item[0] <= time.monotonic():
            raise HTTPException(409, '目录预览已失效，请重新选择 PDF。')
        plan = deepcopy(item[2])
    try:
        pdf_document.adjust_locations(plan, body.offsets, body.overrides)
    except DirectoryError as exc:
        raise HTTPException(422, str(exc)) from exc
    return plan


@app.post('/api/docs/adjust-pdf')
def adjust_pdf(body: PdfAdjustments) -> dict:
    return pdf_views(adjusted_preview(body))


class PdfConfirmation(PdfAdjustments):
    pages: dict[str, StrictInt] = Field(default_factory=dict)
    pageAnchor: PdfPageAnchor | None = None
    level: StrictInt = 1
    selectedIds: list[StrictStr] | None = None


@app.post('/api/docs/confirm-pdf')
def confirm_pdf(body: PdfConfirmation) -> dict:
    plan = adjusted_preview(body)
    with _preview_lock:
        item = _previews.get(body.previewId)
        if item:
            try:
                pdf_document.apply_pages(
                    plan, body.pages, body.level, body.selectedIds,
                    body.pageAnchor.model_dump() if body.pageAnchor else None,
                )
            except DirectoryError as exc:
                raise HTTPException(422, str(exc)) from exc
            _previews.pop(body.previewId)
    if not item:
        raise HTTPException(409, '目录预览已失效，请重新选择 PDF。')
    expires, temp, _ = item
    with temp as folder:
        if time.monotonic() > expires:
            raise HTTPException(409, '目录预览已过期，请重新选择 PDF。')
        return save_pdf_directory(Path(folder) / 'source.pdf', plan)


def prepare_pdf_topic(job: dict) -> None:
    # One worker at a time per document. Publish the ready index last; a failed
    # extraction never hands a partial set of sections to the generator.
    doc_id = job['lock_doc']
    folder = STORE / 'sections' / doc_id
    ready = folder / (job['topicId'] + '.json')
    index = question_source.read_object(ready) or {}
    if index.get('directoryId') == job['planId']:
        cached = index['topics'][0]
        if cached['id'] == job['topicId'] and cached['sections'] and all(
                (folder / (section['id'] + '.md')).is_file() for section in cached['sections']):
            return
    plan = json.loads((PLANS / (job['planId'] + '.json')).read_text(encoding='utf-8'))
    topic = next(t for t in plan['topics'] if t['id'] == job['topicId'])
    sections = pdf_document.extract_sections(DOCS / f'{doc_id}.pdf', plan, topic)
    folder.mkdir(parents=True, exist_ok=True)
    for meta, text in sections:
        dest = folder / (meta['id'] + '.md')
        draft = dest.with_suffix('.tmp')
        draft.write_text(text, encoding='utf-8')
        os.replace(draft, dest)
    topic['sections'] = [meta for meta, _ in sections]
    write_json_atomically(ready, dict(v=2, tier='toc', name=plan['name'], topics=[topic],
                                      directoryId=job['planId'], notes=[]))


@app.post("/api/docs")
async def upload_doc(request: Request, x_doc_name: str = Header(default="doc.md")) -> dict[str, Any]:
    name = unquote(x_doc_name)
    kind = "pdf" if Path(name).suffix.lower() == ".pdf" else "md"
    if kind == "pdf" and request.headers.get('x-pdf-import') != 'text':
        raise HTTPException(400, '请先预览并确认 PDF 目录；全文转 Markdown 需显式选择。')
    raw = await request.body()
    if len(raw) > 32 * 1024 * 1024:
        raise HTTPException(413, "请求体太大（上限 32 MB）")
    doc_id = f"{slug(name)}-{secrets.token_hex(6)}"
    DOCS.mkdir(parents=True, exist_ok=True)
    md = DOCS / f"{doc_id}.md"
    manifest = DOCS / f"{doc_id}.json"
    extraction = None
    pdf = DOCS / f"{doc_id}.pdf"
    if kind == "pdf":
        incoming = DOCS / f"{doc_id}.upload.pdf"
        draft = DOCS / f"{doc_id}.upload.md"
        try:
            incoming.write_bytes(raw)
            extraction = await extract_pdf(incoming, draft)
            text = draft.read_text(encoding="utf-8")
            os.replace(incoming, pdf)
        finally:
            incoming.unlink(missing_ok=True)
            draft.unlink(missing_ok=True)
    else:
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise HTTPException(400, "请使用 UTF-8 编码的 Markdown 文档。") from exc
    if not text.strip():
        raise HTTPException(400, "这份文件是空的。")
    temporary = md.with_suffix(".tmp")
    temporary.write_text(text, encoding="utf-8")
    os.replace(temporary, md)
    row = {"docId": doc_id, "name": name, "kind": kind, "chars": len(text),
           "createdAt": datetime.now(timezone.utc).isoformat(), "planId": "", "importedPlanId": ""}
    if extraction is not None:
        row["pdfExtraction"] = extraction
    temporary = manifest.with_suffix(".tmp")
    temporary.write_text(json.dumps(row, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, manifest)
    return {"ok": True, **row}


async def extract_pdf(incoming: Path, draft: Path) -> dict[str, Any]:
    try:
        result = await run_in_threadpool(
            subprocess.run,
            [sys.executable, *(["-I", "-B"] if DESKTOP else []),
             str(ROOT / "tools" / "pdf2md.py"), "--report-json", str(incoming), str(draft)],
            cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=90,
        )
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(408, "PDF 文字提取超时，请拆分文档后重试。") from exc
    try:
        report = json.loads(result.stdout)
    except json.JSONDecodeError:
        report = None
    if isinstance(report, dict):
        if result.returncode == 1 and isinstance(report.get("error"), str):
            raise HTTPException(400, report["error"])
        if result.returncode == 0 and "pageCount" in report and draft.is_file() and draft.stat().st_size:
            return report
    raise HTTPException(500, "本机服务无法提取 PDF 文字，请检查 Python 依赖。")


@app.post("/api/plan")
def start_plan(body: PlanInput) -> dict[str, Any]:
    doc_id = body.docId
    with job_lock:
        saved = require_idle_document(doc_id)
        if saved.get('pdfDirectory'):
            raise HTTPException(409, 'PDF 使用已保存的原始目录，不重新划分。')
        source = DOCS / f"{doc_id}.md"
        if not source.exists():
            raise HTTPException(404, "没有这份文档，可能已经清理掉了。")
        mode = body.mode
        cfg = config()
        if mode == "agentic" and not cfg["key"]:
            raise HTTPException(400, "模型分章要先用「设置 › 出题模型」配好模型。")
        size = max(500, min(20000, body.size))
        plan_id = f"{doc_id}-{secrets.token_hex(6)}"
        output = PLANS / f"{plan_id}.json"
        job_id = f"job-{secrets.token_hex(6)}"
        complete_file = JOBS / f"{job_id}.complete"
        args = [f"--src={source}", f"--out={output}", f"--mode={mode}", f"--size={size}",
                f"--window={body.agenticWindow}", f"--overlap={body.agenticOverlapChars}",
                f"--name={saved['name']}", f"--complete={complete_file}",
                f"--memory={STORE / 'memory' / doc_id}", f"--sections={STORE / 'sections' / doc_id}",
                f"--document={DOCS / (doc_id + '.json')}"]
        if not body.summaries:
            args.append("--no-summaries")
        job = make_job("plan", args, output, doc_id, job_id, complete_file, planId=plan_id,
                       name=saved["name"], title="目录解析")
        enqueue_job(job)
        dispatch_jobs()
    return {"ok": True, "job": job_id, "planId": plan_id}


def read_plan(row: dict[str, Any], plan_id: str) -> tuple[Path, list[dict[str, Any]]]:
    if not plan_id or plan_id != row.get("planId"):
        raise HTTPException(400, "请打开文档使用当前的主题划分。")
    plan_file = PLANS / f"{plan_id}.json"
    try:
        plan = json.loads(plan_file.read_text(encoding="utf-8"))
        topics = plan['topics']
        if plan.get('v') not in (2, 3) or not isinstance(topics, list) or not topics or not all(
            re.fullmatch(r't_[a-f0-9]{24}', t['id']) and isinstance(t['title'], str) for t in topics
        ):
            raise ValueError("missing topics")
    except (FileNotFoundError, ValueError, KeyError, TypeError):
        raise HTTPException(400, "划分计划无效，请重新划分文档。") from None
    except OSError:
        raise HTTPException(503, "暂时无法读取划分计划，请稍后重试。") from None
    return plan_file, topics


def agent_uses(bank_id: str, topic_id: str) -> dict[str, Any]:
    try:
        progress = (STORE / 'memory' / bank_id / f'{topic_id}.progress.json').read_text(encoding='utf-8')
    except FileNotFoundError:
        return {}
    return json.loads(progress).get('agentUses') or {}


def prepare_feedback(job: dict[str, Any]) -> None:
    topic_id = job['topicId']
    bank_id = job['lock_doc']
    path = STORE / 'feedback' / f"{job['id']}.json"
    # A recovered task reuses the same input even if more answers have arrived.
    if not path.is_file():
        directory = STORE / 'memory' / bank_id
        progress = directory / f'{topic_id}.progress.json'
        version = 7
        if not progress.is_file():
            progress = directory / f'{topic_id}.json'
            version = 6
        after = 0
        if progress.is_file():
            memory = json.loads(progress.read_text(encoding='utf-8'))
            after = memory.get('cursor')
            if (memory.get('v') != version or memory.get('topicId') != topic_id
                    or type(after) is not int or not 0 <= after < (1 << 53)):
                raise ValueError(f'Invalid topic progress: {progress.name}')
        snapshot = answer_store.feedback(ANSWERS, bank_id, topic_id, after, include_retired=True,
                                         uses=agent_uses(bank_id, topic_id))
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix('.tmp')
        temporary.write_text(json.dumps(snapshot, ensure_ascii=False), encoding='utf-8')
        os.replace(temporary, path)


@app.post("/api/generate")
def start_generate(body: GenerateInput) -> dict[str, Any]:
    with job_lock:
        return {"ok": True, "jobs": queue_generation(body.docId, body.topics, expected_plan=body.plan, per=body.per)}


def refill_batch_answered(doc_id: str, topic_id: str, through: int = MAX_SEQ) -> bool:
    batch_file = STORE / 'memory' / doc_id / f'{topic_id}.batch.json'
    try:
        batch = json.loads(batch_file.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return True  # No batch has been published by this version yet.
    return answer_store.answered_generation_batch(ANSWERS, doc_id, topic_id, batch['qids'], batch['after'], through)


def queue_generation(doc_id: str, requested: list[str | int], *, expected_plan: str | None = None,
                     per: int | None = None, previous: dict[str, Any] | None = None,
                     refill_seq: int | None = None) -> list[dict[str, Any]]:
    """Resolve the selected chapters once and serialize publication for each document."""
    if doc_id in document_mutations:
        raise HTTPException(409, "这份文档正在重置或删除。")
    row = document(doc_id)
    plan_id = imported_plan(row)
    if not plan_id or (expected_plan is not None and plan_id != expected_plan):
        raise HTTPException(409 if previous else 400, "请从文档重新选择已导入的主题。")
    plan_file, topics = read_plan(row, plan_id)
    # Older clients submit zero-based indices. Internally all requests use chapter IDs.
    selected_topics = {topics[value]['id'] if isinstance(value, int) and 0 <= value < len(topics) else value
                       for value in requested}
    selection = [(index, topic) for index, topic in enumerate(topics) if topic['id'] in selected_topics]
    if len(selection) != len(selected_topics):
        if refill_seq is not None:
            return []
        if previous:
            raise HTTPException(409, "原主题已变更，请从文档重新选择主题。")
        raise HTTPException(400, "所选主题不在当前划分计划中。")
    document_jobs = [job for job in jobs.values() if job["lock_doc"] == doc_id]
    if refill_seq is not None and any(job.get('topicId') in selected_topics and job.get('refillSeq', -1) >= refill_seq
                                     for job in document_jobs):
        return []
    for job in document_jobs:
        same_topic = job.get("topicId") in selected_topics
        if job["state"] in {"queued", "running"} and (job["taskType"] != "generate" or not job.get("topicId") or same_topic):
            raise HTTPException(409, "所选主题已有任务，或文档正在划分。")
        if previous and same_topic and job["state"] == "done" and job["started"] >= previous["started"]:
            raise HTTPException(409, "这个主题之后已经成功出题，无需重试旧任务。")
    if refill_seq is None and not config()["key"]:
        raise HTTPException(400, "服务还没有模型配置。请在设置中配置。")
    is_directory = row.get('pdfDirectory', False)
    source = DOCS / (doc_id + ('.pdf' if is_directory else '.md'))
    if not source.is_file():
        raise HTTPException(404, "没有这份文档，可能已经清理掉了。")
    output = GEN_BANKS / f"{doc_id}.md"
    memory = STORE / "memory" / doc_id
    try:
        through = refill_seq if refill_seq is not None else MAX_SEQ
        selection = [(index, topic) for index, topic in selection if refill_batch_answered(doc_id, topic['id'], through)]
    except (OSError, sqlite3.Error, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(503, '暂时无法读取补题状态，请稍后再试。') from exc
    per = max(1, min(40, per if per is not None else 20))
    plan_trace_id = next((job.get("traceId") for job in document_jobs
                          if job["taskType"] == "plan" and job.get("planId") == plan_id and job.get("traceId")),
                         previous.get("planTraceId") if previous else None)
    retry = {"retryOfJobId": previous["id"], "retryOfTraceId": previous.get("traceId")} if previous else {}
    trigger_seq = refill_seq if refill_seq is not None else previous.get('refillSeq') if previous else None
    auto = ({"trigger": "study-refill", "refillSeq": trigger_seq} if trigger_seq is not None else
            {"trigger": "study-refill"} if previous and previous.get("trigger") else {})
    accepted = []
    for index, topic in selection:
        job_id = f"job-{secrets.token_hex(6)}"
        complete_file = JOBS / f"{job_id}.complete"
        feedback = STORE / 'feedback' / f'{job_id}.json'
        if is_directory:
            plan_file = STORE / 'sections' / doc_id / (topic['id'] + '.json')
        args = [f"--src={source}", f"--out={output}", f"--memory={memory}",
                f"--sections={STORE / 'sections' / doc_id}", f"--per={per}",
                f"--complete={complete_file}", f"--plan={plan_file}", f"--topic-id={topic['id']}", f"--feedback={feedback}",
                f"--batch={memory / (topic['id'] + '.batch.json')}"]
        job = make_job("generate", args, output, doc_id, job_id, complete_file, [feedback],
                       planId=plan_id, topic=index, topicId=topic['id'], pdfDirectory=is_directory,
                       title=topic['title'], name=row["name"], planTraceId=plan_trace_id, **retry, **auto)
        enqueue_job(job)
        accepted.append(job)
    dispatch_jobs()
    return [job_status(job) for job in accepted]


@app.post("/api/jobs/{job_id}/retry")
def retry_job(job_id: str) -> dict[str, Any]:
    """Reuse the direct successor on repeat submissions; never enqueue twice."""
    with job_lock:
        previous = jobs.get(job_id)
        if not previous:
            raise HTTPException(404, "没有这个任务。")
        if previous["state"] != "fail" or previous["taskType"] != "generate" or not previous.get("topicId"):
            raise HTTPException(409, "只能重试失败的主题出题任务。")
        successor = next((job for job in jobs.values() if job.get("retryOfJobId") == job_id), None)
        if successor:
            return {"ok": True, "job": job_status(successor)}
        per = previous.get('requestedPer', next(
            (int(arg[6:]) for arg in previous['args'] if re.fullmatch(r'--per=\d+', arg)), 20))
        accepted = queue_generation(previous["lock_doc"], [previous["topicId"]],
                                    expected_plan=previous["planId"], per=per, previous=previous)
        if not accepted:
            raise HTTPException(409, '请先作答上一批新题中的至少一道。')
        return {"ok": True, "job": accepted[0]}


@app.get("/api/jobs")
def list_jobs() -> list[dict[str, Any]]:
    with job_lock:
        return [job_status(job) for job in jobs.values()]


def review_report(job_id: str) -> tuple[dict[str, Any], Path, dict[str, Any]]:
    job = jobs.get(job_id)
    if not job or job["taskType"] != "generate" or not job.get("topicId"):
        raise HTTPException(404, "没有对应的出题任务。")
    if job["state"] not in {"done", "fail"}:
        raise HTTPException(409, "请等出题任务结束。")
    directory = STORE / "memory" / job["lock_doc"] / "reviews"
    filename = f"{job['topicId']}.json"
    direct = directory / job_id / filename
    paths = (direct,) if direct.is_file() else directory.glob(f"*/{filename}")
    for path in paths:
        report = question_source.read_object(path) or {}
        if report.get("jobId") == job_id and report.get("topicId") == job["topicId"]:
            return job, path, report
    return job, direct, {}


@app.get("/api/jobs/{job_id}/candidates")
def review_candidates(job_id: str) -> dict[str, Any]:
    with job_lock:
        job, _, report = review_report(job_id)
        doc_id = job["lock_doc"]
        doc = question_source.read_object(DOCS / f"{doc_id}.json") or {}
        _, index = question_source.topic_files(STORE / "memory" / doc_id, job["topicId"])
        candidates = []
        for entry in report.get("reviewed", []):
            question = entry["question"]
            candidate_id = entry.get("candidateId", entry["qid"])
            if entry["verdict"] == "pass" and "candidateId" not in entry:
                continue
            sources = question_source.sections_for(STORE / "sections" / doc_id, index, question.get("sectionIds", []), doc)
            candidates.append({"id": candidate_id, "qid": entry["qid"], "verdict": entry["verdict"],
                               "issue": entry.get("issue"), "question": question, "sources": sources})
        return {"candidates": candidates}


@app.get("/api/jobs/{job_id}/candidates/{candidate_id}/source/{section_id}")
def candidate_source(job_id: str, candidate_id: str, section_id: str) -> dict[str, Any]:
    with job_lock:
        job, _, report = review_report(job_id)
        entry = next((row for row in report.get("reviewed", [])
                      if row.get("candidateId", row["qid"]) == candidate_id), None)
        if entry is None:
            raise HTTPException(404, "没有这道候选题。")
        doc_id = job["lock_doc"]
        doc = question_source.read_object(DOCS / f"{doc_id}.json") or {}
        _, index = question_source.topic_files(STORE / "memory" / doc_id, job["topicId"])
        rows = question_source.sections_for(STORE / "sections" / doc_id, index,
                                            entry["question"].get("sectionIds", []), doc, only=section_id)
        return {"section": rows[0] if rows else None}


@app.post("/api/jobs/{job_id}/candidates/{candidate_id}/review")
def start_candidate_review(job_id: str, candidate_id: str, body: CandidateReviewInput) -> dict[str, Any]:
    draft = body.draft.fields() if body.draft is not None else None
    with job_lock:
        original, report_path, report = review_report(job_id)
        doc_id = original["lock_doc"]
        doc = require_idle_document(doc_id)
        if imported_plan(doc) != original.get("planId"):
            raise HTTPException(409, "原题的章节划分已经变更。")
        entry = next((entry for entry in report.get("reviewed", [])
                      if entry.get("candidateId", entry["qid"]) == candidate_id), None)
        if entry is None or entry["verdict"] == "pass":
            raise HTTPException(409, "候选题已入库或不存在。")
        if entry["verdict"] == "reject":
            question = entry["question"]
            previous = {"stem": question["stem"], "options": question["options"], "answer": question["answer"],
                        "explain": question.get("explain") or "", "noShuffle": bool(question.get("noShuffle"))}
            if draft is None or draft == previous:
                raise HTTPException(400, "请修改被拒绝的题目后再提交审核。")
        if not (os.environ.get("REVIEW_API_KEY") or config()["key"]):
            raise HTTPException(400, "请先配置审核模型。")
        review_id = f"job-{secrets.token_hex(6)}"
        bank = GEN_BANKS / f"{doc_id}.md"
        result = JOBS / f"{review_id}.review-result"
        request = JOBS / f"{review_id}.review-input"
        feedback = STORE / 'feedback' / f'{review_id}.json'
        complete = JOBS / f"{review_id}.complete"
        request.write_text(json.dumps({"bank": str(bank), "result": str(result), "report": str(report_path),
            "memory": str(STORE / "memory" / doc_id), "sections": str(STORE / "sections" / doc_id),
            "source": str(DOCS / (doc_id + ('.pdf' if doc.get('pdfDirectory') else '.md'))), "name": doc["name"], "topicId": original["topicId"],
            "candidateId": candidate_id, "draft": draft, "feedback": str(feedback)}), encoding="utf-8")
        args = [f"--candidate={request}", f"--complete={complete}"]
        job = make_job("review", args, result, doc_id, review_id, complete, [request, feedback], reviewFeedback=True,
                       title="单题重审", bankOutput=str(bank),
                       topicId=original["topicId"], planId=original.get("planId"), planTraceId=original.get("planTraceId"),
                       reviewOfTraceId=original.get("traceId"))
        enqueue_job(job)
        dispatch_jobs()
        return {"ok": True, "job": job_status(job)}


def job_elapsed(job: dict[str, Any]) -> int:
    return int((time.time() - job.get("runStarted", job["started"])) * 1000)


def job_status(job: dict[str, Any]) -> dict[str, Any]:
    result = {
        "id": job["id"],
        "state": job["state"],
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


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> dict[str, Any]:
    with job_lock:
        job = jobs.get(job_id)
        if not job:
            raise HTTPException(404, "没有这个任务")
        result = job_status(job)
        if job["taskType"] == "plan" and job["state"] == "done":
            plan = question_source.read_object(Path(job["output"])) or job.get("plan")
            if plan is not None:
                result["plan"] = plan
        return result


@app.get("/api/traces/{trace_id}")
def get_trace(trace_id: str) -> Response:
    if not re.fullmatch(r"[0-9a-f]{32}", trace_id):
        raise HTTPException(404, "没有这条 Trace")
    try:
        with job_lock:
            data = job_trace.path_for(JOBS, trace_id).read_bytes()
    except FileNotFoundError:
        raise HTTPException(404, "没有这条 Trace") from None
    # A running child may be appending its final line while the browser downloads.
    return Response(data[:data.rfind(b"\n") + 1], media_type="application/x-ndjson",
                    headers={"Content-Disposition": f'attachment; filename="trace-{trace_id}.jsonl"',
                             "Cache-Control": "no-store"})


@app.get("/api/answers/runs")
def list_answer_runs(archived: bool = False, before: int = MAX_SEQ, limit: int = answer_store.ANSWER_RUN_LIMIT) -> list[dict[str, Any]]:
    return answer_store.runs(ANSWERS, archived, max(0, min(before, MAX_SEQ)), max(1, min(limit, answer_store.ANSWER_RUN_LIMIT)))


@app.get("/api/answers/progress-events")
def answer_progress_events() -> Response:
    return Response(json.dumps(answer_store.progress_events(ANSWERS), ensure_ascii=False),
                    media_type="application/json", headers={"Cache-Control": "no-store"})


@app.get("/api/answers/runs/{bank_id}/{run_id}")
def answer_run_details(bank_id: str, run_id: str, before: int = MAX_SEQ, limit: int = 60) -> list[dict[str, Any]]:
    return answer_store.details(ANSWERS, bank_id, run_id, max(0, min(before, MAX_SEQ)), max(1, min(limit, 100)))


def recover_study_refills() -> bool:
    """Return whether a transient error needs a timed retry."""
    if not config()['key']:
        return False
    retry = False
    with job_lock:
        for bank_id, topic_id, seq in answer_store.pending_study_refills(ANSWERS):
            try:
                try:
                    queue_generation(bank_id, [topic_id], refill_seq=seq)
                except HTTPException as exc:
                    if exc.status_code == 409:
                        continue  # The active task wakes the scheduler when it finishes.
                    if exc.status_code not in (400, 404):
                        retry = True
                        continue
                answer_store.finish_study_refill(ANSWERS, bank_id, topic_id, seq)
            except (OSError, sqlite3.Error, ValueError) as exc:
                log.warning('Cannot schedule study refill (%s)', type(exc).__name__)
                retry = True
    return retry


def run_study_refill_recovery(stop: threading.Event) -> None:
    while not stop.is_set():
        study_refill_wakeup.clear()
        try:
            retry = recover_study_refills()
        except (OSError, sqlite3.Error, ValueError) as exc:
            log.warning('Cannot read pending topic refills (%s)', type(exc).__name__)
            retry = True
        if not stop.is_set():
            study_refill_wakeup.wait(STUDY_REFILL_RETRY_SEC if retry else None)


@app.post("/api/answers")
def save_answers(payload: AnswersInput) -> dict[str, Any]:
    if any(event.type == 'answer' and (event.right is None or event.choice is None) for event in payload.events):
        raise HTTPException(400, "答题记录格式无效。")
    if any(event.type != 'archive' and (not event.topic or not event.qid) for event in payload.events):
        raise HTTPException(400, "答题记录缺少主题或题号。")
    if any(event.type == 'archive' and not event.runId for event in payload.events):
        raise HTTPException(400, "归档记录缺少本局编号。")
    if not re.fullmatch(r"[A-Za-z0-9_-]+", payload.bankId):
        raise HTTPException(400, "题库编号无效。")
    if any(event.runId is not None and not re.fullmatch(r"run-[A-Za-z0-9_-]+", event.runId) for event in payload.events):
        raise HTTPException(400, "本局编号无效。")
    events = [event.model_dump(exclude_none=True) for event in payload.events]
    wants_refill = any(event['type'] == 'answer' and event['refill'] for event in events)
    with job_lock:
        if wants_refill:
            row = question_source.read_object(DOCS / f"{payload.bankId}.json")
            wants_refill = bool(row and imported_plan(row))
        written = answer_store.write(ANSWERS, payload.bankId, events, allow_refill=wants_refill)
    if written and wants_refill:
        study_refill_wakeup.set()
    return {'ok': True, 'written': written}


@app.get("/{path:path}")
def static_page(path: str = "") -> Response:
    target = (DIST / (path or "index.html")).resolve()
    if target.is_relative_to(DIST.resolve()) and target.is_file():
        return FileResponse(target, headers={"Cache-Control": "no-store"})
    if path in {"", "index.html"}:
        return HTMLResponse('<!doctype html><meta charset="utf-8"><title>CogniRogue</title><body style="font:16px/1.8 system-ui;padding:14vh 8vw;background:#12100e;color:#e8e2d6"><h1>还没构建</h1><p>先运行 <code>npm run build</code>，然后刷新页面。</p></body>')
    return PlainTextResponse(f"没有这个文件：/{path}", status_code=404)
