import type { ReviewGroups, ReviewQuestion } from '../model';
import { pendingAnswerEvents, markAnswersUploaded } from './stagemem';

/** 同一题库、同一局的记录，按提交先后排列。重置事件独立展示。 */
export function groupRunAnswers<T extends { type: 'answer' | 'reset'; qid: string; right?: boolean }>(records: readonly T[]): ReviewGroups<T> {
  const groups: ReviewGroups<T> = { wrong: [], right: [], reset: [] };
  const byQuestion = new Map<string, ReviewQuestion<T>>();
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i];
    if (record.type === 'reset') {
      groups.reset.push({ attempts: [record], misses: 0 });
      continue;
    }
    let row = byQuestion.get(record.qid);
    if (!row) {
      row = { attempts: [], misses: 0 };
      byQuestion.set(record.qid, row);
      groups[record.right ? 'right' : 'wrong'].push(row);
    }
    row.attempts.push(record);
    if (!record.right) row.misses++;
  }
  return groups;
}

interface AnswerEvent {
  id: string;
  type: 'answer' | 'reset' | 'archive';
  topic: string;
  qid: string;
  runId?: string;
  right?: boolean;
  choice?: number;
  optionOrder?: number[];
  historyOnly?: boolean;
  refill?: boolean;
  review?: boolean;
  answeredAt?: number;
  cycleAt?: number;
  archived: boolean;
}

export interface AnswerUpload {
  v: 2 | 3 | 4 | 5;
  bankId: string;
  events: AnswerEvent[];
}

let sending: AnswerUpload | null = null;
let retryAt = 0;

export function takeAnswerUpload(now = Date.now()): AnswerUpload | null {
  if (sending || now < retryAt) return null;
  const rows = pendingAnswerEvents().slice(0, 200);
  const bankId = rows[0]?.bankId;
  if (!bankId) return null;
  const events = rows.filter((row) => row.bankId === bankId).map((row) =>
    row.type === 'answer'
      ? { id: row.id, type: row.type, topic: row.topic, qid: row.qid, runId: row.runId, right: row.right, choice: row.choice,
          optionOrder: row.optionOrder, historyOnly: row.historyOnly, archived: row.archived, refill: row.refill, review: row.review,
          answeredAt: row.answeredAt, cycleAt: row.cycleAt }
      : { id: row.id, type: row.type, topic: row.topic, qid: row.qid, runId: row.runId, archived: row.archived });
  // 旧服务会忽略未知字段；用协议版本让它拒收，保留本地待同步记录。
  const v = events.some(event => event.historyOnly) ? 5 : events.some(event => event.optionOrder) ? 4
    : events.some(event => event.refill) ? 3 : 2;
  sending = { v, bankId, events };
  return sending;
}

export function finishAnswerUpload(upload: AnswerUpload, ok: boolean) {
  if (sending !== upload) return;
  sending = null;
  if (ok) {
    markAnswersUploaded(upload.events.map((event) => ({ id: event.id, archived: event.archived })));
    retryAt = 0;
  } else {
    retryAt = Date.now() + 5000;
  }
}
