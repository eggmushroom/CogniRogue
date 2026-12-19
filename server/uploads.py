"""HTTP entry points for document uploads and staged PDF imports."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from fastapi import APIRouter, HTTPException, Header, Request
from starlette.concurrency import run_in_threadpool

from tools.pdf_toc import DirectoryError, PdfTocError
from .document_transactions import new_document_id, write_json_atomically
from .pdf_import import PdfAdjustments, PdfConfirmation, PdfTooLarge, PreviewExpired
from .runtime import DESKTOP, ROOT, RuntimeDep

router = APIRouter()


@router.post("/api/docs/parse-toc")
async def parse_document_toc(ctx: RuntimeDep, request: Request) -> dict[str, Any]:
    name = unquote(request.headers.get("x-doc-name", "document.pdf"))
    try:
        return await ctx.previews.preview(name, request.stream())
    except PdfTooLarge as exc:
        raise HTTPException(413, str(exc)) from exc
    except DirectoryError as exc:
        raise HTTPException(422, f'{exc}未导入该文件。') from exc
    except PdfTocError as exc:
        raise HTTPException(400, str(exc)) from exc


@contextmanager
def pdf_edit_errors():
    try:
        yield
    except PreviewExpired as exc:
        raise HTTPException(409, '目录预览已失效，请重新选择 PDF。') from exc
    except DirectoryError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post('/api/docs/adjust-pdf')
def adjust_pdf(ctx: RuntimeDep, body: PdfAdjustments) -> dict:
    with pdf_edit_errors():
        return ctx.previews.adjust(body)


@router.post('/api/docs/confirm-pdf')
def confirm_pdf(ctx: RuntimeDep, body: PdfConfirmation) -> dict:
    with pdf_edit_errors():
        return ctx.previews.confirm(body, ctx.paths.docs, ctx.paths.plans)


@router.post("/api/docs")
async def upload_doc(ctx: RuntimeDep, request: Request, x_doc_name: str = Header(default="doc.md")) -> dict[str, Any]:
    name = unquote(x_doc_name)
    kind = "pdf" if Path(name).suffix.lower() == ".pdf" else "md"
    if kind == "pdf" and request.headers.get('x-pdf-import') != 'text':
        raise HTTPException(400, '请先预览并确认 PDF 目录；全文转 Markdown 需显式选择。')
    raw = await request.body()
    if len(raw) > 32 * 1024 * 1024:
        raise HTTPException(413, "请求体太大（上限 32 MB）")
    doc_id = new_document_id(name)
    ctx.paths.docs.mkdir(parents=True, exist_ok=True)
    md = ctx.paths.docs / f"{doc_id}.md"
    extraction = None
    pdf = ctx.paths.docs / f"{doc_id}.pdf"
    if kind == "pdf":
        incoming = ctx.paths.docs / f"{doc_id}.upload.pdf"
        draft = ctx.paths.docs / f"{doc_id}.upload.md"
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
    write_json_atomically(ctx.paths.docs / f"{doc_id}.json", row)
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
