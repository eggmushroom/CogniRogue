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
  readonly regularCycle?: { at: number; margin: number }; // 旧存档只保留了一个周期
  readonly returnsAt?: number;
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
    ?? progress.ok - (progress.reviewOk ?? 0) - (progress.bad - (progress.reviewBad ?? 0)) - (progress.regularCycle?.margin ?? 0) : 0;
}

export function hasMastered(progress: QuestionProgress | undefined): boolean {
  return regularMargin(progress) >= BAL.retireAt;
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

export type StudyTurn = { kind: 'question'; question: Question; until: number }
  | { kind: 'blocked' | 'direct'; question?: undefined; until: number };

/** 选题和出牌许可是同一次决策。until 是冷却或复习到期导致决策可能变化的最早时间。 */
export function resolveStudyTurn(questions: readonly Question[], state: StudyDrawState): StudyTurn {
  const { answered, askedThisTurn, battle, lastAsked, lastQuestion, picked, progressOf, now } = state;
  const reviewSlot = (answered + 1) % WRONG_REVIEW_EVERY === 0;
  let until = Infinity, earliest = Infinity;
  let due: Question | undefined, fresh: Question | undefined;
  let hasRegular = false;
  let best: { question: Question; rank: number[] } | undefined;
  let wrong: typeof best;
  for (const question of questions) {
    const { qid, topic } = question;
    const progress = progressOf(topic, qid);
    const asked = askedThisTurn.has(qid);
    if (hasMastered(progress)) {
      if (progress?.returnsAt != null) until = Math.min(until, progress.returnsAt);
      if (asked) continue;
      const at = progress?.reviewDueAt ?? 0;
      if (at > now) until = Math.min(until, at);
      else if (at < earliest) { due = question; earliest = at; }
      continue;
    }
    hasRegular = true;
    if (asked) continue;
    const right = lastResult(progress);
    if (right === undefined) {
      if (!reviewSlot) return { kind: 'question', question, until };
      fresh ??= question;
      continue;
    }
    const last = lastAsked[qid] ?? -1;
    // 有新题时只允许未在本场问过的错题插队；全库复练则按场次拉开间隔。
    const rank = [Number(last >= battle), Number(qid === lastQuestion),
      last + Number(right), Number(right), picked[qid] ?? 0];
    if (!best || ranksBefore(rank, best.rank)) best = { question, rank };
    if (reviewSlot && !right && last < battle && (!wrong || ranksBefore(rank, wrong.rank))) wrong = { question, rank };
  }
  const preferred = reviewSlot || !hasRegular ? due : undefined;
  const question = preferred ?? (fresh ? wrong?.question ?? fresh : best?.question);
  if (question) return { kind: 'question', question, until };
  return { kind: hasRegular ? 'blocked' : 'direct', until };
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
