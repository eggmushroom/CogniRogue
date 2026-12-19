"""Question banks, question sources and edits."""
from __future__ import annotations

import json
import re
import subprocess
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import PlainTextResponse, Response
from pydantic import BaseModel, StrictBool

from . import answer_store, question_source
from .bank_catalog import bank_row, banks
from .document_store import require_idle_document
from .question_draft import QuestionDraft
from .study_rules import is_document_topic
from .topic_state import bank_uses
from .runtime import Paths, RuntimeDep
from .workers import recover_bank_transaction, run_pool_action

router = APIRouter()


def valid_question(topic_id: str, qid: str) -> bool:
    return is_document_topic(topic_id) and 0 < len(qid) <= 128


class BankIdInput(BaseModel):
    id: str


class QuestionChange(BaseModel):
    draft: QuestionDraft | None = None
    disabled: StrictBool | None = None


@router.get("/api/banks")
def list_banks(ctx: RuntimeDep) -> list[dict[str, Any]]:
    with ctx.runner.lock:
        rows = [bank_row(bank) for bank in banks(ctx.paths)]
    rows.sort(key=lambda row: (row["kind"] != "pack", row["id"]))
    return rows


@router.get("/api/banks/{bank_id}")
def get_bank(ctx: RuntimeDep, bank_id: str, study: bool = False) -> Response:
    with ctx.runner.lock:
        bank = next((bank for bank in banks(ctx.paths) if bank["id"] == bank_id), None)
        if not bank:
            raise HTTPException(404, f"没有这份题库：{bank_id}")
        text = bank['file'].read_text(encoding='utf-8')
        if study:
            try:
                agent_questions = bank_uses(ctx.paths.store / 'memory' / bank_id)
            except (OSError, ValueError) as exc:
                raise HTTPException(503, '暂时无法读取学习进度。') from exc
    if study:
        return Response(json.dumps({'text': text, 'agentQuestions': agent_questions}, ensure_ascii=False),
                        media_type='application/json', headers={'Cache-Control': 'no-store'})
    return PlainTextResponse(text, media_type="text/markdown")


@router.get("/api/banks/{bank_id}/topics/{topic_id}/questions/{qid}/source")
def get_question_source(ctx: RuntimeDep, bank_id: str, topic_id: str, qid: str, section: str | None = None) -> dict[str, Any]:
    with ctx.runner.lock:
        return read_question_source(ctx.paths, bank_id, topic_id, qid, section)


def read_question_source(paths: Paths, bank_id: str, topic_id: str, qid: str, section: str | None) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", bank_id):
        raise HTTPException(400, "题库编号无效。")
    empty = {"source": None} if section is None else {"section": None}
    if not valid_question(topic_id, qid):
        return empty
    sources = question_source.TopicSources(paths.store, bank_id, topic_id)
    doc = sources.document
    if doc.get("docId") != bank_id or doc.get("kind") not in ("md", "pdf"):
        return empty
    name = doc.get("name")
    if not isinstance(name, str) or not (name := re.split(r"[/\\]", name)[-1].strip()):
        return empty
    saved = sources.saved_question(qid)
    ids = saved.get("sectionIds")
    if not isinstance(ids, list) or not ids:
        return empty
    if section is not None and (not re.fullmatch(r"sec_[a-f0-9]{16}", section) or section not in ids):
        return empty
    try:
        text = (paths.banks / f"{bank_id}.md").read_text(encoding="utf-8")
    except FileNotFoundError:
        return empty

    # The catalog can outlive a deleted/regenerated pack. Confirm the current question
    # with the same DSL parser used by the game, not a second interpretation of Markdown.
    try:
        current = run_pool_action({
            "action": "find-question", "text": text, "topic": topic_id, "qid": qid,
        }, timeout=5)["question"]
    except (OSError, subprocess.SubprocessError, ValueError, KeyError) as exc:
        raise HTTPException(503, "暂时无法核对题目出处。") from exc
    if not current or any(current.get(key) != saved.get(key) for key in ("stem", "options", "answer")):
        return empty
    sections = sources.sections_for(ids, only=section)
    if section is not None:
        return {"section": sections[0]} if sections else empty
    return {"source": {"documentName": name, "sections": sections}} if sections else empty


@router.post("/api/banks/{bank_id}/topics/{topic_id}/questions/{qid}")
def edit_question(ctx: RuntimeDep, bank_id: str, topic_id: str, qid: str, body: QuestionChange) -> dict[str, Any]:
    if not valid_question(topic_id, qid):
        raise HTTPException(404, "没有这道题。")
    if (body.draft is None) == (body.disabled is None):
        raise HTTPException(400, "请选择编辑题目或变更停用状态。")
    draft = body.draft.fields() if body.draft is not None else None
    with ctx.runner.lock:
        require_idle_document(ctx, bank_id)
        bank = ctx.paths.banks / f"{bank_id}.md"
        if not bank.is_file():
            raise HTTPException(404, "没有这份题库。")
        try:
            recover_bank_transaction(ctx.paths, bank)
            edit = run_pool_action({
                "action": "edit-question", "text": bank.read_text(encoding="utf-8"), "topic": topic_id, "qid": qid,
                "draft": draft, "disabled": body.disabled, "output": str(bank), "memory": str(ctx.paths.store / "memory" / bank_id),
            }, timeout=15)
        except (OSError, subprocess.SubprocessError, ValueError, RuntimeError) as exc:
            raise HTTPException(503, "暂时无法保存题目，请刷新题库后重试。") from exc
        if "error" in edit:
            raise HTTPException(400, edit["error"])
    return {"ok": True, **edit}


@router.post("/api/banks/delete")
def delete_bank(ctx: RuntimeDep, body: BankIdInput) -> dict[str, Any]:
    bank_id = body.id
    if bank_id == "words":
        raise HTTPException(400, "英语内置题库不能删除。")
    if not re.fullmatch(r"[A-Za-z0-9_-]+", bank_id):
        raise HTTPException(400, "题库编号无效。")
    target = ctx.paths.banks / f"{bank_id}.md"
    with ctx.runner.lock:
        if not target.is_file():
            raise HTTPException(404, "题库不存在或已删除。")
        if ctx.runner.busy(bank_id):
            raise HTTPException(409, "这份文档还有任务在处理。")
        target.unlink(missing_ok=True)
        answer_store.discard_study_refills(ctx.paths.answers, bank_id)
    return {"ok": True, "id": bank_id}
