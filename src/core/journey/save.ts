import { G, newRunState } from '../infra/state';
import { clearCheckpoint, pendingRunId, readCheckpoint, SNAP_V, writeCheckpoint } from '../infra/run-store';
import { LEGACY_STAGE_ROWS, MODE_BY_ID, NODE_META, POWER_BY_ID, STAGES, STAGE_ROWS } from '../model/data';
import { MAP_COLS, floorOf, repairCrossingRoutes } from '../map';
import { isKnownCardId } from '../cards/registry';
import { reviewNeedsQuestions, runLabel, studyTopicLabel } from '../library/stage';
import type { GameState, MapNode, ModeId, PowerId, RunAnswer } from '../model/types';
import { primeLegacyGrowth } from './growth';

export { SAVE_KEY, SNAP_V } from '../infra/run-store';

/** 断点里要保存的 GameState 字段；`Pick` 让新增字段要么显式纳入，要么明确不存。 */
type SavedFields = Pick<GameState,
  | 'stage' | 'mode' | 'hp' | 'maxHp' | 'deck' | 'powers' | 'map' | 'pos' | 'seen'
  | 'topicWrong' | 'floors' | 'runOk' | 'runBad' | 'answerDraws' | 'upGrade' | 'eventsSeen'
  | 'qPicked' | 'topics' | 'runQuestions' | 'runBankId' | 'runId' | 'runCursor' | 'qSolved'
>;

interface Snapshot extends SavedFields {
  v: typeof SNAP_V;
  legacyStages?: number;
  /** 本版本早期的断点没有钱包，续档时使用初始余额。 */
  gold?: GameState['gold'];
  /** Older checkpoints already settled XP at the previous rate. */
  growthTracked?: true;
  /** 可选：旧断点只在节点间落盘，可用该断点的发题记录补回。 */
  qAnswered?: GameState['qAnswered'];
  /** 旧断点没有逐次作答明细，仍允许继续。 */
  runAnswers?: RunAnswer[];
  /** 旧的五幕断点没有此字段，继续按原有路线运行。 */
  practice?: NonNullable<GameState['practice']>;
  /** 「每幕一次」「整局一次」的宝物记账；不存则读档后可再用。每场一次的不存 */
  onceStage: string[];
  onceRun: string[];
}

/** 首页摘要缓存。null 表示算过但没有存档，undefined 表示还没算过 */
type SaveStatus = { state: 'ready'; info: SaveInfo } | { state: 'empty' | 'invalid' | 'unavailable' };
let infoCache: SaveStatus | undefined;
let saveFailedRun: string | undefined;

export const runSavePending = (): boolean => pendingRunId() === G.runId;
export const runSaveFailed = (): boolean => saveFailedRun === G.runId;

type SaveInfo = { stage: number; stageName: string; floor: number; hp: number; maxHp: number };

/** 记账表压成 id 串 */
function usedIds(table: Partial<Record<PowerId, boolean>>): PowerId[] {
  return (Object.keys(table) as PowerId[]).filter((id) => table[id]);
}

/** id 串还原成记账表，未知 id 剔掉 */
function usedTable(ids: string[]): Partial<Record<PowerId, boolean>> {
  const out: Partial<Record<PowerId, boolean>> = {};
  ids.forEach((id) => { if (POWER_BY_ID[id]) out[id as PowerId] = true; });
  return out;
}

/** 每走完一个节点存一次 */
export function saveRun() {
  // 内部纯游戏局只在内存里运行，保留玩家的学习存档。
  if (G.cardPlay === 'direct') return false;
  if (G.screen !== 'map' || !G.map.length || G.panel.k !== 'none' || G.pending || reviewNeedsQuestions()) return false;
  const snap: Snapshot = {
    v: SNAP_V,
    stage: G.stage,
    legacyStages: G.legacyStages,
    mode: G.mode,
    hp: G.hp,
    maxHp: G.maxHp,
    gold: G.gold,
    growthTracked: true,
    deck: G.deck,
    powers: G.powers,
    map: G.map,
    pos: G.pos,
    seen: G.seen,
    eventsSeen: G.eventsSeen,
    topicWrong: G.topicWrong,
    floors: G.floors,
    runOk: G.runOk,
    runBad: G.runBad,
    answerDraws: G.answerDraws,
    qPicked: G.qPicked,
    // 题目快照自身就是有序队列，包括已追加的新题。续档不重建题池。
    topics: G.topics,
    runQuestions: G.runQuestions,
    runBankId: G.runBankId,
    runId: G.runId,
    runCursor: G.runCursor,
    qAnswered: G.qAnswered,
    runAnswers: G.runAnswers,
    qSolved: G.qSolved,
    ...(G.practice ? { practice: G.practice } : {}),
    onceStage: usedIds(G.onceStage),
    onceRun: usedIds(G.onceRun),
    upGrade: G.upGrade,
  };
  infoCache = undefined;
  saveFailedRun = undefined;
  return writeCheckpoint(snap, saved => {
    if (!saved) saveFailedRun = snap.runId;
    infoCache = undefined;
  });
}

export function clearRun(runId?: string) {
  clearCheckpoint(runId);
  infoCache = undefined;
  if (runId === undefined || saveFailedRun === runId) saveFailedRun = undefined;
}

/** 每帧只读摘要；进入牌局前再读一次，避免把旧的缓存当成覆盖许可。 */
export function runSaveStatus(refresh = false): SaveStatus {
  if (!infoCache || refresh) {
    try {
      const checkpoint = readCheckpoint();
      if (checkpoint.state !== 'ready') return infoCache = checkpoint;
      const s = readSnapshot(checkpoint.snap);
      infoCache = s ? { state: 'ready', info: computeInfo(s) } : { state: 'invalid' };
    } catch { infoCache = { state: 'invalid' }; }
  }
  return infoCache;
}

export function runSaveInfo(): SaveInfo | null {
  const status = runSaveStatus();
  return status.state === 'ready' ? status.info : null;
}

function computeInfo(s: Snapshot): SaveInfo {
  const stage = STAGES[s.stage - 1];
  const r = s.pos ? s.pos.r : 0;
  return {
    stage: s.stage,
    stageName: s.practice && !s.practice.study ? '主题复习' : stage.name,
    // 层号统一走 floorOf，别在这里重写公式
    floor: floorOf(s.stage, r, s.legacyStages),
    hp: s.hp,
    maxHp: s.maxHp,
  };
}

export function resumeRun(): boolean {
  const checkpoint = readCheckpoint();
  const s = checkpoint.state === 'ready' && readSnapshot(checkpoint.snap);
  if (!s) { infoCache = undefined; return false; }
  repairCrossingRoutes(s.map, s.pos, s.seen);
  Object.assign(G, newRunState(), {
    screen: 'map', mode: s.mode, stage: s.stage, legacyStages: s.legacyStages ?? 0,
    deck: s.deck, map: s.map, pos: s.pos, seen: s.seen,
    eventsSeen: s.eventsSeen,
    hp: s.hp, maxHp: s.maxHp,
    ...(s.gold !== undefined ? { gold: s.gold } : {}),
    powers: s.powers,
    topicWrong: s.topicWrong, qPicked: s.qPicked, answerDraws: s.answerDraws,
    onceStage: usedTable(s.onceStage),
    onceRun: usedTable(s.onceRun),
    upGrade: s.upGrade,
    runOk: s.runOk, runBad: s.runBad, floors: s.floors,
    // 主题与临时题库都要复原：重建一份池子会让读档后的题和存档前不一样
    topics: s.topics, runQuestions: s.runQuestions, runCursor: s.runCursor,
    qAnswered: s.qAnswered ?? Object.fromEntries(s.runQuestions.filter(q => s.qPicked[q.qid] > 0).map(q => [q.qid, true])),
    runAnswers: s.runAnswers ?? [],
    qSolved: s.qSolved, runBankId: s.runBankId, runId: s.runId,
    practice: s.practice ?? null,
    stageTopic: runLabel(s.practice
      ? s.topics.map(topic => s.runQuestions.find(q => q.topic === topic)?.topicTitle ?? topic)
      : s.topics),
  });
  saveFailedRun = undefined;
  if (G.practice?.study) G.stageTopic = studyTopicLabel();
  if (!s.growthTracked) primeLegacyGrowth();
  return true;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isBoolRecord(v: unknown): v is Record<string, boolean> {
  return isRecord(v) && Object.values(v).every((x) => typeof x === 'boolean');
}

function isRunAnswer(v: unknown): v is RunAnswer {
  return isRecord(v) && v.type === 'answer' && typeof v.qid === 'string' && typeof v.right === 'boolean'
    && typeof v.choice === 'number' && Number.isSafeInteger(v.choice) && v.choice > 0;
}

function isNonNegRecord(v: unknown): v is Record<string, number> {
  return isRecord(v) && Object.values(v).every((x) => isNum(x) && x >= 0);
}

/** 牌组里的一项是非空字符串 id，精炼的带 + 后缀 */
function isCardId(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

function isMapNode(v: unknown): v is MapNode {
  if (!isRecord(v)) return false;
  return Number.isInteger(v.r) && Number.isInteger(v.i) && Number.isInteger(v.col)
    && typeof v.key === 'string'
    && typeof v.type === 'string' && Object.prototype.hasOwnProperty.call(NODE_META, v.type)
    // boss 行没有 next，缺字段不算坏档
    && (v.next === undefined
      || (Array.isArray(v.next) && v.next.every((n) => Number.isInteger(n))));
}

function readSnapshot(value: unknown): Snapshot | null {
  const s = value as Snapshot | null;
  // stage=2.5 这类值会让 STAGES[stage-1].name 抛异常，首页每帧渲染失败
  if (!isRecord(s) || s.v !== SNAP_V) return null;
  if (!Number.isInteger(s.stage) || s.stage < 1 || s.stage > STAGES.length) return null;
  if (s.mode !== null && !(typeof s.mode === 'string' && !!MODE_BY_ID[s.mode as ModeId])) return null;
  if (!Array.isArray(s.topics) || !s.topics.every(topic => typeof topic === 'string')) return null;
  if (s.practice !== undefined) {
    const p = s.practice;
    if (!isRecord(p) || !s.topics.length
      || !Number.isSafeInteger(p.battle) || p.battle < 0 || !isNonNegRecord(p.lastAsked)
      || Object.values(p.lastAsked).some(n => !Number.isSafeInteger(n) || n > p.battle)
      || (p.lastQuestion !== undefined &&
        (typeof p.lastQuestion !== 'string' || !Object.hasOwn(p.lastAsked, p.lastQuestion)))) return null;
    // 旧版学习短关不接到五幕地图；答题记忆独立保存，照常保留。
    if (p.study === true ? s.mode !== 'study'
      : p.study !== undefined || s.mode !== 'review' || s.stage !== 1) return null;
  }
  if (!isNum(s.hp) || !isNum(s.maxHp) || s.hp <= 0 || s.maxHp <= 0 || s.hp > s.maxHp) return null;
  if (s.gold !== undefined && (!Number.isSafeInteger(s.gold) || s.gold < 0)) return null;
  if (!Array.isArray(s.map) || (s.legacyStages !== undefined && !Number.isInteger(s.legacyStages))) return null;
  if (s.practice && !s.practice.study) {
    if (s.map.length < 4 || s.map.length > LEGACY_STAGE_ROWS || s.legacyStages) return null;
  } else {
    // 不裁掉老地图末尾的节点和出口，下一幕再切到新长度。
    if (s.map.length === LEGACY_STAGE_ROWS) s.legacyStages ??= s.stage;
    const legacy = s.legacyStages ?? 0;
    if (legacy < 0 || legacy > s.stage
      || s.map.length !== (legacy === s.stage ? LEGACY_STAGE_ROWS : STAGE_ROWS)) return null;
  }
  // key 与数组位置对不上能过形状校验，但点下去取到 undefined
  if (!s.map.every((row, r) => Array.isArray(row)
    && row.length > 0 && row.length <= MAP_COLS
    && row.every((nd, i) => isMapNode(nd)
      && nd.r === r && nd.i === i && nd.key === `${r}:${i}`
      && (nd.col as number) >= 0 && (nd.col as number) < MAP_COLS))) return null;
  // 旧地图的单起点也可以续玩，所有起点都是普通战斗。
  if (s.map[0].length > 4 || s.map[0].some(nd => nd.type !== 'fight')) return null;
  const boss = s.map[s.map.length - 1];
  if (boss.length !== 1 || boss[0].type !== 'boss') return null;
  // next 越界能过节点校验，drawMap 读 G.map[r+1][99] 会抛异常
  for (let r = 0; r < s.map.length - 1; r++) {
    for (const nd of s.map[r]) {
      if (!Array.isArray(nd.next)) return null;
      for (const j of nd.next) {
        if (!s.map[r + 1][j]) return null;
      }
    }
  }
  if (!Array.isArray(s.deck) || !s.deck.length) return null;
  if (!s.deck.every(isCardId)) return null;
  if (!s.deck.every((id) => isKnownCardId(id))) return null;
  // 宝物保留旧字段名，必须是已知 id 且不重复。
  if (!Array.isArray(s.powers)) return null;
  if (!s.powers.every((id) => typeof id === 'string' && !!POWER_BY_ID[id])) return null;
  if (new Set(s.powers).size !== s.powers.length) return null;
  if (!isBoolRecord(s.seen) || !isNonNegRecord(s.topicWrong)) return null;
  // 只要求形状：见过的事件 id 不参与规则，题库里删掉一个事件也不该让整局读不回来
  if (!Array.isArray(s.eventsSeen) || !s.eventsSeen.every((id) => typeof id === 'string')) return null;
  if (!isNonNegRecord(s.qPicked)) return null;
  if (typeof s.runBankId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(s.runBankId)) return null;
  if (typeof s.runId !== 'string' || !/^run-[A-Za-z0-9_-]+$/.test(s.runId)) return null;
  // v15 的旧档可能另带 runQueue / stageOk / stageBad，不再读取这些冗余字段。
  if (!Array.isArray(s.runQuestions)
    || !s.runQuestions.every((q) => isRecord(q) && typeof q.qid === 'string'
      && typeof q.topic === 'string' && typeof q.q === 'string' && Array.isArray(q.options)
      && q.options.every((x) => typeof x === 'string') && Number.isInteger(q.answer)
      && typeof q.explain === 'string')) return null;
  if (!Number.isSafeInteger(s.runCursor) || s.runCursor < 0 || s.runCursor > s.runQuestions.length) return null;
  if (s.practice && s.runQuestions.some(q => !s.topics.includes(q.topic))) return null;
  if (s.qAnswered !== undefined &&
    (!isRecord(s.qAnswered) || !Object.values(s.qAnswered).every((value) => value === true))) return null;
  if (s.runAnswers !== undefined && (!Array.isArray(s.runAnswers) || !s.runAnswers.every(isRunAnswer))) return null;
  if (!isRecord(s.qSolved) || !Object.values(s.qSolved).every((value) => value === true)) return null;
  // 不认识的 id 直接判坏档，静默忽略会让那张牌读档后再可用
  for (const key of ['onceStage', 'onceRun'] as const) {
    const v = s[key];
    if (!Array.isArray(v)) return null;
    if (!v.every((id) => typeof id === 'string' && !!POWER_BY_ID[id])) return null;
  }
  if (!isNum(s.upGrade) || s.upGrade < 0 || s.upGrade > 10) return null;
  for (const key of ['floors', 'runOk', 'runBad', 'answerDraws'] as const) {
    const v = s[key];
    if (!isNum(v) || v < 0) return null;
  }
  if (s.pos !== null) {
    if (!isRecord(s.pos) || !Number.isInteger(s.pos.r) || !Number.isInteger(s.pos.i)) return null;
    if (s.pos.r < 0 || s.pos.r >= s.map.length) return null;
    if (s.pos.i < 0 || s.pos.i >= s.map[s.pos.r].length) return null;
  }
  return s;
}
