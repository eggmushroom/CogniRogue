"""Read the same on-disk learning state for bank views and generation workers."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .study_rules import REVIEW_STEPS, is_document_topic


def _read(path: Path) -> dict[str, Any] | None:
    # Absence is a new topic. A corrupt file must never silently reset the cursor.
    try:
        value = json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return None
    if not isinstance(value, dict):
        raise ValueError(f'Invalid topic state: {path.name}')
    return value


def _counter(value: Any) -> bool:
    return type(value) is int and 0 <= value < (1 << 53)


def _valid_use(use: Any) -> bool:
    return (isinstance(use, dict) and _counter(use.get('dueAt')) and _counter(use.get('step'))
            and use['step'] < REVIEW_STEPS and ('cycleAt' not in use or _counter(use['cycleAt']))
            and ('resetId' not in use or isinstance(use['resetId'], str)))


def topic_progress(directory: Path, topic_id: str) -> tuple[int, dict[str, Any]]:
    for version, suffix in ((7, '.progress.json'), (6, '.json')):
        path = directory / f'{topic_id}{suffix}'
        row = _read(path)
        if row is None:
            continue
        uses = row.get('agentUses', {}) if version == 7 else {}
        if (row.get('v') != version or row.get('topicId') != topic_id or not _counter(row.get('cursor'))
                or not isinstance(uses, dict) or not all(map(_valid_use, uses.values()))):
            raise ValueError(f'Invalid topic progress: {path.name}')
        return row['cursor'], uses
    return 0, {}


def bank_uses(directory: Path) -> dict[str, dict[str, Any]]:
    parts = (path.name.partition('.') for path in directory.glob('t_*.json'))
    ids = {topic for topic, _, suffix in parts if suffix in ('json', 'progress.json') and is_document_topic(topic)}
    return {topic: topic_progress(directory, topic)[1] for topic in ids}


def published_batch(directory: Path, topic_id: str) -> dict[str, Any] | None:
    batch = _read(directory / f'{topic_id}.batch.json')
    if batch is None:
        return None
    ids = batch.get('qids')
    if (not _counter(batch.get('after')) or not isinstance(ids, list) or not ids
            or not all(isinstance(qid, str) and qid for qid in ids)):
        raise ValueError(f'Invalid generation batch: {topic_id}')
    return batch
