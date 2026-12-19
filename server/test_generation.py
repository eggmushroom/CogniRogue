import hashlib
import json
import os
import threading
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError

from server import (
    answer_store, answers, banks, document_store, documents, generation, job_trace, jobs, refills, workers,
)
from server.test_support import DocumentTestCase
from server.trace_report import summarize


class PlanTests(DocumentTestCase):
    def test_plan_persists_document_pointer_and_all_topic_memories(self) -> None:
        doc = self.upload()
        with patch.object(self.runner, "dispatch"):
            result = generation.start_plan(self.ctx, generation.PlanInput(docId=doc["docId"], agenticWindow=12000, agenticOverlapChars=0))
        args = self.runner.jobs[result["job"]]["args"]
        self.assertIn("--window=12000", args)
        self.assertIn("--overlap=0", args)
        self.assertIn(f"--memory={self.ctx.paths.store / 'memory' / doc['docId']}", args)
        self.assertIn(f"--document={self.ctx.paths.docs / (doc['docId'] + '.json')}", args)
        self.assertNotEqual(result["planId"], doc["planId"])
        self.assertEqual(document_store.document(self.ctx.paths, doc["docId"])["planId"], "")
        with self.assertRaises(HTTPException) as rejected:
            generation.start_generate(self.ctx, generation.GenerateInput(docId=doc["docId"], plan="another-document", topics=[0]))
        self.assertEqual(rejected.exception.status_code, 400)

    def test_all_plan_consumers_reject_missing_corrupt_and_ambiguous_plans(self) -> None:
        doc = self.planned_document()
        key, plan_id = doc["docId"], doc["planId"]
        path = self.ctx.paths.plans / f"{plan_id}.json"
        topic = json.loads(path.read_text(encoding="utf-8"))["topics"][0]
        path.unlink()
        for data in (None, "{", {"v": 1, "topics": [topic]}, {"v": 3, "topics": []},
                     {"v": 2, "topics": [topic, topic]}):
            if data is not None:
                path.write_text(data if isinstance(data, str) else json.dumps(data))
            for consume in (lambda: documents.get_document(self.ctx, key),
                            lambda: documents.import_topics(self.ctx, key, documents.ImportTopicsInput(plan=plan_id)),
                            lambda: generation.start_generate(self.ctx, generation.GenerateInput(docId=key, plan=plan_id, topics=[0]))):
                with self.subTest(data=data), self.assertRaises(HTTPException) as error:
                    consume()
                self.assertEqual(error.exception.status_code, 400)
                self.assertIn("划分计划无效", error.exception.detail)
        self.assertFalse(self.runner.jobs)

    def test_plan_rejects_document_with_queued_work(self) -> None:
        doc_id = self.upload()["docId"]
        self.runner.jobs["job-queued"] = {"id": "job-queued", "lock_doc": doc_id, "state": "queued"}
        with self.assertRaises(HTTPException) as rejected:
            generation.start_plan(self.ctx, generation.PlanInput(docId=doc_id))
        self.assertEqual(rejected.exception.status_code, 409)
        self.assertEqual(list(self.runner.jobs), ["job-queued"])

    def test_plan_window_must_be_a_strict_integer_in_supported_range(self) -> None:
        self.assertEqual(generation.PlanInput(docId="doc").agenticWindow, 8000)
        for value in (1999, 20001, 8000.5, True):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                generation.PlanInput(docId="doc", agenticWindow=value)

    def test_plan_overlap_must_be_a_strict_integer_within_window(self) -> None:
        self.assertEqual(generation.PlanInput(docId="doc").agenticOverlapChars, 800)
        self.assertEqual(generation.PlanInput(docId="doc", agenticWindow=2000, agenticOverlapChars=2000).agenticOverlapChars, 2000)
        for value in (-1, 2001, 10.5, "10", True):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                generation.PlanInput(docId="doc", agenticWindow=2000, agenticOverlapChars=value)

    def test_interrupted_plan_commit_recovers_memories_and_active_plan(self) -> None:
        doc = self.upload()
        doc_id = doc["docId"]
        plan_id = doc_id + "-plan"
        output = self.ctx.paths.plans / f"{plan_id}.json"
        transaction = self.ctx.paths.plans / ".gen-transaction" / output.name
        transaction.mkdir(parents=True)
        memory = self.ctx.paths.store / "memory" / doc_id / "基础.json"
        targets = [(output, {"v": 2, "topics": [{"id": "t_" + "a" * 24, "title": "基础"}]}),
                   (memory, {"topic": "基础", "concepts": {}, "sections": [{"title": "基础", "from": 1, "to": 3}]}),
                   (self.ctx.paths.docs / f"{doc_id}.json", {**doc, "planId": plan_id})]
        entries = []
        for index, (target, content) in enumerate(targets):
            data = json.dumps(content).encode()
            staged = transaction / f"{index}.next"
            staged.write_bytes(data)
            entries.append({"staged": str(staged), "target": str(target), "sha256": hashlib.sha256(data).hexdigest()})
        (transaction / "commit.json").write_text(json.dumps(entries), encoding="utf-8")
        Path(entries[0]["staged"]).replace(output)
        workers.recover_bank_transaction(self.ctx.paths)
        self.assertEqual(documents.get_document(self.ctx, doc_id)["plan"]["topics"][0]["title"], "基础")
        self.assertTrue(memory.exists())
        self.assertFalse(transaction.exists())


class GenerationTests(DocumentTestCase):
    def test_only_imported_topics_can_be_queued_as_individual_jobs(self) -> None:
        doc = self.planned_document(imported=False)
        doc_id, plan_id = doc["docId"], doc["planId"]
        request = generation.GenerateInput(docId=doc_id, plan=plan_id, topics=[1, "t_" + "a" * 24, "t_" + "b" * 24])
        with self.assertRaises(HTTPException) as rejected:
            generation.start_generate(self.ctx, request)
        self.assertEqual(rejected.exception.status_code, 400)
        documents.import_topics(self.ctx, doc_id, documents.ImportTopicsInput(plan=plan_id))
        self.assertEqual(documents.get_document(self.ctx, doc_id)["importedPlanId"], plan_id)
        self.assertEqual(jobs.list_jobs(self.ctx), [])
        self.configure_model()
        with patch.object(threading, "Thread"):
            with self.assertRaises(HTTPException):
                generation.start_generate(self.ctx, request.model_copy(update={"topics": [0, 2]}))
            self.assertEqual(jobs.list_jobs(self.ctx), [])
            accepted = generation.start_generate(self.ctx, request)["jobs"]
            self.assertEqual([job["topic"] for job in accepted], [0, 1])
            self.assertEqual([job["state"] for job in accepted], ["running", "queued"])
            self.assertNotEqual(accepted[0]["id"], accepted[1]["id"])
            with self.assertRaises(HTTPException) as duplicate:
                generation.start_generate(self.ctx, request)
            self.assertEqual(duplicate.exception.status_code, 409)
        self.assertEqual(len(list(self.runner.directory.glob("*.json"))), 2)

    def test_failed_generation_retry_is_single_topic_idempotent_and_trace_linked(self) -> None:
        doc = self.planned_document()
        doc_id, plan_id = doc["docId"], doc["planId"]
        topic_id = "t_" + "a" * 24
        manifest = self.ctx.paths.docs / f"{doc_id}.json"
        self.configure_model()
        with patch.object(self.runner, "dispatch"):
            old, other = generation.start_generate(self.ctx, generation.GenerateInput(docId=doc_id, plan=plan_id, topics=[0, 1], per=7))["jobs"]
            with self.assertRaises(HTTPException) as not_failed:
                generation.retry_job(self.ctx, old["id"])
            self.assertEqual(not_failed.exception.status_code, 409)
            self.runner.jobs[old["id"]].update(state="fail")
            self.assertNotIn("per", self.runner.jobs[old["id"]])
            self.assertNotIn("requestedPer", self.runner.jobs[old["id"]])
            self.runner.jobs[other["id"]].update(state="done")
            manifest.write_text(json.dumps({**doc, "importedPlanId": "new-plan"}), encoding="utf-8")
            self.assertFalse(jobs.get_job(self.ctx, old['id'])['canRetry'])
            self.assertFalse(next(j for j in jobs.list_jobs(self.ctx) if j['id'] == old['id'])['canRetry'])
            with self.assertRaises(HTTPException) as stale:
                generation.retry_job(self.ctx, old["id"])
            self.assertEqual(stale.exception.status_code, 409)
            self.assertEqual(len(self.runner.jobs), 2)
            manifest.write_text(json.dumps(doc), encoding="utf-8")
            replay = generation.retry_job(self.ctx, old["id"])["job"]
            self.assertEqual(generation.retry_job(self.ctx, old["id"])["job"]["id"], replay["id"])
            self.assertFalse(jobs.get_job(self.ctx, old['id'])['canRetry'])
        self.assertEqual(len(self.runner.jobs), 3)
        self.assertEqual(replay["topic"], 0)
        self.assertEqual(replay["retryOfJobId"], old["id"])
        self.assertIn("--per=7", self.runner.jobs[replay["id"]]["args"])
        self.assertIn(f"--topic-id={topic_id}", self.runner.jobs[replay["id"]]["args"])
        self.assertEqual(jobs.get_job(self.ctx, old["id"])["state"], "fail")
        self.assertNotEqual(replay["traceId"], old["traceId"])
        report = summarize(job_trace.path_for(self.runner.directory, replay["traceId"]))
        self.assertEqual(report["outcome"], "unfinished")
        self.assertEqual(report["retryOfTraceId"], old["traceId"])

        # Repeating the original request returns its successor, even after that job failed.
        self.runner.jobs[replay['id']].update(state='fail')
        repeated = generation.retry_job(self.ctx, old['id'])['job']
        listed = {job['id']: job for job in jobs.list_jobs(self.ctx)}
        self.assertEqual(repeated, jobs.get_job(self.ctx, replay['id']))
        self.assertEqual(repeated, listed[replay['id']])
        self.assertTrue(repeated['canRetry'])
        self.assertFalse(listed[old['id']]['canRetry'])

    def test_retry_depends_on_publication_not_task_completion(self) -> None:
        doc = self.planned_document()
        self.configure_model()
        request = generation.GenerateInput(docId=doc["docId"], plan=doc["planId"], topics=[0])
        with patch.object(self.runner, "dispatch"):
            old, = generation.start_generate(self.ctx, request)["jobs"]
            self.runner.jobs[old["id"]]["state"] = "fail"
            newer, = generation.start_generate(self.ctx, request)["jobs"]
            later = self.runner.jobs[newer["id"]]
            later.update(state='done', lines=['✓ 写入 bank.md：2 道题 / 1 个主题'], progress={})
            self.assertEqual(jobs.get_job(self.ctx, newer['id'])['progress']['written'], 2)
            for kind in ("generate", "review"):
                later.update(taskType=kind, state="done", progress={"written": 1})
                self.assertFalse(jobs.get_job(self.ctx, old["id"])["canRetry"])
                with self.assertRaises(HTTPException):
                    generation.retry_job(self.ctx, old["id"])
                later.update(progress={"written": 0})
                self.assertEqual(jobs.get_job(self.ctx, newer['id'])['progress']['written'], 0)
                self.assertTrue(jobs.get_job(self.ctx, old["id"])["canRetry"])
            self.assertEqual(generation.retry_job(self.ctx, old["id"])["job"]["retryOfJobId"], old["id"])

    def test_newer_success_blocks_retry_but_not_generation_for_another_topic(self) -> None:
        doc = self.planned_document()
        request = generation.GenerateInput(docId=doc["docId"], plan=doc["planId"], topics=[0])
        self.configure_model()
        with patch.object(self.runner, "dispatch"):
            failed, = generation.start_generate(self.ctx, request)["jobs"]
            self.runner.jobs[failed["id"]]["state"] = "fail"
            newer, = generation.start_generate(self.ctx, request)["jobs"]
            other, = generation.start_generate(self.ctx, request.model_copy(update={"topics": [1]}))["jobs"]
            self.assertEqual(other["topic"], 1)
            self.runner.jobs[newer["id"]].update(state="done", progress={"written": 1})
            self.assertFalse(jobs.get_job(self.ctx, failed['id'])['canRetry'])
            self.assertFalse(next(j for j in jobs.list_jobs(self.ctx) if j['id'] == failed['id'])['canRetry'])
            with self.assertRaises(HTTPException) as stale:
                generation.retry_job(self.ctx, failed["id"])
            self.assertEqual(stale.exception.status_code, 409)
            self.assertEqual(len(jobs.list_jobs(self.ctx)), 3)

    def test_bank_and_worker_read_the_same_versioned_progress(self) -> None:
        bank_id, topic = 'doc', 't_' + 'a' * 24
        self.ctx.paths.banks.mkdir(parents=True, exist_ok=True)
        (self.ctx.paths.banks / 'doc.md').write_text('# Example', encoding='utf-8')
        directory = self.ctx.paths.store / 'memory' / bank_id
        directory.mkdir(parents=True)
        legacy = directory / f'{topic}.json'
        progress = directory / f'{topic}.progress.json'
        legacy.write_text(json.dumps(dict(v=6, topicId=topic, cursor=5)), encoding='utf-8')

        def view():
            return json.loads(banks.get_bank(self.ctx, bank_id, study=True).body)['agentQuestions']

        self.assertEqual(view(), {topic: {}})
        uses = {'q': {'dueAt': 100, 'step': 0}}
        row = dict(v=7, topicId=topic, cursor=9, agentUses=uses)
        progress.write_text(json.dumps(row), encoding='utf-8')
        self.assertEqual(view(), {topic: uses})
        for invalid in [dict(cursor=-1), dict(topicId='other'), dict(v=8), dict(agentUses={'q': {'dueAt': '100', 'step': 0}})]:
            with self.subTest(invalid=invalid):
                progress.write_text(json.dumps({**row, **invalid}), encoding='utf-8')
                with self.assertRaises(HTTPException) as error:
                    view()
                self.assertEqual(error.exception.status_code, 503)
                with self.assertRaises(ValueError):
                    workers.prepare_feedback(self.ctx.paths, {'id': 'invalid-progress', 'lock_doc': bank_id, 'topicId': topic})

    def test_feedback_reads_split_progress_and_preserves_inflight_snapshot(self) -> None:
        bank_id, topic_id = "doc", "t_" + "a" * 24
        directory = self.ctx.paths.store / "memory" / bank_id
        directory.mkdir(parents=True)
        legacy = directory / f"{topic_id}.json"
        legacy.write_text(json.dumps({"v": 6, "topicId": topic_id, "cursor": 1}), encoding="utf-8")
        source = directory / f"{topic_id}.source.json"
        source.write_text(json.dumps({"v": 7, "topicId": topic_id, "topic": "基础"}), encoding="utf-8")
        with answer_store.connect(self.ctx.paths.answers) as db, db:
            for seq in range(1, 4):
                answer_store.append(db, bank_id, {"id": str(seq), "topic": topic_id, "qid": "q1",
                    "type": "answer", "right": True, "choice": seq}, "")

        def snapshot(job_id):
            workers.prepare_feedback(self.ctx.paths, {"id": job_id, "lock_doc": bank_id, "topicId": topic_id})
            return json.loads((self.ctx.paths.store / "feedback" / f"{job_id}.json").read_text(encoding="utf-8"))

        before = snapshot("job-legacy")
        self.assertEqual(before["after"], 1)
        self.assertNotIn("history", before)
        self.assertEqual([row["seq"] for row in before["records"]], [2, 3])
        progress = directory / f"{topic_id}.progress.json"
        state = {"v": 7, "topicId": topic_id, "cursor": 2, "agentUses": {"q1": {"step": 0, "dueAt": 253402300799999}}}
        progress.write_text(json.dumps(state), encoding="utf-8")
        self.assertEqual(snapshot("job-legacy"), before)
        after = snapshot("job-split")
        self.assertEqual(after["after"], 2)
        self.assertEqual([row["seq"] for row in after["records"]], [3])
        self.assertEqual(after["coolingQids"], ["q1"])

        progress.write_text(json.dumps({**state, "cursor": True}), encoding="utf-8")
        with self.assertRaises(ValueError):
            snapshot("job-invalid")
        self.assertEqual(snapshot("job-split"), after)


class RefillTests(DocumentTestCase):
    def test_no_answer_required_if_the_entire_published_batch_is_disabled(self):
        from server.generation_queue import pending_batches
        bank_id = 'test-bank'
        topic = 't_' + 'a' * 24
        memory = self.ctx.paths.store / 'memory' / bank_id
        memory.mkdir(parents=True)
        (memory / f'{topic}.batch.json').write_text(json.dumps({'after': 0, 'qids': ['old', 'revision']}))
        self.ctx.paths.banks.mkdir(exist_ok=True, parents=True)
        (self.ctx.paths.banks / f'{bank_id}.md').write_text('bank')
        with patch('server.generation_queue.run_pool_action') as parse:
            parse.return_value = {'active': [topic]}
            self.assertEqual(pending_batches(self.ctx.paths, bank_id, [topic], 99), {topic})
            self.assertEqual(parse.call_args.args[0]['batches'], {topic: ['old', 'revision']})
            parse.return_value = {'active': []}
            self.assertFalse(pending_batches(self.ctx.paths, bank_id, [topic], 99))

    def test_refill_trigger_is_durable_and_deduplicated_by_published_batch(self) -> None:
        doc = self.planned_document()
        bank_id, plan_id = doc["docId"], doc["planId"]
        topic = 't_' + 'a' * 24

        def upload(event_id, qid, *, refill=True, kind='answer'):
            return answers.save_answers(self.ctx, answers.AnswersInput(v=3, bankId=bank_id, events=[
                answers.AnswerEventInput(id=event_id, type=kind, refill=refill,
                                         topic=topic, qid=qid, right=False, choice=1),
            ]))

        with patch.dict(os.environ, GEN_API_KEY=''), patch.object(self.runner, 'dispatch'):
            self.assertEqual(upload('older', 'old'), {'ok': True, 'written': 1})
            refills.recover_study_refills(self.ctx)
            self.assertEqual(jobs.list_jobs(self.ctx), [])
            pending = answer_store.pending_study_refills(self.ctx.paths.answers)
            self.assertEqual(pending, [(bank_id, topic, 1)])

            self.configure_model()
            # Simulate a restart after the job file is committed but before the intent is acknowledged.
            with patch.object(answer_store, 'finish_study_refill', side_effect=OSError):
                refills.recover_study_refills(self.ctx)
            first, = jobs.list_jobs(self.ctx)
            self.assertEqual(first['trigger'], 'study-refill')
            job_file = self.runner.directory / (first['id'] + '.json')
            self.runner.jobs.clear()
            self.runner.jobs[first['id']] = json.loads(job_file.read_text(encoding='utf-8'))
            refills.recover_study_refills(self.ctx)
            self.assertEqual(jobs.list_jobs(self.ctx), [first])
            self.assertEqual(answer_store.pending_study_refills(self.ctx.paths.answers), [])

            upload('overlap', 'another-old')
            refills.recover_study_refills(self.ctx)
            self.assertEqual(len(jobs.list_jobs(self.ctx)), 1)
            self.assertTrue(answer_store.pending_study_refills(self.ctx.paths.answers))
            batch = self.ctx.paths.store / 'memory' / bank_id / f'{topic}.batch.json'
            batch.parent.mkdir(parents=True)
            batch.write_text(json.dumps({'after': 1, 'qids': ['new-1', 'new-2']}), encoding='utf-8')
            # Job retention is independent of the last published batch.
            self.runner.jobs.clear()
            refills.recover_study_refills(self.ctx)
            self.assertEqual(jobs.list_jobs(self.ctx), [])
            self.assertEqual(upload('older', 'old'), {'ok': True, 'written': 0})
            upload('reset-new', 'new-1', kind='reset')
            upload('retry-old', 'old')
            refills.recover_study_refills(self.ctx)
            self.assertEqual(jobs.list_jobs(self.ctx), [])
            manual = generation.GenerateInput(docId=bank_id, plan=plan_id, topics=[0], per=7)
            self.assertEqual(generation.start_generate(self.ctx, manual)['jobs'], [])

            # Acceptance depends on a real attempt on the newly published batch, even if it is wrong.
            upload('new-attempt', 'new-1')
            refills.recover_study_refills(self.ctx)
            accepted, = jobs.list_jobs(self.ctx)
            self.assertNotEqual(first['id'], accepted['id'])
            refills.recover_study_refills(self.ctx)
            self.assertEqual(jobs.list_jobs(self.ctx), [accepted])

    def test_old_refill_intent_is_migrated_without_a_duplicate(self) -> None:
        topic = 't_' + 'b' * 24
        answers.save_answers(self.ctx, answers.AnswersInput(v=2, bankId='legacy', events=[
            answers.AnswerEventInput(id='a', type='answer', topic=topic, qid='q1', right=True, choice=1),
        ]))
        with answer_store.connect(self.ctx.paths.answers) as db, db:
            db.execute('CREATE TABLE study_refill_pending (bankId, topicId, qid, total)')
            db.execute("INSERT INTO study_refill_pending VALUES ('legacy', ?, 'q1', 2)", (topic,))
            db.execute('CREATE TABLE topic_refreshes (revision)')
            db.execute('ALTER TABLE answers DROP COLUMN optionOrder')
            db.execute('PRAGMA user_version = 8')
        self.assertEqual(answer_store.pending_study_refills(self.ctx.paths.answers), [('legacy', topic, 1)])
        self.assertEqual(answer_store.pending_study_refills(self.ctx.paths.answers), [('legacy', topic, 1)])
