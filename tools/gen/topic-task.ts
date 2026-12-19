/** 单个主题的工作边界：按需读取正文、生成或补题、审核并输出审核报告。
 * 不负责批次检查点，也不发布题库或写入学习记忆。
 */
import { resolve } from 'node:path';
import type { JobActivityEvent } from '../../src/core/library/remote';
import type { Question } from '../../src/core/model/types';
import { atomicWrite } from './files';
import { generateTopic, type TopicResult } from './generate';
import { generateRefill } from './refill';
import type { Llm } from './llm';
import { initialGenerationContext, readMemorySection, type StudySnapshot, type TopicMem } from './memory';
import { reviewQuestions, reviewSummary } from './review';
import { traceIdentity, traced, tracedSync } from './trace';

interface TopicSession {
  llm: Llm;
  model: string;
  reviewRun: string;
  snapshot: StudySnapshot | null;
  oldQids: ReadonlySet<string>;
  sections: string;
  memory: string;
  per: number;
  batch: boolean;
}

function activity(event: JobActivityEvent) {
  console.log('@@activity ' + JSON.stringify(event));
}

export function createTopicRunner(session: TopicSession) {
  const { snapshot, llm, oldQids, sections, per, batch } = session;
  const retired = new Set(snapshot?.v === 3 ? snapshot.retiredQids : undefined);
  const lifecycle = {
    passed: new Map(Object.entries(snapshot?.v === 3 ? snapshot.passedCycles ?? {} : {})),
    cooling: new Set(snapshot?.v === 3 ? snapshot.coolingQids : undefined),
  };
  // 提示词的建议题量包括约 50% 的审核余量。
  const candidateLimit = per + Math.ceil(per / 2);

  return async function runTopic(topic: string, topicId: string, mem: TopicMem, oldQuestions: Question[]) {
    const sectionTitles = new Map((mem.sections ?? []).map(({ id, title }) => [id, title]));
    const job = {
      topic,
      topicId,
      existingQuestionIds: oldQids,
      candidateLimit,
      read: (sectionId: string) => tracedSync('source.read', { sectionId: /^sec_[a-f0-9]{16}$/.test(sectionId) ? sectionId : undefined }, (finish) => {
        const text = readMemorySection(mem, sections, sectionId);
        if (text) activity({ kind: 'source', title: sectionTitles.get(sectionId) ?? topic, active: false });
        finish(text ? 'ok' : 'missing', { chars: text?.length ?? 0 });
        return text;
      }),
      onModelRequest: (hasSource: boolean) => activity({ kind: hasSource ? 'draft' : 'index', active: true }),
    };
    const initialContext = oldQuestions.length ? undefined : initialGenerationContext(mem);

    const draft = await traced('topic.generate', {
      topicId, mode: initialContext ? 'initial' : 'refill',
    }, async (finish) => {
      const result = initialContext
        ? await generateTopic({ ...job, context: initialContext }, llm)
        : await generateRefill(llm, mem, oldQuestions, retired, candidateLimit,
          oldQids, job.read, job.onModelRequest, lifecycle, batch);
      finish(result.questions.length ? 'ok' : 'empty', { rounds: result.rounds, candidates: result.questions.length, dropped: result.dropped.length });
      return result;
    });
    return reviewDraft(session, topic, topicId, draft);
  };
}

async function reviewDraft(session: TopicSession, topic: string, topicId: string, draft: TopicResult) {
  const { llm, reviewRun, model, memory } = session;
  const candidates = draft.questions;
  const reviewProgress = (completed: number) => console.log('@@progress ' + JSON.stringify({
    phase: 'review', completed, total: candidates.length, label: topic,
  }));
  const inputs = candidates.map((q) => ({
    ...q, sources: q.sectionIds.map((sectionId) => ({ sectionId, text: draft.sources.get(sectionId)! })),
    knowledge: { label: q.knowledgeLabel, level: q.target.level, previousStem: q.previousStem },
  }));
  reviewProgress(0);
  if (candidates.length) activity({ kind: 'review', total: candidates.length, active: true });
  const verdicts = candidates.length ? await traced('topic.review', { topicId, candidates: candidates.length },
    () => reviewQuestions(llm, inputs, 4, reviewProgress)) : [];
  const reviewed = candidates.map((question, index) => ({ question, knowledge: inputs[index]!.knowledge, ...verdicts[index]! }));
  const fresh = reviewed.filter((entry) => entry.verdict === 'pass').map(({ question }) => question);
  const rejected = reviewed.filter((r) => r.verdict === 'reject').length;
  const awaiting = reviewed.length - fresh.length - rejected;
  if (reviewed.length) activity({ kind: 'reviewed', passed: fresh.length, rejected, pending: awaiting, active: false });
  const report = resolve(memory, 'reviews', reviewRun, `${topicId}.json`);
  tracedSync('review.report', { topicId, reviewRun }, () => atomicWrite(report, JSON.stringify({
    ...traceIdentity(), topic, topicId, reviewRun, reviewer: model, reviewedAt: new Date().toISOString(),
    reviewed,
    dropped: draft.dropped, duplicates: draft.duplicates,
  }, null, 2) + '\n'));

  const tag = fresh.length ? '✓' : '✗';
  console.log(`  ${tag} ${topic}：${fresh.length} 道通过审核` +
    (draft.reads.length ? `，JIT 读了 ${draft.reads.length} 节（${draft.reads.join(' / ')}）` : ', 没取数') +
    `；模型拒绝 ${rejected} 道，待审 ${awaiting} 道，生成阶段跳过 ${draft.dropped.length + draft.duplicates} 条`);
  console.log(`  审核报告：${report}`);
  for (const d of draft.dropped.slice(0, 4)) console.log(`      · ${d.reason}${d.stem ? `：${d.stem.slice(0, 40)}` : ''}`);
  return { fresh, declined: draft.declined, review: reviewSummary(verdicts) };
}
