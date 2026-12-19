import { shuffle } from '../infra/util';
import { bankTopicTitle } from '../library/bank';
import { masteredCount, runLabel } from '../library/stage';
import { BAL } from '../model/data';
import type { Question, QuestionBank } from '../model/types';

const enabled = (q: Question) => !q.disabled;

function playableTopics(bank: QuestionBank, topics = Object.keys(bank.byTopic)): string[] {
  return topics.filter(topic => bank.byTopic[topic]?.some(enabled));
}

export function randomChapters(bank: QuestionBank) {
  const names = playableTopics(bank);
  if (!names.length) return [];
  const want = BAL.topicsMin + Math.floor(Math.random() * (BAL.topicsMax - BAL.topicsMin + 1));
  return shuffle(names).slice(0, want);
}

export function chapterQuestions(bank: QuestionBank, topic: string) {
  return bank.byTopic[topic].filter(enabled);
}

/** 复习和测试按选择顺序去重、限量；整本学习不受选章上限约束。 */
function selectedTopics(bank: QuestionBank, topics: readonly string[]) {
  return playableTopics(bank, [...new Set(topics)]).slice(0, BAL.topicsMax);
}

export function selectedChapters(bank: QuestionBank, topics: readonly string[]) {
  const picked = selectedTopics(bank, topics);
  return { picked, label: runLabel(picked.map(topic => bankTopicTitle(bank, topic))) };
}

/** 可选范围与实际开局一致；取消后重新选择排在末尾，满额时仍可取消。 */
export function chapterPicker(bank: QuestionBank, topics: readonly string[]) {
  const names = playableTopics(bank);
  const picked = selectedTopics(bank, topics);
  const limit = Math.min(names.length, BAL.topicsMax);
  const canAdd = picked.length < limit;
  function choice(name: string, testing: boolean) {
    const pool = chapterQuestions(bank, name);
    const at = picked.indexOf(name);
    return {
      title: bankTopicTitle(bank, name), total: pool.length, at,
      left: testing ? pool.length : pool.length - masteredCount(pool),
      available: at >= 0 || canAdd,
    };
  }
  function toggle(name: string) {
    if (picked.includes(name)) return picked.filter(topic => topic !== name);
    return canAdd && names.includes(name) ? [...picked, name] : picked;
  }
  return { names, picked, limit, choice, toggle };
}

function chapterNumbers(title: string): number[] | null {
  const match = title.match(/^\s*(\d+(?:\.\d+)*)(?:[.、:：]\s*|\s+)/)
    ?? title.match(/^\s*第\s*(\d+)\s*[章节篇]/);
  return match ? match[1].split('.').map(Number) : null;
}

export function orderedStudyTopics(bank: QuestionBank): string[] {
  const chapters = playableTopics(bank).map(topic => ({ topic, numbers: chapterNumbers(bankTopicTitle(bank, topic)) }));
  // 生成题库可能按任务完成顺序追加。全都有明确编号时用章节号，否则尊重文件顺序。
  if (chapters.every(ch => ch.numbers)) chapters.sort((a, b) => {
    const x = a.numbers!, y = b.numbers!;
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
    return x.length - y.length;
  });
  return chapters.map(ch => ch.topic);
}
