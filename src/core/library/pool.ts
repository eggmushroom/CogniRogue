import { shuffle } from '../infra/util';
import type { Question } from '../model/types';

export function selectRunQuestions(
  all: Question[], topics: string[], isRetired: (question: Question) => boolean, quota: number,
): Question[] {
  const selected: Question[] = [];
  for (const topic of topics) {
    const mine = all.filter((question) => question.topic === topic);
    const live = mine.filter((question) => !isRetired(question));
    selected.push(...shuffle(live.length ? live : mine).slice(0, quota));
  }
  return selected;
}

/** 只收已选章节里的新题；调用方把这批题接在旧队列末尾，不替换旧题。 */
export function newChapterQuestions(
  current: readonly Question[], topics: readonly string[], byTopic: Readonly<Record<string, readonly Question[]>>,
): Question[] {
  const known = new Set(current.map(q => q.qid));
  const added: Question[] = [];
  for (const topic of topics) {
    for (const q of byTopic[topic] ?? []) {
      if (q.disabled || known.has(q.qid)) continue;
      known.add(q.qid);
      added.push(q);
    }
  }
  return added;
}
