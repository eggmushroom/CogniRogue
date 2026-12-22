"""Offline integration check: fake gateway, real Node worker, temporary job store."""

import asyncio
import json
import os
import re
import subprocess
import tempfile
import threading
import time
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from starlette.requests import Request

from fastapi import HTTPException
from server import (
    answer_store, answers, banks, documents, generation, job_trace,
    jobs, model_settings, refills, reviews, runtime, uploads,
    workers,
)
from server.app import create_runtime
from server.generation_queue import pending_batches
from server.question_draft import QuestionDraft
from server.trace_report import summarize

STEM = "In the source, what manages a Rust value?"
RETIRED_STEM = "When is a Rust value dropped according to the source?"
REFRESH_STEM = "Which Rust concept assigns each value exactly one owner?"
RESERVE_STEM = "How many owners apply to a Rust value?"
REJECTED_STEM = "Does a Rust value need two owners?"


class Gateway(BaseHTTPRequestHandler):
    mode = "generate-fail"
    exchanges = []

    def log_message(self, *args):
        pass

    def send_body(self, status, data, content_type="application/json"):
        self.exchanges.append((json.dumps(self.request_body, sort_keys=True), data, status))
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.end_headers()
        self.wfile.write(data.encode())

    def do_POST(self):
        self.request_body = data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert self.path == '/v1/chat/completions', self.path
        assert data['model'] == 'test-generation', data['model']
        assert self.headers.get('Authorization') == 'Bearer fake-generation'
        messages = data['messages']
        assert messages[0]['role'] == 'system'
        system = messages[0]['content']
        if self.mode == "plan":
            prompt = data["messages"][1]["content"]
            title, summary = "Ownership", "Rust ownership rules."
            if "编号原文" in prompt:
                section = {"start": 1, "title": title, "summary": summary}
                result = {"summary": summary, "topics": [{**section, "subtopics": [section]}]}
            else:
                fragments = json.loads(prompt.split("\n\n", 1)[1])
                child = {"title": title, "summary": summary,
                         "fragmentIds": [item['id'] for fragment in fragments for item in fragment['subtopics']]}
                result = {"topics": [{"title": title, "summary": summary,
                                     "fragmentIds": [item['id'] for item in fragments], "subtopics": [child]}]}
            return self.send_body(200, json.dumps({"choices": [{"message": {"content": json.dumps(result)}}]}))
        reviewing = system.startswith('你是选择题审核器')
        if self.mode == ('review-fail' if reviewing else 'generate-fail'):
            return self.send_body(403, json.dumps({
                "code": "INSUFFICIENT_BALANCE", "message": "Insufficient account balance",
            }))
        if reviewing:
            assert 'response_format' not in data
            candidate = json.loads(messages[1]['content'])
            expected = {'label': 'Ownership', 'level': 'section'}
            if self.mode == 'refresh':
                expected['previousStem'] = RETIRED_STEM
            assert candidate['knowledge'] == expected, candidate
            assert len(candidate['sourceSections']) == 1 and 'Each value has one owner' in candidate['sourceSections'][0]['text']
            passes = self.mode != 'reject' and candidate['question'] != REJECTED_STEM
            return self.send_body(200, json.dumps({
                "choices": [{"message": {"content": "1" if passes else "0"}}],
                "usage": {"prompt_tokens": 5, "completion_tokens": 1},
            }))
        if self.mode == 'refresh':
            user = json.loads(messages[1]['content'])
            if 'candidates' in user:
                assert 'questionLimit' not in user and user['candidateLimit'] == 30, user
                assert '分配更新题量' in system and '首次建库' not in system
                assert '建议上限' in system and '实际入库上限' not in system
                candidate, = user['candidates']
                assert candidate['covered'] and candidate['availableQuestions'] == 1, candidate
                assert 'mastery' not in candidate and 'sampleSize' not in candidate, candidate
                evidence = next(row for row in candidate['recentAnswers'] if row['stem'] == RETIRED_STEM)
                assert evidence['stem'] == RETIRED_STEM and evidence['passedPending']
                assert evidence['correctOption'] == 'When the owner leaves scope'
                assert evidence['answerHistory'] == ['At startup'] + ['When the owner leaves scope'] * 6 + ['At startup']
                result = {'allocations': [{'knowledgeId': candidate['knowledgeId'], 'count': 5,
                                           'previousQuestionId': evidence['questionId']}]}
            else:
                assert user['questionLimit'] == 5, user
                assert '为已有题库更新题目' in system and '首次建库' not in system
                assert 'Each value has one owner' in user['sourceText'] and STEM in user['avoidStems']
                assert 'mastery' not in user and 'sampleSize' not in user, user
                evidence = next(row for row in user['recentAnswers'] if row['questionId'] == user['previousQuestionId'])
                assert evidence['stem'] == RETIRED_STEM and evidence['passedPending']
                assert evidence['correctOption'] == 'When the owner leaves scope'
                assert evidence['answerHistory'] == ['At startup'] + ['When the owner leaves scope'] * 6 + ['At startup']
                result = {'questions': [
                    {'stem': REJECTED_STEM, 'options': ['Yes', 'No'], 'answer': 0, 'explain': 'A deliberately wrong candidate.'},
                    {'stem': REFRESH_STEM, 'options': ['Ownership', 'Randomness'],
                     'answer': 0, 'explain': 'Under ownership, each value has one owner.'},
                    {'stem': 'What happens to a value as its owner goes out of scope?',
                     'options': ['It is dropped', 'It persists forever'], 'answer': 0,
                     'explain': 'The owner leaving scope causes the value to be dropped.'},
                    {'stem': 'Can an owned Rust value have more than one owner?',
                     'options': ['No', 'Yes'], 'answer': 0, 'explain': 'Each value has one owner.'},
                    {'stem': 'Whose scope determines when the value is dropped?',
                     'options': ['The owner', 'Any unrelated variable'], 'answer': 0,
                     'explain': 'The owner is responsible for the value.'},
                ]}
            return self.send_body(200, json.dumps({"choices": [{"message": {"content": json.dumps(result)}}]}))
        suggested = 3 if self.mode == 'under-target' else 2
        assert '首次建库' in system and f'建议上限为 {suggested} 道' in system and '入库上限' not in system and '优先覆盖' in system
        assert '作答证据' not in messages[1]['content'] and '出题记忆' not in messages[1]['content']
        index = messages[1]["content"]
        found = re.search(r"^- (t_[0-9a-f]{24}:(sec_[0-9a-f]{16}):section) \| Ownership \| \2"
                          r"(?:｜PDF 第 [0-9]+-[0-9]+ 页)?$", index, re.M)
        assert found is not None, index
        target, key = found.groups()
        if not any(row["role"] == "tool" for row in messages):
            delta = {"tool_calls": [{
                "index": 0, "id": "tool-1",
                "function": {"name": "read_source", "arguments": json.dumps({"sectionId": key})},
            }]}
            reason = "tool_calls"
        else:
            assert any("Ownership" in row["content"] for row in messages if row["role"] == "tool")
            candidates = [
                (STEM, ["Ownership", "Randomness"], "Ownership manages each Rust value."),
                (RETIRED_STEM, ["When the owner leaves scope", "At startup"], "The owner goes out of scope."),
                (RESERVE_STEM, ["One", "Two"], "Each value has one owner."),
            ]
            if self.mode == 'under-target':
                candidates = candidates[:1]
            delta = {"content": json.dumps({"questions": [{
                "knowledgeId": target, "stem": stem, "options": options, "answer": 0, "explain": explain,
            } for stem, options, explain in candidates]})}
            reason = "stop"
        frame = json.dumps({"choices": [{"delta": delta, "finish_reason": reason}]})
        self.send_body(200, f"data: {frame}\n\ndata: [DONE]\n\n", "text/event-stream")


def wait(ctx, job_id):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        status = jobs.get_job(ctx, job_id)
        if status["state"] in {"fail", "done"}:
            return status
        time.sleep(0.025)
    raise RuntimeError(f"Timed out waiting for {job_id}")


async def upload(ctx, name="rust-test.md"):
    paragraph = "Ownership manages each Rust value. Each value has one owner, and is dropped when the owner goes out of scope.\n\n"
    text = "# Rust\n\n## Ownership\n\n" + paragraph * 180

    async def receive():
        return {"type": "http.request", "body": text.encode(), "more_body": False}

    return await uploads.upload_doc(ctx, Request({"type": "http"}, receive), name)


def check_trace(ctx, job, since):
    trace_id = job["traceId"]
    response = jobs.get_trace(ctx, trace_id)
    assert response.headers["cache-control"] == "no-store"
    rows = [json.loads(line) for line in response.body.splitlines()]
    assert b"fake-generation" not in response.body and b"fake-review" not in response.body
    data = [row for row in rows if row["event"] == "data"]
    requests = {row["spanId"]: json.dumps(row["payload"]["body"], sort_keys=True)
                for row in data if row["kind"] == "request"}
    responses = {row["spanId"]: row["payload"]["body"] for row in data if row["kind"] == "response"
                 and row["payload"]["complete"]}
    statuses = {row["spanId"]: row["attrs"]["status"] for row in rows
                if row["name"] == "model.request" and row["event"] == "end"}
    assert requests.keys() == responses.keys() == statuses.keys()
    actual = Counter((request, responses[span], statuses[span]) for span, request in requests.items())
    assert actual == Counter(Gateway.exchanges[since:]), "Trace did not match the gateway's request/response pairs"
    report = summarize(job_trace.path_for(ctx.runner.directory, trace_id))
    assert report["ignoredLines"] == 0 and report["dataEvents"] == dict(Counter(row["kind"] for row in data)), report
    return data


def check_generation_preview(root: Path) -> None:
    source = root / "preview.md"
    source.write_text("# Rust\n\n## Ownership\n\nEvery value has exactly one owner.\n", encoding="utf-8")
    before = set(root.iterdir())
    result = subprocess.run([workers.node(), runtime.WORKERS / "gen.mjs", f"--src={source}", "--dry-run"],
                            cwd=root, capture_output=True, encoding="utf-8", check=True)
    assert "Ownership" in result.stdout, result.stdout
    assert set(root.iterdir()) == before, "Dry run must not publish sections or update generation state"


def check_checkpoint_resume(root: Path, env: dict[str, str]) -> None:
    """Stop the actual worker immediately after the atomic checkpoint rename."""
    source = root / "resume.md"
    source.write_text("# Rust\n\n## Ownership\n\nEach value has one owner.\n", encoding="utf-8")
    interrupt = root / "interrupt.mjs"
    interrupt.write_text("""
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const rename = fs.renameSync;
fs.renameSync = (src, dest) => {
  rename(src, dest);
  if (!dest.endsWith('.checkpoint.json')) return;
  // A synchronous process.exit during pending I/O can abort in libuv on Windows.
  if (process.platform === 'win32') {
    fs.writeFileSync('checkpoint-interrupted', dest);
    process.kill(process.pid, 'SIGKILL');
  } else {
    process.exit(42);
  }
};
syncBuiltinESMExports();
""", encoding="utf-8")
    for mode, code in (("review-fail", "balance"), ("reject", "rejected"), ("pass", None)):
        Gateway.mode = mode
        folder = root / mode
        folder.mkdir()
        bank = folder / "bank.md"
        checkpoint = folder / "bank.md.checkpoint.json"

        def run(*args):
            return subprocess.run([workers.node(), *args, runtime.WORKERS / "gen.mjs", f"--src={source}",
                                   "--out=bank.md", "--per=1"], cwd=folder, env={**os.environ, **env},
                                  capture_output=True, encoding="utf-8", timeout=30)

        stopped = run("--import", interrupt.as_uri())
        if os.name == "nt":
            marker = folder / "checkpoint-interrupted"
            assert marker.is_file() and Path(marker.read_text(encoding="utf-8")).name == checkpoint.name
        expected_exit = 1 if os.name == "nt" else 42
        assert stopped.returncode == expected_exit and checkpoint.exists() and not bank.exists(), (stopped.stdout, stopped.stderr)
        if mode == "reject":  # Simulate an older checkpoint with only the full report on disk.
            state = json.loads(checkpoint.read_text(encoding="utf-8"))
            del state["results"][0]["review"]
            checkpoint.write_text(json.dumps(state), encoding="utf-8")
        elif mode == "review-fail":  # New checkpoints are self-contained.
            for report in (folder / "gen/memory/reviews").glob("*/*.json"):
                report.unlink()
        calls = len(Gateway.exchanges)
        resumed = run()
        assert not checkpoint.exists() and len(Gateway.exchanges) == calls, resumed.stdout
        if code:
            assert resumed.returncode == 1 and not bank.exists(), resumed.stdout
            failures = [json.loads(line.removeprefix("@@failure ")) for line in resumed.stdout.splitlines()
                        if line.startswith("@@failure ")]
            assert failures == [{"stage": "review", "code": code}], resumed.stdout
        else:
            assert resumed.returncode == 0 and bank.read_text(encoding="utf-8").count(STEM) == 1, resumed.stdout


def main():
    Gateway.exchanges.clear()
    with ThreadingHTTPServer(("127.0.0.1", 0), Gateway) as gateway, tempfile.TemporaryDirectory() as temp:
        thread = threading.Thread(target=gateway.serve_forever, daemon=True)
        thread.start()
        url = f"http://127.0.0.1:{gateway.server_port}/v1"
        # Even stale review overrides must not divert any model call.
        env = {"GEN_BASE_URL": url, "GEN_MODEL": "test-generation", "GEN_API_KEY": "fake-generation",
               "REVIEW_BASE_URL": url + "/obsolete", "REVIEW_MODEL": "test-review", "REVIEW_API_KEY": "fake-review"}
        root = Path(temp)
        check_generation_preview(root)
        check_checkpoint_resume(root, env)
        Gateway.exchanges.clear()
        for sub in ("docs", "plans", "banks", "jobs", "answers"):
            (root / sub).mkdir()
        ctx = create_runtime(root)
        try:
            with patch.dict(os.environ, env):
                doc_id = asyncio.run(upload(ctx))["docId"]
                bank = root / "banks" / f"{doc_id}.md"
                Gateway.mode = "plan"
                agentic = wait(ctx, generation.start_plan(ctx, generation.PlanInput(docId=doc_id, mode="agentic"))["job"])
                assert agentic["state"] == "done", agentic
                assert len(Gateway.exchanges) > 1
                check_trace(ctx, agentic, 0)
                plan = generation.start_plan(ctx, generation.PlanInput(docId=doc_id, mode="toc", summaries=False))
                planned = wait(ctx, plan["job"])
                assert planned["state"] == "done", planned
                saved_job = json.loads((ctx.runner.directory / f"{plan['job']}.json").read_text(encoding="utf-8"))
                assert not {"kind", "bankId", "plan"}.intersection(saved_job)
                assert planned["plan"] == documents.get_document(ctx, doc_id)["plan"]
                documents.import_topics(ctx, doc_id, documents.ImportTopicsInput(plan=plan["planId"]))
                request = generation.GenerateInput(docId=doc_id, plan=plan["planId"], topics=[0], per=1)
                Gateway.mode = "generate-fail"
                since = len(Gateway.exchanges)
                first = generation.start_generate(ctx, request)["jobs"][0]
                first = wait(ctx, first["id"])
                assert first["failure"] == {"stage": "generate", "code": "balance"}, first
                check_trace(ctx, first, since)
                assert not bank.exists()
                Gateway.mode = "review-fail"
                since = len(Gateway.exchanges)
                second = generation.retry_job(ctx, first["id"])["job"]
                assert generation.retry_job(ctx, first["id"])["job"]["id"] == second["id"]
                second = wait(ctx, second["id"])
                assert second["failure"] == {"stage": "review", "code": "balance"}, second
                check_trace(ctx, second, since)
                assert not bank.exists()
                Gateway.mode = "ok"
                since = len(Gateway.exchanges)
                final = wait(ctx, generation.retry_job(ctx, second["id"])["job"]["id"])
                assert final["state"] == "done" and final["progress"]["written"] == 3, final
                assert STEM in bank.read_text(encoding="utf-8")
                data = check_trace(ctx, final, since)
                tool, = [row["payload"] for row in data if row["kind"] == "tool-result"]
                next_request, = [row["payload"]["body"] for row in data if row["kind"] == "request"
                                 and any(message["role"] == "tool" for message in row["payload"]["body"]["messages"])]
                tool_message, = [message for message in next_request["messages"] if message["role"] == "tool"]
                call, = [call for message in next_request["messages"] for call in message.get("tool_calls", [])]
                assert tool["toolCallId"] == tool_message["tool_call_id"] == call["id"]
                assert tool["sectionId"] == json.loads(call["function"]["arguments"])["sectionId"]
                assert tool["content"] == tool_message["content"] and len(tool["content"]) > 16_384
                assert "Each value has one owner" not in "\n".join(ctx.runner.jobs[final["id"]]["lines"])
                trace = summarize(job_trace.path_for(ctx.runner.directory, final["traceId"]))
                assert trace["retryOfTraceId"] == second["traceId"] and trace["planTraceId"] == planned["traceId"], trace
                assert trace["model"]["completedRequests"] == 5 and trace["model"]["reportedInputTokens"] == 15, trace
                assert trace["review"]["outcomes"] == {"pass": 3}, trace
                _, _, report = reviews.review_report(ctx, final["id"])
                assert report["reviewer"] == env["GEN_MODEL"], report
                assert [row["verdict"] for row in report["reviewed"]] == ["pass", "pass", "pass"], report
                assert reviews.review_candidates(ctx, final["id"])["candidates"] == []
                failed_trace = summarize(job_trace.path_for(ctx.runner.directory, second["traceId"]))
                assert failed_trace["review"]["failureCodes"] == {"balance": 3}, failed_trace
                topic_id = planned['plan']['topics'][0]['id']
                original = bank.read_text(encoding='utf-8')
                assert RESERVE_STEM in original
                qid, retired_qid, reserve_qid = re.findall(r'^\^ (\S+)$', original, re.M)
                partial = answers.AnswersInput(v=2, bankId=doc_id, events=[
                    *[answers.AnswerEventInput(id=f'retired-{i}', type='answer', runId='run-study', topic=topic_id,
                                               qid=retired_qid, right=right, choice=1 if right else 2)
                      for i, right in enumerate([False, True, True, True, True, True, True])],
                    answers.AnswerEventInput(id='first-wrong', type='answer', runId='run-study', topic=topic_id,
                                             qid=qid, right=False, choice=2),
                    *[answers.AnswerEventInput(id=f'first-passed-{i}', type='answer', runId='run-study', topic=topic_id,
                                               qid=qid, right=True, choice=1)
                      for i in range(4)],
                    answers.AnswerEventInput(id='due-review', type='answer', runId='run-study', topic=topic_id,
                                             qid=retired_qid, right=False, choice=2, review=True, answeredAt=1000),
                ])
                trigger = answers.AnswersInput(v=3, bankId=doc_id, events=[
                    answers.AnswerEventInput(id='reserve-first', type='answer', runId='run-study', topic=topic_id,
                                             qid=reserve_qid, right=False, choice=2, refill=True),
                ])
                Gateway.mode = 'refresh'
                since = len(Gateway.exchanges)
                assert answers.save_answers(ctx, partial)['written'] == len(partial.events)
                assert not any(job.get('trigger') for job in jobs.list_jobs(ctx))
                with patch.dict(os.environ, {'GEN_API_KEY': ''}), patch.object(ctx.runner, 'wakeup', threading.Event()):
                    assert answers.save_answers(ctx, trigger)['written'] == 1
                    refills.recover_study_refills(ctx)
                    assert not any(job.get('trigger') for job in jobs.list_jobs(ctx))
                    stop = threading.Event()
                    recovery = threading.Thread(target=refills.run_study_refill_recovery, args=(ctx, stop), daemon=True)
                    recovery.start()
                    try:
                        model_settings.save_config(ctx, model_settings.ConfigInput(baseUrl=url, model=env['GEN_MODEL'], key=env['GEN_API_KEY']))
                        deadline = time.monotonic() + 15
                        automatic = []
                        while time.monotonic() < deadline:
                            automatic = [job for job in jobs.list_jobs(ctx) if job.get('trigger') == 'study-refill']
                            if automatic:
                                break
                            time.sleep(0.025)
                        auto, = automatic
                        auto = wait(ctx, auto['id'])
                    finally:
                        stop.set()
                        ctx.runner.wakeup.set()
                        recovery.join(timeout=5)
                assert auto['topic'] == 0
                assert auto['state'] == 'done' and auto['progress']['written'] == 4, auto
                check_trace(ctx, auto, since)
                auto_trace = summarize(job_trace.path_for(ctx.runner.directory, auto["traceId"]))
                assert auto_trace["review"]["outcomes"] == {"pass": 4, "reject": 1}, auto_trace
                updated = bank.read_text(encoding='utf-8')
                assert STEM in updated and REFRESH_STEM in updated
                assert REJECTED_STEM not in updated
                catalog = json.loads((root / 'memory' / doc_id / f'{topic_id}.questions.json').read_text(encoding='utf-8'))
                (target_id, target_record), = catalog['knowledge'].items()
                chapter, section, knowledge = target_id.split(':')
                assert chapter == topic_id and knowledge == 'section'
                assert target_record['target'] == {'chapterId': chapter, 'sectionId': section, 'knowledgeId': knowledge,
                                                   'sourceId': section, 'level': 'section'}
                question_ids = re.findall(r'^\^ (\S+)$', updated, re.M)
                assert len(question_ids) == 7 and question_ids[:3] == [qid, retired_qid, reserve_qid]
                batch_file = root / 'memory' / doc_id / f'{topic_id}.batch.json'
                batch = json.loads(batch_file.read_text(encoding='utf-8'))
                assert batch == {'after': len(partial.events) + 1, 'qids': question_ids[3:]}, batch
                assert re.findall(r'^~ (\S+)$', updated, re.M) == [target_id] * len(question_ids)
                assert set(target_record['questions']) == set(question_ids)
                assert all(question['sectionIds'] == [section] for question in target_record['questions'].values())
                progress = json.loads((root / 'memory' / doc_id / f'{topic_id}.progress.json').read_text(encoding='utf-8'))
                uses = progress['agentUses']
                assert list(uses) == [retired_qid] and uses[retired_qid]['step'] == 0, uses
                packet = json.loads(banks.get_bank(ctx, doc_id, study=True).body)
                assert packet['agentQuestions'][topic_id] == uses
                expired = answer_store.feedback(ctx.paths.answers, doc_id, topic_id, 0,
                                                        include_retired=True, uses=uses, now=uses[retired_qid]['dueAt'])
                assert retired_qid not in expired['retiredQids']
                assert progress['stats'][qid]['bad'] == 1 and progress['stats'][retired_qid]['ok'] == 6, progress
                assert progress['stats'][retired_qid]['bad'] == 2, progress
                retired_stats = progress['stats'][retired_qid]
                retired_answers = [row for row in expired['records'] if row['qid'] == retired_qid]
                assert retired_stats['attempts'] == [row['choice'] for row in retired_answers]
                assert retired_stats['lastAnswerSeq'] == retired_answers[-1]['seq']
                assert 'recent' not in retired_stats and 'windowReady' not in progress, progress
                assert answers.save_answers(ctx, trigger)['written'] == 0
                old_attempt = trigger.events[0].model_copy(update={'id': 'old-after-publish'})
                assert answers.save_answers(ctx, trigger.model_copy(update={'events': [old_attempt]}))['written'] == 1
                refills.recover_study_refills(ctx)
                assert len([job for job in jobs.list_jobs(ctx) if job.get('trigger') == 'study-refill']) == 1
                assert generation.start_generate(ctx, request)['jobs'] == []

                exercise = QuestionDraft(stem='Edited ownership question?', options=['Ownership', 'Randomness'], answer=0)
                protected = [batch_file.with_name(f'{topic_id}.{part}.json') for part in ('source', 'progress')]
                before_edit = [path.read_bytes() for path in protected]
                latest = batch['qids'][0]
                latest_edit = banks.edit_question(ctx, doc_id, topic_id, latest, banks.QuestionChange(draft=exercise))
                revised = json.loads(batch_file.read_text(encoding='utf-8'))
                assert revised == {**batch, 'qids': [*batch['qids'], latest_edit['qid']]}, revised
                new_attempt = trigger.events[0].model_copy(update={
                    'id': 'new-after-publish', 'qid': latest_edit['qid'], 'refill': False,
                })
                assert answers.save_answers(ctx, trigger.model_copy(update={'events': [new_attempt]}))['written'] == 1
                assert not pending_batches(ctx.paths, doc_id, [topic_id], answer_store.MAX_SEQ)
                status = banks.edit_question(ctx, doc_id, topic_id, qid, banks.QuestionChange(disabled=True))
                assert status['qid'] == qid and status['disabled'] and '! 停用' in bank.read_text(encoding='utf-8')
                assert banks.edit_question(ctx, doc_id, topic_id, qid, banks.QuestionChange(disabled=False))['disabled'] is False
                edited_original = exercise.model_copy(update={'stem': 'Revised original ownership question?'})
                edit = banks.edit_question(ctx, doc_id, topic_id, qid, banks.QuestionChange(draft=edited_original))
                assert edit['qid'] != qid and not edit['disabled']
                assert [path.read_bytes() for path in protected] == before_edit, 'editing must not rewrite source or progress'
                assert json.loads(batch_file.read_text(encoding='utf-8')) == revised
                assert f"^ {edit['qid']}\n" in bank.read_text(encoding='utf-8')
                assert banks.get_question_source(ctx, doc_id, topic_id, edit['qid'])['source']['sections']
                assert banks.get_question_source(ctx, doc_id, topic_id, qid)['source']['sections']
                attempts = answer_store.feedback(ctx.paths.answers, doc_id, topic_id, 0)['records']
                assert any(row['qid'] == qid for row in attempts)
                assert all(row['qid'] != edit['qid'] for row in attempts)

                candidates = reviews.review_candidates(ctx, second['id'])['candidates']
                assert len(candidates) == 3 and all(row['verdict'] == 'pending' and row['sources'] for row in candidates)
                candidate_id = candidates[0]['id']
                section_id = candidates[0]['sources'][0]['id']
                full = reviews.candidate_source(ctx, second['id'], candidate_id, section_id)['section']
                assert len(full['text']) > 16_384 and 'Each value has one owner' in full['text']
                review_draft = QuestionDraft(stem='Individual retry ownership question?', options=['Ownership', 'Randomness'], answer=0)
                retry = reviews.CandidateReviewInput(draft=review_draft)
                # Legacy review credentials alone must not authorize a retry.
                with patch.dict(os.environ, {'GEN_API_KEY': ''}), patch.object(ctx.paths, 'config_file', root / 'unset.json'):
                    try:
                        reviews.start_candidate_review(ctx, second['id'], candidate_id, retry)
                    except HTTPException as error:
                        assert error.status_code == 400 and '全局模型' in error.detail, error
                    else:
                        raise AssertionError('Re-review started without a global model')
                Gateway.mode = 'reject'
                since = len(Gateway.exchanges)
                review = reviews.start_candidate_review(ctx, second['id'], candidate_id, retry)
                rejected = wait(ctx, review['job']['id'])
                assert rejected['state'] == 'done' and rejected['progress']['written'] == 0, rejected
                check_trace(ctx, rejected, since)
                assert json.loads(batch_file.read_text(encoding='utf-8')) == revised
                assert 'Individual retry ownership question?' not in bank.read_text(encoding='utf-8')
                assert reviews.review_candidates(ctx, second['id'])['candidates'][0]['verdict'] == 'reject'

                Gateway.mode = 'ok'
                since = len(Gateway.exchanges)
                edited_draft = review_draft.model_copy(update={'stem': 'Approved individual retry ownership question?'})
                review = reviews.start_candidate_review(ctx, second['id'], candidate_id, reviews.CandidateReviewInput(draft=edited_draft))
                approved = wait(ctx, review['job']['id'])
                assert approved['state'] == 'done' and approved['progress']['written'] == 1, approved
                check_trace(ctx, approved, since)
                assert edited_draft.stem in bank.read_text(encoding='utf-8')
                approved_candidate = reviews.review_candidates(ctx, second['id'])['candidates'][0]
                assert approved_candidate['verdict'] == 'pass'
                assert approved_candidate['id'] == candidate_id != approved_candidate['qid']
                assert reviews.candidate_source(ctx, second['id'], candidate_id, section_id)['section'] == full
                assert banks.get_question_source(ctx, doc_id, topic_id, approved_candidate['qid'])['source']['sections']
                review_batch = json.loads(batch_file.read_text(encoding='utf-8'))
                assert review_batch['qids'] == [approved_candidate['qid']] and review_batch['after'] > batch['after']
                assert pending_batches(ctx.paths, doc_id, [topic_id], answer_store.MAX_SEQ) == {topic_id}
                assert generation.start_generate(ctx, request)['jobs'] == []
                attempt = new_attempt.model_copy(update={'id': 'answer-approved', 'qid': approved_candidate['qid']})
                assert answers.save_answers(ctx, trigger.model_copy(update={'events': [attempt]}))['written'] == 1
                assert not pending_batches(ctx.paths, doc_id, [topic_id], answer_store.MAX_SEQ)
                short_doc = asyncio.run(upload(ctx, "rust-short-test.md"))["docId"]
                short_plan = generation.start_plan(ctx, generation.PlanInput(docId=short_doc, mode="toc", summaries=False))
                assert wait(ctx, short_plan["job"])["state"] == "done"
                documents.import_topics(ctx, short_doc, documents.ImportTopicsInput(plan=short_plan["planId"]))
                Gateway.mode = "under-target"
                since = len(Gateway.exchanges)
                short_request = generation.GenerateInput(docId=short_doc, plan=short_plan["planId"], topics=[0], per=2)
                short_job = wait(ctx, generation.start_generate(ctx, short_request)["jobs"][0]["id"])
                assert short_job["state"] == "done" and short_job["progress"]["written"] == 1, short_job
                assert len(check_trace(ctx, short_job, since)) == 7  # Two generation requests, a tool result, and one review request.
                print('Single-model routing, editing, suspension, restoration, and candidate re-review passed.')
                print("Offline worker integration passed (planning, round-trip model and tool traces, retries, refill, answer history).")
        finally:
            gateway.shutdown()


if __name__ == "__main__":
    main()
