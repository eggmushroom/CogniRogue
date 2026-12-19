import type { Question } from '../model/types';
import { databaseAvailable, openDatabase, transactionDone } from './indexed-db';
import { readStore, readStoredValue, removeStore, writeStore } from './storage';

export const SNAP_V = 15;
export const SAVE_KEY = `cognirogue.run.v${SNAP_V}`;
const POOLS = 'pools';
// 小局沿用同步内联格式。大局只在题池被整体替换时写入一次全文。
const INLINE_LIMIT = 128;

type Pool = { key: string; questions: Question[] };
type Pending = Pool & { runId: string; raw: string };
let db: IDBDatabase | undefined;
let committed: Pool | undefined;
let pending: Pending | undefined;
export const pendingRunId = () => pending?.runId;

function parse(raw: string | null) {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' ? value as Record<string, unknown> : null;
  } catch { return null; }
}

/** 首页显示前只预读断点指向的那一份有序题池。不从当前题库猜测缺失的快照。 */
export async function initRunStorage() {
  try {
    if (!databaseAvailable()) return;
    db = await openDatabase('cognirogue-run', 1, [POOLS]);
    const key = parse(readStore(SAVE_KEY))?.poolKey;
    if (typeof key !== 'string') return;
    const tx = db.transaction(POOLS);
    const req = tx.objectStore(POOLS).get(key);
    await transactionDone(tx);
    if (Array.isArray(req.result)) committed = { key, questions: req.result };
  } catch { /* 浏览器禁用 IndexedDB 时仍可读写内联断点。 */ }
}

export function readCheckpoint() {
  const raw = pending?.raw ?? readStoredValue(SAVE_KEY);
  if (raw === undefined) return { state: 'unavailable' } as const;
  if (raw === null) return { state: 'empty' } as const;
  const snap = parse(raw);
  if (!snap) return { state: 'invalid' } as const;
  if ('poolKey' in snap) {
    const pool = pending ?? committed;
    if (!pool || snap.poolKey !== pool.key) return { state: 'unavailable' } as const;
    snap.runQuestions = pool.questions;
  }
  return { state: 'ready', snap } as const;
}

async function discard(key: string) {
  try {
    const tx = db!.transaction(POOLS, 'readwrite');
    tx.objectStore(POOLS).delete(key);
    await transactionDone(tx);
  } catch { /* 回收旧题池失败不影响已发布的断点。 */ }
}

function commit(raw: string, pool?: Pool) {
  if (!writeStore(SAVE_KEY, raw)) return false;
  if (committed && committed.key !== pool?.key) void discard(committed.key);
  committed = pool;
  return true;
}

/** 先持久化不可变题池，再发布轻量断点。新局、清档或结算可让在途写入失效。 */
async function persist(next: Pending, done: (saved: boolean) => void) {
  let stored = false;
  try {
    const tx = db!.transaction(POOLS, 'readwrite');
    tx.objectStore(POOLS).add(next.questions, next.key);
    await transactionDone(tx);
    stored = true;
  } catch { /* 保留原断点并在地图上提示失败。 */ }
  if (pending !== next) {
    if (stored) void discard(next.key);
    return;
  }
  pending = undefined;
  const saved = stored && commit(next.raw, { key: next.key, questions: next.questions });
  if (stored && !saved) void discard(next.key);
  done(saved);
}

/** true 表示已同步保存或已入队；异步完成时由 done 报告最终结果。 */
export function writeCheckpoint(snap: { runId: string; runQuestions: Question[] }, done: (saved: boolean) => void) {
  const { runQuestions: questions, runId } = snap;
  if (!db || questions.length <= INLINE_LIMIT) {
    pending = undefined;
    const saved = commit(JSON.stringify(snap));
    done(saved);
    return saved;
  }
  const pool = pending?.questions === questions ? pending : committed?.questions === questions ? committed : undefined;
  const key = pool?.key ?? `${runId}-${Date.now()}-${Math.random()}`;
  const raw = JSON.stringify({ ...snap, runQuestions: undefined, poolKey: key });
  if (pending && pool === pending) {
    pending.raw = raw;
  } else if (committed && pool === committed) {
    pending = undefined;
    const saved = commit(raw, committed);
    done(saved);
    return saved;
  } else {
    pending = { key, questions, runId, raw };
    void persist(pending, done);
  }
  return true;
}

export function clearCheckpoint(runId?: string) {
  if (runId === undefined || pending?.runId === runId) pending = undefined;
  // 新局首写失败、无尽结束都不能删除另一局的断点。
  if (runId !== undefined && parse(readStore(SAVE_KEY))?.runId !== runId) return;
  removeStore(SAVE_KEY);
  if (committed && !readStore(SAVE_KEY)) {
    void discard(committed.key);
    committed = undefined;
  }
}
