import hashlib
import json
import os
import sys
import threading
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

from server import job_lifecycle, job_process, job_trace, jobs
from server.test_support import RuntimeTestCase
from server.trace_report import summarize


class JobProgressTests(RuntimeTestCase):
    def test_job_status_reports_review_progress_and_preserves_written_count(self) -> None:
        output = Path("bank.md")
        job = job_lifecycle.make_job("generate", [], output, "doc", "job-test", output, title="题库")
        job.update(state="running", progress={"phase": "review", "completed": 2, "total": 10})
        self.assertEqual(job_lifecycle.job_status(job)["progress"], job["progress"])
        job["progress"] = {"phase": "commit", "completed": 1, "total": 1, "written": 7}
        job_lifecycle.finish(self.runner.directory, job, completed=True)
        progress = job_lifecycle.job_status(job)["progress"]
        self.assertEqual((progress["phase"], progress["written"]), ("complete", 7))

    def test_structured_failure_is_stage_aware_and_safe_for_old_jobs(self) -> None:
        output = Path("bank.md")
        job = job_lifecycle.make_job("generate", [], output, "doc", "job-test", output, title="题库")
        job.update(state="fail", progress={"phase": "topics"}, lines=["✗ HTTP 403 INSUFFICIENT_BALANCE"])
        self.assertEqual(job_lifecycle.job_status(job)["failure"], {"stage": "generate", "code": "balance"})
        job["failure"] = {"stage": "review", "code": "auth", "secret": "not-exported"}
        self.assertEqual(job_lifecycle.job_status(job)["failure"], {"stage": "review", "code": "auth"})

    def test_trace_summary_separates_parallel_duration_and_reported_usage(self) -> None:
        job = job_lifecycle.make_job("generate", [], self.ctx.paths.banks / "doc.md", "doc", "job-test",
                                     self.runner.directory / "test.complete", title="Test", planId="p")
        job_lifecycle.start(self.runner.directory, job)
        trace = job_trace
        parent = job["traceExecution"]["spanId"]
        for index, status in enumerate((403, 200)):
            span = f"{index:016x}"
            trace.lifecycle(self.runner.directory, job, "model.request", span, "start", parent=parent)
            attrs = {"status": status, "errorKind": "http"} if status == 403 else {"status": status, "inputTokens": 17}
            trace.lifecycle(self.runner.directory, job, "model.request", span, "end", parent=parent,
                            outcome="error" if status == 403 else "ok", **attrs)
        trace.lifecycle(self.runner.directory, job, "topic.review", "f" * 16, "start", parent=parent)
        job["failure"] = {"stage": "review", "code": "balance"}
        job_lifecycle.finish_trace(self.runner.directory, job, "error")
        path = trace.path_for(self.runner.directory, job["traceId"])
        with path.open("ab") as file:
            file.write(b'{"partial":')
        report = summarize(path)
        self.assertEqual(report["failure"], job["failure"])
        self.assertEqual(report["model"]["httpStatuses"], {"403": 1, "200": 1})
        self.assertEqual(report["model"]["usageReportedRequests"], 1)
        self.assertEqual(report["model"]["reportedInputTokens"], 17)
        self.assertEqual(report["unclosedSpans"], 1)
        self.assertEqual(report["ignoredLines"], 1)


class JobRunnerTests(RuntimeTestCase):
    def test_worker_diagnostic_does_not_split_a_protocol_line(self) -> None:
        script = """
import sys
print('@@progress {"phase":', end='', flush=True)
print('diagnostic', file=sys.stderr, flush=True)
print('"review"}', flush=True)
"""
        errors = []
        with job_process.open_worker([sys.executable, "-I", "-c", script], self.ctx.paths.store,
                                     os.environ.copy(), errors.append) as worker:
            self.assertEqual(worker.wait(timeout=10), 0)
            self.assertEqual(worker.stdout.read().splitlines(), ['@@progress {"phase":"review"}'])
        self.assertEqual(errors, ["diagnostic"])

    def test_dispatch_serializes_only_jobs_for_the_same_document(self) -> None:
        root, runner = self.ctx.paths.store, self.runner
        with patch.object(threading, "Thread"), runner.lock:
            first, second, other = [runner.enqueue("plan", doc, f"job-{i}", root / f"{i}.json", [])
                                    for i, doc in enumerate(("a", "a", "b"))]
            runner.dispatch()
            self.assertEqual([job["state"] for job in (first, second, other)], ["running", "queued", "running"])
            job_lifecycle.finish(runner.directory, first, completed=False)
            runner.dispatch()
            self.assertEqual(second["state"], "running")

    def test_recovery_pid_must_still_have_the_job_marker(self) -> None:
        marker = Path("C:/jobs/test folder/job-123.complete").resolve()
        job = {"pid": 42, "completeFile": str(marker)}
        with patch.object(job_process, "process_command_line", return_value=f'node gen.mjs "--complete={marker}"'):
            self.assertTrue(job_process.process_matches_job(job))
        with patch.object(job_process, "process_command_line", return_value=f'node unrelated.mjs "--complete={marker}.backup"'):
            self.assertFalse(job_process.process_matches_job(job))


class JobRecoveryTests(RuntimeTestCase):
    def test_trace_links_job_worker_and_child_and_preserves_id_after_restart(self) -> None:
        with patch.object(threading, "Thread"):
            with self.runner.lock:
                job = self.runner.enqueue("plan", "doc", "job-test", self.ctx.paths.plans / "test.json", [], title="Test", planId="p")
                self.runner.dispatch()
            trace_id = jobs.get_job(self.ctx, job["id"])["traceId"]
            first = job["traceExecution"]["spanId"]
            event = {"v": 1, "traceId": trace_id, "jobId": job["id"], "name": "plan.chunk",
                     "event": "start", "spanId": "1234567890abcdef", "parentSpanId": first}
            job_trace.accept_child(self.runner.directory, job, json.dumps(event))
            job_trace.accept_child(self.runner.directory, job, json.dumps({**event, "traceId": "wrong"}))
            self.runner.jobs.clear()
            self.runner.startup()
        recovered = self.runner.jobs[job["id"]]
        self.assertEqual(recovered["traceId"], trace_id)
        self.assertEqual(recovered["traceExecution"]["attempt"], 2)
        self.assertNotEqual(recovered["traceExecution"]["spanId"], first)
        job_lifecycle.finish_trace(self.runner.directory, recovered, "ok")
        response = jobs.get_trace(self.ctx, trace_id)
        self.assertIn(f"trace-{trace_id}.jsonl", response.headers["content-disposition"])
        events = [json.loads(line) for line in response.body.splitlines()]
        self.assertTrue(all(row["traceId"] == trace_id for row in events))
        self.assertEqual([row["outcome"] for row in events if row["name"] == "worker" and row["event"] == "end"],
                         ["interrupted", "ok"])
        self.assertEqual([row["parentSpanId"] for row in events if row["name"] == "plan.chunk"], [first])
        self.assertEqual(events[-1]["name"], "job")
        with self.assertRaises(HTTPException) as missing:
            jobs.get_trace(self.ctx, "../test")
        self.assertEqual(missing.exception.status_code, 404)

    def test_cleanup_failure_does_not_drop_a_completed_job_on_restart(self) -> None:
        self.runner.directory.mkdir(exist_ok=True)
        output = self.runner.directory / "result.md"
        receipt = self.runner.directory / "job-complete.complete"
        output.write_bytes(b"complete")
        receipt.write_text(json.dumps({"output": str(output), "sha256": hashlib.sha256(output.read_bytes()).hexdigest()}))
        temporary = self.runner.directory / "temporary"
        temporary.touch()
        job = job_lifecycle.make_job("generate", [], output, "doc", "job-complete", receipt, title="恢复任务")
        # unlinking a directory fails on all platforms; subsequent files must still be removed.
        job.update(state="running", cleanup=[str(self.runner.directory), str(temporary)])
        job_lifecycle.save_job(self.runner.directory, job)
        with patch.object(threading, "Thread") as worker, self.assertLogs(job_lifecycle.log, level="WARNING"):
            self.runner.startup()
            worker.assert_not_called()
        self.assertEqual(jobs.get_job(self.ctx, "job-complete")["state"], "done")
        self.assertEqual(json.loads((self.runner.directory / "job-complete.json").read_text(encoding="utf-8"))["state"], "done")
        self.assertFalse(temporary.exists())

    def test_completed_review_recovers_verdict_when_progress_was_not_saved(self) -> None:
        expected = {"pass": ("审核通过，已入库", 1), "reject": ("审核未通过", 0), "pending": ("仍待审核", 0)}
        for verdict in expected:
            job_id = f"job-{verdict}"
            output = self.runner.directory / f"{job_id}.review-result"
            receipt = self.runner.directory / f"{job_id}.complete"
            job = job_lifecycle.make_job("review", [], output, "doc", job_id, receipt, title="单题重审")
            job.update(state="running", progress={"phase": "review", "completed": 0, "total": 1, "label": "正在审核候选题"})
            job_lifecycle.save_job(self.runner.directory, job)
            output.write_text(json.dumps({"verdict": verdict}), encoding="utf-8")
            receipt.write_text(json.dumps({"output": str(output),
                                           "sha256": hashlib.sha256(output.read_bytes()).hexdigest()}), encoding="utf-8")

        with patch.object(threading, "Thread") as worker:
            self.runner.startup()
            worker.assert_not_called()

        for verdict, (label, written) in expected.items():
            with self.subTest(verdict=verdict):
                recovered = jobs.get_job(self.ctx, f"job-{verdict}")
                self.assertEqual(recovered["state"], "done")
                self.assertEqual(recovered["progress"], {"phase": "review", "completed": 1, "total": 1,
                                                        "label": label, "written": written})
