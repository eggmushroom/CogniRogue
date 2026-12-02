"""The local ledger: events own attempts, runs own archive state."""

import json
import re
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path


ANSWER_RUN_LIMIT = 50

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
CREATE TABLE IF NOT EXISTS topic_refreshes (
    bankId TEXT NOT NULL, planId TEXT NOT NULL, topicId TEXT NOT NULL, revision TEXT NOT NULL,
    PRIMARY KEY (bankId, planId, topicId, revision)
);
CREATE TABLE IF NOT EXISTS study_refill_pending (
    bankId TEXT NOT NULL, topicId TEXT NOT NULL, qid TEXT NOT NULL, total INTEGER NOT NULL,
    PRIMARY KEY (bankId, topicId, qid, total)
);
"""


def archive(db, bank_id, run_id):
    db.execute("INSERT INTO runs (bankId, runId, archived) VALUES (?, ?, 1) "
               "ON CONFLICT (bankId, runId) DO UPDATE SET archived = 1", (bank_id, run_id))


def append(db, bank_id, event, at):
    run_id = event.get('runId')
    if run_id and (event.get('archived') or event['type'] == 'archive'):
        archive(db, bank_id, run_id)
    if event['type'] == 'archive':
        return 0
    cursor = db.execute("""
        INSERT INTO answers (bankId, clientId, runId, topic, qid, type, choice, right, at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (bankId, clientId) DO NOTHING
    """, (bank_id, event.get('clientId', event['id']), run_id, event['topic'], event['qid'],
          event['type'], event.get('choice'), event.get('right'), at))
    if cursor.rowcount and run_id:
        db.execute("""
            INSERT INTO runs (bankId, runId, latest, at, total, correct) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (bankId, runId) DO UPDATE SET latest = excluded.latest, at = excluded.at,
                total = total + excluded.total, correct = correct + excluded.correct
        """, (bank_id, run_id, cursor.lastrowid, at, int(event['type'] == 'answer'), int(bool(event.get('right')))))
        total = event.get('completedTopicSize')
        if event['type'] == 'answer' and type(total) is int and total > 0 and re.fullmatch(r't_[a-f0-9]{24}', event['topic']):
            # Acknowledging an answer must also commit its refill intent.
            db.execute('INSERT OR IGNORE INTO study_refill_pending VALUES (?, ?, ?, ?)',
                       (bank_id, event['topic'], event['qid'], total))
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
        if db.execute('PRAGMA user_version').fetchone()[0] < 5:
            db.executescript(SCHEMA)
            with db:
                db.execute('BEGIN IMMEDIATE')
                version = db.execute('PRAGMA user_version').fetchone()[0]
                if version == 0:
                    migrate(db, root)
                if version < 3:
                    db.execute('ALTER TABLE topic_refreshes ADD COLUMN covered INTEGER')
                if version < 5:
                    db.execute('CREATE INDEX IF NOT EXISTS recent_runs ON runs (latest DESC) WHERE latest > 0')
                    prune_run_history(db)
                    db.execute('PRAGMA user_version = 5')
        yield db


def write(root, bank_id, events):
    with connect(root) as db, db:
        at = datetime.now(timezone.utc).isoformat()
        written = sum(append(db, bank_id, event, at) for event in events)
        if written:
            prune_run_history(db)
        return written


def runs(root, archived, before, limit):
    with connect(root) as db:
        return [dict(row) for row in db.execute("""
            SELECT bankId, runId, latest, at, total, correct FROM runs
            WHERE archived = ? AND latest <= ? AND latest > 0 ORDER BY latest DESC LIMIT ?
        """, (archived, before, limit))]


def details(root, bank_id, run_id, before, limit):
    with connect(root) as db:
        return [{**dict(row), 'id': str(row['seq']), 'right': bool(row['right'])} for row in db.execute("""
            SELECT seq, clientId, bankId, runId, topic, qid, type, choice, right, at
            FROM answers WHERE bankId = ? AND runId = ? AND seq < ? ORDER BY seq DESC LIMIT ?
        """, (bank_id, run_id, before, limit))]


def feedback(root, bank_id, topic_id, after):
    with connect(root) as db:
        rows = [dict(row) for row in db.execute("""
            SELECT seq, qid, type, choice, right FROM answers
            WHERE bankId = ? AND topic = ? AND seq > ? ORDER BY seq
        """, (bank_id, topic_id, after))]
        return {'v': 3, 'topicId': topic_id, 'after': after, 'through': rows[-1]['seq'] if rows else after, 'records': rows}


def progress_events(root):
    """Ordered, bank-scoped attempts and resets for the one-time browser migration."""
    with connect(root) as db:
        return [dict(row) for row in db.execute("""
            SELECT clientId AS id, bankId, topic, qid, type, choice, right
            FROM answers WHERE type IN ('answer', 'reset') ORDER BY seq
        """)]


def pending_study_banks(root):
    with connect(root) as db:
        return [row['bankId'] for row in db.execute('SELECT DISTINCT bankId FROM study_refill_pending')]


def pending_study_refills(root, bank_id):
    with connect(root) as db:
        return [tuple(row) for row in db.execute(
            'SELECT topicId, qid, total FROM study_refill_pending WHERE bankId = ? ORDER BY rowid', (bank_id,))]


def finish_study_refills(root, bank_id, signals):
    with connect(root) as db, db:
        db.executemany('DELETE FROM study_refill_pending WHERE bankId = ? AND topicId = ? AND qid = ? AND total = ?',
                       ((bank_id, topic, qid, total) for topic, qid, total in signals))


def topic_refresh_coverage(root, bank_id, plan_id, topic_id, revision, qids, *, prefetch_limit=0):
    with connect(root) as db:
        if db.execute('SELECT 1 FROM topic_refreshes WHERE bankId = ? AND planId = ? AND topicId = ? AND revision = ?',
                      (bank_id, plan_id, topic_id, revision)).fetchone():
            return None
        covered = {row['qid'] for row in db.execute("""
            SELECT qid FROM answers WHERE bankId = ? AND topic = ? GROUP BY qid
            HAVING MAX(CASE WHEN type = 'answer' THEN seq ELSE 0 END) > MAX(CASE WHEN type = 'reset' THEN seq ELSE 0 END)
        """, (bank_id, topic_id))} & qids
        missing = len(qids) - len(covered)
        if not missing:
            return len(covered)
        if not 1 <= missing <= prefetch_limit:
            return None
        # A worker may add only a few questions. Do not immediately ask again
        # for the next revision unless the player has covered more questions.
        previous = db.execute("""SELECT MAX(covered) FROM topic_refreshes
            WHERE bankId = ? AND planId = ? AND topicId = ?""", (bank_id, plan_id, topic_id)).fetchone()[0]
        return len(covered) if previous is None or len(covered) > previous else None


def remember_topic_refresh(root, bank_id, plan_id, topic_id, revision, covered):
    with connect(root) as db, db:
        db.execute('INSERT OR IGNORE INTO topic_refreshes (bankId, planId, topicId, revision, covered) VALUES (?, ?, ?, ?, ?)',
                   (bank_id, plan_id, topic_id, revision, covered))
