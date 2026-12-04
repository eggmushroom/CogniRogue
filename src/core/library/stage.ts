import { G } from '../infra/state';
import { BAL } from '../model/data';
import type { ChapterRef, Question, QuestionBank } from '../model/types';
import { activeBankId, allQuestions, flattenBank, sourceBank } from './bank';
import { questionProgress, readStageMemory } from './stagemem';
import { hasMastered, isReviewDue, lastResult } from './draw';
import { selectRunQuestions } from './pool';

/**
 * 本局的**临时题库**。
 *
 * 完整塔开局从选中的主题各取一批题，拼成五幕共用的队列。
 * 章节学习快照含整个题库，各章连续排列；复习快照含自选主题。
 *
 * 队列按主题**连续**排：学习首轮按章覆盖从未作答的题，不用等本章旧题全掌握。
 *
 * 开局保留原题快照。只有学习模式能在连招结算后追加同题库、同主题的新题；
 * 已入池的题不替换，已掌握的题按实时答题记忆过滤。
 */

/**
 * 常规作答的答对次数至少比答错多 `BAL.retireAt` 次时，题目退出常规池。
 *
 * 按题目自己的主题查记忆，不能使用界面显示标签。
 *
 * 掌握判据读取本地答题记忆，答题事件另行同步，供题库增量更新读取。
 */
export function isRetired(q: Question, bankId?: string): boolean {
  return hasMastered(questionProgress(q.topic, q.qid, bankId));
}

export const neverAnswered = (q: Question, bankId?: string): boolean => lastResult(questionProgress(q.topic, q.qid, bankId)) === undefined;

/** 提交本主题最后一道首答时附带题量；服务端仍须核对覆盖范围。 */
export function completedStudyTopicSize(q: Question): number | undefined {
  if (!/^t_[a-f0-9]{24}$/.test(q.topic)) return undefined;
  let count = 0;
  for (const candidate of runPool()) {
    if (candidate.topic !== q.topic) continue;
    if (candidate.qid !== q.qid && neverAnswered(candidate)) return undefined;
    count++;
  }
  return count || undefined;
}

/** 当前章节只表示首轮进度，不和掌握度、楼层或 Boss 绑定。 */
export function currentStudyChapter(questions = G.runQuestions, topics = G.topics): ChapterRef | undefined {
  const first = questions.find(q => neverAnswered(q));
  if (!first) return undefined;
  return { index: topics.indexOf(first.topic) + 1, total: topics.length, title: first.topicTitle ?? first.topic };
}

export const studyIsComplete = (): boolean => G.runQuestions.every(q => isRetired(q));

export function studyCanPlayDirectly(now = Date.now()): boolean {
  return G.runQuestions.every(({ topic, qid }) => {
    const progress = questionProgress(topic, qid);
    return hasMastered(progress) && (G.studyAskedThisTurn.has(qid) || !isReviewDue(progress, now));
  });
}

export const studyTopicLabel = (): string =>
  currentStudyChapter()?.title ?? (studyIsComplete() ? '常规题已通过' : '全库复练');

/**
 * 题库有多少题、其中多少道已经掌握、
 * 累计答过多少次、对了多少次。
 *
 * 只数所查看题库的进度：同名章节属于不同题库时互不影响。
 * 只读记忆，不 `stageMemOf()`（那是写路径，会顺手建空条目）。
 */
export function bankProgress(bank: QuestionBank = sourceBank(), bankId = activeBankId()): { total: number; mastered: number; answers: number; ok: number } {
  const all = flattenBank(bank);
  const topics = new Set<string>();
  let mastered = 0;
  for (const q of all) {
    topics.add(q.topic);
    if (isRetired(q, bankId)) mastered += 1;
  }

  let answers = 0;
  let ok = 0;
  for (const topic of topics) {
    const e = readStageMemory(topic, bankId);
    if (!e) continue;
    answers += e.ok + e.bad;
    ok += e.ok;
  }
  return { total: all.length, mastered, answers, ok };
}

/**
 * 为旧挑战和模拟器建题池。正式学习、复习、测试模式使用各自的题池规则。
 *
 * 每个主题各取 `BAL.runTopicQuota` 道，按传入顺序首尾相接。主题的活题不足就全取；
 * 一道活的都没有就退回它全部的题 —— 一个主题整局缺席，比抽到旧题更糟，
 * 而「这个主题该补题了」由 `liveCount()` 报给更新层，不该罚在玩家手上。
 */
export function buildRunPool(topics: string[]): void {
  const all = allQuestions();
  G.runQuestions = selectRunQuestions(all, topics, q => isRetired(q), BAL.runTopicQuota);
  G.runCursor = 0;
}

/** 本局临时题库里的全部题：复用兜底、存档校验、"这个主题还有多少"都读它。 */
export function runPool(): Question[] {
  return G.runQuestions;
}

/** 顶栏只统计本局选定的题：答错也算已答，抽过但未提交不算。 */
export function runQuestionProgress(): { answered: number; unanswered: number } {
  let answered = 0;
  for (const { qid } of G.runQuestions) if (Object.hasOwn(G.qAnswered, qid)) answered += 1;
  return { answered, unanswered: G.runQuestions.length - answered };
}

/**
 * 按队列顺序取下 `n` 道，可能跨主题边界（一节走完了就接下一个主题）。
 * 队列走完就返回手上这些，不回头 —— 回头由 `takeQuestion` 的复用兜底。
 */
export function nextQuestions(n: number): Question[] {
  if (n <= 0) return [];
  const out = G.runQuestions.slice(G.runCursor, G.runCursor + n);
  G.runCursor += out.length;
  return out;
}

/**
 * 界面上的主题标签。幕不再一一对应主题，所以不能写「本章 X」。
 * 多主题时只报个数：一局五个主题名字串起来，顶栏放不下。
 */
export function runLabel(topics: string[]): string {
  if (!topics.length) return '未选主题';
  const first = topics[0] as string;
  return topics.length === 1 ? first : `${first} 等 ${topics.length} 个主题`;
}
