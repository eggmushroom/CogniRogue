import { readFileSync } from 'node:fs';
import { parseAnyQuestionBank } from '../src/core/library/parse';
import { editQuestion } from './gen/publication';
import { retryCandidate } from './gen/manage';

type Input = Parameters<typeof editQuestion>[0] & { action: 'find-question' | 'edit-question' };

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
if (!reviewFile) handleQuestion();

function handleQuestion() {
  const input = JSON.parse(readFileSync(0, 'utf8')) as Input;
  if (input.action === 'edit-question') {
    process.stdout.write(JSON.stringify(editQuestion(input)));
    return;
  }
  const bank = parseAnyQuestionBank(input.text);
  if (input.action === 'find-question') {
    const q = (bank.byTopic[input.topic ?? ''] ?? []).find((row) => row.qid === input.qid);
    process.stdout.write(JSON.stringify({ question: q ? { stem: q.q, options: q.options, answer: q.answer } : null }));
    return;
  }
  throw new Error('Unknown question action');
}
