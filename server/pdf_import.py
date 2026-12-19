"""Keep a PDF and its server-built directory together until one valid confirmation."""
from __future__ import annotations

import hashlib
import secrets
import shutil
import threading
from collections.abc import AsyncIterable
from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic

from pydantic import BaseModel, Field, StrictInt, StrictStr
from starlette.concurrency import run_in_threadpool

from . import pdf_document, pdf_plan
from .document_transactions import new_document_id, write_json_atomically

MAX_PDF_MB = 160
MAX_PREVIEWS = 12
PREVIEW_TTL = 900


class PdfTooLarge(Exception):
    pass


class PreviewExpired(Exception):
    pass


class PdfPageAnchor(BaseModel):
    printed: StrictInt = Field(ge=1)
    pdf: StrictInt = Field(ge=1)


class PdfAdjustments(BaseModel):
    previewId: str
    offsets: dict[str, StrictInt] = Field(default_factory=dict)
    overrides: dict[str, StrictInt] = Field(default_factory=dict)


class PdfConfirmation(PdfAdjustments):
    pages: dict[str, StrictInt] = Field(default_factory=dict)
    pageAnchor: PdfPageAnchor | None = None
    level: StrictInt = 1
    selectedIds: list[StrictStr] | None = None


def _read_directory(path: Path, name: str, digest: str) -> tuple[dict, dict]:
    toc = pdf_document.preview(path, name, digest)
    plan = pdf_plan.make_plan(toc, name)
    return plan, {**toc, 'topics': plan['topics'], 'maxLevel': plan['maxLevel'],
                  'offsetGroups': pdf_plan.offset_groups(plan['pdf']), **pdf_plan.level_views(plan)}


@dataclass
class _Preview:
    folder: TemporaryDirectory
    plan: dict
    expires: float
    timer: threading.Timer

    def close(self) -> None:
        self.timer.cancel()
        self.folder.cleanup()


class PdfPreviews:
    def __init__(self) -> None:
        self._items: dict[str, _Preview] = {}
        self._lock = threading.Lock()

    def _discard(self, token: str) -> None:
        with self._lock:
            item = self._items.pop(token, None)
        if item:
            item.close()

    def clear(self) -> None:
        with self._lock:
            items, self._items = self._items, {}
        for item in items.values():
            item.close()

    async def preview(self, name: str, chunks: AsyncIterable[bytes]) -> dict:
        folder = TemporaryDirectory(prefix='cogni-toc-')
        try:
            path = Path(folder.name) / 'source.pdf'
            digest = hashlib.sha256()
            with path.open('wb') as target:
                async for chunk in chunks:
                    if target.tell() + len(chunk) > MAX_PDF_MB * 1024 * 1024:
                        raise PdfTooLarge(f'PDF 目录预览上限为 {MAX_PDF_MB} MB')
                    target.write(chunk)
                    digest.update(chunk)
            plan, result = await run_in_threadpool(_read_directory, path, name, digest.hexdigest())
            token = secrets.token_hex(24)
            timer = threading.Timer(PREVIEW_TTL, self._discard, args=(token,))
            timer.daemon = True
            with self._lock:
                timer.start()
                old = self._items.pop(next(iter(self._items))) if len(self._items) >= MAX_PREVIEWS else None
                self._items[token] = _Preview(folder, plan, monotonic() + PREVIEW_TTL, timer)
        except BaseException:
            folder.cleanup()
            raise
        if old:
            old.close()
        return {**result, 'previewId': token}

    def _lookup(self, token: str, *, consume: bool = False) -> _Preview:
        with self._lock:
            item = self._items.get(token)
            if item is None:
                raise PreviewExpired
            expired = item.expires <= monotonic()
            if expired or consume:
                del self._items[token]
        if expired:
            item.close()
            raise PreviewExpired
        if consume:
            item.timer.cancel()
        return item

    def _adjusted_plan(self, body: PdfAdjustments) -> dict:
        # The cached plan is immutable; copying and validation need no cache lock.
        plan = deepcopy(self._lookup(body.previewId).plan)
        pdf_plan.adjust_locations(plan, body.offsets, body.overrides)
        return plan

    def adjust(self, body: PdfAdjustments) -> dict:
        return pdf_plan.level_views(self._adjusted_plan(body))

    def confirm(self, body: PdfConfirmation, docs: Path, plans: Path) -> dict:
        plan = self._adjusted_plan(body)
        pdf_plan.apply_pages(plan, body.pages, body.level, body.selectedIds,
                                 body.pageAnchor.model_dump() if body.pageAnchor else None)
        # Invalid edits remain retryable. Only one caller can claim the file after validation.
        item = self._lookup(body.previewId, consume=True)
        with item.folder as folder:
            return _save_directory(Path(folder) / 'source.pdf', plan, docs, plans)


def _save_directory(path: Path, plan: dict, docs: Path, plans: Path) -> dict:
    name = plan['name']
    doc_id = new_document_id(name)
    plan_id = f'{doc_id}-directory'
    row = dict(docId=doc_id, name=name, kind='pdf', chars=0, pdfDirectory=True,
               createdAt=datetime.now(timezone.utc).isoformat(), planId=plan_id, importedPlanId=plan_id)
    docs.mkdir(parents=True, exist_ok=True)
    pdf = docs / f'{doc_id}.pdf'
    directory = plans / f'{plan_id}.json'
    try:
        shutil.copyfile(path, pdf)
        write_json_atomically(directory, plan)
        write_json_atomically(docs / f'{doc_id}.json', row)
    except Exception:
        pdf.unlink(missing_ok=True)
        directory.unlink(missing_ok=True)
        raise
    return {'ok': True, **row}
