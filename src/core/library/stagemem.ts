import { onStoragePageHide, readStore, removeStore, storeAvailable, writeStore } from '../infra/storage';
import { openStudyStore, restoreAnswerRecord } from '../infra/study-store';
import type { AnswerRecord, AnswerRecordBase, BankMemory, LegacyStudyMemory, StageMemEntry, StudyRecovery, StudyState, StudyStore, TopicMemory } from '../infra/study-store';
import { G } from '../infra/state';
import { activeBankId, bankSnapshot } from './bank';
import { hasMastered, regularMargin } from './draw';
import { reviewSchedule } from '../model/study';
import rules from '../model/study-rules.json';
import { BAL } from '../model/data';
import { remoteProgressEvents, type ProgressEvent } from './remote';

const ANSWERS_KEY = 'cognirogue.answers.pending.v2';
const MEMORY_KEY = 'cognirogue.stage-memory.v2';
const RECOVERY_KEY = 'cognirogue.study-recovery.v3';

export const ANSWER_RUN_LIMIT = rules.answerRunLimit;

type Attempt = Extract<AnswerRecord, { type: 'answer' }>;
type NewAnswerRecord = Omit<Attempt, 'id' | 'archived'> | (Omit<AnswerRecordBase, 'id' | 'archived'> & { type: 'reset' });

let history: AnswerRecord[] = [];
let memoryByBank: BankMemory = Object.create(null);
let memoryRevision = 0;
let legacyMemory: LegacyStudyMemory | undefined;
let disk: StudyStore | undefined;
let loading: Promise<void> | undefined;
let loadedFromDb = false;
let standaloneHistory = false;
let writesInFlight = 0;
let exitRecovery: string | undefined;

/** 开局前读完迁移/恢复，之后规则和界面一律同步读内存。 */
export function initStudyMemory(standalone = false): Promise<void> {
  return loading ??= (async () => {
    standaloneHistory = standalone;
    const recovery = loadRecovery();
    const legacy = () => unscopedState(loadAnswerHistory(), loadStageMemory());
    const opened = await openStudyStore(legacy, recovery).catch(() => null);
    const { pending, memory, legacy: unscoped } = opened?.saved ?? recovery ?? legacy();
    history = opened ? pending : pending.map(restoreAnswerRecord);
    memoryByBank = Object.assign(Object.create(null), memory);
    legacyMemory = unscoped;
    disk = opened?.store;
    loadedFromDb = !!opened || !!recovery?.fromDb;
    if (opened?.usedRecovery) removeStore(RECOVERY_KEY);
    if (disk) onStoragePageHide(() => {
      // 刷新或关闭页面可能中断 IndexedDB 写入，离开前同步保存仍在写入的状态。
      if (writesInFlight > 0) exitRecovery = saveRecovery();
    });
    if (standalone) {
      const remove = pruneStandaloneHistory();
      if (remove.length) await persist({ remove });
    }
    if (!unscoped || unscoped.reconciled) return;
    const ledger = standalone ? null : await remoteProgressEvents();
    if (standalone) {
      // The offline edition has only the built-in bank and cannot use the API.
      memoryByBank.words ??= unscoped.topics;
      legacyMemory = undefined;
    } else if (ledger) {
      memoryByBank = Object.create(null);
      const seen = new Set<string>();
      for (const event of ledger) {
        applyRecord(event);
        seen.add(JSON.stringify([event.bankId, event.id]));
      }
      for (const event of history) {
        if (!seen.has(JSON.stringify([event.bankId, event.id]))) applyRecord(event);
      }
      unscoped.reconciled = true;
    } else if (!unscoped.replayed) {
      for (const event of history) applyRecord(event);
      unscoped.replayed = true;
    } else {
      return;
    }
    await persist({ replaceMemory: { memory: memoryByBank, legacy: legacyMemory } });
  })();
}

function unscopedState(pending: AnswerRecord[], topics: TopicMemory): StudyState {
  return { pending, memory: Object.create(null), legacy: Object.keys(topics).length || pending.length
    ? { topics, replayed: false, reconciled: false } : undefined };
}

function loadRecovery(): StudyRecovery | null {
  try {
    const saved = JSON.parse(readStore(RECOVERY_KEY) ?? 'null');
    if (!saved || !Array.isArray(saved.pending) || !saved.memory) return null;
    return saved.version === 4 ? saved : { ...unscopedState(saved.pending, saved.memory), fromDb: saved.fromDb };
  } catch { return null; }
}

function saveRecovery() {
  if (!storeAvailable()) return;
  const snapshot: StudyRecovery & { version: 4 } = {
    version: 4, pending: history, memory: memoryByBank, legacy: legacyMemory, fromDb: loadedFromDb,
  };
  const encoded = JSON.stringify(snapshot);
  if (writeStore(RECOVERY_KEY, encoded)) return encoded;
  console.warn('答题存储不可用，本次变更只保留在内存中');
}

function persist(change: Parameters<StudyStore['update']>[0]) {
  const store = disk;
  if (!store) { saveRecovery(); return; }
  writesInFlight++;
  return store.update(change).catch(() => {
    if (disk !== store) return;
    store.close();
    disk = undefined;
    // 事务不可用时保留完整当前状态，让下一次启动可以补写，而不是默默漏掉这题。
    saveRecovery();
  }).finally(() => {
    writesInFlight--;
    if (writesInFlight || exitRecovery === undefined) return;
    // 页面可能仍留在浏览器的返回缓存。全部提交后只清理本页创建的退出备份。
    if (disk === store && readStore(RECOVERY_KEY) === exitRecovery) removeStore(RECOVERY_KEY);
    exitRecovery = undefined;
  });
}

function applyRecord(record: AnswerRecord | ProgressEvent) {
  if (record.type === 'archive' || ('historyOnly' in record && record.historyOnly)) return;
  memoryRevision++;
  const e = stageMemOf(record.topic, record.bankId);
  if (record.type === 'reset') {
    Object.defineProperty(e.q, record.qid, {
      value: { ok: 0, bad: 0, attempts: [], resetId: record.id }, writable: true, enumerable: true, configurable: true,
    });
    return;
  }
  if (record.right == null) return;
  const right = Boolean(record.right);
  const field = right ? 'ok' : 'bad';
  e[field] += 1;
  if (!Object.hasOwn(e.q, record.qid)) {
    Object.defineProperty(e.q, record.qid, { value: { ok: 0, bad: 0, attempts: [] }, writable: true, enumerable: true, configurable: true });
  }
  const stat = e.q[record.qid];
  const wasMastered = hasMastered(stat);
  // The default cycle only includes regular attempts without a cycle timestamp.
  // Keep lifetime totals for statistics, even for early, stale and review attempts.
  if (record.cycleAt != null || stat.regularMargin != null || stat.regularCycle) {
    stat.regularMargin ??= regularMargin(stat);
    if (stat.regularCycle) {
      const { at, margin } = stat.regularCycle;
      (stat.cycleMargins ??= {})[at] ??= margin;
      delete stat.regularCycle;
    }
    if (!record.review && record.cycleAt == null) stat.regularMargin += right ? 1 : -1;
  }
  stat[field] += 1;
  if (record.review) {
    if (right) stat.reviewOk = (stat.reviewOk ?? 0) + 1;
    else stat.reviewBad = (stat.reviewBad ?? 0) + 1;
  }
  if (record.choice != null) stat.attempts.push(record.choice);
  stat.lastRight = right;
  if (record.cycleAt != null) {
    if (!record.review && record.answeredAt != null && record.answeredAt >= record.cycleAt) {
      const margins = stat.cycleMargins ??= {};
      margins[record.cycleAt] = (margins[record.cycleAt] ?? 0) + (right ? 1 : -1);
    }
    return;
  }
  const at = record.answeredAt;
  if (at == null || !hasMastered(stat)) return;
  if (wasMastered && (!record.review || at < (stat.reviewDueAt ?? 0))) return;
  const next = reviewSchedule(at, wasMastered && right ? stat.reviewStep ?? 0 : -1);
  stat.reviewStep = next.step;
  stat.reviewDueAt = next.dueAt;
}

export const runMemoryBank = (): string => G.runBankId || activeBankId();
export const studyMemoryRevision = (): number => memoryRevision;

export function readStageMemory(topic: string, bankId = runMemoryBank()): StageMemEntry | undefined {
  const bank = memoryByBank[bankId];
  return bank && Object.hasOwn(bank, topic) ? bank[topic] : undefined;
}

export function stageMemOf(topic: string, bankId = runMemoryBank()): StageMemEntry {
  const existing = readStageMemory(topic, bankId);
  if (existing) return existing;
  const bank = memoryByBank[bankId] ??= Object.create(null);
  const entry = { ok: 0, bad: 0, q: Object.create(null) };
  Object.defineProperty(bank, topic, { value: entry, writable: true, enumerable: true, configurable: true });
  return entry;
}

export function resetStageMemory() {
  history = [];
  memoryByBank = Object.create(null);
  memoryRevision++;
  legacyMemory = undefined;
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

function pruneStandaloneHistory(): string[] {
  const kept = new Set<string>();
  const expired = new Set<string>();
  for (let i = history.length - 1; i >= 0; i--) {
    const { bankId, runId } = history[i];
    if (!runId) continue;
    const key = `${bankId}:${runId}`;
    if (kept.has(key)) continue;
    (kept.size < ANSWER_RUN_LIMIT ? kept : expired).add(key);
  }
  if (!expired.size) return [];
  const remove: string[] = [];
  history = history.filter(({ id, bankId, runId }) => {
    if (!runId || !expired.has(`${bankId}:${runId}`)) return true;
    remove.push(id);
    return false;
  });
  return remove;
}

function appendRecord(record: NewAnswerRecord) {
  const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  const entry: AnswerRecord = { ...record, id, archived: false };
  const previous = history.at(-1);
  history.push(entry);
  applyRecord(entry);
  // In source mode these rows are an upload queue, not the history store.
  const remove = standaloneHistory && record.runId
    && (record.runId !== previous?.runId || record.bankId !== previous.bankId)
    ? pruneStandaloneHistory() : undefined;
  persist({ put: [entry], remove, progress: entry.type === 'answer' && entry.historyOnly ? undefined : {
    bankId: record.bankId, topic: record.topic, qid: record.qid, entry: stageMemOf(record.topic, record.bankId),
  } });
}

export function answerHistory(): Exclude<AnswerRecord, { type: 'archive' }>[] {
  return history.filter((record) => record.type !== 'archive');
}

/** 仍同步旧版本留下的归档事件，但新版本不再产生它们。 */
export function pendingAnswerEvents(): AnswerRecord[] {
  return history;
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

/** 无尽测试重答只进回看，不计入掌握度、复习周期或补题。 */
export function recordRetry(a: Pick<Attempt, 'qid' | 'right' | 'choice' | 'optionOrder'>, topic: string) {
  appendRecord({ ...a, bankId: runMemoryBank(), runId: G.runId, type: 'answer', topic, historyOnly: true });
}

/** 每次作答都更新掌握统计，并排队同步。 */
export function recordAnswer(a: Pick<Attempt, 'qid' | 'right' | 'choice' | 'optionOrder' | 'refill'> & { stageTopic: string }) {
  const bankId = runMemoryBank();
  const answeredAt = Date.now();
  const progress = questionProgress(a.stageTopic, a.qid, bankId, answeredAt);
  const review = hasMastered(progress);
  appendRecord({ bankId, runId: G.runId || undefined,
    type: 'answer', topic: a.stageTopic, qid: a.qid, right: a.right, choice: a.choice, optionOrder: a.optionOrder,
    answeredAt, ...(review ? { review } : {}), ...(progress?.cycleAt == null ? {} : { cycleAt: progress.cycleAt }),
    ...(a.refill ? { refill: true } : {}) });
}

/** 只读掌握记录，不为没答过的题创建空条目。 */
export function questionProgress(topic: string, qid: string, bankId = runMemoryBank(), now = Date.now()):
  (StageMemEntry['q'][string] & { returnsAt?: number; cycleAt?: number }) | undefined {
  const questions = readStageMemory(topic, bankId)?.q;
  const stat = questions && Object.hasOwn(questions, qid) ? questions[qid] : undefined;
  if (!stat || !stat.ok && !stat.bad) return undefined;
  const topics = bankSnapshot(bankId)?.agentQuestions;
  if (!topics || !Object.hasOwn(topics, topic)) return stat;
  const uses = topics[topic];
  const use = Object.hasOwn(uses, qid) ? uses[qid] : undefined;
  if (!use || stat.resetId !== use.resetId) {
    return { ...stat, reviewDueAt: Infinity };
  }
  if (now < use.dueAt) return { ...stat, regularMargin: BAL.retireAt, returnsAt: use.dueAt, reviewDueAt: Infinity };
  return { ...stat, regularMargin: stat.cycleMargins?.[use.dueAt] ?? (stat.regularCycle?.at === use.dueAt ? stat.regularCycle.margin : 0),
    cycleAt: use.dueAt, reviewDueAt: Infinity };
}

/** 累计答对次数。 */
export function rightCount(topic: string, qid: string, bankId = runMemoryBank()): number {
  return questionProgress(topic, qid, bankId)?.ok ?? 0;
}

/**
 * 一道题累计答错过几次。与答对次数一起用于掌握判定，走只读路径。
 */
export function wrongCount(topic: string, qid: string, bankId = runMemoryBank()): number {
  return questionProgress(topic, qid, bankId)?.bad ?? 0;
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

/**
 * 章节记忆的快照，给「导出错题」用。
 *
 * 服务可用时答题事件会同步到本机；离线生成仍可通过这份快照导入历史。
 * 形状和存档不同：存档是断点，这是给生成器读的数据。
 */
interface StudySnapshot {
  /** 快照版本。生成工具只认这个数，换格式就抬它。 */
  v: 2;
  /** 主题 → 累计对错 + 每道题的累计对错与原题选项作答序列（1-based）。 */
  topics: Record<string, { ok: number; bad: number; q: Record<string, { ok: number; bad: number; attempts: number[] }> }>;
}

export const STUDY_SNAPSHOT_V = 2;

export function studySnapshot(bankId = runMemoryBank()): StudySnapshot {
  return { v: STUDY_SNAPSHOT_V, topics: memoryByBank[bankId] ?? {} };
}
