"""Recover pending study refills on startup, new answers and task completion."""
from __future__ import annotations

import logging
import sqlite3
import threading

from fastapi import HTTPException

from . import answer_store, model_config
from .generation_queue import queue_generation
from .runtime import Runtime

log = logging.getLogger(__name__)
STUDY_REFILL_RETRY_SEC = 10


def recover_study_refills(ctx: Runtime) -> bool:
    """Return whether a transient error needs a timed retry."""
    if not model_config.config(ctx.paths)['key']:
        return False
    retry = False
    with ctx.runner.lock:
        for bank_id, topic_id, seq in answer_store.pending_study_refills(ctx.paths.answers):
            try:
                try:
                    queue_generation(ctx, bank_id, [topic_id], refill_seq=seq)
                except HTTPException as exc:
                    if exc.status_code == 409:
                        continue  # The active task wakes the scheduler when it finishes.
                    if exc.status_code not in (400, 404):
                        retry = True
                        continue
                answer_store.finish_study_refill(ctx.paths.answers, bank_id, topic_id, seq)
            except (OSError, sqlite3.Error, ValueError) as exc:
                log.warning('Cannot schedule study refill (%s)', type(exc).__name__)
                retry = True
    return retry


def run_study_refill_recovery(ctx: Runtime, stop: threading.Event) -> None:
    while not stop.is_set():
        ctx.runner.wakeup.clear()
        try:
            retry = recover_study_refills(ctx)
        except (OSError, sqlite3.Error, ValueError) as exc:
            log.warning('Cannot read pending topic refills (%s)', type(exc).__name__)
            retry = True
        if not stop.is_set():
            ctx.runner.wakeup.wait(STUDY_REFILL_RETRY_SEC if retry else None)
