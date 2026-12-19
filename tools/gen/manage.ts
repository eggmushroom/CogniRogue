import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { reviseQuestion, type GenQuestion, type QuestionDraft } from './emit';
import { preparePack, publicationFiles } from './publication';
import { commitFiles } from './files';
import { configFromEnv, openAiLlm } from './llm';
import { changedTopicMemFiles, readMemorySection, readTopicMem, recordApprovedQuestions, type StudySnapshot } from './memory';
import { reviewQuestions, type ReviewCandidate, type ReviewResult } from './review';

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
  draft?: QuestionDraft;
  feedback?: string;
}

export async function retryCandidate(requestFile: string, complete: string) {
  const request = JSON.parse(readFileSync(requestFile, 'utf8')) as ReviewRequest;
  const report = JSON.parse(readFileSync(request.report, 'utf8')) as { topic: string; topicId: string; reviewed: Candidate[] };
  const index = report.reviewed.findIndex(row => (row.candidateId ?? row.qid) === request.candidateId);
  const entry = report.reviewed[index];
  if (report.topicId !== request.topicId || !entry || entry.verdict === 'pass') throw new Error('候选题已处理或已不存在。');
  const question = reviseQuestion(entry.question, request.draft, request.candidateId);
  const snapshot = request.feedback ? JSON.parse(readFileSync(request.feedback, 'utf8')) as StudySnapshot : undefined;
  if (snapshot && (snapshot.v !== 3 || snapshot.topicId !== request.topicId)) throw new Error('重审反馈与章节不匹配。');
  if (question.agentOrigin) {
    const cycle = snapshot?.passedCycles?.[question.agentOrigin.qid];
    if (!cycle || cycle.cycleAt !== question.agentOrigin.cycleAt || cycle.resetId !== question.agentOrigin.resetId) {
      delete question.agentOrigin;
    }
  }
  const mem = readTopicMem(request.memory, report.topic, request.source, request.topicId);
  const sources = (question.sectionIds ?? []).map(sectionId => ({ sectionId, text: readMemorySection(mem, request.sections, sectionId) }));
  if (!sources.length || sources.some(source => !source.text)) throw new Error('候选题绑定的原文已经不可用。');
  const existing = existsSync(request.bank) ? readFileSync(request.bank, 'utf8') : '';
  const { pack, qids, check } = preparePack(existing, request.name, [
    { topic: report.topic, topicId: request.topicId, questions: [question] },
  ]);
  if (!check.ok) throw new Error(check.issues[0]);
  const cfg = configFromEnv();
  if (!cfg.apiKey) throw new Error('缺少模型配置，请先设置 GEN_API_KEY。');
  console.log('@@progress ' + JSON.stringify({ phase: 'review', completed: 0, total: 1, label: '正在审核候选题' }));
  const [verdict] = await reviewQuestions(openAiLlm({ ...cfg, retries: 0 }), [{
    ...question, sources: sources.map(source => ({ sectionId: source.sectionId, text: source.text! })),
    knowledge: entry.knowledge ?? (question.knowledgeLabel ? { label: question.knowledgeLabel, level: question.target?.level } : undefined),
  }]);
  report.reviewed[index] = { ...verdict!, question, knowledge: entry.knowledge, candidateId: request.candidateId };
  const files = [];
  if (verdict?.verdict === 'pass') {
    recordApprovedQuestions(mem, [question]);
    files.push(...publicationFiles(request.bank, pack, changedTopicMemFiles(request.memory, mem), snapshot ? {
      target: join(request.memory, `${request.topicId}.batch.json`), after: snapshot.through, qids,
    } : undefined));
  }
  files.push({ target: request.report, content: JSON.stringify(report, null, 2) + '\n' },
    { target: request.result, content: JSON.stringify(verdict) + '\n' });
  commitFiles(request.bank, files, complete, request.result);
}
