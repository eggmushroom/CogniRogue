import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hash32, parseQuestionBank } from '../../src/core/library/parse';
import { appendPack, checkPack, emitPack, type GenQuestion } from './emit';
import { commitFiles } from './files';
import { openAiLlm, reviewConfigFromEnv } from './llm';
import { changedTopicMemFiles, readMemorySection, readTopicMem, recordApprovedQuestions, type StudySnapshot } from './memory';
import { reviewQuestions, type ReviewCandidate, type ReviewResult } from './review';

type Draft = Pick<GenQuestion, 'stem' | 'options' | 'answer' | 'explain' | 'noShuffle'>;
type Candidate = ReviewResult & { question: GenQuestion; knowledge?: ReviewCandidate['knowledge']; candidateId?: string };
interface ReviewRequest {
  bank: string;
  result: string;
  report: string;
  memory: string;
  sections: string;
  source: string;
  name: string;
  topicId: string;
  candidateId: string;
  draft?: Draft;
  feedback?: string;
}

export async function retryCandidate(requestFile: string, complete: string) {
  const request = JSON.parse(readFileSync(requestFile, 'utf8')) as ReviewRequest;
  const report = JSON.parse(readFileSync(request.report, 'utf8')) as { topic: string; topicId: string; reviewed: Candidate[] };
  const index = report.reviewed.findIndex(row => (row.candidateId ?? row.qid) === request.candidateId);
  const entry = report.reviewed[index];
  if (report.topicId !== request.topicId || !entry || entry.verdict === 'pass') throw new Error('候选题已处理或已不存在。');
  const before = entry.question;
  const draft = request.draft;
  const identity = draft && (draft.stem !== before.stem || draft.answer !== before.answer
    || draft.explain !== (before.explain ?? '') || !!draft.noShuffle !== !!before.noShuffle
    || JSON.stringify(draft.options) !== JSON.stringify(before.options))
    ? `q_${hash32(JSON.stringify([request.candidateId, draft]))}` : before.qid;
  const question = { ...before, ...draft, qid: identity };
  if (question.agentOrigin) {
    const snapshot = request.feedback && JSON.parse(readFileSync(request.feedback, 'utf8')) as StudySnapshot;
    const cycle = snapshot && snapshot.v === 3 ? snapshot.passedCycles?.[question.agentOrigin.qid] : undefined;
    if (!cycle || cycle.cycleAt !== question.agentOrigin.cycleAt || cycle.resetId !== question.agentOrigin.resetId) {
      delete question.agentOrigin;
    }
  }
  const mem = readTopicMem(request.memory, report.topic, request.source, request.topicId);
  const sources = (question.sectionIds ?? []).map(sectionId => ({ sectionId, text: readMemorySection(mem, request.sections, sectionId) }));
  if (!sources.length || sources.some(source => !source.text)) throw new Error('候选题绑定的原文已经不可用。');
  const existing = existsSync(request.bank) ? readFileSync(request.bank, 'utf8') : '';
  if (Object.values(parseQuestionBank(existing).byTopic).some(rows => rows.some(q => q.qid === identity))) {
    throw new Error('题库已有这道题，请在题库中查看。');
  }
  const pack = appendPack(existing, emitPack(request.name, [{ topic: report.topic, topicId: request.topicId, questions: [question] }]));
  const checked = checkPack(pack);
  const normalized = parseQuestionBank(pack).byTopic[request.topicId]?.find(row => row.qid === identity);
  if (!checked.ok || !normalized || normalized.q !== question.stem || normalized.answer !== question.answer
      || normalized.explain !== (question.explain ?? '') || JSON.stringify(normalized.options) !== JSON.stringify(question.options)) {
    throw new Error(checked.issues[0] ?? '题目内容无法按题库格式保存。');
  }
  const cfg = reviewConfigFromEnv();
  if (!cfg.apiKey) throw new Error('请先配置审核模型。');
  console.log('@@progress ' + JSON.stringify({ phase: 'review', completed: 0, total: 1, label: '正在审核候选题' }));
  const [verdict] = await reviewQuestions(openAiLlm({ ...cfg, timeoutMs: 45_000, retries: 0 }), [{
    ...question, sources: sources.map(source => ({ sectionId: source.sectionId, text: source.text! })),
    knowledge: entry.knowledge ?? (question.knowledgeLabel ? { label: question.knowledgeLabel, level: question.target?.level } : undefined),
  }]);
  report.reviewed[index] = { ...verdict!, question, knowledge: entry.knowledge, candidateId: request.candidateId };
  const files = [];
  if (verdict?.verdict === 'pass') {
    recordApprovedQuestions(mem, [question]);
    files.push({ target: request.bank, content: pack }, ...changedTopicMemFiles(request.memory, mem));
  }
  files.push({ target: request.report, content: JSON.stringify(report, null, 2) + '\n' },
    { target: request.result, content: JSON.stringify(verdict) + '\n' });
  commitFiles(request.bank, files, complete, request.result);
  console.log('@@progress ' + JSON.stringify({ phase: 'review', completed: 1, total: 1,
    label: verdict?.verdict === 'pass' ? '审核通过，已入库' : verdict?.verdict === 'reject' ? '审核未通过' : '仍待审核',
    written: verdict?.verdict === 'pass' ? 1 : 0 }));
}

export function commitQuestionEdit(bank: string, memory: string, topicId: string, oldId: string, draft: GenQuestion, text: string) {
  const mem = readTopicMem(memory, '', '', topicId);
  const files: Array<{ target: string; content: string }> = [];
  if (draft.qid !== oldId) {
    const knowledge = mem.knowledge[draft.knowledgeId];
    const previous = knowledge?.questions[oldId];
    if (previous) {
      knowledge.questions[draft.qid] = { ...previous, stem: draft.stem, options: draft.options, answer: draft.answer };
      if (knowledge.stem === previous.stem) knowledge.stem = draft.stem;
      files.push(...changedTopicMemFiles(memory, mem).filter(file => file.target === join(memory, `${topicId}.questions.json`)));
    }
    const batchFile = join(memory, `${topicId}.batch.json`);
    if (existsSync(batchFile)) {
      const batch = JSON.parse(readFileSync(batchFile, 'utf8')) as { after: number; qids: string[] };
      if (batch.qids.includes(oldId) && !batch.qids.includes(draft.qid)) {
        // An edited question can satisfy the same batch. Keep attempts on its archived version valid.
        batch.qids.push(draft.qid);
        files.push({ target: batchFile, content: JSON.stringify(batch) + '\n' });
      }
    }
  }
  commitFiles(bank, [...files, { target: bank, content: text }]);
}
