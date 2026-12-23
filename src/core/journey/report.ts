import type { ReportRow } from '../model/types';
import { G, resetBattleFields } from '../infra/state';
import { isRetired, runQuestionProgress } from '../library/stage';
import { readStageMemory, runMemoryBank } from '../library/stagemem';
import { curFloor } from '../map/gen';
import { clearRun } from './save';
import { settleRunGrowth } from './growth';

/**
 * 一局的结算：保存跨局经验并生成报告，不驱动战斗。
 * 学习按全库掌握题数结算；复习和旧挑战保留所选主题的统计。
 */
export function endRun(win: boolean, { preview = false, testReason = 'dead' }: {
  preview?: boolean; testReason?: 'quit' | 'dead';
} = {}) {
  if (G.screen === 'report') return;
  const growth = settleRunGrowth(win, preview);
  // 先把经验和本局的领取凭据一起落盘，再清除断点。
  const gameOnly = G.cardPlay === 'direct';
  if (!preview && !G.endless && !gameOnly) clearRun(G.runId);
  if (gameOnly) {
    G.screen = 'report';
    G.panel = { k: 'report', data: {
      win, gameOnly: { deckSize: G.deck.length }, stage: G.stage, floor: curFloor(), powers: G.powers, growth,
      bankId: '', stageTopic: '', rows: [], runOk: 0, runBad: 0, mastery: 0,
    } };
    return;
  }
  const bankId = runMemoryBank();
  const test = G.endless && {
    ...G.endless, reason: testReason, answered: runQuestionProgress().answered, total: G.runQuestions.length,
  };
  const chapters = new Map<string, { title: string; total: number; mastered: number }>();
  let mastered = 0;
  if (!test) for (const q of G.runQuestions) {
    const count = chapters.get(q.topic) ?? { title: q.topicTitle ?? q.topic, total: 0, mastered: 0 };
    count.total += 1;
    if (isRetired(q, bankId)) { count.mastered += 1; mastered += 1; }
    chapters.set(q.topic, count);
  }
  const total = G.runQuestions.length;
  const study = G.practice?.study ? { total, remaining: total - mastered } : undefined;
  const rows: ReportRow[] = (test ? [] : G.topics).map((topic) => {
    const memory = readStageMemory(topic, bankId);
    const count = chapters.get(topic);
    return { t: count?.title ?? topic, ok: memory?.ok ?? 0, bad: memory?.bad ?? 0,
      mast: count ? count.mastered / count.total : 0 };
  });

  if (test) resetBattleFields();
  G.screen = 'report';
  // 本局答题数读局内统计，和跨局的掌握度分开。
  G.panel = {
    k: 'report',
    data: {
      win, bankId,
      ...(test ? { test } : {}),
      ...(G.practice && !study ? { practice: true } as const : {}),
      ...(study ? { study } : {}),
      stage: G.stage,
      stageTopic: G.stageTopic,
      floor: test ? test.kills : curFloor(),
      runOk: G.runOk, runBad: G.runBad,
      mastery: total ? mastered / total : 0, rows,
      powers: G.powers, growth,
    },
  };
}
