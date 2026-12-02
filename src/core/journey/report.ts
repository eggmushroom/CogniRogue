import type { ReportRow } from '../model/types';
import { MODE_BY_ID } from '../model/data';
import { G, resetBattleFields } from '../infra/state';
import { currentStudyChapter, isRetired, runQuestionProgress } from '../library/stage';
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
  if (!preview && !G.endless) clearRun(G.runId);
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
  // 押注没了，结算页也就不再有"你押的档准不准"：现在只剩一个问题：
  // 这一局的伤害里，多少是你记住的，多少是你当时蒙对的那一下。
  const asks = G.runOk + G.runBad;
  // 准确率一次算成整数百分比：三处分支和显示读的是同一个数，不会出现
  // 「显示 80% 却落进 60% 那一档」这种小数与取整不同步。
  const acc = asks ? Math.round((G.runOk * 100) / asks) : 0;
  /**
   * 结论只回答一件事：下一局先改哪里。
   *
   * 所以每档都给一个**具体到章**的动作，并且不加评语 —— "半懂""这副牌现在是借来的"
   * 是在给玩家下判断，而玩家要的是下一步。指到章名之后，"错得最多的那一章"
   * 这句空话才有落点（原来它没说是哪一章，等于什么也没说）。
   */
  const weak = rows.reduce<ReportRow | null>((w, r) => (r.bad > (w?.bad ?? 0) ? r : w), null);
  let verdict: string;
  if (study) {
    const chapter = currentStudyChapter();
    verdict = study.remaining
      ? `全库已掌握 ${study.total - study.remaining} / ${study.total} 题。`
        + (chapter ? `下一局从「${chapter.title}」继续首轮学习。` : '已覆盖全库，下一局继续复练未掌握题。')
      : '本局题库已经全部掌握，可以用测试模式检验记忆。';
  } else if (!asks) {
    verdict = '这一局一道题都没答。选牌并提交连招后，每张牌对应一道题。';
  } else if (acc >= 80) {
    verdict = `你答对了 ${acc}%。答对的牌才会生效。`;
  } else if (acc >= 60) {
    verdict = `你答对了 ${acc}%。`
      + (weak ? `错得最多的是「${weak.t}」，下一局先把它连着答两轮。` : '');
  } else {
    verdict = `你答对了 ${acc}%。牌组 ${G.deck.length} 张，`
      + (weak ? `错的集中在「${weak.t}」。先把这一章连着答两轮，再压薄牌组。` : '先压薄牌组。');
  }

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
      mode: G.mode ? (MODE_BY_ID[G.mode]?.name ?? G.mode) : '无',
      stage: G.stage,
      stageTopic: G.stageTopic,
      floor: test ? test.kills : curFloor(),
      runOk: G.runOk, runBad: G.runBad, deckSize: G.deck.length,
      mastery: total ? mastered / total : 0, rows,
      verdict, powers: G.powers, growth,
    },
  };
}
