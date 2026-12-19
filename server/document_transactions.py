"""文档标识、原子写入与重置/删除事务。调用者负责同一文档的互斥。"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import secrets
import shutil
import sqlite3
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import answer_store

log = logging.getLogger(__name__)


def new_document_id(name: str) -> str:
    stem = re.sub(r"\.(md|markdown|txt|pdf)$", "", name, flags=re.I)
    stem = re.sub(r"[^A-Za-z0-9_-]+", "-", stem).strip("-")[:40] or "doc"
    return f"{stem}-{hashlib.sha1(name.encode()).hexdigest()[:8]}-{secrets.token_hex(6)}"


def write_json_atomically(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".transaction-tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, path)


@dataclass(frozen=True)
class DocumentTransactions:
    store: Path
    answers: Path

    @property
    def root(self) -> Path:
        return self.store / ".document-operations"

    def _relative(self, path: Path) -> str:
        return str(path.resolve().relative_to(self.store.resolve()))

    def prepare(self, transaction_id: str, paths: list[Path]) -> tuple[Path, list[str]]:
        root = self.root / transaction_id
        entries = [self._relative(path) for path in paths]
        # Persist the order before the first move so rollback can replay it backwards.
        write_json_atomically(root / "journal.json", entries)
        return root, entries

    def apply(self, root: Path, entries: list[str]) -> None:
        for index, entry in enumerate(entries):
            target = self.store / entry
            self._relative(target)
            os.replace(target, root / f"backup-{index}")

    def _settle(self, root: Path, *, committed: bool) -> None:
        journal = root / "journal.json"
        if not committed and journal.is_file():
            entries = json.loads(journal.read_text(encoding="utf-8"))
            for index, entry in reversed(list(enumerate(entries))):
                backup = root / f"backup-{index}"
                if backup.exists():
                    target = self.store / entry
                    self._relative(target)
                    os.replace(backup, target)
        if root.exists():
            shutil.rmtree(root)
        if committed:
            answer_store.finish_document_operation(self.answers, root.name)

    def commit(self, manifest: Path, paths: list[Path], replacement: dict | None) -> None:
        transaction_id = f"document-{uuid.uuid4().hex}"
        root, entries = self.prepare(transaction_id, paths)
        try:
            if replacement is not None:
                write_json_atomically(root / "reset-manifest.json", replacement)
            self.apply(root, entries)
            if replacement is not None:
                os.replace(root / "reset-manifest.json", manifest)
            answer_store.commit_document_operation(self.answers, transaction_id, manifest.stem)
        except Exception:
            # SQLite may have committed before the caller observed an exception.
            if not answer_store.document_operation_committed(self.answers, transaction_id):
                self._settle(root, committed=False)
                raise
        try:
            self._settle(root, committed=True)
        except (OSError, sqlite3.Error) as exc:
            log.warning("Committed document operation cleanup will retry at startup (%s)", type(exc).__name__)

    def recover(self) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        for transaction in list(self.root.iterdir()):
            if not transaction.is_dir():
                transaction.unlink(missing_ok=True)
                continue
            committed = answer_store.document_operation_committed(self.answers, transaction.name)
            self._settle(transaction, committed=committed)
        for transaction_id in answer_store.document_operations(self.answers):
            if not (self.root / transaction_id).exists():
                answer_store.finish_document_operation(self.answers, transaction_id)
