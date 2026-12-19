"""Select and enqueue topics for manual generation, retries and automatic refills."""
from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import HTTPException

from . import answer_store
from .document_store import document, generation_source, require_imported_plan
from .job_lifecycle import generation_blocker
from .job_runner import new_job_id
from .model_config import require_model
from .topic_state import published_batch
from .runtime import Paths, Runtime


def refill_batch_answered(paths: Paths, doc_id: str, topic_id: str, through: int = answer_store.MAX_SEQ) -> bool:
    batch = published_batch(paths.store / 'memory' / doc_id, topic_id)
    if batch is None:
        return True  # No batch has been published by this version yet.
    return answer_store.answered_generation_batch(paths.answers, doc_id, topic_id, batch['qids'], batch['after'], through)


def generation_topics(topics: list[dict[str, Any]], requested: list[str | int], document_jobs: list[dict[str, Any]],
                      *, previous: dict[str, Any] | None, refill_seq: int | None) -> list[tuple[int, dict[str, Any]]]:
    # Older clients submit zero-based indices. Internally all requests use chapter IDs.
    selected_ids = {topics[value]["id"] if isinstance(value, int) and 0 <= value < len(topics) else value
                    for value in requested}
    selection = [(i, topic) for i, topic in enumerate(topics) if topic["id"] in selected_ids]
    if len(selection) != len(selected_ids):
        if refill_seq is not None:
            return []
        if previous:
            raise HTTPException(409, "原主题已变更，请从文档重新选择主题。")
        raise HTTPException(400, "所选主题不在当前划分计划中。")
    if refill_seq is not None and any(job.get('topicId') in selected_ids and job.get('refillSeq', -1) >= refill_seq
                                     for job in document_jobs):
        return []
    blocker = generation_blocker(document_jobs, selected_ids, previous)
    if blocker:
        raise HTTPException(409, blocker)
    return selection


def queue_generation(ctx: Runtime, doc_id: str, requested: list[str | int], *, expected_plan: str | None = None,
                     per: int | None = None, previous: dict[str, Any] | None = None,
                     refill_seq: int | None = None) -> list[dict[str, Any]]:
    """Enqueue a topic batch and return the jobs. The caller holds the runner lock."""
    if ctx.runner.is_mutating(doc_id):
        raise HTTPException(409, "这份文档正在重置或删除。")
    row = document(ctx.paths, doc_id)
    plan_file, plan = require_imported_plan(ctx.paths, row, expected_plan, stale=previous is not None)
    plan_id, topics = plan_file.stem, plan["topics"]
    document_jobs = ctx.runner.for_document(doc_id)
    selection = generation_topics(topics, requested, document_jobs, previous=previous, refill_seq=refill_seq)
    if not selection:
        return []
    if refill_seq is None:
        require_model(ctx.paths)
    is_directory = row.get('pdfDirectory', False)
    source = generation_source(ctx.paths, doc_id, row)
    if not source.is_file():
        raise HTTPException(404, "没有这份文档，可能已经清理掉了。")
    try:
        through = refill_seq if refill_seq is not None else answer_store.MAX_SEQ
        selection = [(i, topic) for i, topic in selection if refill_batch_answered(ctx.paths, doc_id, topic['id'], through)]
    except (OSError, sqlite3.Error, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(503, '暂时无法读取补题状态，请稍后再试。') from exc
    if not selection:
        return []

    output = ctx.paths.banks / f"{doc_id}.md"
    memory = ctx.paths.store / "memory" / doc_id
    per = max(1, min(40, per if per is not None else 20))
    plan_trace_id = next((job.get("traceId") for job in document_jobs
                          if job["taskType"] == "plan" and job.get("planId") == plan_id and job.get("traceId")),
                         previous.get("planTraceId") if previous else None)
    origin = {}
    if previous:
        origin.update(retryOfJobId=previous["id"], retryOfTraceId=previous.get("traceId"))
    trigger_seq = refill_seq if refill_seq is not None else (previous or {}).get("refillSeq")
    if trigger_seq is not None:
        origin.update(trigger="study-refill", refillSeq=trigger_seq)
    elif previous and previous.get("trigger"):
        origin["trigger"] = "study-refill"
    accepted = []
    for index, topic in selection:
        job_id = new_job_id()
        feedback = ctx.paths.store / 'feedback' / f'{job_id}.json'
        topic_id = topic['id']
        topic_plan = ctx.paths.store / 'sections' / doc_id / f'{topic_id}.json' if is_directory else plan_file
        args = [f"--src={source}", f"--per={per}", f"--plan={topic_plan}", f"--topic-id={topic_id}",
                f"--feedback={feedback}", f"--batch={memory / (topic_id + '.batch.json')}"]
        job = ctx.runner.enqueue("generate", doc_id, job_id, output, args, [feedback],
                                 planId=plan_id, topic=index, topicId=topic_id, pdfDirectory=is_directory,
                                 title=topic['title'], name=row["name"], planTraceId=plan_trace_id, **origin)
        accepted.append(job)
    ctx.runner.dispatch()
    return accepted
