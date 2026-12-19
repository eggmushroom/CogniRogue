import { G } from '../infra/state';
import { BAL } from '../model/data';
import type { ChapterRef, Question, QuestionBank } from '../model/types';
import { activeBankId, allQuestions, bankSnapshot, flattenBank, sourceBank } from './bank';
import { questionProgress, readStageMemory, runMemoryBank, studyMemoryRevision } from './stagemem';
import { hasMastered, lastResult, resolveStudyTurn, type StudyTurn } from './draw';
import { isDocumentTopic } from '../model/study';
import { selectRunQuestions } from './pool';

/**
 * 本局的**临时题库**。
 *
 * 完整塔开局从选中的主题各取一批题，拼成五幕共用的队列。
 * 章节学习快照含整个题库，各章连续排列；复习快照含自选主题。
 *
 * 队列按主题**连续**排：学习首轮按章覆盖从未作答的题，不用等本章旧题全掌握。
 *
 * 开局保留原题快照。学习可追加已选章的新题，复习只在选章题目全部停用后补回。
 * 已掌握的题按实时答题记忆过滤。
 */

/** 旧复习断点可能已写入空池；等原题库就绪前不能进入战斗。 */
export function reviewNeedsQuestions() {
  return G.mode === 'review' && !!G.practice && !G.runQuestions.length;
}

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

export function masteredCount(questions: readonly Question[], bankId = activeBankId()) {
  const now = Date.now();
  let count = 0;
  for (const q of questions) {
    if (hasMastered(questionProgress(q.topic, q.qid, bankId, now))) count++;
  }
  return count;
}

/** 同一时刻的进度同时用于排序和展示；同分保留题库原序。 */
export function practiceRows(questions: readonly Question[], bankId: string) {
  const now = Date.now();
  return questions.map(q => {
    const progress = questionProgress(q.topic, q.qid, bankId, now);
    return { q, mastered: hasMastered(progress), ok: progress?.ok ?? 0, bad: progress?.bad ?? 0 };
  }).sort((a, b) => Number(a.mastered) - Number(b.mastered) || b.bad - a.bad || a.ok - b.ok);
}

export const neverAnswered = (q: Question, bankId?: string): boolean => lastResult(questionProgress(q.topic, q.qid, bankId)) === undefined;

/** 文档章节的新题剩下一手牌时，由本次首答发出补题信号。 */
export function studyRefillTrigger(q: Question): boolean {
  if (!isDocumentTopic(q.topic)) return false;
  const questions = bankSnapshot(G.runBankId)?.byTopic[q.topic] ?? G.runQuestions;
  let unseen = 0;
  for (const candidate of questions) {
    if (candidate.topic === q.topic && candidate.qid !== q.qid && !candidate.disabled
      && neverAnswered(candidate) && ++unseen > BAL.drawPerTurn) return false;
  }
  return true;
}

/** 首轮章节、全库掌握和下一次回流只读取同一份有效进度。 */
let chapter: { questions: Question[]; topics: string[]; bank?: QuestionBank; bankId: string; revision: number;
  value?: ChapterRef; complete: boolean; until: number } | undefined;
function studyChapterProgress() {
  const { runQuestions: questions, topics } = G;
  const bankId = runMemoryBank();
  const bank = bankSnapshot(bankId);
  const revision = studyMemoryRevision();
  const now = Date.now();
  if (chapter?.questions === questions && chapter.topics === topics && chapter.bankId === bankId
    && chapter.bank === bank && chapter.revision === revision && now < chapter.until) return chapter;
  let value: ChapterRef | undefined;
  let complete = true, until = Infinity;
  for (const q of questions) {
    const progress = questionProgress(q.topic, q.qid, bankId, now);
    if (!hasMastered(progress)) complete = false;
    if (lastResult(progress) === undefined) {
      value = { index: topics.indexOf(q.topic) + 1, total: topics.length, title: q.topicTitle ?? q.topic };
      break;
    }
    if (progress?.returnsAt != null) until = Math.min(until, progress.returnsAt);
  }
  chapter = { questions, topics, bankId, bank, revision, value, complete, until };
  return chapter;
}

export const currentStudyChapter = (): ChapterRef | undefined => studyChapterProgress().value;

// Rendering, card selection and actual drawing read the same decision. No writable blocked flag.
let turn: { pool: Question[]; bank?: QuestionBank; bankId: string; revision: number; asked: Set<string>;
  count: number; answered: number; now: number; result: StudyTurn } | undefined;
export function studyTurn(now = Date.now()): StudyTurn {
  const bankId = runMemoryBank();
  const bank = bankSnapshot(bankId);
  const revision = studyMemoryRevision();
  const { runQuestions: pool, studyAskedThisTurn: asked, practice } = G;
  const answered = G.runOk + G.runBad;
  if (turn?.pool === pool && turn.bank === bank && turn.bankId === bankId && turn.revision === revision
    && turn.asked === asked && turn.count === asked.size && turn.answered === answered
    && now >= turn.now && now < turn.result.until) return turn.result;
  const result = resolveStudyTurn(pool, {
    askedThisTurn: asked, answered, now, battle: practice?.battle ?? 0, picked: G.qPicked,
    lastAsked: practice?.lastAsked ?? {}, lastQuestion: practice?.lastQuestion,
    progressOf: (topic, qid) => questionProgress(topic, qid, bankId, now),
  });
  turn = { pool, bank, bankId, revision, asked, count: asked.size, answered, now, result };
  return result;
}

export const studyTurnBlocked = () => !!G.practice?.study && studyTurn().kind === 'blocked';

export function studyTopicLabel(): string {
  const { value, complete } = studyChapterProgress();
  return value?.title ?? (complete ? '常规题已通过' : '全库复练');
}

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
  let mastered = 0, total = 0;
  let until = Infinity;
  for (const q of all) {
    topics.add(q.topic); // 历史答题次数包含已停用的版本，掌握度只看当前可练习的题。
    if (q.disabled) continue;
    total++;
    const progress = questionProgress(q.topic, q.qid, bankId, now);
    if (hasMastered(progress)) mastered += 1;
    if (progress?.returnsAt != null) until = Math.min(until, progress.returnsAt);
  }

  let answers = 0;
  let ok = 0;
  for (const topic of topics) {
    const e = readStageMemory(topic, bankId);
    if (!e) continue;
    answers += e.ok + e.bad;
    ok += e.ok;
  }
  const value = { total, mastered, answers, ok };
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
