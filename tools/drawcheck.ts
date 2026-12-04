/** 不启动游戏、浏览器或后端，直接验证选题策略。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  drawReviewQuestion, drawStudyQuestion, drawTestQuestion, hasMastered, isStudyTurnBlocked, lastResult,
} from '../src/core/library/draw';
import type { QuestionProgress } from '../src/core/library/draw';
import { newStudyQuestions } from '../src/core/library/pool';
import { studyRefillCandidates } from '../src/core/library/prefetch';
import type { Question } from '../src/core/model/types';

const q = (qid: string, topic = '1'): Question => ({ qid, topic, q: qid, options: ['A', 'B'], answer: 0, explain: '' });
const wrong = { ok: 0, bad: 1, lastRight: false };
const right = { ok: 1, bad: 0, lastRight: true };
const mastered = { ok: 4, bad: 1, lastRight: false, reviewDueAt: 100 };
const readMemory = (stats: Partial<Record<string, QuestionProgress>>) =>
  (topic: string, qid: string) => stats[topic + ':' + qid];
const state = (progressOf = readMemory({})) => ({
  answered: 0, battle: 3, lastAsked: {}, picked: {}, askedThisTurn: new Set<string>(), progressOf, now: 0,
});

test('学习按队列章节顺序覆盖未答题；出题本身不写作答状态', () => {
  const [a, b, c] = [q('a'), q('b'), q('c', '2')];
  const pool = Object.freeze([a, b, c]);
  const stats = Object.freeze({ '1:a': Object.freeze(wrong) });
  const input = Object.freeze({ ...state(readMemory(stats)), lastAsked: Object.freeze({ a: 2 }) });
  assert.equal(drawStudyQuestion(pool, input), b);
  assert.equal(drawStudyQuestion(pool, input), b);
  assert.equal(input.askedThisTurn.size, 0);
  assert.equal(drawStudyQuestion(pool, { ...input, progressOf: readMemory({ ...stats, '1:b': wrong }) }), c);
});

test('有新题时只在每五题的复练槽穿插前场或历史错题', () => {
  const [fresh, oldWrong, oldRight, sameBattle, retired] =
    [q('fresh', '2'), q('oldWrong'), q('oldRight'), q('sameBattle'), q('retired')];
  const pool = [oldWrong, oldRight, sameBattle, retired, fresh];
  const base = {
    ...state(readMemory({ '1:oldWrong': wrong, '1:oldRight': right, '1:sameBattle': wrong, '1:retired': mastered })),
    lastAsked: { oldWrong: 2, sameBattle: 3 },
  };
  for (let answered = 0; answered < 15; answered++) {
    assert.equal(drawStudyQuestion(pool, { ...base, answered }), answered % 5 === 4 ? oldWrong : fresh);
  }
  assert.equal(drawStudyQuestion(pool.slice(1), { ...base, answered: 4 }), fresh);
  assert.equal(drawStudyQuestion(pool, { ...base, answered: 4, lastAsked: {} }), oldWrong);
});

test('首轮完成后拉开间隔，错题优先但不挤掉更早的题', () => {
  const [recentWrong, olderRight, thisBattle] = [q('wrong'), q('right', '2'), q('thisBattle')];
  const pool = [recentWrong, olderRight, thisBattle];
  const base = state(readMemory({ '1:wrong': wrong, '2:right': right, '1:thisBattle': wrong }));
  assert.equal(drawStudyQuestion(pool, { ...base, lastAsked: { wrong: 2, right: 0, thisBattle: 3 } }), olderRight);
  assert.equal(drawStudyQuestion(pool, { ...base, lastAsked: { wrong: 2, right: 1, thisBattle: 3 } }), recentWrong);
  assert.equal(drawStudyQuestion(pool, { ...base, lastQuestion: 'wrong', lastAsked: { wrong: 2, right: 1, thisBattle: 3 } }), olderRight);
});

test('同回合不重复；题池太小时下回合可以再练；掌握后不再抽', () => {
  const one = [q('one')];
  const base = state(readMemory({ '1:one': wrong }));
  const asked = new Set(['one']);
  assert.equal(drawStudyQuestion(one, { ...base, askedThisTurn: asked }), undefined);
  assert.equal(isStudyTurnBlocked(one, asked, base.progressOf), true);
  assert.equal(drawStudyQuestion(one, { ...base, lastAsked: { one: 3 }, lastQuestion: 'one' }), one[0]);
  const allMastered = readMemory({ '1:one': mastered });
  assert.equal(drawStudyQuestion(one, { ...base, progressOf: allMastered }), undefined);
  assert.equal(isStudyTurnBlocked(one, asked, allMastered), false);
  assert.equal(hasMastered({ ok: 2, bad: 0 }), false);
  assert.equal(hasMastered({ ok: 2, bad: 2 }), false);
  assert.equal(hasMastered({ ok: 3, bad: 1 }), false);
  assert.equal(hasMastered({ ok: 4, bad: 2, reviewBad: 1 }), true);
  assert.equal(hasMastered(mastered), true);
  assert.equal(lastResult(mastered), false);
  assert.equal(lastResult({ ok: 0, bad: 1 }), false);
  assert.equal(lastResult({ ok: 1, bad: 1 }), true);
  assert.equal(lastResult({ ok: 0, bad: 0 }), undefined);
});

test('到期旧题限量回流；常规题用完后可直接复练，且同回合不重复', () => {
  const [old, fresh] = [q('old'), q('fresh')];
  const base = state(readMemory({ '1:old': mastered }));
  assert.equal(drawStudyQuestion([old], { ...base, now: 99 }), undefined);
  assert.equal(drawStudyQuestion([old, fresh], { ...base, now: 100 }), fresh);
  assert.equal(drawStudyQuestion([old, fresh], { ...base, now: 100, answered: 4 }), old);
  assert.equal(drawStudyQuestion([old], { ...base, now: 100 }), old);
  assert.equal(drawStudyQuestion([old], { ...base, now: 100, askedThisTurn: new Set(['old']) }), undefined);
  assert.equal(isStudyTurnBlocked([old, fresh], new Set(['fresh']), base.progressOf, { now: 100, answered: 4 }), false);
});

test('补题按题号去重，留在已有未答题之后；剩余题见底时可继续出题', () => {
  const [old, queued, added, other] = [q('old'), q('queued', '2'), q('added'), q('other', '3')];
  const pool = Object.freeze([old, queued]);
  const diff = newStudyQuestions(pool, ['1', '2'], { '1': [{ ...old, q: '被改写的旧题' }, added, added], '3': [other] });
  assert.deepEqual(diff, [added]);
  assert.equal(pool[0], old);
  const updated = [...pool, ...diff];
  assert.deepEqual(newStudyQuestions(updated, ['1'], { '1': [old, added] }), []);
  const base = state(readMemory({ '1:old': wrong }));
  assert.equal(drawStudyQuestion(updated, base), queued);
  const read = readMemory({ '1:old': wrong, '2:queued': right });
  const asked = new Set(['old', 'queued']);
  assert.equal(isStudyTurnBlocked(pool, asked, read), true);
  assert.equal(isStudyTurnBlocked(updated, asked, read), false);
  assert.equal(drawStudyQuestion(updated, { ...base, progressOf: read, askedThisTurn: asked }), added);
});

test('复习按间隔插题不占队列游标；无尽测试按位置覆盖后轮转', () => {
  const [a, b] = [q('a'), q('b')];
  const pool = [a, b];
  const review = { battle: 3, cursor: 1, lastAsked: { a: 1 }, picked: { a: 1 }, solved: {}, repeatLimit: 3 };
  assert.deepEqual(drawReviewQuestion(pool, review), { question: a, nextCursor: 1 });
  assert.deepEqual(drawReviewQuestion(pool, { ...review, solved: { a: true } }), { question: b, nextCursor: 2 });
  assert.deepEqual(drawReviewQuestion(pool, { ...review, cursor: 2, lastAsked: { a: 3 } }), { question: b, nextCursor: 2 });
  assert.deepEqual([0, 1, 2, 3].map(i => drawTestQuestion(pool, i)), [
    { question: a, nextCursor: 1 }, { question: b, nextCursor: 2 },
    { question: a, nextCursor: 3 }, { question: b, nextCursor: 4 },
  ]);
  assert.equal(drawTestQuestion([], 0), undefined);
});

test('开局检查接下来两章的补题水位，见底后也检查已有退役题的章节', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(s => 't_' + s.repeat(24));
  const early = Array.from({ length: 7 }, (_, i) => q('a' + i, a));
  const tail = [q('b1', b), q('c1', c)];
  const pool = [...early, ...tail];
  assert.deepEqual(studyRefillCandidates([early[0], tail[0]], () => true), [
    { topic: a, total: 1, unseen: 1, retired: 0 }, { topic: b, total: 1, unseen: 1, retired: 0 },
  ]);
  assert.deepEqual(studyRefillCandidates(pool, () => true), []);
  assert.deepEqual(studyRefillCandidates(pool, question => !['a0', 'a1', 'a2', 'a3', 'a4', 'a5'].includes(question.qid)), [
    { topic: a, total: 7, unseen: 1, retired: 0 }, { topic: b, total: 1, unseen: 1, retired: 0 },
  ]);
  assert.deepEqual(studyRefillCandidates(pool, () => false), []);
  assert.deepEqual(studyRefillCandidates(pool, () => false, question => question.topic !== a), [
    { topic: b, total: 1, unseen: 0, retired: 0 }, { topic: c, total: 1, unseen: 0, retired: 0 },
  ]);
  assert.deepEqual(studyRefillCandidates(pool, () => false, undefined, question => question.qid === 'a0'), [
    { topic: a, total: 7, unseen: 0, retired: 1 },
  ]);
  assert.deepEqual(studyRefillCandidates([q('built-in')], () => true), []);
});
