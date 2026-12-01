import type { StageDigest } from '../model/types';
import { readStore, removeStore, storeAvailable, writeStore } from '../infra/storage';
import { openStudyStore } from '../infra/study-store';
import type { AnswerRecord, AnswerRecordBase, StageMemEntry, StudyRecovery, StudyStore } from '../infra/study-store';
import { G } from '../infra/state';
import { activeBankId } from './bank';

const ANSWERS_KEY = 'cognirogue.answers.pending.v2';
const MEMORY_KEY = 'cognirogue.stage-memory.v2';
const RECOVERY_KEY = 'cognirogue.study-recovery.v3';

type NewAnswerRecord = Omit<AnswerRecordBase, 'id' | 'archived'> & (
  | { type: 'answer'; right: boolean; choice: number }
  | { type: 'reset' }
  | { type: 'archive' }
);

let history: AnswerRecord[] = [];
export let STAGE_MEM: Record<string, StageMemEntry> = Object.create(null);
let disk: StudyStore | undefined;
let loading: Promise<void> | undefined;
let loadedFromDb = false;

/** 开局前读完迁移/恢复，之后规则和界面一律同步读内存。 */
export function initStudyMemory(): Promise<void> {
  return loading ??= (async () => {
    const recovery = loadRecovery();
    const legacy = () => ({ pending: loadAnswerHistory(), memory: loadStageMemory() });
    const opened = await openStudyStore(legacy, recovery).catch(() => null);
    const { pending, memory } = opened?.saved ?? recovery ?? legacy();
    history = pending;
    STAGE_MEM = memory;
    disk = opened?.store;
    loadedFromDb = !!opened || !!recovery?.fromDb;
    if (opened?.usedRecovery) removeStore(RECOVERY_KEY);
  })();
}

function loadRecovery(): StudyRecovery | null {
  try {
    const saved: StudyRecovery | null = JSON.parse(readStore(RECOVERY_KEY) ?? 'null');
    return saved && Array.isArray(saved.pending) && saved.memory ? saved : null;
  } catch { return null; }
}

function saveRecovery() {
  if (!storeAvailable()) return;
  const snapshot: StudyRecovery = { pending: history, memory: STAGE_MEM, fromDb: loadedFromDb };
  if (!writeStore(RECOVERY_KEY, JSON.stringify(snapshot))) console.warn('答题存储不可用，本次变更只保留在内存中');
}

function persist(change: Parameters<StudyStore['update']>[0]) {
  const store = disk;
  if (!store) { saveRecovery(); return; }
  void store.update(change).catch(() => {
    if (disk !== store) return;
    store.close();
    disk = undefined;
    // 事务不可用时保留完整当前状态，让下一次启动可以补写，而不是默默漏掉这题。
    saveRecovery();
  });
}

function applyRecord(record: AnswerRecord) {
  if (record.type === 'archive') return;
  const e = stageMemOf(record.topic);
  if (record.type === 'reset') {
    delete e.q[record.qid];
    return;
  }
  const field = record.right ? 'ok' : 'bad';
  e[field] += 1;
  const stat = (e.q[record.qid] ??= { ok: 0, bad: 0, attempts: [] });
  stat[field] += 1;
  stat.attempts.push(record.choice);
  stat.lastRight = record.right;
}

export function stageMemOf(topic: string): StageMemEntry {
  if (!STAGE_MEM[topic]) STAGE_MEM[topic] = { ok: 0, bad: 0, q: Object.create(null) };
  return STAGE_MEM[topic];
}

export function resetStageMemory() {
  history = [];
  STAGE_MEM = Object.create(null);
  persist({ clear: true });
}

function loadAnswerHistory(): AnswerRecord[] {
  try {
    const rows: unknown = JSON.parse(readStore(ANSWERS_KEY) ?? '[]');
    return Array.isArray(rows) ? rows as AnswerRecord[] : [];
  } catch {
    return [];
  }
}

function loadStageMemory(): Record<string, StageMemEntry> {
  try {
    const value: unknown = JSON.parse(readStore(MEMORY_KEY) ?? '{}');
    return value && typeof value === 'object' ? value as Record<string, StageMemEntry> : {};
  } catch {
    return {};
  }
}

function appendRecord(record: NewAnswerRecord) {
  const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  const entry: AnswerRecord = { ...record, id, archived: record.type === 'archive' };
  history.push(entry);
  applyRecord(entry);
  persist({ put: [entry], progress: { topic: record.topic, qid: record.qid, entry: stageMemOf(record.topic) } });
}

export function answerHistory(): Exclude<AnswerRecord, { type: 'archive' }>[] {
  return history.filter((record) => record.type !== 'archive');
}

/** Pending archive tombstones share the existing offline answer queue and retry policy. */
export function pendingAnswerEvents(): AnswerRecord[] {
  return history;
}

export function archiveAnswerRun(runId: string, bankId?: string) {
  const bank = bankId ?? history.find((record) => record.runId === runId)?.bankId ?? activeBankId();
  const changed: AnswerRecord[] = [];
  for (const record of history) {
    if (record.runId === runId && record.bankId === bank && record.type !== 'archive' && !record.archived) {
      record.archived = true;
      changed.push(record);
    }
  }
  if (!history.some((record) => record.type === 'archive' && record.runId === runId && record.bankId === bank)) {
    const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    const event: AnswerRecord = { id, bankId: bank,
      runId, type: 'archive', topic: '', qid: '', archived: true };
    history.push(event);
    changed.push(event);
  }
  if (changed.length) persist({ put: changed });
}

export function markAnswersUploaded(events: Array<{ id: string; archived: boolean }>) {
  const sent = new Map(events.map((event) => [event.id, event.archived]));
  const remove: string[] = [];
  const next = history.filter((record) => {
    if (sent.get(record.id) !== record.archived) return true;
    remove.push(record.id);
    return false;
  });
  if (!remove.length) return;
  history = next;
  persist({ remove });
}

/** 每次作答都更新掌握统计，并记录归档与同步状态。 */
export function recordAnswer(a: { stageTopic: string; qid: string; right: boolean; choice: number }) {
  appendRecord({ bankId: G.runBankId || activeBankId(), runId: G.runId || undefined,
    type: 'answer', topic: a.stageTopic, qid: a.qid, right: a.right, choice: a.choice });
}

/**
 * 一道题累计**答对**过几次（只数对，不数错）。
 *
 * 读同一份掌握记录，不额外维护计数。不存在的题返回 0，不创建空条目。
 */
export function rightCount(topic: string, qid: string): number {
  return STAGE_MEM[topic]?.q[qid]?.ok ?? 0;
}

/**
 * 一道题累计答错过几次。与答对次数一起用于掌握判定，走只读路径。
 */
export function wrongCount(topic: string, qid: string): number {
  return STAGE_MEM[topic]?.q[qid]?.bad ?? 0;
}

/** 最新一次作答的结果；旧记忆没有结果时，用历史上是否答对过兜底。 */
export function lastAnswerRight(topic: string, qid: string): boolean | undefined {
  const stat = STAGE_MEM[topic]?.q[qid];
  if (!stat || stat.ok + stat.bad === 0) return undefined;
  return stat.lastRight ?? (stat.ok > 0);
}

/**
 * 把一道题的答题记录清空（答对、答错都归零），它于是不再算掌握。
 *
 * 只给题库面板里那颗「重置」用。章节上的累计（`e.ok` / `e.bad`）不动：
 * 那是"答过多少次"的历史，正确率读它 —— 让一次重置去改统计，
 * 等于把"我练过多少"这件事一起抹掉。
 */
export function clearQuestionMemory(bankId: string, topic: string, qid: string): void {
  appendRecord({ bankId, type: 'reset', topic, qid });
}

/** 一章的摘要：只报正确率，结算页读它。 */
export function stageDigest(topic: string): StageDigest {
  const e = stageMemOf(topic);
  const total = e.ok + e.bad;
  return { ok: e.ok, bad: e.bad, mastery: total ? e.ok / total : 0 };
}

/**
 * 章节记忆的快照，给「导出错题」用。
 *
 * 服务可用时答题事件会同步到本机；离线生成仍可通过这份快照导入历史。
 * 形状和存档不同：存档是断点，这是给生成器读的数据。
 */
export interface StudySnapshot {
  /** 快照版本。生成工具只认这个数，换格式就抬它。 */
  v: 2;
  /** 主题 → 累计对错 + 每道题的累计对错与原题选项作答序列（1-based）。 */
  topics: Record<string, { ok: number; bad: number; q: Record<string, { ok: number; bad: number; attempts: number[] }> }>;
}

export const STUDY_SNAPSHOT_V = 2;

export function studySnapshot(): StudySnapshot {
  return { v: STUDY_SNAPSHOT_V, topics: STAGE_MEM };
}
