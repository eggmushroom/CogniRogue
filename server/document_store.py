"""Read document manifests, validate plans and resolve the source used by workers."""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from fastapi import HTTPException

from .runtime import Paths, Runtime
from .study_rules import is_document_topic


def document(paths: Paths, doc_id: str) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", doc_id):
        raise HTTPException(400, "文档编号无效。")
    path = paths.docs / f"{doc_id}.json"
    if not path.is_file():
        raise HTTPException(404, "文档不存在。")
    return read_manifest(path)


def read_manifest(path: Path) -> dict[str, Any]:
    try:
        row = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(row, dict):
            raise ValueError("Invalid document manifest")
    except (OSError, ValueError):
        raise HTTPException(503, "暂时无法读取文档信息。") from None
    return row


def imported_plan(row: dict[str, Any]) -> str:
    # Only old manifests without an import field implicitly accepted their current plan.
    current = row.get("planId") or ""
    return current if isinstance(current, str) and row.get("importedPlanId", current) == current else ""


def current_import(paths: Paths, doc_id: str) -> str:
    """Optional capability only. Reads and submissions still report document errors."""
    try:
        return imported_plan(document(paths, doc_id))
    except HTTPException:
        return ''


def load_plan(path: Path, *, legacy: dict[str, Any] | None = None) -> dict[str, Any]:
    """The same version and topic identity contract applies to previews and workers."""
    try:
        try:
            plan = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            plan = legacy
        if not isinstance(plan, dict) or plan.get("v") not in (2, 3):
            raise ValueError("Invalid plan version")
        topics = plan.get("topics")
        if not isinstance(topics, list) or not topics:
            raise ValueError("Missing topics")
        seen = set()
        for topic in topics:
            if (not isinstance(topic, dict) or not is_document_topic(topic.get("id"))
                    or topic["id"] in seen
                    or not isinstance(topic.get("title"), str) or not topic["title"].strip()):
                raise ValueError("Invalid topic")
            seen.add(topic["id"])
        return plan
    except ValueError:
        raise HTTPException(400, "划分计划无效，请重新划分文档。") from None
    except OSError:
        raise HTTPException(503, "暂时无法读取划分计划，请稍后重试。") from None


def read_plan(paths: Paths, row: dict[str, Any], plan_id: str) -> tuple[Path, dict[str, Any]]:
    if not isinstance(plan_id, str) or plan_id != row.get("planId") or not re.fullmatch(r"[A-Za-z0-9_-]+", plan_id):
        raise HTTPException(400, "请打开文档使用当前的主题划分。")
    path = paths.plans / f"{plan_id}.json"
    return path, load_plan(path)


def require_imported_plan(paths: Paths, row: dict[str, Any], expected: str | None, *, stale: bool = False) -> tuple[Path, dict[str, Any]]:
    current = imported_plan(row)
    if not current or (expected is not None and current != expected):
        raise HTTPException(409 if stale else 400, "请从文档重新选择已导入的主题。")
    return read_plan(paths, row, current)


def generation_source(paths: Paths, doc_id: str, doc: dict[str, Any]) -> Path:
    return paths.docs / (doc_id + (".pdf" if doc.get("pdfDirectory") else ".md"))


def require_idle_document(ctx: Runtime, doc_id: str, message: str = "这份文档还有任务在处理。") -> dict[str, Any]:
    # Caller holds ctx.runner.lock, so this check is atomic with job submission.
    row = document(ctx.paths, doc_id)
    if ctx.runner.busy(doc_id):
        raise HTTPException(409, message)
    return row
