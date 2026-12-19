/** 答题持久化的浏览器适配层；每次只写队列项、章节计数和本题记录。 */
interface QStat {
  ok: number;
  bad: number;
  attempts: number[];
  /** 旧存档可能没有记录最后一次结果。 */
  lastRight?: boolean;
  reviewOk?: number;
  reviewBad?: number;
  reviewStep?: number;
  reviewDueAt?: number;
  resetId?: string;
  /** 旧存档只保留最后一个周期；新记录按到期时间分组，迟到的事件不覆盖别的周期。 */
  regularCycle?: { at: number; margin: number };
  cycleMargins?: Record<number, number>;
  regularMargin?: number;
}
export interface StageMemEntry {
  ok: number;
  bad: number;
  q: Record<string, QStat>;
}
export type TopicMemory = Record<string, StageMemEntry>;
export type BankMemory = Record<string, TopicMemory>;
export interface LegacyStudyMemory {
  topics: TopicMemory;
  replayed: boolean;
  reconciled: boolean;
}

export interface AnswerRecordBase {
  id: string;
  bankId: string;
  runId?: string;
  topic: string;
  qid: string;
  archived: boolean;
}

export type AnswerRecord = AnswerRecordBase & (
  | { type: 'answer'; right: boolean; choice: number; optionOrder?: number[]; historyOnly?: boolean; refill?: boolean; review?: boolean; answeredAt?: number; cycleAt?: number }
  | { type: 'reset' }
  | { type: 'archive' }
);

export function restoreAnswerRecord(event: AnswerRecord): AnswerRecord {
  if (event.type !== 'answer' || !('completedTopicSize' in event)) return event;
  const { completedTopicSize, ...record } = event;
  return { ...record, refill: record.refill ?? (typeof completedTopicSize === 'number' && completedTopicSize > 0 || undefined) };
}

export interface StudyState {
  pending: AnswerRecord[];
  memory: BankMemory;
  legacy?: LegacyStudyMemory;
}

export interface StudyRecovery extends StudyState {
  /** 只有从数据库成功加载过的会话，才有资格用恢复快照替换已有数据。 */
  fromDb: boolean;
}

interface PendingRow { seq: number; event: AnswerRecord }
type MemoryRow = { bankId?: string; topic: string } &
  ({ ok: number; bad: number } | { qid: string; stat: QStat });
type StoredMemory = MemoryRow | true | { legacy: LegacyStudyMemory };
const DB = 'cognirogue-study';
const PENDING = 'pending';
const MEMORY = 'memory';
const MIGRATED = 'ready';
const LEGACY = 'unscoped-archive';

interface StudyChange {
  put?: readonly AnswerRecord[];
  remove?: readonly string[];
  progress?: { bankId: string; topic: string; qid: string; entry: StageMemEntry };
  replaceMemory?: Pick<StudyState, 'memory' | 'legacy'>;
  clear?: boolean;
}

export interface StudyStore {
  update(change: StudyChange): Promise<void>;
  close(): void;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 2);
    let blocked = false;
    request.onupgradeneeded = (event) => {
      if (event.oldVersion > 0) return;
      request.result.createObjectStore(PENDING);
      request.result.createObjectStore(MEMORY);
    };
    request.onblocked = () => { blocked = true; reject(new Error('答题数据库升级被另一个窗口阻塞')); };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) db.close();
      else {
        db.onversionchange = () => db.close();
        resolve(db);
      }
    };
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('答题存储事务已中断'));
  });
}

function writeProgress(memory: IDBObjectStore, bankId: string, topic: string, qid: string, stat: QStat | undefined) {
  const key = [bankId, topic, qid];
  if (stat) memory.put({ bankId, topic, qid, stat } satisfies MemoryRow, key);
  else memory.delete(key);
}

function restoreMemory(rows: readonly StoredMemory[]): Pick<StudyState, 'memory' | 'legacy'> {
  const memory: BankMemory = Object.create(null);
  const unscoped: TopicMemory = Object.create(null);
  let legacy: LegacyStudyMemory | undefined;
  for (const row of rows) {
    if (row === true) continue;
    if ('legacy' in row) { legacy = row.legacy; continue; }
    const topics = row.bankId ? (memory[row.bankId] ??= Object.create(null)) : unscoped;
    const entry = topics[row.topic] ??= { ok: 0, bad: 0, q: Object.create(null) };
    if ('qid' in row) entry.q[row.qid] = row.stat;
    else { entry.ok = row.ok; entry.bad = row.bad; }
  }
  return { memory, legacy: legacy ?? (Object.keys(unscoped).length
    ? { topics: unscoped, replayed: false, reconciled: false } : undefined) };
}

function replaceMemory(store: IDBObjectStore, data: Pick<StudyState, 'memory' | 'legacy'>) {
  store.clear();
  store.put(true, MIGRATED);
  if (data.legacy) store.put({ legacy: data.legacy } satisfies StoredMemory, LEGACY);
  for (const [bankId, topics] of Object.entries(data.memory)) {
    for (const [topic, { q, ok, bad }] of Object.entries(topics)) {
      store.put({ bankId, topic, ok, bad } satisfies MemoryRow, [bankId, topic]);
      for (const [qid, stat] of Object.entries(q)) writeProgress(store, bankId, topic, qid, stat);
    }
  }
}

/** 迁移标记与数据同事务提交；失败时旧存档未被改动，可重新迁移。 */
export async function openStudyStore(loadLegacy: () => StudyState, recovery: StudyRecovery | null) {
  if (typeof indexedDB === 'undefined') return null;
  const db = await openDb();
  const order = new Map<string, number>();
  let lastSeq = 0;
  const sequence = (id: string) => {
    const known = order.get(id);
    if (known !== undefined) return known;
    lastSeq = Math.max(Date.now(), lastSeq + 1);
    order.set(id, lastSeq);
    return lastSeq;
  };
  const close = () => db.close();
  const write = () => db.transaction([PENDING, MEMORY], 'readwrite', { durability: 'strict' });

  let saved: StudyState = { pending: [], memory: {} };
  let usedRecovery = false;
  try {
    const tx = write();
    const pending = tx.objectStore(PENDING), memory = tx.objectStore(MEMORY);
    const pendingRead: IDBRequest<PendingRow[]> = pending.getAll();
    const memoryRead: IDBRequest<StoredMemory[]> = memory.getAll();
    pendingRead.onsuccess = memoryRead.onsuccess = () => {
      if (pendingRead.readyState !== 'done' || memoryRead.readyState !== 'done') return;
      try {
        const rows = memoryRead.result;
        if (recovery?.fromDb || !rows.includes(true)) {
          usedRecovery = recovery !== null;
          const source = recovery ?? loadLegacy();
          saved = { ...source, pending: source.pending.map(restoreAnswerRecord) };
          pending.clear();
          for (const event of saved.pending) pending.put({ seq: sequence(event.id), event }, event.id);
          replaceMemory(memory, saved);
        } else {
          const sorted = pendingRead.result.sort((a, b) => a.seq - b.seq);
          const events = sorted.map(({ event, seq }) => {
            order.set(event.id, seq);
            lastSeq = seq;
            const restored = restoreAnswerRecord(event);
            if (restored !== event) pending.put({ seq, event: restored }, event.id);
            return restored;
          });
          saved = { pending: events, ...restoreMemory(rows) };
        }
      } catch {
        tx.abort();
      }
    };
    await transactionDone(tx);
  } catch (error) {
    close();
    throw error;
  }

  const store: StudyStore = {
    close,
    async update({ put, remove, progress, clear, replaceMemory: replacement }) {
      const tx = write();
      const done = transactionDone(tx);
      const pending = tx.objectStore(PENDING), memory = tx.objectStore(MEMORY);
      try {
        if (clear) {
          pending.clear();
          memory.clear();
          memory.put(true, MIGRATED); // 清空后不能让旧存档复活。
          order.clear();
        }
        for (const event of put ?? []) pending.put({ seq: sequence(event.id), event }, event.id);
        for (const id of remove ?? []) { pending.delete(id); order.delete(id); }
        if (replacement) replaceMemory(memory, replacement);
        if (progress) {
          const { bankId, topic, qid, entry: { ok, bad, q } } = progress;
          memory.put({ bankId, topic, ok, bad } satisfies MemoryRow, [bankId, topic]);
          writeProgress(memory, bankId, topic, qid, q[qid]);
        }
      } catch {
        tx.abort();
      }
      await done;
    },
  };
  return { store, saved, usedRecovery };
}
