import { BAL } from '../model/data';
import type { Question } from '../model/types';

/** 只读题库和作答状态，不读取或修改牌局、存储、网络。 */
export interface QuestionProgress {
  readonly ok: number;
  readonly bad: number;
  readonly lastRight?: boolean;
  readonly reviewOk?: number;
  readonly reviewBad?: number;
  readonly reviewDueAt?: number;
  readonly regularMargin?: number;
}

type ReadProgress = (topic: string, qid: string) => QuestionProgress | undefined;
type Counts = Readonly<Partial<Record<string, number>>>;

interface DrawHistory {
  readonly battle: number;
  readonly lastAsked: Counts;
  readonly picked: Counts;
}

interface StudyDrawState extends DrawHistory {
  readonly answered: number;
  readonly askedThisTurn: ReadonlySet<string>;
  readonly lastQuestion?: string;
  readonly progressOf: ReadProgress;
  readonly now: number;
}

export function regularMargin(progress: QuestionProgress | undefined): number {
  return progress ? progress.regularMargin
    ?? progress.ok - (progress.reviewOk ?? 0) - (progress.bad - (progress.reviewBad ?? 0)) : 0;
}

export function hasMastered(progress: QuestionProgress | undefined): boolean {
  return regularMargin(progress) >= BAL.retireAt;
}

function dueAt(progress: QuestionProgress | undefined): number {
  return hasMastered(progress) ? progress?.reviewDueAt ?? 0 : Infinity;
}

export function isReviewDue(progress: QuestionProgress | undefined, now: number): boolean {
  return dueAt(progress) <= now;
}

export function lastResult(progress: QuestionProgress | undefined): boolean | undefined {
  if (!progress || progress.ok + progress.bad === 0) return undefined;
  // 旧记录没有最后一次结果，用历史上是否答对过兜底。
  return progress.lastRight ?? (progress.ok > 0);
}

function ranksBefore(rank: readonly number[], best: readonly number[]): boolean {
  const first = rank.findIndex((value, i) => value !== best[i]);
  return first >= 0 && rank[first] < best[first];
}

const WRONG_REVIEW_EVERY = 5;

/** 常规题按章节推进。到期旧题优先占用复练槽，常规池清空后可直接复练。 */
export function drawStudyQuestion(questions: readonly Question[], state: StudyDrawState): Question | undefined {
  const { answered, askedThisTurn, battle, lastAsked, lastQuestion, picked, progressOf, now } = state;
  const reviewSlot = (answered + 1) % WRONG_REVIEW_EVERY === 0;
  if (reviewSlot || !questions.some(({ qid, topic }) => !hasMastered(progressOf(topic, qid)))) {
    let due: Question | undefined;
    let earliest = Infinity;
    for (const q of questions) {
      if (askedThisTurn.has(q.qid)) continue;
      const at = dueAt(progressOf(q.topic, q.qid));
      if (at <= now && at < earliest) { due = q; earliest = at; }
    }
    if (due) return due;
  }
  const fresh = questions.find(({ qid, topic }) =>
    !askedThisTurn.has(qid) && lastResult(progressOf(topic, qid)) === undefined);
  if (fresh && !reviewSlot) return fresh;

  let selected: Question | undefined;
  let best: number[] = [];
  for (const q of questions) {
    if (askedThisTurn.has(q.qid)) continue;
    const last = lastAsked[q.qid] ?? -1;
    const progress = progressOf(q.topic, q.qid);
    const right = lastResult(progress);
    if (right === undefined || (fresh && (right || last >= battle)) || hasMastered(progress)) continue;

    // 全库复练：优先本场没问过的题，不紧接着重复上一题。按场次拉开间隔，
    // 错题只比对题提前一场，不能一直挤占更早的旧题。
    const rank = [Number(last >= battle), Number(q.qid === lastQuestion),
      last + Number(right), Number(right), picked[q.qid] ?? 0];
    if (!selected || ranksBefore(rank, best)) {
      selected = q;
      best = rank;
    }
  }
  return selected ?? fresh;
}

/** 仍有未掌握题，但本回合没有不同的题可问；与全部掌握（可直接出牌）区分。 */
export function isStudyTurnBlocked(
  questions: readonly Question[], askedThisTurn: ReadonlySet<string>, progressOf: ReadProgress,
  review?: { now: number; answered: number },
): boolean {
  let blocked = false;
  for (const { qid, topic } of questions) {
    if (hasMastered(progressOf(topic, qid))) continue;
    if (!askedThisTurn.has(qid)) return false;
    blocked = true;
  }
  return blocked && !(review && (review.answered + 1) % WRONG_REVIEW_EVERY === 0 && questions.some(({ qid, topic }) =>
    !askedThisTurn.has(qid) && dueAt(progressOf(topic, qid)) <= review.now));
}

interface ReviewDrawState extends DrawHistory {
  readonly cursor: number;
  readonly solved: Readonly<Partial<Record<string, boolean>>>;
  readonly repeatLimit: number;
}

interface CursorDraw {
  question: Question;
  nextCursor: number;
}

/** 复习先练到间隔的未答对题；队列见底后仍允许复用。 */
export function drawReviewQuestion(questions: readonly Question[], state: ReviewDrawState): CursorDraw | undefined {
  const { battle, cursor, lastAsked, picked, solved, repeatLimit } = state;
  const due = questions.find(({ qid }) => !solved[qid] && lastAsked[qid] !== undefined
    && lastAsked[qid] <= battle - 2 && (picked[qid] ?? 0) < repeatLimit);
  if (due) return { question: due, nextCursor: cursor };

  const fresh = questions[cursor];
  if (fresh) return { question: fresh, nextCursor: cursor + 1 };

  let selected: Question | undefined;
  let best: number[] = [];
  for (const q of questions) {
    const rank = [Number(lastAsked[q.qid] === battle), Number(!!solved[q.qid]), picked[q.qid] ?? 0];
    if (!selected || ranksBefore(rank, best)) {
      selected = q;
      best = rank;
    }
  }
  return selected && { question: selected, nextCursor: cursor };
}

/** 无尽测试按实际提问匀速覆盖快照，见底后从头轮转。 */
export function drawTestQuestion(questions: readonly Question[], cursor: number): CursorDraw | undefined {
  const question = questions[cursor % questions.length];
  return question && { question, nextCursor: cursor + 1 };
}
