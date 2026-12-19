"""Data contract shared by the local ledger, the game and generation workers."""
import json
import re
from pathlib import Path

_rules = json.loads((Path(__file__).resolve().parents[1] / 'src/core/model/study-rules.json').read_text(encoding='utf-8'))
ANSWER_RUN_LIMIT = _rules['answerRunLimit']
RETIRE_MARGIN = _rules['retireAt']
REVIEW_STEPS = len(_rules['reviewDays'])
_topic_id = re.compile(_rules['topicIdPattern'])


def is_document_topic(value: object) -> bool:
    return isinstance(value, str) and _topic_id.fullmatch(value) is not None
