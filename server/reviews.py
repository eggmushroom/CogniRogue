"""Read review candidates and submit selected questions for re-review."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from . import question_source
from .document_store import generation_source, require_imported_plan, require_idle_document
from .job_lifecycle import job_status, reviewable
from .job_runner import new_job_id
from .model_config import require_model
from .question_draft import QuestionDraft
from .runtime import Runtime, RuntimeDep

router = APIRouter()


class CandidateReviewInput(BaseModel):
    draft: QuestionDraft | None = None


def review_report(ctx: Runtime, job_id: str) -> tuple[dict[str, Any], Path, dict[str, Any]]:
    job = ctx.runner.jobs.get(job_id)
    if not job or job["taskType"] != "generate" or not job.get("topicId"):
        raise HTTPException(404, "没有对应的出题任务。")
    if not reviewable(job):
        raise HTTPException(409, "请等出题任务结束。")
    directory = ctx.paths.store / "memory" / job["lock_doc"] / "reviews"
    filename = f"{job['topicId']}.json"
    direct = directory / job_id / filename
    paths = (direct,) if direct.is_file() else directory.glob(f"*/{filename}")
    for path in paths:
        report = question_source.read_object(path) or {}
        if report.get("jobId") == job_id and report.get("topicId") == job["topicId"]:
            return job, path, report
    return job, direct, {}


def candidate_key(entry: dict[str, Any]) -> str:
    # Re-review can change the question ID, not the original candidate ID.
    return entry.get("candidateId", entry["qid"])


def find_candidate(report: dict[str, Any], candidate_id: str) -> dict[str, Any] | None:
    return next((entry for entry in report.get("reviewed", []) if candidate_key(entry) == candidate_id), None)


@router.get("/api/jobs/{job_id}/candidates")
def review_candidates(ctx: RuntimeDep, job_id: str) -> dict[str, Any]:
    with ctx.runner.lock:
        job, _, report = review_report(ctx, job_id)
        sources = question_source.TopicSources(ctx.paths.store, job["lock_doc"], job["topicId"])
        candidates = []
        for entry in report.get("reviewed", []):
            if entry["verdict"] == "pass" and "candidateId" not in entry:
                continue
            question = entry["question"]
            candidates.append({"id": candidate_key(entry), "qid": entry["qid"], "verdict": entry["verdict"],
                               "issue": entry.get("issue"), "question": question,
                               "sources": sources.sections_for(question.get("sectionIds", []))})
        return {"candidates": candidates}


@router.get("/api/jobs/{job_id}/candidates/{candidate_id}/source/{section_id}")
def candidate_source(ctx: RuntimeDep, job_id: str, candidate_id: str, section_id: str) -> dict[str, Any]:
    with ctx.runner.lock:
        job, _, report = review_report(ctx, job_id)
        entry = find_candidate(report, candidate_id)
        if entry is None:
            raise HTTPException(404, "没有这道候选题。")
        sources = question_source.TopicSources(ctx.paths.store, job["lock_doc"], job["topicId"])
        rows = sources.sections_for(entry["question"].get("sectionIds", []), only=section_id)
        return {"section": rows[0] if rows else None}


@router.post("/api/jobs/{job_id}/candidates/{candidate_id}/review")
def start_candidate_review(ctx: RuntimeDep, job_id: str, candidate_id: str, body: CandidateReviewInput) -> dict[str, Any]:
    draft = body.draft.fields() if body.draft is not None else None
    with ctx.runner.lock:
        original, report_path, report = review_report(ctx, job_id)
        doc_id = original["lock_doc"]
        doc = require_idle_document(ctx, doc_id)
        _, plan = require_imported_plan(ctx.paths, doc, original.get("planId", ""), stale=True)
        if not any(topic["id"] == original["topicId"] for topic in plan["topics"]):
            raise HTTPException(409, "原题的章节划分已经变更。")
        entry = find_candidate(report, candidate_id)
        if entry is None or entry["verdict"] == "pass":
            raise HTTPException(409, "候选题已入库或不存在。")
        if entry["verdict"] == "reject":
            if draft is None or draft == QuestionDraft.saved_fields(entry["question"]):
                raise HTTPException(400, "请修改被拒绝的题目后再提交审核。")
        require_model(ctx.paths)
        review_id = new_job_id()
        bank = ctx.paths.banks / f"{doc_id}.md"
        result = ctx.runner.directory / f"{review_id}.review-result"
        request = ctx.runner.directory / f"{review_id}.review-input"
        feedback = ctx.paths.store / 'feedback' / f'{review_id}.json'
        request.write_text(json.dumps({"bank": str(bank), "result": str(result), "report": str(report_path),
            "memory": str(ctx.paths.store / "memory" / doc_id), "sections": str(ctx.paths.store / "sections" / doc_id),
            "source": str(generation_source(ctx.paths, doc_id, doc)), "name": doc["name"], "topicId": original["topicId"],
            "candidateId": candidate_id, "draft": draft, "feedback": str(feedback)}), encoding="utf-8")
        job = ctx.runner.enqueue("review", doc_id, review_id, result, [f"--candidate={request}"], [request, feedback],
                          reviewFeedback=True, title="单题重审", bankOutput=str(bank), topicId=original["topicId"],
                          planId=original.get("planId"), planTraceId=original.get("planTraceId"),
                          reviewOfTraceId=original.get("traceId"))
        ctx.runner.dispatch()
        return {"ok": True, "job": job_status(job)}
