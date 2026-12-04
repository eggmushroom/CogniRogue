import { readFileSync } from 'node:fs';
import { hash32, parseAnyQuestionBank, parseQuestionBank } from '../src/core/library/parse';
import type { Question } from '../src/core/model/types';
import { emitQuestion } from './gen/emit';
import { commitQuestionEdit, retryCandidate } from './gen/manage';

interface Input {
  text: string;
  action: 'inspect' | 'find-question' | 'topic-question-ids' | 'edit-question';
  topic?: string;
  qid?: string;
  topics?: string[];
  disabled?: boolean;
  draft?: { stem: string; options: string[]; answer: number; explain: string; noShuffle: boolean };
  output?: string;
  memory?: string;
}

const reviewFile = process.argv.find(arg => arg.startsWith('--candidate='))?.slice('--candidate='.length);
if (reviewFile) {
  const complete = process.argv.find(arg => arg.startsWith('--complete='))?.slice('--complete='.length);
  try {
    if (!complete) throw new Error('缺少重审回执路径。');
    await retryCandidate(reviewFile, complete);
  } catch (error) {
    console.error(`✗ ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
if (!reviewFile) inspect();

function inspect() {
  const input = JSON.parse(readFileSync(0, 'utf8')) as Input;
  if (input.action === 'edit-question') {
    let location: { q: Question; start: number; end: number } | undefined;
    const bank = parseQuestionBank(input.text, (q, start, end) => {
      if (q.qid === input.qid && q.topic === input.topic) location = { q, start, end };
    });
    if (bank.issues.length || !location) {
      process.stdout.write(JSON.stringify({ error: bank.issues[0] ?? '没有找到这道题。' }));
    } else {
      const { q, start, end } = location;
      const original = { qid: q.qid, knowledgeId: q.knowledgeId ?? '', stem: q.q, options: q.options,
        answer: q.answer, explain: q.explain, noShuffle: !!q.noShuffle, disabled: !!q.disabled };
      const draft = input.draft;
      const changed = draft && (draft.stem !== original.stem || draft.answer !== original.answer
        || draft.explain !== original.explain || draft.noShuffle !== original.noShuffle
        || JSON.stringify(draft.options) !== JSON.stringify(original.options));
      const replacement = changed
        ? { ...original, ...draft, qid: `q_${hash32(JSON.stringify([q.qid, draft]))}` }
        : { ...original, disabled: input.disabled ?? original.disabled };
      const lines = input.text.split(/\r?\n/);
      const edited = changed ? [emitQuestion({ ...original, disabled: true }), emitQuestion(replacement)] : [emitQuestion(replacement)];
      lines.splice(start, end - start, edited.join('\n\n'), '');
      const text = lines.join('\n').trimEnd() + '\n';
      const checked = parseQuestionBank(text);
      const saved = checked.byTopic[q.topic]?.find(row => row.qid === replacement.qid);
      const error = checked.issues[0] ?? (!saved || saved.q !== replacement.stem || saved.answer !== replacement.answer
        || saved.explain !== replacement.explain || JSON.stringify(saved.options) !== JSON.stringify(replacement.options)
        ? '题目内容无法按题库格式保存。' : undefined);
      if (!error && input.output && input.memory) commitQuestionEdit(input.output, input.memory, q.topic, q.qid, replacement, text);
      process.stdout.write(JSON.stringify(error ? { error } : { qid: replacement.qid, disabled: replacement.disabled }));
    }
    process.exit(0);
  }
  const bank = parseAnyQuestionBank(input.text);
  if (input.action === 'inspect') {
    const topics = Object.keys(bank.byTopic).map((title) => ({ title, count: bank.byTopic[title]?.length ?? 0 }));
    process.stdout.write(JSON.stringify({ name: bank.name, topics, total: topics.reduce((n, row) => n + row.count, 0), issues: bank.issues }));
    process.exit(0);
  }
  if (input.action === 'find-question') {
    const q = (bank.byTopic[input.topic ?? ''] ?? []).find((row) => row.qid === input.qid);
    process.stdout.write(JSON.stringify({ question: q ? { stem: q.q, options: q.options, answer: q.answer } : null }));
    process.exit(0);
  }
  if (input.action === 'topic-question-ids') {
    const topics = Object.fromEntries((input.topics ?? []).map(topic => [topic, (bank.byTopic[topic] ?? []).filter(q => !q.disabled).map(q => q.qid)]));
    process.stdout.write(JSON.stringify({ topics, issues: bank.issues }));
    process.exit(0);
  }
  throw new Error('Unknown question-bank inspection action');
}
