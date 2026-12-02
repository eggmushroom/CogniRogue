import { readFileSync } from 'node:fs';
import { parseAnyQuestionBank } from '../src/core/library/parse';

interface Input {
  text: string;
  action: 'inspect' | 'find-question' | 'topic-question-ids';
  topic?: string;
  qid?: string;
  topics?: string[];
}

const input = JSON.parse(readFileSync(0, 'utf8')) as Input;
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
  const topics = Object.fromEntries((input.topics ?? []).map(topic => [topic, (bank.byTopic[topic] ?? []).map(q => q.qid)]));
  process.stdout.write(JSON.stringify({ topics, issues: bank.issues }));
  process.exit(0);
}
throw new Error('Unknown question-bank inspection action');
