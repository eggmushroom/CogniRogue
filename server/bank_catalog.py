"""Discover built-in and generated banks without loading all questions."""
from __future__ import annotations

import re
from typing import Any

from .runtime import PACKS, Paths


def banks(paths: Paths) -> list[dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    builtin = PACKS / "words.md"
    if builtin.is_file():
        found["words"] = {"file": builtin, "kind": "pack", "id": "words"}
    for file in paths.banks.glob("*.md"):
        found[file.stem] = {"file": file, "kind": "generated", "id": file.stem}
    return list(found.values())


def bank_row(bank: dict[str, Any]) -> dict[str, Any]:
    text = bank["file"].read_text(encoding="utf-8")
    match = re.search(r"^#[ \t]+(.+?)[ \t]*$", text, re.M)
    return {"id": bank["id"], "name": match.group(1) if match else bank["id"], "kind": bank["kind"], "bytes": bank["file"].stat().st_size}
