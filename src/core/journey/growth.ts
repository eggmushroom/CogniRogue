import { BAL } from '../model/data';
import type { GrowthParts, RunGrowth } from '../model/types';
import { G } from '../infra/state';
import { creditRunXp, growthXp, runXp, sumGrowth } from '../infra/progress';
import { floorOf } from '../map/gen';

function targetXp(cleared = false, win = false): GrowthParts {
  const rate = BAL.growthXp;
  const answered = Object.keys(G.qAnswered).length;
  const correct = G.endless?.firstCorrect ?? Object.keys(G.qSolved).length;
  const completedRows = Math.max(G.pos ? G.pos.r + 1 : 0, cleared && G.node ? G.node.r + 1 : 0);
  const floors = G.endless ? 0 : floorOf(G.stage, completedRows, G.legacyStages) - 1;
  return {
    attempts: Math.floor(answered / rate.attemptsPerXp),
    accuracy: Math.floor(Math.min(correct, answered) / rate.correctPerXp),
    exploration: floors * rate.floor,
    victory: win ? G.practice && !G.practice.study ? rate.reviewVictory : rate.victory : 0,
  };
}

/** Older checkpoints have already paid for work up to their saved progress. */
export function primeLegacyGrowth() {
  creditRunXp(G.runId, targetXp(), { legacy: true });
}

export function settleNodeGrowth() {
  if (G.cardPlay === 'direct') return;
  creditRunXp(G.runId, targetXp());
}

/** Settle newly earned XP in one write, before showing battle rewards. */
export function settleBattleGrowth(result: 'clear' | 'win' | 'dead'): number {
  if (G.cardPlay === 'direct') return 0;
  const earned = creditRunXp(G.runId, targetXp(result !== 'dead'), { transient: !!G.endless });
  G.lastBattleXp = earned;
  return earned;
}

export function settleRunGrowth(win: boolean, preview: boolean): RunGrowth {
  if (G.cardPlay === 'direct') {
    return { before: 0, total: 0, attempts: 0, accuracy: 0, exploration: 0, victory: 0 };
  }
  const target = targetXp(win, win);
  if (preview) {
    const before = growthXp();
    return { ...target, before, total: before + sumGrowth(target) };
  }
  creditRunXp(G.runId, target, { transient: !!G.endless });
  const paid = runXp(G.runId);
  const total = growthXp();
  return { ...paid, before: Math.max(0, total - sumGrowth(paid)), total };
}
