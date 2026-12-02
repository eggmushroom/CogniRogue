import assert from 'node:assert/strict';
import { G } from '../src/core/infra/state';
import { backToTitle, startStudy } from '../src/core/journey/run';
import { resumeRun } from '../src/core/journey/save';
import { initBank, sourceBank, useBank } from '../src/core/library/bank';
import { questionId } from '../src/core/library/parse';
import { setServiceBase } from '../src/core/library/remote';
import { bankProgress, isRetired, neverAnswered } from '../src/core/library/stage';
import { clearQuestionMemory, initStudyMemory, pendingAnswerEvents, recordAnswer, rightCount, studySnapshot, wrongCount } from '../src/core/library/stagemem';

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
const ledger = [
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
const fallback = JSON.parse(saved.get('cognirogue.study-recovery.v3')!);
assert.equal(fallback.memory[bankA][topic].q[qid].ok, 3);
assert.equal(fallback.legacy.topics[topic].q[qid].ok, 99, 'unattributable legacy aggregate is preserved but not applied');
console.log('✓ 按题库隔离同名题的掌握、重置、续档和导出；旧流水安全迁移，未知归属数据保留');
