/** 生成、单题重审和编辑共用的发布规则。事务与回执由 files.ts 处理。 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseQuestionBank } from '../../src/core/library/parse';
import type { Question } from '../../src/core/model/types';
import { appendPack, checkPack, emitPack, emitQuestion, reviseQuestion, type GenQuestion, type GenTopic, type QuestionDraft } from './emit';
import { commitFiles } from './files';
import { questionCatalogFile, readTopicMem } from './memory';

export function preparePack(existing: string, name: string, topics: GenTopic[]) {
  const qids = topics.flatMap(topic => topic.questions.map(q => q.qid));
  const pack = qids.length ? appendPack(existing, emitPack(name, topics)) : existing;
  return { pack, qids, check: checkPack(pack, topics) };
}

type BatchChange = { target: string; after: number; qids: string[] }
  | { target: string; previous: string; replacement: string };

/** 新发布替换批次；编辑只延续原题资格，旧版本已提交的作答仍然有效。 */
function changedBatch(change: BatchChange) {
  if ('after' in change) return change.qids.length ? { after: change.after, qids: change.qids } : undefined;
  if (!existsSync(change.target)) return;
  const batch = JSON.parse(readFileSync(change.target, 'utf8')) as { after: number; qids: string[] };
  if (!batch.qids.includes(change.previous) || batch.qids.includes(change.replacement)) return;
  return { after: batch.after, qids: [...batch.qids, change.replacement] };
}

export function publicationFiles(bank: string, text: string, files: { target: string; content: string }[], change?: BatchChange) {
  if (change) {
    const batch = changedBatch(change);
    if (batch) files.push({ target: change.target, content: JSON.stringify(batch) + '\n' });
  }
  // Readers must never observe a new question before its memory and batch.
  files.push({ target: bank, content: text });
  return files;
}

export function editQuestion(input: { text: string; topic?: string; qid?: string; draft?: QuestionDraft; disabled?: boolean;
  output?: string; memory?: string }) {
  let location: { q: Question; start: number; end: number } | undefined;
  const bank = parseQuestionBank(input.text, (q, start, end) => {
    if (q.qid === input.qid && q.topic === input.topic) location = { q, start, end };
  });
  if (bank.issues.length || !location) return { error: bank.issues[0] ?? '没有找到这道题。' };
  const { q, start, end } = location;
  const original: GenQuestion = { qid: q.qid, knowledgeId: q.knowledgeId ?? '', stem: q.q, options: q.options,
    answer: q.answer, explain: q.explain, noShuffle: !!q.noShuffle, disabled: !!q.disabled };
  const replacement = reviseQuestion(original, input.draft);
  replacement.disabled = input.disabled ?? original.disabled;
  const changed = replacement.qid !== q.qid;
  const response = { qid: replacement.qid, disabled: replacement.disabled };
  if (!changed && replacement.disabled === original.disabled) return response;
  const edited = changed ? [{ ...original, disabled: true }, replacement] : [replacement];
  const lines = input.text.split(/\r?\n/);
  lines.splice(start, end - start, edited.map(emitQuestion).join('\n\n'), '');
  const text = lines.join('\n').trimEnd() + '\n';
  const check = checkPack(text, [{ topic: q.topic, questions: edited }]);
  if (!check.ok) return { error: check.issues[0] };
  const { output, memory } = input;
  if (output && memory) {
    const files = [];
    if (changed) {
      const mem = readTopicMem(memory, q.topicTitle ?? q.topic, '', q.topic);
      const knowledge = mem.knowledge[replacement.knowledgeId];
      const prior = knowledge?.questions[q.qid];
      if (prior) {
        const { stem, options, answer } = replacement;
        knowledge.questions[replacement.qid] = { ...prior, stem, options, answer };
        if (knowledge.stem === prior.stem) knowledge.stem = stem;
        files.push(questionCatalogFile(memory, mem));
      }
    }
    commitFiles(output, publicationFiles(output, text, files, changed ? {
      target: resolve(memory, `${q.topic}.batch.json`), previous: q.qid, replacement: replacement.qid,
    } : undefined));
  }
  return response;
}
