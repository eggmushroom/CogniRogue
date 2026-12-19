import asyncio
import json
import os
import subprocess
import sys
import threading
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from starlette.requests import Request

from server import answer_store, answers, banks, documents, generation, job_trace, refills, uploads
from server.document_transactions import DocumentTransactions
from server.test_support import DocumentTestCase


class DocumentPersistenceTests(DocumentTestCase):
    def test_document_is_reopenable_without_any_questions(self) -> None:
        first = self.upload()
        source = self.ctx.paths.docs / f"{first['docId']}.md"
        timestamp = source.stat().st_mtime_ns
        second = self.upload()
        self.assertNotEqual(first["docId"], second["docId"])
        self.assertEqual(timestamp, source.stat().st_mtime_ns)
        self.assertEqual({doc["docId"] for doc in documents.list_documents(self.ctx)}, {first["docId"], second["docId"]})
        self.assertIsNone(documents.get_document(self.ctx, first["docId"])["plan"])
        self.assertFalse(self.ctx.paths.banks.exists())

    def test_reset_document_keeps_source_and_clears_generated_artifacts(self) -> None:
        doc = self.upload()
        doc_id = doc["docId"]
        row_path = self.ctx.paths.docs / f"{doc_id}.json"
        row = json.loads(row_path.read_text(encoding="utf-8"))
        plan_id = f"{doc_id}-plan-test"
        row.update(planId=plan_id, importedPlanId=plan_id)
        row_path.write_text(json.dumps(row), encoding="utf-8")
        self.ctx.paths.banks.mkdir(parents=True)
        (self.ctx.paths.banks / f"{doc_id}.md").write_text("generated", encoding="utf-8")
        (self.ctx.paths.plans / f"{plan_id}.json").write_text("{}", encoding="utf-8")
        for directory in (self.ctx.paths.store / "memory" / doc_id, self.ctx.paths.store / "sections" / doc_id):
            directory.mkdir(parents=True)
            (directory / "part.md").write_text("derived", encoding="utf-8")

        checkpoint = self.ctx.paths.banks / f"{doc_id}.md.checkpoint.json"
        checkpoint.write_text("{}", encoding="utf-8")
        result = documents.reset_document(self.ctx, doc_id)

        self.assertTrue(result["ok"])
        self.assertFalse(checkpoint.exists())
        self.assertTrue((self.ctx.paths.docs / f"{doc_id}.md").is_file())
        self.assertEqual(documents.get_document(self.ctx, doc_id)["planId"], "")
        self.assertFalse((self.ctx.paths.banks / f"{doc_id}.md").exists())
        self.assertFalse((self.ctx.paths.plans / f"{plan_id}.json").exists())
        self.assertFalse((self.ctx.paths.store / "memory" / doc_id).exists())
        self.assertFalse((self.ctx.paths.store / "sections" / doc_id).exists())

    def test_delete_document_removes_uploaded_source_and_derived_files(self) -> None:
        doc = self.upload()
        doc_id = doc["docId"]
        plan_id = f"{doc_id}-plan-test"
        self.ctx.paths.banks.mkdir(parents=True)
        (self.ctx.paths.banks / f"{doc_id}.md").write_text("generated", encoding="utf-8")
        (self.ctx.paths.plans / f"{plan_id}.json").write_text("{}", encoding="utf-8")

        result = documents.delete_document(self.ctx, doc_id)

        self.assertTrue(result["ok"])
        self.assertFalse((self.ctx.paths.docs / f"{doc_id}.json").exists())
        self.assertFalse((self.ctx.paths.docs / f"{doc_id}.md").exists())
        self.assertFalse((self.ctx.paths.banks / f"{doc_id}.md").exists())
        self.assertFalse((self.ctx.paths.plans / f"{plan_id}.json").exists())
        self.assertEqual(documents.list_documents(self.ctx), [])

    def test_deleting_bank_discards_unclaimed_refill_intents(self) -> None:
        doc_id = self.planned_document()["docId"]
        topic = "t_" + "a" * 24
        self.ctx.paths.banks.mkdir(parents=True, exist_ok=True)
        (self.ctx.paths.banks / f"{doc_id}.md").write_text("# Generated", encoding="utf-8")
        answers.save_answers(self.ctx, answers.AnswersInput(v=3, bankId=doc_id, events=[
            answers.AnswerEventInput(id="trigger", type="answer", topic=topic, qid="q1",
                                     right=False, choice=1, refill=True),
        ]))

        self.configure_model()
        with patch.object(self.runner, "dispatch"):
            banks.delete_bank(self.ctx, banks.BankIdInput(id=doc_id))
            refills.recover_study_refills(self.ctx)

        self.assertEqual(answer_store.pending_study_refills(self.ctx.paths.answers), [])
        self.assertEqual(self.runner.jobs, {})

    def test_reset_and_delete_remove_associated_job_records_and_files(self) -> None:
        for operation in (documents.reset_document, documents.delete_document):
            doc = self.upload()
            doc_id = doc["docId"]
            output = self.ctx.paths.plans / f"{doc_id}-plan-test.json"
            job_id = f"job-{len(self.runner.jobs)}"
            complete = self.runner.directory / f"{job_id}.complete"
            feedback = self.ctx.paths.store / "feedback" / f"{job_id}.json"
            job = self.runner.enqueue("plan", doc_id, job_id, output, [], [feedback])
            trace = job_trace.path_for(self.runner.directory, job["traceId"])
            self.assertTrue(trace.is_file())
            self.ctx.paths.plans.mkdir(exist_ok=True)
            output.write_text("{}", encoding="utf-8")
            complete.write_text("{}", encoding="utf-8")
            feedback.parent.mkdir(parents=True, exist_ok=True)
            feedback.write_text("{}", encoding="utf-8")

            operation(self.ctx, doc_id)

            self.assertNotIn(job_id, self.runner.jobs)
            self.assertFalse((self.runner.directory / f"{job_id}.json").exists())
            self.assertFalse(complete.exists())
            self.assertFalse(feedback.exists())
            self.assertFalse(trace.exists())
            self.assertFalse(output.exists())
            if operation is documents.reset_document:
                self.assertTrue((self.ctx.paths.docs / f"{doc_id}.md").exists())
            else:
                self.assertFalse((self.ctx.paths.docs / f"{doc_id}.json").exists())

    def test_document_transaction_rolls_back_after_partial_file_failure(self) -> None:
        doc = self.upload()
        doc_id = doc["docId"]
        bank = self.ctx.paths.banks / f"{doc_id}.md"
        bank.parent.mkdir(parents=True, exist_ok=True)
        bank.write_text("generated bank", encoding="utf-8")
        transactions = DocumentTransactions(self.ctx.paths.store, self.ctx.paths.answers)
        apply = transactions.apply

        def fail_after_first_delete(root, entries):
            apply(root, entries[:1])
            raise OSError("simulated interruption")

        with self.runner.lock:
            queued = self.runner.enqueue("plan", doc_id, "job-waiting", self.ctx.paths.plans / "later.json", [])
        with patch.object(DocumentTransactions, "apply", side_effect=fail_after_first_delete), \
                patch.object(threading, "Thread"):
            with self.assertRaises(OSError):
                documents.reset_document(self.ctx, doc_id)

        self.assertTrue((self.ctx.paths.docs / f"{doc_id}.json").exists())
        self.assertTrue((self.ctx.paths.docs / f"{doc_id}.md").exists())
        self.assertEqual(bank.read_text(encoding="utf-8"), "generated bank")
        self.assertFalse(self.runner.is_mutating(doc_id))
        self.assertEqual(self.runner.jobs[queued["id"]]["state"], "running")
        self.assertFalse(any(transactions.root.iterdir()))

    def test_service_recovery_rolls_back_uncommitted_and_cleans_committed_documents(self) -> None:
        for committed in (False, True):
            with self.subTest(committed=committed):
                doc_id = self.upload()["docId"]
                manifest = self.ctx.paths.docs / f"{doc_id}.json"
                files = documents.document_artifacts(self.ctx.paths, doc_id, [], delete_source=True)
                transaction_id = f"document-test-{committed}"
                transactions = DocumentTransactions(self.ctx.paths.store, self.ctx.paths.answers)
                root, entries = transactions.prepare(transaction_id, files)
                transactions.apply(root, entries)
                if committed:
                    answer_store.commit_document_operation(self.ctx.paths.answers, transaction_id, doc_id)

                transactions.recover()

                self.assertEqual(manifest.exists(), not committed)
                self.assertEqual((self.ctx.paths.docs / f"{doc_id}.md").exists(), not committed)
                self.assertFalse(root.exists())
                self.assertEqual(answer_store.document_operations(self.ctx.paths.answers), [])

    def test_late_answer_after_document_reset_or_delete_keeps_history_without_requeue(self) -> None:
        for operation in (documents.reset_document, documents.delete_document):
            doc_id = self.planned_document()["docId"]
            event = answers.AnswerEventInput(id="first", type="answer", topic="t_" + "a" * 24,
                                             qid="q1", right=True, choice=1, refill=True)
            answers.save_answers(self.ctx, answers.AnswersInput(v=3, bankId=doc_id, events=[event]))
            self.assertTrue(answer_store.pending_study_refills(self.ctx.paths.answers))

            operation(self.ctx, doc_id)
            late = event.model_copy(update={"id": "late"})
            result = answers.save_answers(self.ctx, answers.AnswersInput(v=3, bankId=doc_id, events=[late]))

            self.assertEqual(result["written"], 1)
            self.assertEqual(answer_store.pending_study_refills(self.ctx.paths.answers), [])

    def test_delete_preserves_document_and_queue_when_worker_cannot_stop(self) -> None:
        doc_id = self.upload()["docId"]
        with patch.object(threading, "Thread") as worker, self.runner.lock:
            worker.return_value.is_alive.return_value = True
            for name in ("first", "next"):
                self.runner.enqueue("plan", doc_id, f"job-{name}", self.ctx.paths.plans / f"{name}.json", [])
            self.runner.dispatch()
        with self.assertRaises(HTTPException) as blocked:
            documents.delete_document(self.ctx, doc_id)
        self.assertEqual(blocked.exception.status_code, 503)
        self.assertTrue((self.ctx.paths.docs / f"{doc_id}.json").is_file())
        self.assertFalse(self.runner.is_mutating(doc_id))
        self.assertEqual(self.runner.jobs["job-next"]["state"], "queued")

    def test_running_document_worker_is_stopped_before_reset(self) -> None:
        doc_id = self.upload()["docId"]
        process = subprocess.Popen(
            [sys.executable, "-c", "import time; time.sleep(60)"],
            start_new_session=os.name != "nt",
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0,
        )
        with self.runner.lock:
            job = self.runner.enqueue("plan", doc_id, "job-running", self.ctx.paths.plans / "planned.json", [])
            queued = self.runner.enqueue("plan", doc_id, "job-queued", self.ctx.paths.plans / "later.json", [])
        job.update(state="running", pid=process.pid, _process=process)

        def finish_worker():
            process.wait()
            with self.runner.lock:
                job["state"] = "fail"
                self.runner.dispatch()
            try:
                generation.start_plan(self.ctx, generation.PlanInput(docId=doc_id))
            except HTTPException as blocked:
                concurrent_errors.append(blocked.status_code)

        concurrent_errors = []
        worker = threading.Thread(target=finish_worker)
        job["_thread"] = worker
        worker.start()
        # Windows subprocess pipes use their own reader threads during cancellation.
        with patch("server.job_runner.threading", wraps=threading) as runner_threads:
            documents.reset_document(self.ctx, doc_id)
            runner_threads.Thread.assert_not_called()
        self.assertNotIn(queued["id"], self.runner.jobs)

        worker.join(timeout=2)
        self.assertFalse(worker.is_alive())
        self.assertIsNotNone(process.poll())
        self.assertEqual(concurrent_errors, [409])
        self.assertFalse(self.runner.busy(doc_id))
        self.assertNotIn(job["id"], self.runner.jobs)

    def test_pdf_extraction_runs_in_threadpool(self) -> None:
        async def receive() -> dict:
            return {"type": "http.request", "body": b"pdf-bytes", "more_body": False}

        async def extract(function, args, **kwargs):
            self.assertIs(function, subprocess.run)
            Path(args[-1]).write_text("# PDF\n\nExtracted text", encoding="utf-8")
            report = {"pageCount": 1, "imagePages": [], "unreadablePages": [], "blankPages": []}
            return subprocess.CompletedProcess(args, 0, stdout=json.dumps(report), stderr="")

        offload = AsyncMock(side_effect=extract)
        with patch.object(uploads, "run_in_threadpool", offload):
            result = asyncio.run(uploads.upload_doc(self.ctx, Request({"type": "http", "headers": [(b"x-pdf-import", b"text")]}, receive), "book.pdf"))

        self.assertEqual(result["kind"], "pdf")
        offload.assert_awaited_once()
