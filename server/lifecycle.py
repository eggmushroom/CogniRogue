"""Own startup recovery and the refill thread for one running application."""
from contextlib import asynccontextmanager
from threading import Thread

from fastapi import FastAPI

from . import answer_store
from .document_transactions import DocumentTransactions
from .refills import run_study_refill_recovery
from .runtime import Runtime
from .workers import prepare_workers


@asynccontextmanager
async def lifespan(app: FastAPI):
    ctx: Runtime = app.state.runtime
    paths = ctx.paths
    for directory in (paths.banks, paths.docs, paths.plans, paths.answers):
        directory.mkdir(parents=True, exist_ok=True)
    with answer_store.connect(paths.answers):
        pass
    DocumentTransactions(paths.store, paths.answers).recover()
    prepare_workers()
    ctx.runner.startup()
    refill = Thread(target=run_study_refill_recovery, args=(ctx, ctx.runner.stopping), daemon=True)
    refill.start()
    try:
        yield
    finally:
        ctx.previews.clear()
        ctx.runner.shutdown()
        refill.join()
