import { G } from '../infra/state';
import { BAL } from '../model/data';
import type { ChapterRef, Question, QuestionBank } from '../model/types';
import { allQuestions, flattenBank, sourceBank } from './bank';
import { STAGE_MEM, rightCount, wrongCount } from './stagemem';
import { selectRunQuestions } from './pool';

/**
 * 本局的**临时题库**。
 *
 * 完整塔开局从选中的主题各取一批题，拼成五幕共用的队列。
 * 章节学习快照含整个题库，各章连续排列；复习快照含自选主题。
 *
 * 队列按主题**连续**排：先把第一个主题走完，再走下一个。所以一局会自然形成
 * 「先啃完这一章，再进下一章」的节奏，而不是几个主题打散混在一起。
 *
 * 池子在开局定死，是**快照**：题库的异步更新永远污染不了当前局，
 * 新增题要等下一局才进池。学习模式按实时答题记忆过滤已经掌握的题。
 */

/**
 * 已掌握：至少答过 `BAL.retireAt` 次，而且答对严格多于答错。
 *
 * 按题目自己的主题查记忆，不能使用界面显示标签。
 *
 * 退役判据只读浏览器里的答题记忆；在线建池时，前端把退役题号交给服务端。
 * 答题事件另行同步给服务端，供题库增量更新读取。
 */
export function isRetired(q: Question): boolean {
  const right = rightCount(q.topic, q.qid);
  const wrong = wrongCount(q.topic, q.qid);
  return right + wrong >= BAL.retireAt && right > wrong;
}

/** 当前学习章节由第一个还没掌握的题决定，不和楼层或 Boss 绑定。 */
export function currentStudyChapter(questions = G.runQuestions, topics = G.topics): ChapterRef | undefined {
  const first = questions.find(q => !isRetired(q));
  if (!first) return undefined;
  return { index: topics.indexOf(first.topic) + 1, total: topics.length, title: first.topicTitle ?? first.topic };
}

export function studyTopicLabel(): string {
  return currentStudyChapter()?.title ?? '题库已掌握';
}

/**
 * 题库有多少题、其中多少道已经掌握、
 * 累计答过多少次、对了多少次。
 *
 * 只数**所查看的题库里出现的主题**：章节记忆按主题名存，切到另一份题库之后，
 * 上一份的历史不该被算进这一份的进度 —— 否则换题库会让进度条看起来凭空涨了一截。
 * 只读记忆，不 `stageMemOf()`（那是写路径，会顺手建空条目）。
 */
export function bankProgress(bank: QuestionBank = sourceBank()): { total: number; mastered: number; answers: number; ok: number } {
  const all = flattenBank(bank);
  const topics = new Set<string>();
  let mastered = 0;
  for (const q of all) {
    topics.add(q.topic);
    if (isRetired(q)) mastered += 1;
  }

  let answers = 0;
  let ok = 0;
  for (const topic of topics) {
    const e = STAGE_MEM[topic];
    if (!e) continue;
    answers += e.ok + e.bad;
    ok += e.ok;
  }
  return { total: all.length, mastered, answers, ok };
}

/**
 * 离线 / 无头路径建这一局的临时题库。在线开局使用服务端下发的同形快照。
 *
 * 每个主题各取 `BAL.runTopicQuota` 道，按传入顺序首尾相接。主题的活题不足就全取；
 * 一道活的都没有就退回它全部的题 —— 一个主题整局缺席，比抽到旧题更糟，
 * 而「这个主题该补题了」由 `liveCount()` 报给更新层，不该罚在玩家手上。
 */
export function buildRunPool(topics: string[]): void {
  const all = allQuestions();
  G.runQuestions = selectRunQuestions(all, topics, isRetired, BAL.runTopicQuota);
  G.runQueue = G.runQuestions.map((q) => q.qid);
  G.runCursor = 0;
}

/** 本局临时题库里的全部题：复用兜底、存档校验、"这个主题还有多少"都读它。 */
export function runPool(): Question[] {
  return G.runQuestions;
}

/** 顶栏只统计本局选定的题：答错也算已答，抽过但未提交不算。 */
export function runQuestionProgress(): { answered: number; unanswered: number } {
  let answered = 0;
  for (const qid of G.runQueue) if (Object.hasOwn(G.qAnswered, qid)) answered += 1;
  return { answered, unanswered: G.runQueue.length - answered };
}

/**
 * 按队列顺序取下 `n` 道，可能跨主题边界（一节走完了就接下一个主题）。
 * 队列走完就返回手上这些，不回头 —— 回头由 `takeQuestion` 的复用兜底。
 */
export function nextQuestions(n: number): Question[] {
  const byId = new Map(G.runQuestions.map((q) => [q.qid, q]));
  const out: Question[] = [];
  while (out.length < n && G.runCursor < G.runQueue.length) {
    const q = byId.get(G.runQueue[G.runCursor] as string);
    G.runCursor += 1;
    if (q) out.push(q);
  }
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
