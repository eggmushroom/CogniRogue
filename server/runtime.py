"""Process-wide installation paths and per-application resources."""
from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated

from fastapi import Depends, Request

from .job_runner import JobRunner
from .pdf_import import PdfPreviews

ROOT = Path(__file__).resolve().parent.parent
PACKS, DIST = ROOT / "packs", ROOT / "dist"
DESKTOP = os.environ.get("COG_DESKTOP") == "1"
DEFAULT_STORE = Path(
    os.environ["COG_DESKTOP_DATA"] if DESKTOP else os.environ.get("COG_SOURCE_DATA") or ROOT / "data" / "service"
).resolve()
WORKERS = ROOT / ("workers" if DESKTOP else ".cache")
POOL_HELPER = WORKERS / "runpool.mjs"

with (ROOT / "pyproject.toml").open("rb") as project_file:
    PROJECT_VERSION = tomllib.load(project_file)["project"]["version"]


class Paths:
    def __init__(self, store: Path) -> None:
        self.store = store
        self.banks = store / 'banks'
        self.docs = store / 'docs'
        self.plans = store / 'plans'
        self.answers = store / 'answers'
        self.jobs = store / 'jobs'
        self.config_file = store / 'gen.json'


@dataclass(frozen=True)
class Runtime:
    paths: Paths
    runner: JobRunner
    previews: PdfPreviews


async def get_runtime(request: Request) -> Runtime:
    return request.app.state.runtime


RuntimeDep = Annotated[Runtime, Depends(get_runtime)]
