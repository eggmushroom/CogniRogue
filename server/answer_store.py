"""The local ledger: events own attempts, runs own archive state."""

import json
import sqlite3
import time
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path

from .study_rules import ANSWER_RUN_LIMIT, RETIRE_MARGIN, is_document_topic

MAX_SEQ = (1 << 63) - 1

SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
    bankId TEXT NOT NULL, runId TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0,
    latest INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL DEFAULT '',
    total INTEGER NOT NULL DEFAULT 0, correct INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (bankId, runId)
);
CREATE INDEX IF NOT EXISTS run_list ON runs (archived, latest DESC);
CREATE TABLE IF NOT EXISTS answers (
    seq INTEGER PRIMARY KEY, bankId TEXT NOT NULL, clientId TEXT NOT NULL,
    runId TEXT, topic TEXT NOT NULL, qid TEXT NOT NULL, type TEXT NOT NULL,
    choice INTEGER, right INTEGER, at TEXT NOT NULL,
    UNIQUE (bankId, clientId)
);
CREATE INDEX IF NOT EXISTS by_run ON answers (bankId, runId, seq DESC);
CREATE INDEX IF NOT EXISTS by_topic ON answers (bankId, topic, seq);
CREATE INDEX IF NOT EXISTS by_question ON answers (bankId, qid, seq);
CREATE TABLE IF NOT EXISTS study_refill_intents (
    bankId TEXT NOT NULL, topicId TEXT NOT NULL, seq INTEGER NOT NULL,
    PRIMARY KEY (bankId, topicId)
);
CREATE TABLE IF NOT EXISTS document_operations (transactionId TEXT PRIMARY KEY);
"""


def archive(db, bank_id, run_id):
    db.execute("INSERT INTO runs (bankId, runId, archived) VALUES (?, ?, 1) "
               "ON CONFLICT (bankId, runId) DO UPDATE SET archived = 1", (bank_id, run_id))


def append(db, bank_id, event, at, *, allow_refill=True):
    run_id = event.get('runId')
    if run_id and (event.get('archived') or event['type'] == 'archive'):
        archive(db, bank_id, run_id)
    if event['type'] == 'archive':
        return 0
    # 单独标记无尽重答，让学习进度和补题查询仍然只读首答。
    kind = 'retry' if event.get('historyOnly') else event['type']
    cursor = db.execute("""
        INSERT INTO answers (bankId, clientId, runId, topic, qid, type, choice, right, at, review, answeredAt, cycleAt, optionOrder)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (bankId, clientId) DO NOTHING
    """, (bank_id, event.get('clientId', event['id']), run_id, event['topic'], event['qid'],
          kind, event.get('choice'), event.get('right'), at, int(bool(event.get('review'))), event.get('answeredAt'),
          event.get('cycleAt'), json.dumps(event['optionOrder']) if event.get('optionOrder') else None))
    if cursor.rowcount and run_id:
        db.execute("""
            INSERT INTO runs (bankId, runId, latest, at, total, correct) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (bankId, runId) DO UPDATE SET latest = excluded.latest, at = excluded.at,
                total = total + excluded.total, correct = correct + excluded.correct
        """, (bank_id, run_id, cursor.lastrowid, at, int(event['type'] == 'answer'), int(bool(event.get('right')))))
    if (allow_refill and cursor.rowcount and kind == 'answer' and event.get('refill')
            and is_document_topic(event['topic'])):
        db.execute("""
            INSERT INTO study_refill_intents VALUES (?, ?, ?)
            ON CONFLICT(bankId, topicId) DO UPDATE SET seq = excluded.seq
        """, (bank_id, event['topic'], cursor.lastrowid))
    return cursor.rowcount


def migrate(db, root):
    # Keep the original files. The schema version and the import commit together.
    for directory in root.iterdir():
        if not directory.is_dir() or directory.name.startswith('.'):
            continue
        rows = []
        for path in directory.glob('*.json'):
            event = json.loads(path.read_text(encoding='utf-8'))
            rows.append({'id': path.stem, **event})
        for path in (directory / 'questions').glob('*.json'):
            rows.extend(json.loads(path.read_text(encoding='utf-8'))['events'])
        for event in sorted(rows, key=lambda row: (row.get('at', ''), row['id'])):
            if event.get('type') in ('answer', 'reset') and event.get('qid') and event.get('topic'):
                append(db, directory.name, event, event.get('at', ''))
        for path in (directory / '.runs').glob('*.json'):
            archive(db, directory.name, json.loads(path.read_text(encoding='utf-8'))['runId'])


def prune_run_history(db):
    expired = "SELECT bankId, runId FROM runs WHERE latest > 0 ORDER BY latest DESC LIMIT -1 OFFSET ?"
    # The learning ledger needs the attempts and their original sequence, not the expired run.
    db.execute(f"UPDATE answers SET runId = NULL WHERE (bankId, runId) IN ({expired})", (ANSWER_RUN_LIMIT,))
    db.execute(f"DELETE FROM runs WHERE (bankId, runId) IN ({expired})", (ANSWER_RUN_LIMIT,))


@contextmanager
def connect(root: Path):
    root.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(root / 'ledger.sqlite3', timeout=10)) as db:
        db.row_factory = sqlite3.Row
        if db.execute('PRAGMA user_version').fetchone()[0] < 11:
            db.executescript(SCHEMA)
            with db:
                db.execute('BEGIN IMMEDIATE')
                version = db.execute('PRAGMA user_version').fetchone()[0]
                if version < 7:
                    db.execute('ALTER TABLE answers ADD COLUMN review INTEGER NOT NULL DEFAULT 0')
                    db.execute('ALTER TABLE answers ADD COLUMN answeredAt INTEGER')
                if version < 8:
                    db.execute('ALTER TABLE answers ADD COLUMN cycleAt INTEGER')
                if version < 11:
                    db.execute('ALTER TABLE answers ADD COLUMN optionOrder TEXT')
                if version == 0:
                    migrate(db, root)
                if version < 5:
                    db.execute('CREATE INDEX IF NOT EXISTS recent_runs ON runs (latest DESC) WHERE latest > 0')
                    prune_run_history(db)
                if version < 9:
                    if db.execute("SELECT 1 FROM sqlite_master WHERE name = 'study_refill_pending'").fetchone():
                        db.execute("""
                            INSERT OR IGNORE INTO study_refill_intents
                            SELECT p.bankId, p.topicId, MAX(a.seq) FROM study_refill_pending p
                            JOIN answers a ON a.bankId = p.bankId AND a.topic = p.topicId
                                AND a.qid = p.qid AND a.type = 'answer'
                            GROUP BY p.bankId, p.topicId
                        """)
                        db.execute('DROP TABLE study_refill_pending')
                    db.execute('DROP TABLE IF EXISTS topic_refreshes')
                db.execute('PRAGMA user_version = 11')
        yield db


def write(root, bank_id, events, *, allow_refill=True):
    with connect(root) as db, db:
        at = datetime.now(timezone.utc).isoformat()
        written = sum(append(db, bank_id, event, at, allow_refill=allow_refill) for event in events)
        if written:
            prune_run_history(db)
        return written


def runs(root, archived, before, limit, pending=()):
    with connect(root) as db:
        # Read counts and acknowledgements from the same snapshot, even during an upload.
        db.execute('BEGIN')
        rows = [dict(row) for row in db.execute("""
            SELECT bankId, runId, latest, at, total, correct FROM runs
            WHERE archived = ? AND latest <= ? AND latest > 0 ORDER BY latest DESC LIMIT ?
        """, (archived, before, limit))]
        if rows and pending:
            by_run = {(row['bankId'], row['runId']): row for row in rows}
            for bank, run, event in db.execute("""
                SELECT a.bankId, a.runId, a.clientId FROM json_each(?) p
                JOIN answers a ON a.bankId = json_extract(p.value, '$[0]')
                              AND a.clientId = json_extract(p.value, '$[1]')
            """, (json.dumps(pending),)):
                if (bank, run) in by_run:
                    by_run[bank, run].setdefault('syncedIds', []).append(event)
        return rows


def details(root, bank_id, run_id, before, limit):
    with connect(root) as db:
        rows = db.execute("""
            SELECT seq, clientId, bankId, runId, topic, qid,
                   CASE type WHEN 'retry' THEN 'answer' ELSE type END AS type, choice, right, at, optionOrder
            FROM answers WHERE bankId = ? AND runId = ? AND seq < ? ORDER BY seq DESC LIMIT ?
        """, (bank_id, run_id, before, limit))
        return [{**dict(row), 'id': str(row['seq']), 'right': bool(row['right']),
                 'optionOrder': json.loads(row['optionOrder']) if row['optionOrder'] else None} for row in rows]


def feedback(root, bank_id, topic_id, after, *, include_retired=False, uses=None, now=None):
    with connect(root) as db:
        db.execute('BEGIN')
        rows = [dict(row) for row in db.execute("""
            SELECT seq, qid, type, choice, right FROM answers
            WHERE bankId = ? AND topic = ? AND seq > ? AND type IN ('answer', 'reset') ORDER BY seq
        """, (bank_id, topic_id, after))]
        snapshot = {'v': 3, 'topicId': topic_id, 'after': after, 'through': rows[-1]['seq'] if rows else after, 'records': rows}
        if include_retired:
            retired, passed, cooling = topic_cycles(db, bank_id, topic_id, uses, now)
            snapshot.update(retiredQids=sorted(retired), passedCycles=passed, coolingQids=sorted(cooling))
        return snapshot


def progress_events(root):
    """Ordered, bank-scoped attempts and resets for the one-time browser migration."""
    with connect(root) as db:
        return [dict(row) for row in db.execute("""
            SELECT clientId AS id, bankId, topic, qid, type, choice, right, review, answeredAt, cycleAt
            FROM answers WHERE type IN ('answer', 'reset') ORDER BY seq
        """)]


def pending_study_refills(root):
    with connect(root) as db:
        return [tuple(row) for row in db.execute(
            'SELECT bankId, topicId, seq FROM study_refill_intents ORDER BY seq')]


def finish_study_refill(root, bank_id, topic_id, seq):
    with connect(root) as db, db:
        db.execute('DELETE FROM study_refill_intents WHERE bankId = ? AND topicId = ? AND seq <= ?',
                   (bank_id, topic_id, seq))


def discard_study_refills(root, bank_id):
    with connect(root) as db, db:
        db.execute('DELETE FROM study_refill_intents WHERE bankId = ?', (bank_id,))


def commit_document_operation(root, transaction_id, bank_id):
    """Commit file staging and intent cleanup at the same boundary."""
    with connect(root) as db, db:
        db.execute('INSERT INTO document_operations VALUES (?)', (transaction_id,))
        db.execute('DELETE FROM study_refill_intents WHERE bankId = ?', (bank_id,))


def document_operation_committed(root, transaction_id):
    with connect(root) as db:
        return db.execute('SELECT 1 FROM document_operations WHERE transactionId = ?',
                          (transaction_id,)).fetchone() is not None


def finish_document_operation(root, transaction_id):
    with connect(root) as db, db:
        db.execute('DELETE FROM document_operations WHERE transactionId = ?', (transaction_id,))


def document_operations(root):
    with connect(root) as db:
        return [row['transactionId'] for row in db.execute('SELECT transactionId FROM document_operations')]


def answered_generation_batch(root, bank_id, topic_id, qids, after, through):
    with connect(root) as db:
        return db.execute("""
            SELECT 1 FROM answers a
            WHERE a.bankId = ? AND a.topic = ? AND a.seq > ? AND a.seq <= ? AND a.type = 'answer'
                AND a.qid IN (SELECT value FROM json_each(?))
            LIMIT 1
        """, (bank_id, topic_id, after, through, json.dumps(qids))).fetchone() is not None


def topic_cycles(db, bank_id, topic_id, uses, now=None):
    now = time.time_ns() // 1_000_000 if now is None else now
    rows = db.execute("""
            WITH resets AS (
                SELECT qid, MAX(seq) AS seq FROM answers
                WHERE bankId = ? AND topic = ? AND type = 'reset' GROUP BY qid
            ), uses AS (
                SELECT key AS qid, json_extract(value, '$.resetId') AS resetId,
                    json_extract(value, '$.dueAt') AS dueAt FROM json_each(?)
            )
            SELECT a.qid, last_reset.clientId AS resetId,
                SUM(CASE WHEN a.review = 0 AND a.cycleAt IS u.dueAt AND (u.dueAt IS NULL OR a.answeredAt >= u.dueAt)
                         THEN CASE a.right WHEN 1 THEN 1 ELSE -1 END ELSE 0 END) AS margin
            FROM answers a LEFT JOIN resets r ON r.qid = a.qid
            LEFT JOIN answers last_reset ON last_reset.seq = r.seq
            LEFT JOIN uses u ON u.qid = a.qid AND u.resetId IS last_reset.clientId
            WHERE a.bankId = ? AND a.topic = ? AND a.type = 'answer' AND a.seq > COALESCE(r.seq, 0)
            GROUP BY a.qid
    """, (bank_id, topic_id, json.dumps(uses or {}), bank_id, topic_id))
    retired, pending, cooling = set(), {}, set()
    for row in rows:
        qid, reset_id = row['qid'], row['resetId']
        use = (uses or {}).get(qid)
        if use and use.get('resetId') != reset_id:
            use = None
        if use and now < use['dueAt']:
            cooling.add(qid)
            retired.add(qid)
        elif row['margin'] >= RETIRE_MARGIN:
            step, cycle_at = (use['step'], use['dueAt']) if use else (-1, None)
            retired.add(qid)
            pending[qid] = {'step': step, **({'cycleAt': cycle_at} if cycle_at is not None else {}),
                            **({'resetId': reset_id} if reset_id is not None else {})}
    return retired, pending, cooling
