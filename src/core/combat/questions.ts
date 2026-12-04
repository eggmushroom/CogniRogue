import type { PracticeRun, Question } from '../model/types';
import { G } from '../infra/state';
import { shuffle } from '../infra/util';
import { battleQuestionCount } from '../cards/ask';
import { nextQuestions, runPool } from '../library/stage';
import { questionProgress } from '../library/stagemem';
import { drawReviewQuestion, drawStudyQuestion, drawTestQuestion, isStudyTurnBlocked } from '../library/draw';

/**
 * 战斗只负责从本局题池取题和记账。学习、复习、测试怎么选题由 library/draw 决定；
 * 旧挑战仍在开战时预取。
 */
export const MAX_PICK_PER_RUN = 3;

/**
 * 开战抽题：题量由牌组算（battleQuestionCount），从临时题库的队列里依次取。
 *
 * 两种题跳过，都不占这一场的名额（否则顶栏读数虚高）：
 *   · 本局已经答对的 —— 学会了就别再占位置；
 *   · 本局已经抽满 MAX_PICK_PER_RUN 次的 —— 一道一直答错的题会被连抽十几次，
 *     把别的题全挤掉。
 */
export function drawBattleQuestions() {
  if (G.endless) return; // 无尽按实际提问消费快照，换敌不烧掉没问过的题。
  if (G.practice) {
    G.practice.battle += 1;
    G.qLeft = [];
    return;
  }
  const want = battleQuestionCount(G.deck);
  const picked: Question[] = [];
  while (picked.length < want) {
    const q = nextQuestions(1)[0];
    if (!q) break;
    if (G.qSolved[q.qid]) continue;
    if ((G.qPicked[q.qid] ?? 0) >= MAX_PICK_PER_RUN) continue;
    picked.push(q);
  }
  G.qLeft = picked;
}

/**
 * 学习按实际提问取题，回合内不复用；复习和测试使用各自的取题规则。
 * 旧挑战先取本场新题；池空后优先复用没答对的题。
 */
export function takeQuestion(): Question | null {
  if (G.endless) return takeTestQuestion();
  if (G.practice) return takePracticeQuestion(G.practice);
  while (G.qLeft.length) {
    const q = G.qLeft.pop()!;
    if (G.qSolved[q.qid]) continue;
    // 坏状态兜底：qLeft 里理论上不会有已到上限的题。
    if ((G.qPicked[q.qid] ?? 0) >= MAX_PICK_PER_RUN) continue;
    G.qPicked[q.qid] = (G.qPicked[q.qid] ?? 0) + 1;
    return q;
  }
  // 队列走完了：在**整局临时题库**里挑被问得最少的一道重复问，不让知识卡整场作废。
  const list = runPool();
  if (!list.length) return null;
  const unsolved = list.filter((q) => !G.qSolved[q.qid]);
  const pool = unsolved.length ? unsolved : list;
  const min = Math.min(...pool.map((q) => G.qPicked[q.qid] ?? 0));
  const reuse = shuffle(pool.filter((q) => (G.qPicked[q.qid] ?? 0) === min))[0];
  if (!reuse) return null;
  G.qPicked[reuse.qid] = (G.qPicked[reuse.qid] ?? 0) + 1;
  return reuse;
}

function takeTestQuestion(): Question | null {
  const draw = drawTestQuestion(runPool(), G.runCursor);
  if (!draw) return null;
  G.runCursor = draw.nextCursor;
  const { question } = draw;
  G.qPicked[question.qid] = (G.qPicked[question.qid] ?? 0) + 1;
  return question;
}

/** 作答后更新回合门槛，不让渲染循环反复遍历题库。 */
export function refreshStudyTurnAvailability() {
  G.studyTurnBlocked = isStudyTurnBlocked(runPool(), G.studyAskedThisTurn, questionProgress,
    { now: Date.now(), answered: G.runOk + G.runBad });
}

function takePracticeQuestion(practice: PracticeRun): Question | null {
  const history = { battle: practice.battle, lastAsked: practice.lastAsked, picked: G.qPicked };
  let q: Question | undefined;
  if (practice.study) {
    q = drawStudyQuestion(runPool(), {
      ...history, lastQuestion: practice.lastQuestion, answered: G.runOk + G.runBad,
      askedThisTurn: G.studyAskedThisTurn, progressOf: questionProgress, now: Date.now(),
    });
    if (!q) { refreshStudyTurnAvailability(); return null; }
    practice.lastQuestion = q.qid;
    G.studyAskedThisTurn.add(q.qid);
  } else {
    const draw = drawReviewQuestion(runPool(), {
      ...history, cursor: G.runCursor, solved: G.qSolved, repeatLimit: MAX_PICK_PER_RUN,
    });
    if (!draw) return null;
    q = draw.question;
    G.runCursor = draw.nextCursor;
  }
  practice.lastAsked[q.qid] = practice.battle;
  G.qPicked[q.qid] = (G.qPicked[q.qid] ?? 0) + 1;
  return q;
}
