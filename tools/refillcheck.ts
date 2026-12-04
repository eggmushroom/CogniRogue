import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { askCard, beginBattle, makeFoe } from '../src/core/combat';
import { setScheduler } from '../src/core/infra/schedule';
import { G } from '../src/core/infra/state';
import { prefetchStudyTopics } from '../src/core/journey/prefetch';
import { backToTitle, startStudy, syncStudyQuestions } from '../src/core/journey/run';
import { endRun } from '../src/core/journey/report';
import { resumeRun } from '../src/core/journey/save';
import { activeBankId, initBank, refreshBank, refreshRemoteBanks, sourceBank, useBank } from '../src/core/library/bank';
import { setServiceBase, type JobState } from '../src/core/library/remote';
import { markAnswersUploaded, pendingAnswerEvents, recordAnswer } from '../src/core/library/stagemem';
import { FOES } from '../src/core/model/data';
import { jobsSnapshot, queueBankRefresh, registerJobs, tickJobs } from '../src/scenes/jobstate';
import { downloadStudySnapshot } from '../src/scenes/studyio';
import { retryStudyRefill, studyRefillNotice } from '../src/scenes/study-refill';

const saved = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => saved.set(key, value),
  removeItem: (key: string) => saved.delete(key),
}, configurable: true });

const bankId = 'doc-a', otherId = 'doc-b';
const [a, b, outside] = ['a', 'b', 'c'].map(ch => 't_' + ch.repeat(24));
const question = (n: number) => `### 题 ${n}\nA) 对\nB) 错\n= A\n\n`;
const chapter = (name: string, topic: string) => `## ${name} <!-- topic: ${topic} -->\n\n`;
const seed = '# 题库 A\n\n' + chapter('第一章', a) + question(1) + chapter('第二章', b) + question(2);
const other = '# 题库 B\n\n' + chapter('重名章节', a) + question(99);
let bank = seed, bankReads = 0, failNextRead = false, model = false;
let jobStates = ['running'];
let holdNextRead: Promise<void> | undefined;
let deferFirstTwo = false;
const retryCalls: string[] = [];
const refillCalls: unknown[] = [];
const task = (id: string, state: JobState['state'], topicId = a, owner = bankId): JobState => ({
  id, state, topicId, bankId: owner, taskType: 'generate', title: '本章', tail: '', ms: 0, trigger: 'topic-complete',
});
globalThis.fetch = async (input, init) => {
  switch (new URL(String(input)).pathname) {
    case '/api/health': return Response.json({ ok: true, apiVersion: 1, canGenerate: model });
    case '/api/docs': return Response.json([{ docId: bankId }, { docId: otherId }]);
    case '/api/banks': return Response.json([{ id: bankId, name: '题库 A' }, { id: otherId, name: '题库 B' }]);
    case '/api/banks/' + bankId: {
      bankReads++;
      if (failNextRead) {
        failNextRead = false;
        return new Response('', { status: 503 });
      }
      const content = bank;
      const hold = holdNextRead;
      holdNextRead = undefined;
      if (hold) await hold;
      return new Response(content);
    }
    case '/api/banks/' + otherId: return new Response(other);
    case '/api/jobs': return Response.json(jobStates.map((state, i) => task(`job-${i}`, state as JobState['state'])));
    case '/api/study/refill': {
      const body = JSON.parse(String(init?.body));
      refillCalls.push(body);
      if (!model) return Response.json({ ok: true, jobs: [], deferred: true, reason: 'model' });
      if (deferFirstTwo && body.topics[0].topic === a) return Response.json({ ok: true, jobs: [], deferred: true });
      return Response.json({ ok: true, jobs: [] });
    }
    case '/api/jobs/failed-c/retry':
      retryCalls.push('failed-c');
      return Response.json({ ok: true, job: task('retried-c', 'queued', outside) });
    default: throw new Error(`Unexpected request: ${input}`);
  }
};

setServiceBase('http://refill.invalid');
initBank('words', '# 内置\n\n## 词汇\n\n' + question(0));
assert.equal(await refreshRemoteBanks(), 2);
assert((await useBank(bankId)).ok);
assert(startStudy());
const runId = G.runId;
const seedIds = G.runQuestions.map(q => q.qid);
backToTitle();
assert((await useBank(otherId)).ok);
assert(resumeRun());
assert.equal(G.runId, runId);
assert.equal(G.runBankId, bankId);
assert.equal(activeBankId(), otherId);

// The refresh on resume also works for an older job already trimmed from /api/jobs.
bank += question(3);
queueBankRefresh(G.runBankId);
await tickJobs(1000);
await settle();
assert.equal(syncStudyQuestions(), 1);
assert.deepEqual(G.runQuestions.slice(0, 2).map(q => q.qid), seedIds);
assert.equal(G.runQuestions.at(-1)?.q, '题 3');
assert.equal(jobsSnapshot()[0]?.state, 'running');

await prefetchStudyTopics(1000);
assert.deepEqual(refillCalls, [{ bankId, topics: [{ topic: a, total: 1 }, { topic: b, total: 2 }] }]);
assert.equal(studyRefillNotice(runId, bankId, [outside])?.label, '未配置出题模型');
model = true;
await prefetchStudyTopics(2000);
assert.equal(refillCalls.length, 1, 'deferred check should back off');
await prefetchStudyTopics(11000);
assert.equal(refillCalls.length, 2, 'configuration must not leave the check marked complete');
assert.deepEqual(refillCalls[1], refillCalls[0]);

// A finished job stays done; retrying the read must not send a new generation request.
bank += question(4) + chapter('不属于本局的章节', outside) + question(5);
failNextRead = true;
const before = bankReads;
jobStates = ['done'];
await tickJobs(4000);
await settle();
assert.equal(jobsSnapshot()[0]?.state, 'done');
assert.equal(studyRefillNotice(runId, bankId, G.topics)?.label, '新题已生成，正在重试读取');
assert.equal(bankReads, before + 1);
assert.equal(syncStudyQuestions(), 0);
assert.equal(G.runQuestions.length, 3);
await tickJobs(4999);
assert.equal(bankReads, before + 1);
await tickJobs(5000);
await settle();
assert.equal(bankReads, before + 2);
assert.equal(syncStudyQuestions(), 1);
assert.deepEqual(G.runQuestions.map(q => q.q), ['题 1', '题 2', '题 3', '题 4']);
await tickJobs(7000);
await settle();
assert.equal(bankReads, before + 2, 'polling the same completed job must not keep rereading the bank');

// A second completion during an in-flight read must not be acknowledged with its old snapshot.
let release!: () => void;
holdNextRead = new Promise<void>(resolve => { release = resolve; });
bank = seed + question(3) + question(4) + question(6);
jobStates = ['done', 'done'];
await tickJobs(10000);
await settle();
assert.equal(bankReads, before + 3);
bank += question(7);
jobStates.push('done');
await tickJobs(13000);
assert.equal(bankReads, before + 3, 'the bank read should not overlap itself');
release();
await settle();
assert.equal(syncStudyQuestions(), 1);
await tickJobs(13001);
await settle();
assert.equal(bankReads, before + 4);
assert.equal(syncStudyQuestions(), 1);
assert.equal(G.runQuestions.at(-1)?.q, '题 7');
assert.equal(refillCalls.length, 2);
assert.equal(activeBankId(), otherId);
assert.equal(sourceBank().name, '题库 B');

// An old exhausted save can contain more than two touched chapters. A busy batch
// must not block later chapters; when all other checks settle, retry the busy one.
bank = seed + chapter('第三章', outside) + question(5);
backToTitle();
assert((await useBank(bankId)).ok && startStudy());
for (const q of G.runQuestions) {
  G.qAnswered[q.qid] = true;
  recordAnswer({ stageTopic: q.topic, qid: q.qid, right: false, choice: 2 });
}
markAnswersUploaded(pendingAnswerEvents());
const pos = refillCalls.length;
deferFirstTwo = true;
await prefetchStudyTopics(14000);
await prefetchStudyTopics(16000);
await prefetchStudyTopics(18000);
assert.deepEqual(refillCalls.slice(pos), [
  { bankId, topics: [{ topic: a, total: 1 }, { topic: b, total: 1 }] },
  { bankId, topics: [{ topic: outside, total: 1 }] },
]);
deferFirstTwo = false;
await prefetchStudyTopics(26000);
await prefetchStudyTopics(28000);
assert.equal(refillCalls.length, pos + 3, 'only the deferred batch should retry');

registerJobs([task('other-bank-fail', 'fail', outside, otherId), task('failed-c', 'fail', outside)]);
assert.equal(studyRefillNotice(G.runId, bankId, G.topics)?.retryId, 'failed-c');
await retryStudyRefill('failed-c');
assert.deepEqual(retryCalls, ['failed-c']);
assert.equal(studyRefillNotice(G.runId, bankId, G.topics)?.label, '补题 · 排队中');
assert.equal(studyRefillNotice(G.runId, bankId, [a]), undefined);

// A permanent busy response must not freeze the candidate list at the start of the run.
bank = '# 题库 A\n\n' + chapter('第一章', a) + question(10)
  + chapter('第二章', b) + [11, 12, 13, 14].map(question).join('')
  + chapter('第三章', outside) + [15, 16, 17, 18, 19].map(question).join('');
backToTitle();
assert((await useBank(bankId)).ok && startStudy());
deferFirstTwo = true;
const cursor = refillCalls.length;
await prefetchStudyTopics(30000);
for (const q of G.runQuestions.filter(q => q.topic !== outside)) {
  recordAnswer({ stageTopic: q.topic, qid: q.qid, right: true, choice: 1 });
  G.qAnswered[q.qid] = true;
  G.runOk++;
}
markAnswersUploaded(pendingAnswerEvents());
await prefetchStudyTopics(32000);
assert.deepEqual(refillCalls.slice(cursor), [
  { bankId, topics: [{ topic: a, total: 1 }, { topic: b, total: 4 }] },
  { bankId, topics: [{ topic: outside, total: 5 }] },
]);
for (const q of G.runQuestions.filter(q => q.topic === outside)) {
  recordAnswer({ stageTopic: q.topic, qid: q.qid, right: true, choice: 1 });
  G.qAnswered[q.qid] = true;
  G.runOk++;
}
markAnswersUploaded(pendingAnswerEvents());
deferFirstTwo = false;
await prefetchStudyTopics(41000);
assert.deepEqual(refillCalls.at(-1), refillCalls[cursor], 'only previously deferred chapters are rechecked');
G.runOk++;
await prefetchStudyTopics(43000);
assert.deepEqual(refillCalls.at(-1), refillCalls[cursor + 1], 'a new first answer can recheck the waterline');
G.runOk++;
await prefetchStudyTopics(45000);
assert.equal(refillCalls.length, cursor + 4, 'rehearsal does not rescan already checked chapters');

const retiring = G.runQuestions.find(q => q.topic === outside)!;
for (const now of [47000, 49000]) {
  recordAnswer({ stageTopic: retiring.topic, qid: retiring.qid, right: true, choice: 1 });
  G.runOk++;
  markAnswersUploaded(pendingAnswerEvents());
  await prefetchStudyTopics(now);
  assert.equal(refillCalls.length, cursor + (now === 49000 ? 5 : 4));
}
assert.deepEqual(refillCalls.at(-1), refillCalls[cursor + 1], 'retirement rechecks the chapter at the same unseen count');

// The title can choose a different bank without rebinding report actions on resume.
backToTitle();
assert((await useBank(otherId)).ok && resumeRun());
endRun(false);
assert(G.panel.k === 'report' && G.panel.data.bankId === bankId && G.panel.data.study?.remaining);
let exported: string | undefined;
Object.defineProperty(globalThis, 'document', { value: {
  createElement: () => ({ href: '', click() { exported = this.href; } }),
} });
downloadStudySnapshot(G.panel.data.bankId);
assert(exported);
assert.equal(JSON.parse(decodeURIComponent(exported.split(',')[1])).topics[a].ok, 1);
assert(startStudy(G.panel.data.bankId));
assert.equal(G.runBankId, bankId);
assert.equal(activeBankId(), otherId, 'continuing A does not change the title selection B');
assert(!startStudy('missing-bank') && G.runBankId === bankId);
console.log('✓ 续档与结算使用原题库；补题读库独立重试；忙碌章节不阻塞新章，复练不重复扫描');

// 同步停用最后一道题后，学习局仍能结算牌效。
backToTitle();
bank = '# 单题题库\n\n' + chapter('第一章', a) + question(99);
assert.equal(await refreshBank(bankId), 'ready');
assert(startStudy(bankId));
setScheduler((_ms, fn) => fn());
beginBattle(makeFoe(FOES[0]!, 1));
G.hand = ['base:guard'];
assert.equal(G.runQuestions.length, 1);
bank = bank.trimEnd() + '\n! 停用\n';
assert.equal(await refreshBank(bankId), 'ready');
syncStudyQuestions();
assert.equal(G.runQuestions.length, 0);
const beforeBlock = G.block;
assert(askCard(0), '停用最后一道题后仍能出牌');
assert.equal(G.panel.k, 'none');
assert.equal(G.combo, null);
assert(G.block > beforeBlock, '格挡牌直接结算');
assert.deepEqual([G.runOk, G.runBad], [0, 0], '直接结算不记作答');
console.log('✓ 学习局停用最后一道题后继续出牌');
