import type { PracticeRun, Question } from '../model/types';
import { G } from '../infra/state';
import { shuffle } from '../infra/util';
import { battleQuestionCount } from '../cards/ask';
import { isRetired, nextQuestions, runPool } from '../library/stage';
import { lastAnswerRight } from '../library/stagemem';

/**
 * combat/questions：一场战斗的题目池，开战前抽好。
 *
 * 题目来自本局的**临时题库**（`library/stage.ts`），那是一条按主题连续排列的队列：
 * 战斗开始时从队列头往后取，所以一局会先把一个主题走完、再进下一个。
 * 旧挑战预取题，学习、复习和测试逐题取用。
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
 * 取一道题：先取本场新题；池空后复用，不返回 null、不锁牌。
 * 复用时优先找**还没答对**的题，全都答对了才回头找答对的。
 * 新题不自动补回，补回会让答错的代价重新变成无限。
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
  const list = runPool();
  if (!list.length) return null;
  // 先完整覆盖题库；之后按原顺序轮转，避免连续撞到同一道重复题。
  const q = list[G.runCursor % list.length];
  G.runCursor += 1;
  G.qPicked[q.qid] = (G.qPicked[q.qid] ?? 0) + 1;
  return q;
}

/** 只在最早的未完成章抽题。先覆盖新题，再按间隔轮换未掌握的旧题。 */
function pickStudyQuestion(list: Question[], { battle, lastAsked, lastQuestion }: PracticeRun): Question | undefined {
  let selected: Question | undefined;
  let best: number[] = [];
  for (const q of list) {
    if (selected && q.topic !== selected.topic) break;
    if (isRetired(q)) continue;
    const right = lastAnswerRight(q.topic, q.qid);
    const last = lastAsked[q.qid] ?? -1;
    // 同场有替换题就不马上复用；最久没问过的优先，同档时优先最近答错的。
    const rank = [Number(right !== undefined), Number(q.qid === lastQuestion),
      Number(last >= battle - 1), last, Number(right === true), G.qPicked[q.qid] ?? 0];
    const diff = rank.findIndex((n, i) => n !== best[i]);
    if (!selected || (diff >= 0 && rank[diff] < best[diff])) { selected = q; best = rank; }
  }
  return selected;
}

/** 复习保留原有优先级；只在实际要提问时消费题目。 */
function pickReviewQuestion(list: Question[], { battle, lastAsked }: PracticeRun): Question | undefined {
  let q = list.find(({ qid }) => !G.qSolved[qid] && lastAsked[qid] !== undefined
    && lastAsked[qid] <= battle - 2 && (G.qPicked[qid] ?? 0) < MAX_PICK_PER_RUN);
  if (!q && G.runCursor < list.length) q = list[G.runCursor++];

  // 没新题时也不能锁牌：先挑本场没问过的未答对题，最后才复用已答对题。
  if (!q) {
    const score = ({ qid }: Question) => [
      lastAsked[qid] === battle ? 1 : 0, G.qSolved[qid] ? 1 : 0, G.qPicked[qid] ?? 0,
    ];
    let best: number[] = [];
    for (const candidate of list) {
      const ranks = score(candidate);
      const first = ranks.findIndex((rank, i) => rank !== best[i]);
      if (!q || (first >= 0 && ranks[first] < best[first])) { q = candidate; best = ranks; }
    }
  }
  return q;
}

function takePracticeQuestion(practice: PracticeRun): Question | null {
  const list = runPool();
  const q = practice.study ? pickStudyQuestion(list, practice) : pickReviewQuestion(list, practice);
  if (!q) return null;
  practice.lastAsked[q.qid] = practice.battle;
  if (practice.study) practice.lastQuestion = q.qid;
  G.qPicked[q.qid] = (G.qPicked[q.qid] ?? 0) + 1;
  return q;
}
