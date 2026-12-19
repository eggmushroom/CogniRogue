"""Compose the local API. Each application owns its storage, jobs and PDF previews."""
from functools import partial
from pathlib import Path

from fastapi import FastAPI

from . import answers, banks, documents, generation, jobs, model_settings, reviews, uploads, web, workers
from .job_runner import JobRunner
from .lifecycle import lifespan
from .pdf_import import PdfPreviews
from .runtime import DEFAULT_STORE, PROJECT_VERSION, ROOT, Paths, Runtime


def create_runtime(store: Path) -> Runtime:
    paths = Paths(store)
    runner = JobRunner(store, ROOT, partial(workers.prepare_worker, paths),
                       partial(workers.recover_bank_transaction, paths))
    return Runtime(paths, runner, PdfPreviews())


def create_app(store: Path = DEFAULT_STORE) -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, version=PROJECT_VERSION, lifespan=lifespan)
    app.state.runtime = create_runtime(store)
    for module in (model_settings, banks, documents, uploads, generation, jobs, reviews, answers, web):
        app.include_router(module.router)  # Web's catch-all must stay last.
    return app


app = create_app()
