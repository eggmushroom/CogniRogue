"""Answer events, progress and run history."""
from __future__ import annotations

import json
import re
from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field, StrictBool, StrictInt, model_validator

from . import answer_store
from .document_store import current_import
from .runtime import RuntimeDep

router = APIRouter()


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


@router.get("/api/answers/runs")
def list_answer_runs(ctx: RuntimeDep, archived: bool = False, before: int = answer_store.MAX_SEQ, limit: int = answer_store.ANSWER_RUN_LIMIT) -> list[dict[str, Any]]:
    return answer_store.runs(ctx.paths.answers, archived, max(0, min(before, answer_store.MAX_SEQ)), max(1, min(limit, answer_store.ANSWER_RUN_LIMIT)))


@router.post("/api/answers/runs")
def match_answer_runs(ctx: RuntimeDep, pending: list[tuple[str, str]]) -> list[dict[str, Any]]:
    """Return only acknowledgements for IDs still queued by this browser."""
    return answer_store.runs(ctx.paths.answers, False, answer_store.MAX_SEQ, answer_store.ANSWER_RUN_LIMIT, pending)


@router.get("/api/answers/progress-events")
def answer_progress_events(ctx: RuntimeDep) -> Response:
    return Response(json.dumps(answer_store.progress_events(ctx.paths.answers), ensure_ascii=False),
                    media_type="application/json", headers={"Cache-Control": "no-store"})


@router.get("/api/answers/runs/{bank_id}/{run_id}")
def answer_run_details(ctx: RuntimeDep, bank_id: str, run_id: str, before: int = answer_store.MAX_SEQ, limit: int = 60) -> list[dict[str, Any]]:
    return answer_store.details(ctx.paths.answers, bank_id, run_id, max(0, min(before, answer_store.MAX_SEQ)), max(1, min(limit, 100)))


@router.post("/api/answers")
def save_answers(ctx: RuntimeDep, payload: AnswersInput) -> dict[str, Any]:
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
    with ctx.runner.lock:
        if wants_refill:
            # Recording an answer must not depend on a readable plan. The queue validates it on dispatch.
            wants_refill = bool(current_import(ctx.paths, payload.bankId))
        written = answer_store.write(ctx.paths.answers, payload.bankId, events, allow_refill=wants_refill)
    if written and wants_refill:
        ctx.runner.wakeup.set()
    return {'ok': True, 'written': written}
