/** 答题持久化的浏览器适配层；每次只写队列项、章节计数和本题记录。 */
interface QStat {
  ok: number;
  bad: number;
  attempts: number[];
  /** 旧存档可能没有记录最后一次结果。 */
  lastRight?: boolean;
}
export interface StageMemEntry {
  ok: number;
  bad: number;
  q: Record<string, QStat>;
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
  | { type: 'answer'; right: boolean; choice: number }
  | { type: 'reset' }
  | { type: 'archive' }
);

interface StudyState {
  pending: AnswerRecord[];
  memory: Record<string, StageMemEntry>;
}

export interface StudyRecovery extends StudyState {
  /** 只有从数据库成功加载过的会话，才有资格用恢复快照替换已有数据。 */
  fromDb: boolean;
}

interface PendingRow { seq: number; event: AnswerRecord }
type MemoryRow = { topic: string; ok: number; bad: number } | { topic: string; qid: string; stat: QStat };
const DB = 'cognirogue-study';
const PENDING = 'pending';
const MEMORY = 'memory';
const MIGRATED = 'ready';

interface StudyChange {
  put?: readonly AnswerRecord[];
  remove?: readonly string[];
  progress?: { topic: string; qid: string; entry: StageMemEntry };
  clear?: boolean;
}

export interface StudyStore {
  update(change: StudyChange): Promise<void>;
  close(): void;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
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

function writeProgress(memory: IDBObjectStore, topic: string, qid: string, stat: QStat | undefined) {
  const key = [topic, qid];
  if (stat) memory.put({ topic, qid, stat } satisfies MemoryRow, key);
  else memory.delete(key);
}

function restoreMemory(rows: readonly (MemoryRow | true)[]) {
  const restored: StudyState['memory'] = Object.create(null);
  for (const row of rows) {
    if (row === true) continue;
    const entry = restored[row.topic] ??= { ok: 0, bad: 0, q: Object.create(null) };
    if ('qid' in row) entry.q[row.qid] = row.stat;
    else { entry.ok = row.ok; entry.bad = row.bad; }
  }
  return restored;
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
    const memoryRead: IDBRequest<(MemoryRow | true)[]> = memory.getAll();
    pendingRead.onsuccess = memoryRead.onsuccess = () => {
      if (pendingRead.readyState !== 'done' || memoryRead.readyState !== 'done') return;
      try {
        const rows = memoryRead.result;
        if (recovery?.fromDb || !rows.includes(true)) {
          usedRecovery = recovery !== null;
          saved = recovery ?? loadLegacy();
          pending.clear();
          memory.clear();
          for (const event of saved.pending) pending.put({ seq: sequence(event.id), event }, event.id);
          for (const [topic, { q, ok, bad }] of Object.entries(saved.memory)) {
            memory.put({ topic, ok, bad } satisfies MemoryRow, [topic]);
            for (const [qid, stat] of Object.entries(q)) writeProgress(memory, topic, qid, stat);
          }
          memory.put(true, MIGRATED);
        } else {
          const sorted = pendingRead.result.sort((a, b) => a.seq - b.seq);
          for (const { event, seq } of sorted) { order.set(event.id, seq); lastSeq = seq; }
          saved = { pending: sorted.map((r) => r.event), memory: restoreMemory(rows) };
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
    async update({ put, remove, progress, clear }) {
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
        if (progress) {
          const { topic, qid, entry: { ok, bad, q } } = progress;
          memory.put({ topic, ok, bad } satisfies MemoryRow, [topic]);
          writeProgress(memory, topic, qid, q[qid]);
        }
      } catch {
        tx.abort();
      }
      await done;
    },
  };
  return { store, saved, usedRecovery };
}
