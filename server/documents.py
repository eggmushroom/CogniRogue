"""Document records, imported plans, reset and deletion."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .document_store import document, imported_plan, read_manifest, read_plan, require_idle_document
from .document_transactions import DocumentTransactions, write_json_atomically
from .job_lifecycle import job_active, job_status
from .job_runner import DocumentInUse, JobStopTimeout
from .runtime import Paths, Runtime, RuntimeDep

router = APIRouter()


class ImportTopicsInput(BaseModel):
    plan: str


@router.get("/api/docs")
def list_documents(ctx: RuntimeDep) -> list[dict[str, Any]]:
    with ctx.runner.lock:
        rows = [read_manifest(path) for path in ctx.paths.docs.glob("*.json")]
    return sorted(({**row, "importedPlanId": imported_plan(row)} for row in rows),
                  key=lambda row: row["createdAt"], reverse=True)


@router.get("/api/docs/{doc_id}")
def get_document(ctx: RuntimeDep, doc_id: str) -> dict[str, Any]:
    with ctx.runner.lock:
        row = document(ctx.paths, doc_id)
        running = next((job_status(job) for job in ctx.runner.for_document(doc_id)
                        if job["taskType"] == "plan"
                        and job_active(job)), None)
        plan = read_plan(ctx.paths, row, row["planId"])[1] if row.get("planId") else None
    return {**row, "importedPlanId": imported_plan(row), "plan": plan, "job": running}


@router.post("/api/docs/{doc_id}/topics")
def import_topics(ctx: RuntimeDep, doc_id: str, body: ImportTopicsInput) -> dict[str, Any]:
    with ctx.runner.lock:
        row = require_idle_document(ctx, doc_id, "请等待文档任务完成。")
        read_plan(ctx.paths, row, body.plan)
        row["importedPlanId"] = body.plan
        write_json_atomically(ctx.paths.docs / f"{doc_id}.json", row)
    return {"ok": True}


def document_artifacts(paths: Paths, doc_id: str, job_files: list[Path], *, delete_source: bool) -> list[Path]:
    bank = paths.banks / f"{doc_id}.md"
    files = [bank, bank.with_suffix(".md.checkpoint.json"), paths.banks / ".gen-transaction" / bank.name,
             paths.store / "memory" / doc_id, paths.store / "sections" / doc_id,
             paths.docs / f"{doc_id}.tmp", paths.docs / f"{doc_id}.json.transaction-tmp"]
    files.extend(paths.banks.glob(f"{doc_id}.md.*.tmp"))
    files.extend(path for path in paths.plans.glob(f"{doc_id}-*.json")
                 if delete_source or path.name != f"{doc_id}-directory.json")
    files.extend(paths.plans.glob(f"{doc_id}-*.json.*.tmp"))
    files.extend((paths.plans / ".gen-transaction").glob(f"{doc_id}-*.json"))
    files.extend(job_files)
    if delete_source:
        files.extend(paths.docs / f"{doc_id}{suffix}" for suffix in (".md", ".pdf", ".upload.md", ".upload.pdf"))
    files.append(paths.docs / f"{doc_id}.json")

    return list(dict.fromkeys(path for path in files if path.exists()))


def change_document(ctx: Runtime, doc_id: str, *, delete_source: bool) -> dict[str, Any]:
    with ctx.runner.lock:
        document(ctx.paths, doc_id)  # Validate before cancelling any worker.
    try:
        with ctx.runner.remove_document_jobs(doc_id) as job_files:
            saved = document(ctx.paths, doc_id)
            paths = document_artifacts(ctx.paths, doc_id, job_files, delete_source=delete_source)
            if not delete_source and not saved.get("pdfDirectory"):
                saved.update(planId="", importedPlanId="")
            DocumentTransactions(ctx.paths.store, ctx.paths.answers).commit(ctx.paths.docs / f"{doc_id}.json", paths, None if delete_source else saved)
    except DocumentInUse:
        raise HTTPException(409, "这份文档正在重置或删除。") from None
    except JobStopTimeout:
        raise HTTPException(503, "文档任务停止超时，请稍后重试。") from None
    return {"ok": True, "docId": doc_id}


@router.post("/api/docs/{doc_id}/reset")
def reset_document(ctx: RuntimeDep, doc_id: str) -> dict[str, Any]:
    return change_document(ctx, doc_id, delete_source=False)


@router.delete("/api/docs/{doc_id}")
def delete_document(ctx: RuntimeDep, doc_id: str) -> dict[str, Any]:
    return change_document(ctx, doc_id, delete_source=True)
