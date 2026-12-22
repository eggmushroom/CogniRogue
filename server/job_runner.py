"""Run persisted Node jobs, serializing writes to each document independently."""
from __future__ import annotations

import json
import secrets
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from . import job_failure, job_lifecycle, job_process, job_trace
from .job_lifecycle import completion_valid, job_elapsed, make_job

MAX_FINISHED_JOBS = 30
Job = dict[str, Any]


class DocumentInUse(Exception):
    pass


class JobStopTimeout(Exception):
    pass


def new_job_id() -> str:
    return f"job-{secrets.token_hex(6)}"


class JobRunner:
    """Callers hold lock across business checks, batch enqueue and dispatch."""

    def __init__(self, store: Path, cwd: Path, prepare: Callable[[Job], tuple[list[str], dict[str, str]]],
                 recover: Callable[[Path | None], None]):
        self.store = store
        self.directory = store / "jobs"
        self.cwd = cwd
        self.prepare = prepare
        self.recover = recover
        self.lock = threading.Lock()
        self.jobs: dict[str, Job] = {}
        self._mutating: set[str] = set()
        self.stopping = threading.Event()
        self.wakeup = threading.Event()

    def for_document(self, doc_id: str) -> list[Job]:
        return [job for job in self.jobs.values() if job["lock_doc"] == doc_id]

    def is_mutating(self, doc_id: str) -> bool:
        return doc_id in self._mutating

    def busy(self, doc_id: str) -> bool:
        return self.is_mutating(doc_id) or any(
            job_lifecycle.job_active(job) for job in self.for_document(doc_id)
        )

    def enqueue(self, task_type: str, doc_id: str, job_id: str, output: Path, args: list[str],
                cleanup: list[Path] | None = None, **meta: Any) -> Job:
        complete = self.directory / f"{job_id}.complete"
        args = [*args, f"--complete={complete}"]
        if task_type in ("plan", "generate"):
            args.extend([f"--out={output}", f"--memory={self.store / 'memory' / doc_id}",
                         f"--sections={self.store / 'sections' / doc_id}"])
        job = make_job(task_type, args, output, doc_id, job_id, complete, cleanup, **meta)
        job_trace.ensure(self.directory, job)
        job_lifecycle.save_job(self.directory, job)
        self.jobs[job_id] = job
        return job

    def dispatch(self) -> None:
        # 同一文档的任务共享题库、记忆与检查点，必须串行提交。
        if self.stopping.is_set():
            return
        running_docs = {job["lock_doc"] for job in self.jobs.values() if job["state"] == "running"}
        for job in self.jobs.values():
            doc_id = job["lock_doc"]
            if job["state"] != "queued" or doc_id in self._mutating or doc_id in running_docs:
                continue
            job_lifecycle.start(self.directory, job)
            worker = threading.Thread(target=self._run, args=(job,), daemon=True)
            job["_thread"] = worker
            running_docs.add(doc_id)
            worker.start()

    def _run(self, job: Job) -> None:
        completed = False
        try:
            with self.lock:
                if job.get("_cancel_requested"):
                    raise InterruptedError("文档任务已取消。")
            command, env = self.prepare(job)
            with self.lock:
                if job.get("_cancel_requested"):
                    raise InterruptedError("文档任务已取消。")
            with job_process.open_worker(command, self.cwd, env, lambda line: self._log(job, line)) as process:
                with self.lock:
                    job["_process"] = process
                    job["pid"] = process.pid
                    cancelled = job.get("_cancel_requested", False)
                    job_lifecycle.save_job(self.directory, job)
                if cancelled:
                    job_process.terminate_job_process(process)
                assert process.stdout is not None
                for line in process.stdout:
                    self._handle_line(job, line.strip())
                code = process.wait()
            self.recover(Path(job.get("bankOutput", job["output"])))
            completed = not job.get("_cancel_requested") and code == 0 and completion_valid(job)
        except Exception as exc:
            job["lines"].append(str(exc))
        finally:
            with self.lock:
                job_lifecycle.finish(self.directory, job, completed=completed)
                self.dispatch()
                self.wakeup.set()
                self._trim()

    def _log(self, job: Job, line: str) -> None:
        with self.lock:
            job["lines"].append(line)
            del job["lines"][:-200]

    def _handle_line(self, job: Job, line: str) -> None:
        event, _, payload = line.partition(" ")
        if event == "@@trace":
            job_trace.accept_child(self.directory, job, payload)
            return
        data = None
        if event in {"@@progress", "@@activity", "@@failure"}:
            try:
                data = json.loads(payload)
            except json.JSONDecodeError:
                return
            if not isinstance(data, dict):
                return
        if data is None:
            self._log(job, line)
            return
        with self.lock:
            if event == "@@progress":
                job["progress"] = data
            elif event == "@@activity":
                activity = job.setdefault("activity", [])
                activity.append({**data, "ms": job_elapsed(job)})
                del activity[:-8]
            elif failure := job_failure.from_worker(data):
                job["failure"] = failure
            job_lifecycle.save_job(self.directory, job)

    def _cancel(self, job: Job, *, timeout: float | None = None, reason: str = "") -> None:
        with self.lock:
            worker = job.get("_thread")
            if worker is None:
                return  # Finished while we were waiting for the lock.
            job["_cancel_requested"] = True
            if reason:
                job["lines"].append(reason)
            process = job.get("_process")
        if process is not None:
            job_process.terminate_job_process(process)
        worker.join(timeout=timeout)
        if timeout is not None and worker.is_alive():
            raise JobStopTimeout

    @contextmanager
    def remove_document_jobs(self, doc_id: str) -> Iterator[list[Path]]:
        """Reserve before waiting. Forget jobs only after the caller commits their files."""
        with self.lock:
            if doc_id in self._mutating:
                raise DocumentInUse
            running = next((job for job in self.for_document(doc_id) if job["state"] == "running"), None)
            self._mutating.add(doc_id)
        try:
            if running is not None:
                self._cancel(running, timeout=15)
            with self.lock:
                jobs = self.for_document(doc_id)
                yield [path for job in jobs for path in self._files(job)]
                for job in jobs:
                    del self.jobs[job["id"]]
        finally:
            with self.lock:
                self._mutating.remove(doc_id)
                self.dispatch()
                self.wakeup.set()

    def _files(self, job: Job) -> list[Path]:
        job_id = job["id"]
        paths = [self.directory / f"{job_id}.json", self.directory / f"{job_id}.tmp",
                 self.store / "feedback" / f"{job_id}.json", self.store / "feedback" / f"{job_id}.tmp"]
        paths.extend(Path(value) for value in (job.get("completeFile"), *job.get("cleanup", [])) if value)
        if job["taskType"] == "review":
            paths.append(Path(job["output"]))
        if job.get("traceId"):
            paths.append(job_trace.path_for(self.directory, job["traceId"]))
        return paths

    def _trim(self) -> None:
        finished = sorted(
            (key for key, value in self.jobs.items()
             if value["state"] in {"done", "fail"} and value["lock_doc"] not in self._mutating),
            key=lambda key: self.jobs[key]["started"],
        )
        for key in finished[:-MAX_FINISHED_JOBS]:
            for path in self._files(self.jobs[key]):
                path.unlink(missing_ok=True)
            del self.jobs[key]

    def startup(self) -> None:
        self.directory.mkdir(parents=True, exist_ok=True)
        self.stopping.clear()
        saved_jobs = job_lifecycle.load_jobs(self.directory)
        for job in saved_jobs:
            if job.get("state") == "running" and not completion_valid(job):
                job_process.stop_orphan(job)
        # Settle pending bank writes before deciding which interrupted jobs to retry.
        self.recover(None)
        with self.lock:
            for job in saved_jobs:
                try:
                    job_lifecycle.restore(self.directory, job)
                    self.jobs[job["id"]] = job
                except (OSError, ValueError, KeyError, TypeError):
                    continue
            self.dispatch()
            self._trim()

    def shutdown(self) -> None:
        # A finishing worker must not dispatch the next queued job during exit.
        with self.lock:
            self.stopping.set()
            self.wakeup.set()
            workers = [(job, job["_thread"]) for job in self.jobs.values() if "_thread" in job]
        deadline = time.monotonic() + 3
        for _, worker in workers:
            worker.join(timeout=max(0, deadline - time.monotonic()))
        for job, _ in workers:
            self._cancel(job, reason="应用退出，未完成的任务已停止。")
