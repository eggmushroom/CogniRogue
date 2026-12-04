import { BAL } from '../model/data';
import type { Question } from '../model/types';

export interface StudyRefillCandidate {
  topic: string;
  total: number;
}

type Candidate = StudyRefillCandidate & { unseen: number; retired: number };

/** 正常只看接下来一手牌内的两章；见底时返回所有旧档候选，由调用方分两章轮转。 */
export function studyRefillCandidates(
  questions: readonly Question[], isNew: (q: Question) => boolean,
  answeredInRun?: (q: Question) => boolean,
  isRetired?: (q: Question) => boolean,
): Candidate[] {
  const chapters = new Map<string, { total: number; unseen: number; retired: number; touched: boolean }>();
  const upcoming = new Set<string>();
  let seenNew = 0;
  for (const q of questions) {
    let chapter = chapters.get(q.topic);
    if (!chapter) {
      chapter = { total: 0, unseen: 0, retired: 0, touched: false };
      chapters.set(q.topic, chapter);
    }
    chapter.total++;
    if (isRetired?.(q)) chapter.retired++;
    if (!isNew(q)) {
      if (answeredInRun?.(q)) chapter.touched = true;
      continue;
    }
    chapter.unseen++;
    // 非文档题同样占用接下来的作答位置，但不能请求自动出题。
    if (seenNew++ < BAL.drawPerTurn && /^t_[a-f0-9]{24}$/.test(q.topic)) upcoming.add(q.topic);
  }
  // 旧存档可能已经确认作答、却没有持久化章末信号。只在彻底见底时补查本局练过的章。
  if (!seenNew) {
    for (const [topic, chapter] of chapters) {
      if ((chapter.touched || chapter.retired) && /^t_[a-f0-9]{24}$/.test(topic)) upcoming.add(topic);
    }
  }
  const candidates: Candidate[] = [];
  for (const topic of upcoming) {
    const { total, unseen, retired } = chapters.get(topic)!;
    if (unseen <= BAL.drawPerTurn) candidates.push({ topic, total, unseen, retired });
    if (seenNew && candidates.length === 2) break;
  }
  return candidates;
}
