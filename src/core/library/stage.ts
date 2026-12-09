import { G } from '../infra/state';
import { BAL } from '../model/data';
import type { ChapterRef, Question, QuestionBank } from '../model/types';
import { activeBankId, allQuestions, bankSnapshot, flattenBank, sourceBank } from './bank';
import { questionProgress, readStageMemory, runMemoryBank, studyMemoryRevision } from './stagemem';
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

/** 文档章节的新题剩下一手牌时，由本次首答发出补题信号。 */
export function studyRefillTrigger(q: Question): boolean {
  if (!/^t_[a-f0-9]{24}$/.test(q.topic)) return false;
  const questions = bankSnapshot(G.runBankId)?.byTopic[q.topic] ?? G.runQuestions;
  let unseen = 0;
  for (const candidate of questions) {
    if (candidate.topic === q.topic && candidate.qid !== q.qid && !candidate.disabled
      && neverAnswered(candidate) && ++unseen > BAL.drawPerTurn) return false;
  }
  return true;
}

/** 当前章节只表示首轮进度，不和掌握度、楼层或 Boss 绑定。 */
let chapter: { questions: Question[]; topics: string[]; bankId: string; revision: number; value?: ChapterRef } | undefined;
export function currentStudyChapter(questions = G.runQuestions, topics = G.topics): ChapterRef | undefined {
  const bankId = runMemoryBank();
  const revision = studyMemoryRevision();
  if (chapter?.questions === questions && chapter.topics === topics && chapter.bankId === bankId && chapter.revision === revision) {
    return chapter.value;
  }
  const first = questions.find(q => neverAnswered(q));
  const value = first && { index: topics.indexOf(first.topic) + 1, total: topics.length, title: first.topicTitle ?? first.topic };
  chapter = { questions, topics, bankId, revision, value };
  return value;
}

export const studyIsComplete = (): boolean => G.runQuestions.every(q => isRetired(q));

let directPlay: { pool: Question[]; bank?: QuestionBank; revision: number; asked: Set<string>; count: number;
  now: number; until: number; value: boolean } | undefined;
export function studyCanPlayDirectly(now = Date.now()): boolean {
  const bankId = runMemoryBank();
  const bank = bankSnapshot(bankId);
  const revision = studyMemoryRevision();
  const { runQuestions: pool, studyAskedThisTurn: asked } = G;
  if (directPlay?.pool === pool && directPlay.bank === bank && directPlay.revision === revision
    && directPlay.asked === asked && directPlay.count === asked.size && now >= directPlay.now && now < directPlay.until) return directPlay.value;
  let until = Infinity;
  let value = true;
  for (const { topic, qid } of pool) {
    const progress = questionProgress(topic, qid, bankId, now);
    const returnsAt = bank?.agentQuestions?.[topic]?.[qid]?.dueAt ?? Infinity;
    if (returnsAt > now) until = Math.min(until, returnsAt);
    if (!hasMastered(progress) || (!asked.has(qid) && isReviewDue(progress, now))) { value = false; break; }
    if (!asked.has(qid)) until = Math.min(until, progress?.reviewDueAt ?? Infinity);
  }
  directPlay = { pool, bank, revision, asked, count: asked.size, now, until, value };
  return value;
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
interface BankProgress { total: number; mastered: number; answers: number; ok: number }
let bankStats: { bank: QuestionBank; bankId: string; revision: number; until: number; value: BankProgress } | undefined;
export function bankProgress(bank: QuestionBank = sourceBank(), bankId = activeBankId()): BankProgress {
  const revision = studyMemoryRevision();
  const now = Date.now();
  if (bankStats?.bank === bank && bankStats.bankId === bankId && bankStats.revision === revision && now < bankStats.until) return bankStats.value;
  const all = flattenBank(bank);
  const topics = new Set<string>();
  let mastered = 0;
  let until = Infinity;
  for (const q of all) {
    topics.add(q.topic);
    if (hasMastered(questionProgress(q.topic, q.qid, bankId, now))) mastered += 1;
    const returnsAt = bank.agentQuestions?.[q.topic]?.[q.qid]?.dueAt ?? Infinity;
    if (returnsAt > now) until = Math.min(until, returnsAt);
  }

  let answers = 0;
  let ok = 0;
  for (const topic of topics) {
    const e = readStageMemory(topic, bankId);
    if (!e) continue;
    answers += e.ok + e.bad;
    ok += e.ok;
  }
  const value = { total: all.length, mastered, answers, ok };
  bankStats = { bank, bankId, revision, until, value };
  return value;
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
let runStats: { pool: Question[]; answers: typeof G.qAnswered; count: number; value: { answered: number; unanswered: number } } | undefined;
export function runQuestionProgress(): { answered: number; unanswered: number } {
  const { runQuestions: pool, qAnswered: answers, runAnswers } = G;
  if (runStats?.pool === pool && runStats.answers === answers && runStats.count === runAnswers.length) return runStats.value;
  let answered = 0;
  for (const { qid } of pool) if (Object.hasOwn(answers, qid)) answered += 1;
  const value = { answered, unanswered: pool.length - answered };
  runStats = { pool, answers, count: runAnswers.length, value };
  return value;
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
