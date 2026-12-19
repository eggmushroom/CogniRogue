"""Validate learning units and queue planning, generation and retry jobs."""
from __future__ import annotations

import re
import secrets
from functools import partial
from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StrictInt, StrictStr, ValidationInfo, field_validator

from .document_store import current_import, require_idle_document
from .generation_queue import queue_generation
from .job_lifecycle import job_status, retry_candidate
from .job_runner import new_job_id
from .model_config import require_model
from .runtime import RuntimeDep

router = APIRouter()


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


@router.post("/api/plan")
def start_plan(ctx: RuntimeDep, body: PlanInput) -> dict[str, Any]:
    doc_id = body.docId
    with ctx.runner.lock:
        saved = require_idle_document(ctx, doc_id)
        if saved.get('pdfDirectory'):
            raise HTTPException(409, 'PDF 使用已保存的原始目录，不重新划分。')
        source = ctx.paths.docs / f"{doc_id}.md"
        if not source.exists():
            raise HTTPException(404, "没有这份文档，可能已经清理掉了。")
        mode = body.mode
        if mode == "agentic":
            require_model(ctx.paths)
        size = max(500, min(20000, body.size))
        plan_id = f"{doc_id}-{secrets.token_hex(6)}"
        output = ctx.paths.plans / f"{plan_id}.json"
        args = [f"--src={source}", f"--mode={mode}", f"--size={size}",
                f"--window={body.agenticWindow}", f"--overlap={body.agenticOverlapChars}",
                f"--name={saved['name']}", f"--document={ctx.paths.docs / (doc_id + '.json')}"]
        if not body.summaries:
            args.append("--no-summaries")
        job = ctx.runner.enqueue("plan", doc_id, new_job_id(), output, args, planId=plan_id, name=saved["name"], title="目录解析")
        ctx.runner.dispatch()
    return {"ok": True, "job": job["id"], "planId": plan_id}


@router.post("/api/generate")
def start_generate(ctx: RuntimeDep, body: GenerateInput) -> dict[str, Any]:
    with ctx.runner.lock:
        accepted = queue_generation(ctx, body.docId, body.topics, expected_plan=body.plan, per=body.per)
        return {"ok": True, "jobs": [job_status(job) for job in accepted]}


@router.post("/api/jobs/{job_id}/retry")
def retry_job(ctx: RuntimeDep, job_id: str) -> dict[str, Any]:
    """Reuse the direct successor on repeat submissions; never enqueue twice."""
    with ctx.runner.lock:
        previous = ctx.runner.jobs.get(job_id)
        if not previous:
            raise HTTPException(404, "没有这个任务。")
        peers = ctx.runner.for_document(previous["lock_doc"])
        successor = next((job for job in peers if job.get("retryOfJobId") == job_id), None)
        if successor:
            return {"ok": True, "job": job_status(successor, peers, plan_for=partial(current_import, ctx.paths))}
        if not retry_candidate(previous) or not previous.get('planId'):
            raise HTTPException(409, "只能重试失败的主题出题任务。")
        # An explicit null in older jobs means the default, not the worker's batch size.
        per = previous["requestedPer"] if "requestedPer" in previous else next(
            (int(arg[6:]) for arg in previous["args"] if re.fullmatch(r"--per=\d+", arg)), None)
        accepted = queue_generation(ctx, previous["lock_doc"], [previous["topicId"]],
                                    expected_plan=previous["planId"], per=per, previous=previous)
        if not accepted:
            raise HTTPException(409, '请先作答上一批新题中的至少一道。')
        return {"ok": True, "job": job_status(accepted[0])}
