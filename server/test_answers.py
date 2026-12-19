import json
from pathlib import Path

from server import answer_store, answers
from server.test_support import RuntimeTestCase


class AnswerPersistenceTests(RuntimeTestCase):
    def test_run_totals_match_queued_ids_by_bank(self):
        root = self.ctx.paths.answers
        events = [dict(id=key, type='answer', topic='topic', qid='q', runId='run', right=True, choice=1)
                  for key in ['sent', 'in-flight']]
        for bank in ('book', 'other'):
            answer_store.write(root, bank, events)
        rows = answers.match_answer_runs(self.ctx, [('book', 'in-flight'), ('book', 'queued')])
        by_bank = {row['bankId']: row for row in rows}
        self.assertEqual(by_bank['book']['total'], 2)
        self.assertEqual(by_bank['book']['syncedIds'], ['in-flight'])
        self.assertNotIn('syncedIds', by_bank['other'])
        self.assertTrue(all('syncedIds' not in row for row in answers.list_answer_runs(self.ctx)))

    def test_study_cycles_match_the_game(self) -> None:
        fixture = Path(__file__).resolve().parents[1] / 'tests/fixtures/study-cycles.json'
        root = self.ctx.paths.answers
        for row in json.loads(fixture.read_text(encoding='utf-8')):
            qid, expected = row['qid'], row['expected']
            with self.subTest(qid=qid):
                events = [dict(event, topic='cycles', qid=qid) for event in row['events']]
                self.assertEqual(answer_store.write(root, 'book', events), len(events))
                snapshot = answer_store.feedback(root, 'book', 'cycles', 0, include_retired=True,
                                                 uses={qid: row['use']}, now=row['now'])
                self.assertEqual(qid in snapshot['retiredQids'], expected != 'active')
                self.assertEqual(qid in snapshot['passedCycles'], expected == 'passed')
                self.assertEqual(qid in snapshot['coolingQids'], expected == 'cooling')

    def test_retry_is_idempotent_but_distinct_events_are_kept(self) -> None:
        payload = answers.AnswersInput.model_validate({
            "v": 2,
            "bankId": "rust-book",
            "events": [
                {"id": "event-1", "type": "answer", "topic": "基础", "qid": "q1", "right": True, "choice": 1, "runId": "run-demo"},
            ],
        })

        first = answers.save_answers(self.ctx, payload)
        retry = answers.save_answers(self.ctx, payload)
        second_event = answers.AnswersInput.model_validate({
            **payload.model_dump(),
            "events": [{**payload.events[0].model_dump(), "id": "event-2"}],
        })
        second = answers.save_answers(self.ctx, second_event)

        rows = answer_store.details(self.ctx.paths.answers, 'rust-book', 'run-demo', answer_store.MAX_SEQ, 100)
        self.assertEqual(first["written"], 1)
        self.assertEqual(retry["written"], 0)
        self.assertEqual(second["written"], 1)
        self.assertEqual({row["clientId"] for row in rows}, {"event-1", "event-2"})
        self.assertEqual(len(rows), 2)

    def test_review_preserves_each_attempts_order_and_original_choice(self) -> None:
        event = dict(type='answer', topic='基础', qid='q1', right=False, choice=2, runId='run-order')
        events = [dict(event, id='old'), dict(event, id='a', optionOrder=[1, 2, 0]),
                  dict(event, id='b', optionOrder=[2, 0, 1])]
        answers.save_answers(self.ctx, answers.AnswersInput(v=4, bankId='demo', events=events))
        rows = answer_store.details(self.ctx.paths.answers, 'demo', 'run-order', answer_store.MAX_SEQ, 100)
        self.assertEqual([(r['choice'], r['optionOrder']) for r in rows], [(2, [2, 0, 1]), (2, [1, 2, 0]), (2, None)])
        for invalid in ([1, 1], [1, 2], [0, True], [0, 1, 2, 3, 4]):
            with self.assertRaises(ValueError):
                answers.AnswerEventInput(**event, id='bad', optionOrder=invalid)

    def test_endless_retry_is_only_visible_in_run_history(self) -> None:
        base = dict(type='answer', topic='基础', qid='q1', runId='run-retry')
        events = [dict(base, id='first', right=False, choice=2, optionOrder=[1, 0]),
                  dict(base, id='again', right=True, choice=1, optionOrder=[0, 1], historyOnly=True)]
        payload = answers.AnswersInput(v=5, bankId='demo', events=events)
        self.assertEqual(answers.save_answers(self.ctx, payload)['written'], 2)
        self.assertEqual(answers.save_answers(self.ctx, payload)['written'], 0)
        store, root = answer_store, self.ctx.paths.answers
        rows = store.details(root, 'demo', 'run-retry', answer_store.MAX_SEQ, 100)
        self.assertEqual([(r['type'], r['right'], r['optionOrder']) for r in rows],
                         [('answer', True, [0, 1]), ('answer', False, [1, 0])])
        self.assertEqual([r['id'] for r in store.progress_events(root)], ['first'])
        self.assertEqual([r['choice'] for r in store.feedback(root, 'demo', '基础', 0)['records']], [2])
        with self.assertRaises(ValueError):
            answers.AnswerEventInput(**events[1], refill=True)

    def test_answer_choice_is_required_and_bounded(self) -> None:
        base = {"v": 2, "bankId": "rust-book", "events": [
            {"id": "event", "type": "answer", "topic": "基础", "qid": "q1", "right": False, "choice": 5},
        ]}
        with self.assertRaises(Exception):
            answers.AnswersInput.model_validate(base)
        base["events"][0].pop("choice")
        parsed_missing = answers.AnswersInput.model_validate({**base, "events": [
            {"id": "event", "type": "answer", "topic": "基础", "qid": "q1", "right": False},
        ]})
        with self.assertRaises(Exception):
            answers.save_answers(self.ctx, parsed_missing)
        base["events"][0]["choice"] = 3
        parsed = answers.AnswersInput.model_validate(base)
        self.assertEqual(parsed.events[0].choice, 3)

    def test_agent_use_expires_into_a_new_regular_cycle(self) -> None:
        bank, topic, qid = 'rust-book', 'Ownership', 'q1'

        def answer(event_id, right=True, **fields):
            answer_store.write(self.ctx.paths.answers, bank, [{
                'id': event_id, 'type': 'answer', 'topic': topic, 'qid': qid,
                'right': right, 'choice': 1 if right else 2, **fields,
            }])

        def snapshot(now, uses=None):
            return answer_store.feedback(self.ctx.paths.answers, bank, topic, 0, include_retired=True, uses=uses, now=now)

        for i in range(3):
            answer(f'first-{i}')
        self.assertEqual(snapshot(10)['passedCycles'], {qid: {'step': -1}})
        uses = {qid: {'dueAt': 100, 'step': 0}}
        self.assertEqual(snapshot(99, uses)['coolingQids'], [qid])
        self.assertEqual(snapshot(99, uses)['passedCycles'], {})
        self.assertEqual(snapshot(100, uses)['retiredQids'], [])
        answer('before-return', cycleAt=100, answeredAt=99)
        answer('late-review', False, review=True, answeredAt=100)
        for i in range(2):
            answer(f'returned-{i}', cycleAt=100, answeredAt=100)
        self.assertEqual(snapshot(101, uses)['retiredQids'], [])
        answer('returned-2', cycleAt=100, answeredAt=101)
        renewed = snapshot(101, uses)
        self.assertEqual(renewed['passedCycles'], {qid: {'cycleAt': 100, 'step': 0}})
        self.assertEqual(len(renewed['records']), 8)
        answer_store.write(self.ctx.paths.answers, bank, [{'id': 'reset', 'type': 'reset', 'topic': topic, 'qid': qid}])
        for i in range(3):
            answer(f'after-reset-{i}')
        self.assertEqual(snapshot(102, {qid: {'step': 1, 'dueAt': 200}})['passedCycles'], {qid: {'step': -1, 'resetId': 'reset'}})

    def test_progress_migration_keeps_scopes_and_reset_order(self) -> None:
        for bank, event_id, kind, choice in [
            ('bank-a', 'same-id', 'answer', 1), ('bank-b', 'same-id', 'answer', 2),
            ('bank-b', 'reset-b', 'reset', None), ('bank-b', 'after', 'answer', 3),
        ]:
            answers.save_answers(self.ctx, answers.AnswersInput(v=2, bankId=bank, events=[
                answers.AnswerEventInput(id=event_id, runId='run-test', type=kind,
                                         topic='Same chapter', qid='same-qid',
                                         right=None if choice is None else choice == 1, choice=choice),
            ]))
        response = answers.answer_progress_events(self.ctx)
        rows = json.loads(response.body)
        self.assertEqual(response.headers['Cache-Control'], 'no-store')
        self.assertEqual([(row['bankId'], row['id'], row['type'], row['choice']) for row in rows], [
            ('bank-a', 'same-id', 'answer', 1), ('bank-b', 'same-id', 'answer', 2),
            ('bank-b', 'reset-b', 'reset', None), ('bank-b', 'after', 'answer', 3),
        ])

    def test_archive_run_marks_every_event_in_that_run(self) -> None:
        payload = answers.AnswersInput.model_validate({
            "v": 2,
            "bankId": "rust-book",
            "events": [
                {"id": "event-1", "type": "answer", "topic": "基础", "qid": "q1", "right": True, "choice": 1, "runId": "run-demo"},
                {"id": "event-2", "type": "answer", "topic": "基础", "qid": "q2", "right": False, "choice": 2, "runId": "run-demo"},
                {"id": "event-3", "type": "answer", "topic": "基础", "qid": "q3", "right": True, "choice": 1, "runId": "run-other"},
            ],
        })
        answers.save_answers(self.ctx, payload)

        archive = answers.AnswersInput(v=2, bankId='rust-book', events=[
            answers.AnswerEventInput(id='archive', type='archive', runId='run-demo'),
        ])
        answers.save_answers(self.ctx, archive)
        answers.save_answers(self.ctx, archive)
        archived = answer_store.runs(self.ctx.paths.answers, True, answer_store.MAX_SEQ, 100)
        current = answer_store.runs(self.ctx.paths.answers, False, answer_store.MAX_SEQ, 100)
        self.assertEqual([(row['total'], row['correct']) for row in archived], [(2, 1)])
        self.assertEqual([row['runId'] for row in current], ['run-other'])

    def test_late_upload_appends_choices_in_order_and_keeps_run_archived(self) -> None:
        def upload(run, choices):
            return answers.save_answers(self.ctx, answers.AnswersInput(v=2, bankId='rust-book', events=[
                answers.AnswerEventInput(id=f'{run}-{i}', type='answer', runId=run,
                                         topic='Basics', qid='q1', right=choice == 1, choice=choice)
                for i, choice in enumerate(choices)
            ]))

        upload('run-first', [1, 2, 3, 1])
        marker = answers.AnswerEventInput(id='archive', type='archive', runId='run-second')
        answers.save_answers(self.ctx, answers.AnswersInput(v=2, bankId='rust-book', events=[marker]))
        upload('run-second', [1, 2, 2, 2])
        self.assertEqual(upload('run-second', [1, 2, 2, 2])['written'], 0)
        rows = answer_store.details(self.ctx.paths.answers, 'rust-book', 'run-second', answer_store.MAX_SEQ, 100)
        self.assertEqual([row['choice'] for row in reversed(rows)], [1, 2, 2, 2])
        archived = answer_store.runs(self.ctx.paths.answers, True, answer_store.MAX_SEQ, 100)
        self.assertEqual([(row['total'], row['correct']) for row in archived], [(4, 1)])
        self.assertEqual({r['runId'] for r in answer_store.runs(self.ctx.paths.answers, False, answer_store.MAX_SEQ, 100)}, {'run-first'})

    def test_history_keeps_50_runs_across_banks_and_archive_without_losing_feedback(self) -> None:
        old = {'id': 'event-0', 'type': 'answer', 'runId': 'run-0', 'topic': 'Basics',
               'qid': 'q1', 'choice': 1, 'right': True, 'archived': True}
        for i in range(51):
            event = {**old, 'id': f'event-{i}', 'runId': f'run-{i}', 'archived': i % 2 == 0}
            self.assertEqual(answer_store.write(self.ctx.paths.answers, f'bank-{i % 2}', [event]), 1)
        recent = answers.list_answer_runs(self.ctx, False) + answers.list_answer_runs(self.ctx, True)
        self.assertEqual({row['runId'] for row in recent}, {f'run-{i}' for i in range(1, 51)})
        self.assertEqual(answer_store.details(self.ctx.paths.answers, 'bank-0', 'run-0', answer_store.MAX_SEQ, 100), [])
        self.assertEqual(answer_store.write(self.ctx.paths.answers, 'bank-0', [old]), 0)
        feedback = answer_store.feedback(self.ctx.paths.answers, 'bank-0', 'Basics', 0)
        self.assertEqual(len(feedback['records']), 26)
        self.assertEqual(len(answer_store.progress_events(self.ctx.paths.answers)), 51)

    def test_history_limit_applies_when_opening_an_old_database(self) -> None:
        with answer_store.connect(self.ctx.paths.answers) as db, db:
            for i in range(53):
                answer_store.append(db, 'words', {
                    'id': f'event-{i}', 'type': 'answer', 'topic': 'Basics', 'qid': 'q1',
                    'runId': f'run-{i}', 'choice': 1, 'right': True,
                }, '')
            db.execute('ALTER TABLE answers DROP COLUMN review')
            db.execute('ALTER TABLE answers DROP COLUMN answeredAt')
            db.execute('ALTER TABLE answers DROP COLUMN cycleAt')
            db.execute('ALTER TABLE answers DROP COLUMN optionOrder')
            db.execute('PRAGMA user_version = 4')
        self.assertEqual([row['runId'] for row in answers.list_answer_runs(self.ctx)],
                         [f'run-{i}' for i in range(52, 2, -1)])
        self.assertEqual(len(answer_store.progress_events(self.ctx.paths.answers)), 53)
