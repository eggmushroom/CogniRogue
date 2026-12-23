import { BAL } from '../model/data';
import type { GameState, Panel } from '../model/types';

/** 每个时长只声明一次默认值；新局、读档和局部重置共用，集合不跨局复用。 */
function turnFields() {
  return {
    stamina: BAL.staminaPerTurn, selected: [], combo: null, studyAskedThisTurn: new Set<string>(),
    okThisTurn: 0, topOkTopic: null, answerDrawsThisTurn: 0,
    drawnThisTurn: 0, strikesThisTurn: 0, selfPaidThisTurn: 0, edge: 0, cardsThisTurn: 0,
  } satisfies Partial<GameState>;
}

/** 蓄势、出牌历史、跨回合格挡与限次宝物只在换场时清空。 */
function battleFields() {
  return {
    ...turnFields(),
    turn: 1, enemy: null, draw: [], discard: [], hand: [], spentCards: [], qLeft: [],
    panel: { k: 'none' }, pending: null, pendingCost: 0, pendingHeal: 0, busy: false,
    nextBoost: null, cardPlays: {}, carryBlock: 0, drawCut: 0, onceUsed: {},
    drawnThisBattle: 0, selfPaidThisBattle: 0,
  } satisfies Partial<GameState>;
}

/** 整局的权威初值；断点只恢复需要跨节点保留的字段。 */
export function newRunState(): GameState {
  return {
    ...battleFields(),
    screen: 'title', mode: null, cardPlay: 'quiz', stage: 1, legacyStages: 0, stageTopic: '', practice: null, endless: null,
    deck: [], powers: [], hp: BAL.baseHp, maxHp: BAL.baseHp, gold: BAL.economy.start, block: 0,
    map: [], pos: null, node: null, seen: {}, eventsSeen: [],
    qPicked: {}, topics: [], runQuestions: [], runBankId: '', runId: '', runCursor: 0, qAnswered: {}, qSolved: {},
    runAnswers: [], topicWrong: {}, onceStage: {}, onceRun: {}, upGrade: 0,
    answerDraws: 0, lastBattleXp: 0, runOk: 0, runBad: 0, floors: 0,
  };
}

/**
 * 全局唯一的可变状态。所有工具包读写同一份 `G`，Node 无头模拟与浏览器共用。
 */
export const G: GameState = newRunState();

/**
 * 只读窄化：把 `G.panel` 收窄成某一类面板，不是这一类就返回 null。
 *
 * `G.panel` 是判别联合，`if (G.panel.k === 'question')` 只在同一个函数体里有效。
 * 跨调用点读内部字段（测试断言、调试接口、事件处理里已经不在那个分支的地方）
 * 以前只能 `as unknown as { view: {...} }` —— 手写一份结构体，编译器的检查就断了，
 * 面板字段一改名这些断言会静默读 `undefined` 而不是报错。
 *
 * 这个访问器替代的就是那些断言：读面板内部只有这一条路，生产代码和测试共用。
 */
export function panelOf<K extends Panel['k']>(k: K): Extract<Panel, { k: K }> | null {
  const p = G.panel;
  return p.k === k ? (p as Extract<Panel, { k: K }>) : null;
}

export function resetTurnState() {
  Object.assign(G, turnFields());
}

export function resetBattleFields() {
  Object.assign(G, battleFields());
}

/** 首领结算后、发放下一幕的宝物前重置；保留战场供奖励面板展示。 */
export function clearStageOnce() {
  G.onceStage = {};
}
