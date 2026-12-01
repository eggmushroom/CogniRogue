import { BAL, STAGES } from '../model/data';
import type { MapNode, RunGrowth } from '../model/types';
import { G } from '../infra/state';
import { creditXpOnce, growthXp } from '../infra/progress';

/** 已完成节点的探索经验。战斗胜利时提前结算，保证经验先于战后卡牌奖励入账。 */
export function creditNodeExploration(node: MapNode | null = G.node): number {
  if (!node || !G.runId || BAL.growthXp.floor <= 0) return 0;
  const receipt = G.runId + ':node:' + G.stage + ':' + node.key;
  return creditXpOnce(receipt, BAL.growthXp.floor).earned;
}

/** 每场战斗结束时发放本场新增的学习经验；失败也保留答题所得。 */
export function settleBattleGrowth(result: 'clear' | 'win' | 'dead'): number {
  const node = G.node;
  if ((!node && !G.endless) || !G.runId) {
    G.lastBattleXp = 0;
    return 0;
  }
  let earned = 0;
  for (const qid of G.battleAttemptedQids) {
    earned += creditXpOnce(G.runId + ':attempt:' + qid, BAL.growthXp.attempted).earned;
  }
  for (const qid of G.battleSolvedQids) {
    earned += creditXpOnce(G.runId + ':correct:' + qid, BAL.growthXp.correct).earned;
  }
  if (node && (result === 'clear' || (result === 'win' && !G.practice && G.stage < STAGES.length))) {
    earned += creditNodeExploration(node);
  }
  G.lastBattleXp = earned;
  return earned;
}

function creditRunVictory() {
  if (!G.runId || BAL.growthXp.victory <= 0) return 0;
  return creditXpOnce(G.runId + ':run-victory', BAL.growthXp.victory).earned;
}

/** 最终报告沿用原有的经验构成；实际经验已在战斗 / 节点结算时入账。 */
export function settleRunGrowth(win: boolean, preview: boolean): RunGrowth {
  const answered = Math.min(G.runOk + G.runBad, Object.keys(G.qAnswered).length);
  const solved = G.endless?.firstCorrect ?? Math.min(G.runOk, answered, Object.keys(G.qSolved).length);
  const attempts = answered * BAL.growthXp.attempted;
  const accuracy = solved * BAL.growthXp.correct;
  const exploration = Math.floor(G.floors) * BAL.growthXp.floor;
  const victory = win ? BAL.growthXp.victory : 0;
  const earned = attempts + accuracy + exploration + victory;
  if (!preview && win) creditRunVictory();
  const total = growthXp();
  return {
    before: preview ? total : Math.max(0, total - earned),
    total: preview ? total + earned : total,
    attempts, accuracy, exploration, victory,
  };
}
