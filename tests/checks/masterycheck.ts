import assert from 'node:assert/strict';
import { G } from '../../src/core/infra/state';
import { backToTitle, startStudy } from '../../src/core/journey/run';
import { resumeRun } from '../../src/core/journey/save';
import { initBank, sourceBank, useBank } from '../../src/core/library/bank';
import { questionId } from '../../src/core/library/parse';
import { setServiceBase } from '../../src/core/library/remote';
import { bankProgress, isRetired, neverAnswered, practiceRows, studyTopicLabel, studyTurn } from '../../src/core/library/stage';
import { clearQuestionMemory, initStudyMemory, pendingAnswerEvents, questionProgress, recordAnswer, rightCount, studySnapshot, wrongCount } from '../../src/core/library/stagemem';
import { hasMastered } from '../../src/core/library/draw';
import cycles from '../fixtures/study-cycles.json';

const saved = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => saved.set(key, value),
  removeItem: (key: string) => saved.delete(key),
}, configurable: true });
const bankA = 'import-a', bankB = 'import-b';
const topic = '基础', stem = '同名题干', qid = questionId(topic, stem);
const md = (name: string, answer: string) => `# ${name}\n\n## ${topic}\n\n### ${stem}\nA) 一\nB) 二\n= ${answer}\n`;
const old = { id: 'same', bankId: bankA, topic, qid, type: 'answer', right: true, choice: 1, archived: false };
saved.set('cognirogue.answers.pending.v2', JSON.stringify([old, { ...old, id: 'offline' }]));
saved.set('cognirogue.stage-memory.v2', JSON.stringify({ [topic]: {
  ok: 99, bad: 0, q: { [qid]: { ok: 99, bad: 0, attempts: [1] } },
} }));
const cycleTopic = '周期对照';
const ledger = [
  ...cycles.flatMap(row => row.events.map(event => ({ ...event, bankId: bankB, topic: cycleTopic, qid: row.qid }))),
  old,
  { ...old, id: 'same', bankId: bankB, right: false },
  { ...old, id: 'reset-b', bankId: bankB, type: 'reset' },
  { ...old, id: 'online', choice: 1 },
];
globalThis.fetch = async input => {
  const path = new URL(String(input)).pathname;
  if (path === '/api/health') return Response.json({ apiVersion: 1 });
  if (path === '/api/answers/progress-events') return Response.json(ledger);
  if (path === '/api/banks/' + bankA) return new Response(md('A', 'A'));
  if (path === '/api/banks/' + bankB) return new Response(md('B', 'B'));
  throw new Error(String(input));
};
setServiceBase('http://mastery.invalid');
initBank('words', md('内置', 'A'));
await initStudyMemory();
assert.equal(rightCount(topic, qid, bankA), 3, 'ledger + local pending de-duplicate by bank and client id');
assert.equal(wrongCount(topic, qid, bankB), 0, 'B reset only affects B');
assert.equal(rightCount(topic, qid, bankB), 0);
assert.equal(studySnapshot(bankB).topics[topic]?.bad, 1, 'chapter totals still count old attempts');
assert.deepEqual(pendingAnswerEvents().map(e => e.id), ['same', 'offline']);
assert((await useBank(bankA)).ok && startStudy());
const qa = G.runQuestions[0], id = G.runId;
assert(isRetired(qa));
assert.equal(bankProgress().mastered, 1);
backToTitle();
assert((await useBank(bankB)).ok);
assert.equal(bankProgress().mastered, 0);
sourceBank().agentQuestions = { [cycleTopic]: Object.fromEntries(cycles.map(row => [row.qid, row.use])) };
for (const { qid, now, expected } of cycles) {
  const progress = questionProgress(cycleTopic, qid, bankB, now);
  assert(progress, qid);
  assert.equal(hasMastered(progress), expected !== 'active', qid);
  assert.equal(progress.returnsAt != null, expected === 'cooling', qid);
}
delete sourceBank().agentQuestions;
const qb = sourceBank().byTopic[topic][0];
assert.equal(qb.qid, qa.qid);
assert.notEqual(qb.answer, qa.answer);
assert(resumeRun() && G.runId === id);
assert(isRetired(G.runQuestions[0]), 'continue A while B is selected');
assert(neverAnswered(qb, bankB), 'B does not inherit A mastery');
clearQuestionMemory(bankB, topic, qid);
assert(isRetired(qa, bankA));
backToTitle();
assert(startStudy() && G.runBankId === bankB);
recordAnswer({ stageTopic: topic, qid, right: false, choice: 1 });
assert.equal(wrongCount(topic, qid, bankB), 1);
assert.equal(wrongCount(topic, qid, bankA), 0);
const sample = [{ ...qb, qid: 'new-1' }, qb, { ...qb, qid: 'new-2' }];
assert.deepEqual(practiceRows(sample, bankB).map(row => row.q.qid), [qid, 'new-1', 'new-2']);
assert.deepEqual(practiceRows(sample, bankA).map(row => row.q.qid), ['new-1', 'new-2', qid]);
assert.equal(sample[1], qb, '浏览进度不改变题库原序');
const fallback = JSON.parse(saved.get('cognirogue.study-recovery.v3')!);
assert.equal(fallback.memory[bankA][topic].q[qid].ok, 3);
assert.equal(fallback.legacy.topics[topic].q[qid].ok, 99, 'unattributable legacy aggregate is preserved but not applied');

const day = 86_400_000;
const actualNow = Date.now;
let now = 100 * day;
Date.now = () => now;
try {
  const progress = () => JSON.parse(saved.get('cognirogue.study-recovery.v3')!).memory[bankB][topic].q[qid];
  const submit = (right: boolean) => recordAnswer({ stageTopic: topic, qid, right, choice: right ? 2 : 1 });
  for (let i = 0; i < 3; i++) submit(true);
  assert(!isRetired(qb, bankB), '3 correct and 1 wrong still need one regular answer');
  submit(true);
  assert.equal(progress().reviewDueAt, now + day);
  submit(true);
  assert.equal(progress().reviewDueAt, now + day, 'early practice does not move the due date');
  now += day;
  submit(true);
  assert.equal(progress().reviewDueAt, now + 3 * day);
  now += 3 * day;
  submit(true);
  assert.equal(progress().reviewDueAt, now + 7 * day);
  now += 7 * day;
  submit(false);
  assert.equal(progress().reviewDueAt, now + day);
  assert(isRetired(qb, bankB), 'wrong due answer keeps the regular slot retired');
  const last = pendingAnswerEvents().at(-1);
  assert(last?.type === 'answer' && last.review && last.answeredAt === now);
  clearQuestionMemory(bankB, topic, qid);
  assert(!isRetired(qb, bankB));

  const uses: NonNullable<ReturnType<typeof sourceBank>['agentQuestions']>[string] = {};
  sourceBank().agentQuestions = { [topic]: uses };
  for (let i = 0; i < 3; i++) submit(true);
  assert(isRetired(qb, bankB));
  assert.equal(studyTurn(now + 10 * day).kind, 'direct', 'agent questions never fall back to scheduled reviews');
  const resetId = progress().resetId;
  const dueAt = now + day;
  uses[qid] = { dueAt, step: 0, resetId };
  now = dueAt - 1;
  assert(isRetired(qb, bankB));
  assert.deepEqual(studyTurn(), { kind: 'direct', until: dueAt });
  assert.equal(studyTopicLabel(), '常规题已通过');
  assert.equal(bankProgress().mastered, 1);
  now = dueAt;
  assert.equal(studyTurn().question, G.runQuestions[0], 'cooldown expiry invalidates the draw decision without an answer');
  assert.equal(bankProgress().mastered, 0);
  assert(!isRetired(qb, bankB) && rightCount(topic, qid, bankB) === 3);
  assert.equal(studyTopicLabel(), '全库复练');
  submit(false);
  for (let i = 0; i < 3; i++) submit(true);
  assert(!isRetired(qb, bankB), 'current cycle is 3 correct and 1 wrong');
  submit(true);
  assert(isRetired(qb, bankB));
  const returned = pendingAnswerEvents().at(-1);
  assert(returned?.type === 'answer' && !returned.review && returned.cycleAt === dueAt);
  uses[qid] = { dueAt: now + 3 * day, cycleAt: dueAt, step: 1, resetId };
  assert(isRetired(qb, bankB));
  clearQuestionMemory(bankB, topic, qid);
  submit(true);
  assert(!isRetired(qb, bankB), 'a manual reset supersedes the earlier cooldown');
} finally {
  Date.now = actualNow;
}
console.log('✓ 按题库隔离同名题的掌握、重置、续档和导出；旧流水安全迁移，未知归属数据保留');
