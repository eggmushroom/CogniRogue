"""Read-only views of background jobs and their traces."""
from __future__ import annotations

import re
from functools import cache, partial
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from . import job_trace
from .document_store import current_import, load_plan
from .job_lifecycle import job_status
from .runtime import RuntimeDep

router = APIRouter()


@router.get("/api/jobs")
def list_jobs(ctx: RuntimeDep) -> list[dict[str, Any]]:
    with ctx.runner.lock:
        by_doc: dict[str, list[dict[str, Any]]] = {}
        plan_for = cache(partial(current_import, ctx.paths))
        for job in ctx.runner.jobs.values():
            by_doc.setdefault(job['lock_doc'], []).append(job)
        return [job_status(job, by_doc[job['lock_doc']], plan_for=plan_for)
                for job in ctx.runner.jobs.values()]


@router.get("/api/jobs/{job_id}")
def get_job(ctx: RuntimeDep, job_id: str) -> dict[str, Any]:
    with ctx.runner.lock:
        job = ctx.runner.jobs.get(job_id)
        if not job:
            raise HTTPException(404, "没有这个任务")
        peers = ctx.runner.for_document(job['lock_doc'])
        result = job_status(job, peers, plan_for=partial(current_import, ctx.paths))
        if job["taskType"] == "plan" and job["state"] == "done":
            result["plan"] = load_plan(Path(job.get("output") or ctx.paths.plans / f"{job_id}.json"), legacy=job.get("plan"))
        return result


@router.get("/api/traces/{trace_id}")
def get_trace(ctx: RuntimeDep, trace_id: str) -> Response:
    if not re.fullmatch(r"[0-9a-f]{32}", trace_id):
        raise HTTPException(404, "没有这条 Trace")
    try:
        with ctx.runner.lock:
            data = job_trace.path_for(ctx.runner.directory, trace_id).read_bytes()
    except FileNotFoundError:
        raise HTTPException(404, "没有这条 Trace") from None
    # A running child may be appending its final line while the browser downloads.
    return Response(data[:data.rfind(b"\n") + 1], media_type="application/x-ndjson",
                    headers={"Content-Disposition": f'attachment; filename="trace-{trace_id}.jsonl"',
                             "Cache-Control": "no-store"})
