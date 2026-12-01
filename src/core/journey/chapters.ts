import { bankTopicTitle } from '../library/bank';
import { rightCount, wrongCount } from '../library/stagemem';
import type { Question, QuestionBank } from '../model/types';

function chapterNumbers(title: string): number[] | null {
  const match = title.match(/^\s*(\d+(?:\.\d+)*)(?:[.、:：]\s*|\s+)/)
    ?? title.match(/^\s*第\s*(\d+)\s*[章节篇]/);
  return match ? match[1].split('.').map(Number) : null;
}

export function orderedStudyTopics(bank: QuestionBank): string[] {
  const chapters = Object.keys(bank.byTopic).filter(topic => bank.byTopic[topic]?.length)
    .map(topic => ({ topic, title: bankTopicTitle(bank, topic) }));
  const numbered = chapters.map(ch => ({ ...ch, numbers: chapterNumbers(ch.title) }));
  // 生成题库可能按任务完成顺序追加。全都有明确编号时用章节号，否则尊重文件顺序。
  const ordered = numbered.every(ch => ch.numbers) ? numbered.sort((a, b) => {
    const x = a.numbers!, y = b.numbers!;
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
    return x.length - y.length;
  }) : chapters;
  return ordered.map(ch => ch.topic);
}

export function neverAnswered(q: Question): boolean {
  return rightCount(q.topic, q.qid) + wrongCount(q.topic, q.qid) === 0;
}
