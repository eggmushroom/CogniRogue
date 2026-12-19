import { rejects, throws } from 'node:assert/strict';
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
/**
 * 生成工具里**确定性**的那一半：切分与取数。
 *
 * 跑 `npm run gencheck`；它不碰网络、不碰随机，所以是 `npm run verify` 的一道门。
 * 模型那一段验不了"生成得好不好"，但"切得对不对"必须验 —— 切错了，
 * 再好的模型也只是在错误的上下文里编题。
 */
import { listDocuments, refreshDocuments } from '../../src/core/library/bank';
import {
  DEFAULT_BUDGET, blocksOf, paragraphsOf, indexSource, splitText, tocPreview,
} from './chunk';
import {
  AGENTIC_MERGE_MAX_CHARS, agenticPlan, firstSentence, titledPlan, tocPlan,
} from './plan';
import type { PlanTopic } from './plan';
import { AGENTIC_OVERLAP_CHARS, AGENTIC_WINDOW, MAX_AGENTIC_WINDOW, MIN_AGENTIC_WINDOW } from '../../src/core/model/plan';
import { appendPack, checkPack, knowledgeIdByQid, reviseQuestion, emitPack } from './emit';
import { parseQuestionBank, questionId } from '../../src/core/library/parse';
import { remoteBankData, remoteBanks, remoteDocument, remoteQuestionSource, sendAnswers, serviceBase, serviceInfo, setServiceBase } from '../../src/core/library/remote';
import { tickJobs, watchJob } from '../../src/core/library/jobs';
import { generateTopic } from './generate';
import { generateRefill } from './refill';
import { LlmRequestError, modelFailureCode, openAiLlm, type Llm } from './llm';
import { parseReviewReply, reviewQuestion, reviewQuestions } from './review';
import { changedTopicMemFiles, readTopicMem, sourceIndexFile } from './memory';
import { initialGenerationContext, indexedTopics, indexTopicMemory, prepareSections, mergeSnapshot, newTopicMem, readMemorySection, recordApprovedQuestions, sourceSectionId, syncBankQuestions, topicIdOf, useSourceSections } from './memory';

let fails = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) fails += 1;
};

// An indexed plan must never silently bind two learning units to the same memory or feedback.
{
  const source = '# Header\npart one\npart two\n';
  const topics = [1, 2].map(from => ({ title: 'Header', from, to: from + 1, chars: 8, summary: '', summarized: 'none' as const }));
  const plan: import('./plan').Plan = { v: 1, name: 'fixed', tier: 'fixed', size: 8, depth: 2, chars: source.length, notes: [], topics };
  const book = indexSource(source);
  const { topics: [first, second] } = prepareSections(plan, 'book', book);
  ok(first.id !== second.id && first.id === topicIdOf('book', book, first), '同一标题下的多段独立建索引，保留原有主题 ID');
  for (const bad of [{ id: first.id }, { id: 'wrong' }, { title: '  ' }]) {
    let rejected = false;
    try { indexedTopics({ ...plan, topics: [first, { ...second, ...bad }] }); } catch { rejected = true; }
    ok(rejected, '已保存的无效主题不能重新分配编号：' + JSON.stringify(bad));
  }
}

// A successful retry still needs both request attempts under the same question span.
{
  const fetch = globalThis.fetch;
  const log = console.log;
  const context = { COG_TRACE_ID: 'a'.repeat(32), COG_JOB_ID: 'job-test', COG_PARENT_SPAN_ID: 'b'.repeat(16) };
  const previous = Object.fromEntries(Object.keys(context).map((key) => [key, process.env[key]]));
  const events: Array<{ traceId: string; name: string; spanId: string; parentSpanId: string;
    event: string; kind?: string; outcome?: string; attrs: Record<string, unknown>; payload?: unknown }> = [];
  let calls = 0;
  try {
    Object.assign(process.env, context);
    console.log = (line: string) => { if (line.startsWith('@@trace ')) events.push(JSON.parse(line.slice(8))); };
    globalThis.fetch = async () => {
      if (++calls === 1) throw new DOMException('test-token', 'TimeoutError');
      return Response.json({ choices: [{ message: { content: '1' } }], usage: { prompt_tokens: 15, completion_tokens: 1 } },
        { headers: { 'x-request-id': 'provider-test' } });
    };
    await reviewQuestions(openAiLlm({ apiKey: 'test-token', baseUrl: 'http://test.invalid', model: 'stub', retries: 1 }), [
      { qid: 'q_trace', stem: '进入 Trace 的题干', options: ['甲', '乙'], answer: 0,
        sources: [{ sectionId: 'sec_trace', text: '进入 Trace 的原文，掩码 test-token' }] },
    ]);
    const cfg = { apiKey: 'test-token', baseUrl: 'http://test.invalid', model: 'stub', retries: 0 };
    const frame = (delta: object) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;
    globalThis.fetch = async () => new Response(frame({ content: '部分回复' }),
      { headers: { 'content-type': 'text/event-stream' } });
    await openAiLlm(cfg).tool!('partial stream', [{ role: 'user', content: 'read' }], []).catch(() => {});
    globalThis.fetch = async () => new Response(frame({ content: 'test-' }) + frame({ content: 'token' }) + 'data: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
    await openAiLlm(cfg).tool!('secret echo', [{ role: 'user', content: 'read' }], []);
    globalThis.fetch = async () => new Response('unexpected non-SSE body');
    await openAiLlm(cfg).tool!('wrong mime type', [{ role: 'user', content: 'read' }], []).catch(() => {});
  } finally {
    globalThis.fetch = fetch;
    console.log = log;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  const question = events.find((event) => event.name === 'question.review' && event.event === 'start');
  const requests = events.filter((event) => event.name === 'model.request' && event.parentSpanId === question?.spanId);
  const lifecycles = requests.filter((event) => event.event !== 'data');
  const requestBodies = requests.filter((event) => event.kind === 'request');
  const reply = requests.find((event) => event.kind === 'response');
  const serial = JSON.stringify(events);
  ok(question?.attrs.qid === 'q_trace' && question.parentSpanId === context.COG_PARENT_SPAN_ID
    && events.every((event) => event.traceId === context.COG_TRACE_ID)
    && lifecycles.length === 4 && requestBodies.length === 2
    && lifecycles[0]?.attrs.retry === 0 && lifecycles[1]?.attrs.errorKind === 'timeout'
    && lifecycles[2]?.attrs.retry === 1 && lifecycles[3]?.outcome === 'ok'
    && lifecycles[3]?.attrs.inputTokens === 15 && lifecycles[3]?.attrs.providerRequestId === 'provider-test'
    && requestBodies[0]?.spanId === lifecycles[0]?.spanId && requestBodies[1]?.spanId === reply?.spanId
    && JSON.stringify(requestBodies[0]?.payload) === JSON.stringify(requestBodies[1]?.payload)
    && JSON.stringify(reply?.payload).includes('completion_tokens')
    && events.find((event) => event.spanId === question?.spanId && event.event === 'end')?.outcome === 'pass'
    && serial.includes('进入 Trace 的题干') && serial.includes('进入 Trace 的原文') && !serial.includes('test-token'),
  'Trace：逐题审核的超时和成功重试分别记录请求，保留响应与用量并脱敏');
  const streamReplies = events.filter((event) => event.kind === 'response' && event.parentSpanId === context.COG_PARENT_SPAN_ID)
    .map((event) => event.payload as { body?: string; complete: boolean; bodyRedacted?: boolean; reply?: { text: string } });
  ok(streamReplies[0]?.complete === false && streamReplies[0]?.body?.includes('部分回复') === true,
    'Trace：流提前中断时保留已读正文');
  ok(streamReplies[1]?.complete === true && streamReplies[1]?.bodyRedacted === true
    && streamReplies[1]?.body === undefined && streamReplies[1]?.reply?.text === '[REDACTED]',
    'Trace：模型分片回显密钥时，只保存脱敏后的组装回复');
  ok(streamReplies[2]?.complete === true && streamReplies[2]?.body === 'unexpected non-SSE body',
    'Trace：JIT 返回非 SSE 的异常响应也记录正文');
}

// 审核输出限定为一个字符 0/1；任何额外内容均不得放行。
ok(parseReviewReply('1', 'q_demo').verdict === 'pass' && parseReviewReply('0', 'q_demo').verdict === 'reject',
  '审核契约：只接受 0/1 并映射为通过/拒绝');
ok(['1\n理由：正确', '```json\n1\n```', '{"pass":true}', ' 1 '].every((text) => {
  const result = parseReviewReply(text, 'q_demo');
  return result.verdict === 'pending' && result.issue === 'invalid-output';
}), '审核契约：格式异常标为待审，不当作 0');
let reviewPrompt = '';
const reviewFixture = { qid: 'q_demo', stem: '题目', options: ['甲', '乙'], answer: 0,
  sources: [{ sectionId: 'sec_a', text: '原文\n  保留格式' }] };
const reviewed = await reviewQuestion({ ask: async (system, user) => {
  reviewPrompt = `${system}\n${user}`;
  return '1';
} }, { ...reviewFixture, knowledge: { label: '目标规则', previousStem: '原题题干' } });
ok(reviewed.verdict === 'pass' && reviewPrompt.includes('一个字符')
  && reviewPrompt.includes('题目还必须考查与旧题相同的规则')
  && reviewPrompt.includes('"knowledge":{"label":"目标规则","previousStem":"原题题干"}')
  && reviewPrompt.includes(`"sourceSections":${JSON.stringify(reviewFixture.sources)}`),
  '审核调用要求只输出 0/1，并提交章节原文和待核对的知识点归属');
const unavailable = await reviewQuestion({ ask: async () => { throw new Error('timeout'); } }, reviewFixture);
ok(unavailable.verdict === 'pending' && unavailable.issue === 'request-failed', '请求失败不计为模型拒绝');
{
  const fetch = globalThis.fetch;
  const cfg = { apiKey: 'review-key-for-test', baseUrl: 'http://test.invalid/v1', model: 'stub', retries: 0 };
  const attempts = async (retries = 0) => {
    const result = await reviewQuestion(openAiLlm({ ...cfg, retries }), reviewFixture);
    // main.ts writes the review result directly into each question's JSON report.
    return result.verdict === 'pending' && result.issue === 'request-failed' ? result.attempts : undefined;
  };
  try {
    let calls = 0;
    globalThis.fetch = async () => ++calls === 1
      ? Response.json({ error: { code: 'rate_limit', message: `retry later; rejected ${cfg.apiKey} and Bearer echoed-token` } }, { status: 429 })
      : new Response('gateway unavailable', { status: 503 });
    const retried = await attempts(1);
    const stored = JSON.stringify(retried);
    ok(retried?.length === 2 && retried[0]?.kind === 'http' && retried[0].status === 429
      && retried[0].code === 'rate_limit' && retried[0].retry === 0 && retried[1]?.retry === 1
      && retried[1].status === 503 && retried[1].message === 'gateway unavailable'
      && retried.every((item) => item.durationMs >= 0) && stored.includes('retry later')
      && !stored.includes(cfg.apiKey) && !stored.includes('echoed-token'), '审核报告记录 429 和重试后的 503，并对错误内容脱敏');

    globalThis.fetch = async () => { throw new DOMException('deadline', 'TimeoutError'); };
    ok((await attempts())?.[0]?.kind === 'timeout', '审核报告区分请求超时');
    globalThis.fetch = async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); };
    const network = (await attempts())?.[0];
    ok(network?.kind === 'network' && network.code === 'ECONNRESET' && network.status === undefined, '审核报告保留底层网络错误码');

    globalThis.fetch = async () => Response.json({ error: { code: 'overloaded', message: 'over capacity' } });
    const provider = (await attempts())?.[0];
    ok(provider?.kind === 'provider' && provider.status === 200 && provider.code === 'overloaded'
      && provider.message === 'over capacity', '审核报告识别 HTTP 200 中的接口错误');
    globalThis.fetch = async () => new Response('not JSON');
    ok((await attempts())?.[0]?.kind === 'invalid-response', '审核报告区分无法解析的响应');
    globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '' } }] });
    ok((await attempts())?.[0]?.kind === 'empty-response', '审核报告区分空回复');
  } finally {
    globalThis.fetch = fetch;
  }
}
{
  const fetch = globalThis.fetch;
  const cfg = { apiKey: 'tool-key-for-test', baseUrl: 'http://test.invalid/v1', model: 'stub', retries: 1, timeoutMs: 1000 };
  let calls = 0;
  const toolStream = () => new Response(
    'data: ' + JSON.stringify({ choices: [{ delta: { content: 'done' }, finish_reason: null }] }) + '\n\n'
      + 'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n'
      + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  try {
    globalThis.fetch = async (_url, init) => {
      calls++;
      const body = JSON.parse(String(init?.body));
      if (calls === 1) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
      return body.stream ? toolStream() : Response.json({ choices: [{ message: { content: 'sync' } }] });
    };
    const result = await openAiLlm(cfg).tool!('system', [{ role: 'user', content: 'read' }], []);
    ok(calls === 2 && result.text === 'done', 'JIT 工具调用遇到瞬时网络错误后会重试并继续');

    calls = 0;
    globalThis.fetch = async () => {
      calls++;
      throw new DOMException('deadline', 'TimeoutError');
    };
    let error = '';
    try { await openAiLlm(cfg).tool!('system', [{ role: 'user', content: 'read' }], []); }
    catch (err) { error = err instanceof Error ? err.message : String(err); }
    ok(calls === 2 && error.includes('timeout') && error.includes('2 次请求'), 'JIT 工具调用超时会有限重试并报告尝试次数');

    calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return Response.json({ code: 'INSUFFICIENT_BALANCE', message: 'Insufficient account balance' }, { status: 403 });
    };
    let balance = '';
    try { await openAiLlm(cfg).tool!('system', [], []); }
    catch (err) {
      if (err instanceof LlmRequestError && err.failures[0]) balance = modelFailureCode(err.failures[0]);
    }
    const review = await reviewQuestion(openAiLlm(cfg), {
      qid: 'balance', stem: 'Question?', options: ['A', 'B'], answer: 0, explain: '', sources: [],
    });
    const reviewFailure = review.verdict === 'pending' && review.issue === 'request-failed' && review.attempts?.[0];
    ok(calls === 2 && balance === 'balance' && !!reviewFailure && modelFailureCode(reviewFailure) === 'balance',
      '出题工具和审核请求都能识别余额不足，且各自只发出一次请求');
  } finally {
    globalThis.fetch = fetch;
  }
}

let reviewActive = 0;
let reviewPeak = 0;
const reviewProgress: number[] = [];
const parallelReviews = await reviewQuestions({ ask: async (_system, user) => {
  reviewActive++;
  reviewPeak = Math.max(reviewPeak, reviewActive);
  const id = (JSON.parse(user) as { qid: string }).qid;
  await new Promise((resolve) => setTimeout(resolve, 5));
  reviewActive--;
  return id.endsWith('bad') ? '0' : '1';
} }, ['a', 'b', 'c', 'bad', 'e'].map((qid) => ({
  ...reviewFixture, qid,
})), 2, (completed) => reviewProgress.push(completed));
ok(reviewProgress.join(',') === '1,2,3,4,5', '并发审核在每道题完成后递增进度');
ok(reviewPeak === 2 && parallelReviews.map((r) => r.qid).join(',') === 'a,b,c,bad,e'
  && parallelReviews[3]?.verdict === 'reject', '批量审核限制并发且保留题目顺序与拒绝结果');

const lines = (...s: string[]) => s.join('\n');

// 有前言、有代码块、有三级标题的小册子
const BOOK = lines(
  '前言：这本小册子只讲三件事。',
  '',
  '# 第一章 复杂度',
  '',
  '## 1.1 二分查找',
  '',
  '在有序数组上二分，每次比较折半。',
  '最坏比较 log2(n) 次。',
  '',
  '```ts',
  '# 这一行是代码注释，不是标题',
  'const mid = (lo + hi) >> 1;',
  '```',
  '',
  '## 1.2 排序',
  '',
  '比较排序的渐进下界是 n log n。',
  '',
  '# 第二章 图',
  '',
  '## 2.1 最短路',
  '',
  'Dijkstra 要求边权非负。',
);

const bookSource = indexSource(BOOK);
const indexPlan = tocPlan(bookSource, { name: '测试', depth: 1, size: 4000 })!;
const indexed = newTopicMem(indexPlan.topics[0].title, 'book.md', topicIdOf('book.md', bookSource, indexPlan.topics[0]!));
const sharedParentSource = '# 文档\n\n## 章节\n\n正文';
const parentSource = indexSource(sharedParentSource);
const siblingTopicA: PlanTopic = { title: '甲主题', from: 2, to: 3, chars: 2, summary: '', summarized: 'none' };
const siblingTopicB: PlanTopic = { title: '乙主题', from: 3, to: 4, chars: 2, summary: '', summarized: 'none' };
ok(topicIdOf('book.md', parentSource, siblingTopicA, true) !== topicIdOf('book.md', parentSource, siblingTopicB, true),
  '同一父标题下不同 agentic 主题生成不同 ID');
const sectionDir = mkdtempSync(join(tmpdir(), 'cognirogue-jit-'));
const sectionFiles = indexTopicMemory(indexed, bookSource, indexPlan.topics[0]);
for (const file of sectionFiles) writeFileSync(join(sectionDir, `${file.id}.md`), file.content, 'utf8');
const sectionId = indexed.sections!.find((section) => section.title === '1.1 二分查找')!.id;
ok(!Object.keys(indexed.knowledge).length && indexed.sections!.length === 3,
  '未生成题目的主题也有独立记忆与完整子节索引');
ok(readMemorySection(indexed, sectionDir, sectionId)!.includes('有序数组')
  && !readMemorySection(indexed, sectionDir, sectionId)!.includes('比较排序'), 'JIT 按 ID 直接读取独立章节文件');
ok(readMemorySection(indexed, sectionDir, sourceSectionId('book.md', ['第一章 复杂度', '2.1 最短路'])) === null,
  'ID 不属于当前主题时不会读取其他主题');
indexed.knowledge.binary = { label: 'binary', stem: '二分', gen: 2, questions: {} };
indexed.cursor = 1;
indexTopicMemory(indexed, bookSource, indexPlan.topics[0]);
ok(indexed.knowledge.binary.gen === 2 && indexed.cursor === 1, '重新划分保留学习记忆与增量游标');
ok(initialGenerationContext(indexed).text.includes(`1.1 二分查找 | ${sectionId}`), '主题记忆提供标题与文件 ID 对照表');
{
  const topicId = indexed.topicId;
  const legacyPath = join(sectionDir, `${topicId}.json`);
  const legacy = {
    ...indexed, v: 6, cursor: 4, stats: { qLegacy: { ok: 1, bad: 1, attempts: [2, 1] } },
    knowledge: {
      binary: { ...indexed.knowledge.binary, questions: { qLegacy: {
        stem: '二分', options: ['A', 'B'], answer: 0, sectionIds: [sectionId],
      } } },
    },
  };
  const load = () => readTopicMem(sectionDir, indexed.topic, indexed.source, topicId);
  const catalogPath = join(sectionDir, `${topicId}.questions.json`);
  const progressPath = join(sectionDir, `${topicId}.progress.json`);
  const source = sourceIndexFile(sectionDir, { ...indexed, sections: [{ id: sectionId, title: '新章节标题' }] });
  writeFileSync(legacyPath, JSON.stringify(legacy), 'utf8');
  const original = load();
  ok(original.sections?.length === indexed.sections?.length && original.cursor === 4
    && original.knowledge.binary.questions.qLegacy.sectionIds?.[0] === sectionId, 'v6 单文件完整恢复');

  writeFileSync(source.target, source.content, 'utf8');
  const mem = load();
  ok(mem.sections?.[0]?.title === '新章节标题' && mem.cursor === 4
    && mem.stats.qLegacy.attempts.join(',') === '2,1' && mem.knowledge.binary.gen === 2,
    '只迁移原文索引时，题目目录和作答进度仍从 v6 恢复');
  const migrated = changedTopicMemFiles(sectionDir, mem);
  ok(migrated.length === 2 && migrated[0].target === catalogPath && migrated[1].target === progressPath,
    '首次提交补齐动态记忆，复用原文索引');
  for (const file of migrated) writeFileSync(file.target, file.content, 'utf8');
  ok(changedTopicMemFiles(sectionDir, load()).length === 0, '已落盘且没有变化的组件无需写入');
  const oldProgress = { v: 7, topicId, cursor: 4, windowReady: true,
    stats: { qLegacy: { ...mem.stats.qLegacy, recent: [{ seq: 3, right: false }, { seq: 4, right: true }] } } };
  writeFileSync(progressPath, JSON.stringify(oldProgress), 'utf8');
  const restored = load();
  ok(restored.stats.qLegacy.lastAnswerSeq === 4 && restored.stats.qLegacy.attempts.join(',') === '2,1'
    && !Object.hasOwn(restored.stats.qLegacy, 'recent'), '旧版评分窗口只迁移最后作答序号，保留选项顺序');

  mergeSnapshot(restored, { v: 3, topicId, after: 4, through: 6,
    records: [{ seq: 6, type: 'answer', qid: 'qLegacy', right: false, choice: 2 }] }, {});
  const progress = changedTopicMemFiles(sectionDir, restored);
  ok(progress.length === 1 && progress[0].target === progressPath && !progress[0].content.includes('"windowReady"'),
    '仅新增作答时只更新学习进度，并移除旧窗口字段');
  for (const file of progress) writeFileSync(file.target, file.content, 'utf8');
  const updated = load();
  updated.knowledge.binary.gen++;
  const catalog = changedTopicMemFiles(sectionDir, updated);
  ok(updated.cursor === 6 && updated.stats.qLegacy.lastAnswerSeq === 6 && updated.stats.qLegacy.attempts.join(',') === '2,1,2'
    && catalog.length === 1 && catalog[0].target === catalogPath, '续读拆分后的游标和作答序列，出题只更新题目目录');
  const oldFeedback = { v: 3 as const, topicId, after: 6, through: 6, records: [],
    history: [{ seq: 3, qid: 'qLegacy', right: false }, { seq: 4, qid: 'qLegacy', right: true },
      { seq: 6, qid: 'qLegacy', right: false }] };
  const beforeReplay = JSON.stringify(updated);
  mergeSnapshot(updated, oldFeedback, {});
  ok(JSON.stringify(updated) === beforeReplay && updated.stats.qLegacy.bad === 2,
    '重放含旧评分窗口的快照时，累计次数和序号保持一致');
  for (const file of [legacyPath, source.target, catalogPath, progressPath]) unlinkSync(file);
}
const repeated = '# Root\n## Same\nFirst passage.\n## Same\nSecond passage.';
const repeatedSource = indexSource(repeated);
const repeatedPlan = tocPlan(repeatedSource, { name: 'Root', depth: 2, size: 4000 })!;
const repeatedMem1 = newTopicMem('Same', 'repeat.md', topicIdOf('repeat.md', repeatedSource, repeatedPlan.topics[0]!));
const repeatedMem2 = newTopicMem('Same', 'repeat.md', topicIdOf('repeat.md', repeatedSource, repeatedPlan.topics[1]!));
const repeatedFiles1 = indexTopicMemory(repeatedMem1, repeatedSource, repeatedPlan.topics[0]!);
const repeatedFiles2 = indexTopicMemory(repeatedMem2, repeatedSource, repeatedPlan.topics[1]!);
ok(repeatedMem1.topicId !== repeatedMem2.topicId && repeatedFiles1[0]!.id !== repeatedFiles2[0]!.id
  && repeatedFiles1[0]!.content.includes('First passage.') && repeatedFiles2[0]!.content.includes('Second passage.'), '同名主题有不同 ID 与记忆文件');
{
  const source = [
    '# 所有权', '## 借用', '<!-- cognirogue-page: 2 -->',
    '### 借用规则', '同一时间只允许一个可变引用。',
    '### 借用规则', '不可变引用可以同时存在。',
    '## 生命周期', '生命周期约束引用有效的范围。',
  ].join('\n');
  const mem = newTopicMem('所有权', 'rust.md');
  const indexedSource = indexSource(source);
  const chapter = tocPlan(indexedSource, { name: mem.topic, depth: 1, size: 4000 })!.topics[0]!;
  const files = indexTopicMemory(mem, indexedSource, chapter);
  const [root, borrowing, mutable, immutable, lifetime] = mem.sections!;
  const mutableId = `${mem.topicId}:${borrowing.id}:${mutable.id}`;
  const immutableId = `${mem.topicId}:${borrowing.id}:${immutable.id}`;
  const fallbackId = `${mem.topicId}:${lifetime.id}:section`;
  const targets = initialGenerationContext(mem).targets;
  ok(targets.size === 3 && ![...targets.values()].some(({ target }) => [root.id, borrowing.id].includes(target.sourceId)),
    '纯标题和 PDF 页码标记只用于导航');
  ok(targets.get(mutableId)?.target.chapterId === mem.topicId && targets.get(mutableId)?.target.sectionId === borrowing.id
    && targets.get(mutableId)?.target.knowledgeId === mutable.id && targets.get(immutableId)?.target.knowledgeId === immutable.id,
    '同一小节下的同名知识点有不同的三层 ID');
  ok(targets.get(fallbackId)?.target.level === 'section' && targets.get(fallbackId)?.target.sourceId === lifetime.id,
    '没有细分标题的正文使用小节级目标');

  for (const file of files) writeFileSync(join(sectionDir, `${file.id}.md`), file.content, 'utf8');
  const legacySections = mem.sections!.map(({ hasBody, ...section }) => section);
  mem.sections = undefined;
  useSourceSections(mem, legacySections, sectionDir);
  for (const file of files) unlinkSync(join(sectionDir, `${file.id}.md`));
  useSourceSections(mem, legacySections, sectionDir);
  ok([...initialGenerationContext(mem).targets.keys()].join() === [...targets.keys()].join(),
    '旧索引从本地原文补齐正文标记，后续沿用迁移值');

  recordApprovedQuestions(mem, [
    { knowledgeId: 'legacy-mixed', qid: 'qMixed', stem: '旧题', options: ['甲', '乙'], answer: 0, sectionIds: [mutable.id, immutable.id] },
    { knowledgeId: fallbackId, qid: 'qSection', stem: '小节旧题', options: ['甲', '乙'], answer: 0, sectionIds: [lifetime.id], target: targets.get(fallbackId)!.target },
  ]);
  mem.stats = { qMixed: { ok: 0, bad: 3, attempts: [2, 2, 2] }, qSection: { ok: 0, bad: 1, attempts: [2] } };
  const first = initialGenerationContext(mem);
  ok(first.targets.size === 3 && !first.targets.has('legacy-mixed') && !first.text.includes('小节旧题'),
    '首次建库索引仅来自可考小节，已有题和学习记录不进入上下文');
}
// 单主题答题流水进入记忆一次；同一批记录重试不会重复计数。
const answerMem = newTopicMem('第一章 复杂度', 'book.md', 't_aaaaaaaaaaaaaaaaaaaaaaaa');
const answerKnowledgeId = 'k_aaaaaaaaaaaaaaaaaaaaaaaa';
answerMem.knowledge[answerKnowledgeId] = { label: '二分查找边界', stem: '二分', gen: 1, questions: {} };
const answerMap = { qA: answerKnowledgeId, qB: answerKnowledgeId };
const feedback = (after: number, rows: Array<{ seq: number; qid: string; type: 'answer' | 'reset'; right?: boolean; choice?: number }>) => ({
  v: 3 as const, topicId: answerMem.topicId, after, through: rows.at(-1)?.seq ?? after, records: rows,
});
mergeSnapshot(answerMem, feedback(0, [
  { seq: 1, qid: 'qA', type: 'answer', right: false, choice: 2 },
  { seq: 2, qid: 'qA', type: 'reset' },
  { seq: 3, qid: 'qB', type: 'answer', right: false, choice: 3 },
  { seq: 4, qid: 'qA', type: 'answer', right: true, choice: 1 },
  { seq: 5, qid: 'qA', type: 'reset' },
]), answerMap);
const learned = answerMem.knowledge[answerKnowledgeId];
const stats = () => Object.values(answerMem.stats).reduce((sum, q) => ({ ok: sum.ok + q.ok, bad: sum.bad + q.bad }), { ok: 0, bad: 0 });
ok(stats().ok === 0 && stats().bad === 1 && answerMem.stats.qB?.attempts[0] === 3, '重复重置 A 不会扣掉同知识点 B 的错误');
ok(answerMem.cursor === 5 && !answerMem.stats.qA, '重置按 qid 清零并推进增量游标');
mergeSnapshot(answerMem, feedback(0, [{ seq: 1, qid: 'qA', type: 'answer', right: false, choice: 2 }]), answerMap);
ok(answerMem.cursor === 5 && stats().bad === 1, '重放旧游标不会重复消费答题流水');
learned!.stem = '最近入库但未作答的题干';
learned!.questions.qB = { stem: '二分题', options: ['左移', '右移', '不移动'], answer: 1 };
answerMem.sections = indexed.sections;
learned!.questions.qB!.sectionIds = [sectionId];
const wrongQuestion = { stem: '二分题', options: ['左移', '右移', '不移动'], correctOption: '右移', answerHistory: ['不移动'] };
{
  const bank = parseQuestionBank(emitPack('测试题库', [{ topic: answerMem.topic, topicId: answerMem.topicId,
    questions: [{ ...learned.questions.qB, knowledgeId: answerKnowledgeId, qid: 'qB' }] }])).byTopic[answerMem.topicId]!;
  const allocation = { knowledgeId: answerKnowledgeId, count: 3, previousQuestionId: 'qB' };
  const run = (ask: Llm['ask'], triggered = false) => generateRefill({ ask }, answerMem, bank, new Set(['qB']),
    2, new Set(['qB']),
    id => id === sectionId || indexed.sections?.some(section => section.id === id) ? '二分查找的正文。' : null,
    undefined, undefined, triggered);
  const calls: Record<string, unknown>[] = [];
  const prompts: string[] = [];
  const result = await run(async (system, user) => {
    prompts.push(system);
    calls.push(JSON.parse(user));
    if (calls.length === 1) return JSON.stringify({ allocations: [allocation] });
    const questions = ['变式一', '变式二', '变式三', '变式四'].map(stem => ({ stem, options: ['正确', '错误'], answer: 0, explain: '说明' }));
    return JSON.stringify({ questions });
  });
  const candidates = calls[0].candidates as Array<{
    knowledgeId: string; covered: boolean; availableQuestions: number; recentAnswers: unknown[];
  }>;
  const candidate = candidates.find(row => row.knowledgeId === answerKnowledgeId);
  const expectedEvidence = JSON.stringify([{ questionId: 'qB', ...wrongQuestion }]);
  ok(!Object.hasOwn(calls[0], 'questionLimit') && calls[0].candidateLimit === 2
    && candidate?.availableQuestions === 0 && candidate.covered && JSON.stringify(candidate.recentAnswers) === expectedEvidence
    && candidates.some(row => !row.covered && row.availableQuestions === 0 && row.recentAnswers.length === 0)
    && [...candidates, calls[1]].every(row => !Object.hasOwn(row, 'mastery') && !Object.hasOwn(row, 'sampleSize'))
    && prompts[0].includes('分配更新题量') && prompts[1].includes('为已有题库更新题目')
    && prompts.every(prompt => !prompt.includes('首次建库'))
  && calls[1].questionLimit === 3 && calls[1].sourceText === '二分查找的正文。'
    && calls[1].previousQuestionId === 'qB' && JSON.stringify(calls[1].recentAnswers) === expectedEvidence
    && result.questions.length === 4 && result.questions.every(q => q.knowledgeId === answerKnowledgeId && q.previousStem === wrongQuestion.stem),
  '补题保留超过建议题量的有效分配和候选，并绑定正文及复练旧题');
  const practice = await run(async (_, user) => {
    const context = JSON.parse(user);
    if (context.candidates) return JSON.stringify({ allocations: [{ knowledgeId: answerKnowledgeId, count: 1 }] });
    ok(JSON.stringify(context.recentAnswers) === expectedEvidence
      && context.previousQuestionId === undefined, '常规补题也提供逐题作答证据');
    return '{"questions":[{"stem":"应用题","options":["甲","乙"],"answer":0}]}';
  });
  ok(practice.questions.length === 1 && practice.questions[0]?.previousStem === undefined, '常规补题不绑定复练旧题');
  recordApprovedQuestions(answerMem, result.questions);
  ok(answerMem.knowledge[answerKnowledgeId]?.target?.sectionId === sectionId
    && answerMem.stats.qB?.bad === 1, '旧知识点补录原文定位，已有错答继续保留');
  await rejects(() => run(async () => JSON.stringify({ allocations: [{ ...allocation, count: 0 }] })), /题量无效/);
  await rejects(() => run(async () => JSON.stringify({ allocations: [{ ...allocation, previousQuestionId: 'foreign' }] })), /错题证据/);
  const declined = await run(async () => '{"allocations":[]}');
  ok(declined.declined === true && declined.questions.length === 0 && declined.reads.length === 0,
    '允许模型不分配，拒绝无效题量或外部旧题');
  const triggered = await run(async (_, user) => {
    const context = JSON.parse(user);
    return context.candidates ? '{"allocations":[]}'
      : '{"questions":[{"stem":"触发后的新题","options":["甲","乙"],"answer":0}]}';
  }, true);
  ok(triggered.questions.length === 1 && triggered.reads.length === 1,
    '补题已触发时，分配模型返回空计划仍会从可考目标出题');

  const usedAt = 1000;
  const day = 86_400_000;
  const consume = (id: string, step: number, cycleAt?: number) => recordApprovedQuestions(answerMem,
    [{ ...result.questions[0]!, qid: id, agentOrigin: { qid: 'qB', step, cycleAt } }], usedAt + (cycleAt ?? 0));
  ok(consume('approved-1', -1).join() === 'qB' && answerMem.agentUses?.qB?.dueAt === usedAt + day,
    '仅入库的显式变式为旧题记录首次冷却');
  ok(!consume('another-approved-from-first-cycle', -1).length && answerMem.agentUses?.qB?.dueAt === usedAt + day,
    '同一轮使用多个变式不重复计冷却');
  const secondCycle = answerMem.agentUses?.qB?.dueAt;
  ok(consume('approved-2', 0, secondCycle).join() === 'qB' && answerMem.agentUses?.qB?.dueAt === 2 * usedAt + 4 * day,
    '再次回池并通过后，入库变式会延长下一次冷却');
  await generateRefill({ ask: async (_, user) => {
    const context = JSON.parse(user);
    ok(context.candidates.find((row: { knowledgeId: string }) => row.knowledgeId === answerKnowledgeId)
      ?.recentAnswers.length === 0, '冷却中的旧题不再作为逐题作答证据发送');
    return '{"allocations":[]}';
  } }, answerMem, bank, new Set(['qB']), 2, new Set(['qB']), () => null,
  undefined, { passed: new Map(), cooling: new Set(['qB']) });
}

{
  const mem = newTopicMem('补题隔离', 'book.md', answerMem.topicId);
  mem.sections = ['甲', '乙', '丙'].map((title, index) => ({ id: 'sec_' + String(index).repeat(16), title }));
  const run = (reply: (label: string) => string) => generateRefill({ async ask(_, user) {
    const context = JSON.parse(user);
    if (context.candidates) {
      return JSON.stringify({ allocations: context.candidates.map(({ knowledgeId }: { knowledgeId: string }) =>
        ({ knowledgeId, count: 1 })) });
    }
    return reply(context.knowledge);
  } }, mem, [], new Set(), 3, new Set(), id => mem.sections!.find(section => section.id === id)?.title ?? null);
  const partial = await run(label => label === '乙' ? '{}' : JSON.stringify({
    questions: [{ stem: `应用题 ${label}`, options: ['正确', '错误'], answer: 0 }],
  }));
  ok(partial.questions.map(q => q.stem).join() === '应用题 甲,应用题 丙' && partial.declined === false
    && partial.questions.every(q => partial.sources.has(q.sectionIds[0]))
    && partial.dropped.length === 1, '补题一组异常时保留其他组的候选和审核所需的正文');
  const failure = new LlmRequestError([]);
  await rejects(() => run(label => {
    if (label === '乙') throw failure;
    return '{"questions":[]}';
  }), error => error === failure, '模型请求异常且没有候选时保留原始错误类型');
}

// 同一知识点的变式保留各自的作答序列。
{
  const mem = newTopicMem('复练策略', 'book.md', answerMem.topicId);
  mem.sections = indexed.sections;
  const question = (knowledgeId: string, qid: string) => ({
    knowledgeId, knowledgeLabel: knowledgeId, qid, stem: qid, options: ['正确', '错误'], answer: 0, sectionIds: [sectionId],
  });
  const original = question('二分边界', 'original');
  recordApprovedQuestions(mem, [original]);
  recordApprovedQuestions(mem, [original, question('二分边界', 'variant')]);
  ok(mem.knowledge.二分边界.gen === 2 && Object.keys(mem.knowledge.二分边界.questions).length === 2,
    '审核通过的新题补到同一知识点，重复题号不会重复计数');
  const answer = (seq: number, qid: string, right: boolean) => ({ seq, qid, type: 'answer' as const, right, choice: right ? 1 : 2 });
  mergeSnapshot(mem, feedback(0, [
    answer(1, 'original', false), answer(2, 'variant', false),
  ]), {});
  const before = JSON.stringify(mem);
  throws(() => mergeSnapshot(mem, feedback(2, [answer(3, 'original', false), answer(3, 'original', false)]), {}), /Invalid feedback order/);
  ok(JSON.stringify(mem) === before, '异常流水整批回滚，已保存的选项和游标保持一致');
  mergeSnapshot(mem, feedback(2, [answer(3, 'variant', true), answer(4, 'original', true), answer(5, 'variant', true)]), {});
  ok(mem.stats.original.lastAnswerSeq === 4 && mem.stats.original.attempts.join(',') === '2,1'
    && mem.stats.variant.lastAnswerSeq === 5 && mem.stats.variant.attempts.join(',') === '2,1,1',
    '交错作答时，各题保存独立的选项顺序和末次作答序号');
  mergeSnapshot(mem, feedback(5, [{ seq: 6, qid: 'original', type: 'reset' }]), {});
  ok(!mem.stats.original && mem.stats.variant.attempts.join(',') === '2,1,1' && mem.cursor === 6,
    '重置一道题后保留另一道题的作答证据');
}

const targetedSectionId = sectionId;
const targetedSource = readMemorySection(indexed, sectionDir, targetedSectionId)!;
const firstContext = initialGenerationContext(indexed);
const firstTargetId = [...firstContext.targets].find(([, row]) => row.target.sourceId === targetedSectionId)![0];
let feedbackRound = 0;
const feedbackLlm: Llm = {
  ask: async () => {
    feedbackRound++;
    return feedbackRound === 1
      ? JSON.stringify({ read: [targetedSectionId], questions: [] })
      : JSON.stringify({ questions: [
        { knowledgeId: 'k_unknown', stem: '虚构 ID', options: ['甲', '乙'], answer: 0 },
        { knowledgeId: firstTargetId, knowledge: '新名字', stem: '混合两种归属', options: ['甲', '乙'], answer: 0 },
        { knowledge: '查找区间边界', stem: '冒充新知识点', options: ['甲', '乙'], answer: 0 },
        { knowledgeId: firstTargetId, stem: '字段类型无效', options: [{ toString: 0 }, '乙'], answer: 0 },
        { knowledgeId: firstTargetId, stem: '二分题', options: ['左移', '右移'], answer: 1 },
        { knowledgeId: firstTargetId, stem: '二分查找每次比较后区间如何变化？',
          options: ['减半', '不变'], answer: 0 },
      ] });
  },
};
const targeted = await generateTopic({
  topic: '第一章 复杂度', context: firstContext,
  candidateLimit: 2, existingQuestionIds: new Set([questionId('第一章 复杂度', '二分题')]),
  read: (id) => id === targetedSectionId ? targetedSource : null,
}, feedbackLlm);
ok(targeted.questions[0]?.knowledgeId === firstTargetId && targeted.dropped.length === 4 && targeted.duplicates === 1,
  '首次建库拒绝非法归属和重复题目');
ok(targeted.questions[0]?.sectionIds[0] === targetedSectionId && targeted.sources.get(targetedSectionId) === targetedSource,
  '生成题只关联章节 ID，审核原文来自本轮实际读取的文件');
const generated = targeted.questions[0]!;
const stored = newTopicMem('增量测试', 'book.md');
stored.knowledge[generated.knowledgeId] = {
  label: generated.knowledgeLabel!, stem: generated.stem, gen: 1,
  questions: { [generated.qid]: { stem: generated.stem, options: generated.options, answer: generated.answer, sectionIds: generated.sectionIds } },
};
const reloadedPack = parseQuestionBank(emitPack('增量测试', [{ topic: stored.topic, topicId: stored.topicId, questions: [generated] }]));
syncBankQuestions(stored, reloadedPack.byTopic[stored.topicId]!);
ok(stored.knowledge[generated.knowledgeId]!.questions[generated.qid]?.sectionIds?.[0] === targetedSectionId,
  '下一次生成从题库回补旧题时不会擦掉记忆中的原文章节 ID');

const paths = bookSource.headings.map((e) => e.path.join(' > '));

ok(bookSource.title === '第一章 复杂度', `一级标题当书名（${bookSource.title}）`);
ok(paths.length === 5 && paths[0] === '第一章 复杂度' && paths[1] === '第一章 复杂度 > 1.1 二分查找'
  && paths[4] === '第二章 图 > 2.1 最短路',
  `目录按标题层级展开（${paths.length} 条：${paths.join(' / ')}）`);

// 代码块里的 # 一旦被当成标题，这一整段代码就会从正文里消失、还多出一个假章节
ok(!paths.some((p) => p.includes('代码注释')),
  '代码块里的 # 没有变成标题');
const preview = tocPreview(bookSource);
ok(preview.includes('## 1.1 二分查找') && !preview.includes('代码注释') && !preview.includes('const mid'),
  '目录诊断只展示真实标题，不混入正文或代码');
ok(tocPreview(indexSource('# ' + '长'.repeat(800))).length === 600, '诊断输出限制在 600 字');

const firstChapter = indexPlan.topics[0];
const chapterText = bookSource.slice(firstChapter.from, firstChapter.to);
ok(chapterText.includes('二分查找') && chapterText.includes('渐进下界') && !chapterText.includes('第二章 图'),
  '按计划行范围取到全部子节，不越过下一章');
const parts = splitText(BOOK, DEFAULT_BUDGET);
ok(parts[0].includes('前言') && parts.some(p => p.includes('const mid = (lo + hi) >> 1;')),
  '正文分块保留前言和代码');
const fat = Array.from({ length: 12 }, (_, i) => `第 ${i} 段讲一件事，${'很长的说明'.repeat(6)}。`);
const fatParts = splitText(fat.join('\n\n'), 200);
ok(fatParts.length > 1 && fatParts.every(p => p.length <= 200) && fatParts.join('\n\n') === fat.join('\n\n'),
  '超预算章节按段分块，所有段落按原顺序保留');
const oneLine = 'x'.repeat(500);
ok(splitText(oneLine, 200)[0] === oneLine, '单行超预算时不切断原文');
ok(tocPreview(indexSource('无标题的笔记')) === '' && splitText('无标题的笔记', 100)[0] === '无标题的笔记',
  '无标题笔记仍可按正文取数');
ok(splitText('', DEFAULT_BUDGET).length === 0, '空文档不产生块');
ok(DEFAULT_BUDGET === 6000, `默认预算是 6000 字（${DEFAULT_BUDGET}）`);

// ── 输出层：模型写内容，代码保证格式 ──
{
  const q = { qid: 'q_original', knowledgeId: 'concept', stem: '示例题？', options: ['一', '二'], answer: 1 };
  const same = { answer: q.answer, options: q.options, stem: q.stem, noShuffle: false, explain: '' };
  ok(reviseQuestion(q, same).qid === q.qid, '默认字段和属性顺序不会产生新版本');
  const changed = reviseQuestion(q, { ...same, explain: '不同解析' });
  ok(changed.qid !== q.qid && changed.qid === reviseQuestion(q, { ...q, explain: '不同解析' }).qid, '相同修改产生稳定版本号');
  const text = emitPack('版本', [{ topic: '本章', questions: [q] }]);
  const valid = (change: Partial<typeof same> & { disabled?: boolean }, topic = '本章') =>
    checkPack(text, [{ topic, questions: [{ ...q, ...change }] }]).ok;
  ok(valid({}) && !valid({ noShuffle: true }) && !valid({ disabled: true }) && !valid({ explain: '不同解析' })
    && !valid({}, '其他章'), '反解析校验覆盖固定顺序、停用状态、解析、题目归属');
}

const packText = emitPack('自检题库', [{
  topic: '复杂度',
  questions: [
    { knowledgeId: 'algo/binary-worst', qid: 'q_1', stem: '二分最坏比较几次？', options: ['O(1)', 'O(log n)'], answer: 1, explain: '每次折半。' },
    { knowledgeId: 'algo/sort-lower', qid: 'q_2', stem: '比较排序的下界？', options: ['n log n', 'n', '以上都对'], answer: 0, noShuffle: true },
  ],
}]);
const chk = checkPack(packText);
ok(chk.ok && chk.count === 2, `渲染出的题库能过游戏自己的解析器（${chk.count} 道，${chk.issues.length} 条问题）`);
ok(packText.includes('~ algo/binary-worst') && packText.includes('= B'),
  '知识点行、题号和答案字母都由代码写入，不靠模型拼');

const qidMap = knowledgeIdByQid(Object.values(parseQuestionBank(packText).byTopic).flat());
ok(Object.keys(qidMap).length === 2 && Object.values(qidMap).includes('algo/sort-lower'),
  'qid → knowledgeId 映射能把逐题作答归并到知识点');

// ── 一个主题 = 一个子 agent：JIT 取数 + 校验 + 去重（全离线，假模型） ──
const asked: string[] = [];
const generationRules: string[] = [];
const sortSectionId = indexed.sections!.find((section) => section.title === '1.2 排序')!.id;
const freshContext = initialGenerationContext(indexed);
const targetFor = (id: string) => [...freshContext.targets].find(([, row]) => row.target.sourceId === id)![0];
const binaryTarget = targetFor(sectionId);
const sortTarget = targetFor(sortSectionId);
let round = 0;
const fake: Llm = {
  ask: async (system, user) => {
    generationRules.push(system);
    asked.push(user);
    round += 1;
    if (round === 1) return JSON.stringify({ read: [sortSectionId, sectionId], questions: [] });
    return JSON.stringify({
      questions: [
        { knowledgeId: binaryTarget, stem: '二分查找最坏比几次？', options: ['O(1)', 'O(log n)'], answer: 1 },
        { knowledgeId: binaryTarget, stem: '二分查找最坏比几次？', options: ['甲', '乙'], answer: 0 },
        { knowledgeId: sortTarget, stem: '下界？', options: ['n', 'n log n', '以上都对'], answer: 1 },
        { knowledgeId: binaryTarget, stem: '答案越界', options: ['甲', '乙'], answer: 5 },
        { knowledgeId: binaryTarget, stem: '同一小节的第二道题', options: ['甲', '乙'], answer: 0 },
        { knowledgeId: binaryTarget, stem: '冒用来源', options: ['甲', '乙'], answer: 0, sectionIds: [sortSectionId] },
      ],
    });
  },
};
const res = await generateTopic({
  topic: '复杂度',
  context: freshContext,
  candidateLimit: 2,
  read: (id) => readMemorySection(indexed, sectionDir, id),
}, fake);

ok(res.reads.includes(sortSectionId),
  `JIT：模型通过章节 ID 读取独立原文文件（${res.reads.join(' / ')}）`);
ok(!asked[0].includes('# 已读取的原文') && asked[0].includes('# 本主题的原文索引') && !asked[0].includes('渐进下界'),
  'JIT：首次建库首轮只注入可考目标索引');
const ungrounded = await generateTopic({
  topic: '复杂度', context: freshContext, candidateLimit: 2, read: () => null,
}, { ask: async () => JSON.stringify({ questions: [{ knowledgeId: binaryTarget, stem: '猜测', options: ['甲', '乙'], answer: 0 }] }) });
ok(ungrounded.questions.length === 0, 'JIT：没有取到原文时不接受题目');
ok(asked.length === 2 && asked[1].includes('渐进下界'),
  '第二轮把读到的原文追加进了上下文');
ok(generationRules.length === 2 && generationRules[0] === generationRules[1]
  && generationRules[0].includes('建议上限为 2 道') && !generationRules[0].includes('入库上限')
  && generationRules[0].includes('"read"')
  && generationRules[0].includes('优先覆盖') && !generationRules[0].includes('复练')
  && asked.every((message) => !message.includes('"questions"')),
  '兼容模式各轮共享同一套规则，用户消息只承载数据');
const requests: boolean[] = [];
const missingSourceJob = {
  topic: '复杂度', context: freshContext, candidateLimit: 2,
  read: () => { throw new Error('非法调用不应读取文件'); },
  onModelRequest: (loaded: boolean) => requests.push(loaded),
};
const badToolResult = await generateTopic(missingSourceJob, {
  ask: async () => { throw new Error('不应退回兼容协议'); },
  tool: async (_, messages) => {
    if (messages.length === 1) return { text: '', calls: [
      { id: 'malformed', name: 'read_source', arguments: '{' },
      { id: 'unknown', name: 'other', arguments: JSON.stringify({ sectionId: sortSectionId }) },
    ] };
    ok(messages[1]?.role === 'assistant' && messages[2]?.toolCallId === 'malformed' && messages[3]?.toolCallId === 'unknown'
      && messages.slice(2).every(m => m.role === 'tool' && m.content.includes('读取失败')), '无效工具调用也按顺序逐一回执');
    return { text: '{"questions":[]}', calls: [] };
  },
});
ok(!badToolResult.reads.length && requests.join() === 'false,false'
  && badToolResult.dropped[0]?.reason.includes('未通过 read_source'), '无效工具回执不能充当已读证据');
requests.length = 0;
const missingCompat = await generateTopic({ ...missingSourceJob, read: () => null }, {
  ask: async () => JSON.stringify({ read: ['missing'] }),
});
ok(requests.length === 1 && missingCompat.dropped[0]?.reason.includes('读不到'), '兼容模式下没有可读原文时立即停止');
// Tool-calling agent asks the service for one exact section; the untouched chapter never enters context.
const toolContexts: string[] = [];
const toolRules: string[] = [];
let toolRound = 0;
const toolAgent: Llm = {
  ask: async () => '',
  tool: async (system, messages, _tools) => {
    toolRules.push(system);
    toolContexts.push(JSON.stringify(messages));
    toolRound++;
    if (toolRound === 1) return { text: '', calls: [{ id: 'read-1', name: 'read_source', arguments: JSON.stringify({ sectionId: sortSectionId }) }] };
    return { text: JSON.stringify({ questions: [
      { knowledgeId: binaryTarget, stem: '其他小节的题', options: ['n', 'n log n'], answer: 1 },
      { knowledgeId: sortTarget, stem: '比较排序下界？', options: ['n', 'n log n'], answer: 1 },
    ] }), calls: [] };
  },
};
const toolResult = await generateTopic({ topic: '复杂度', context: freshContext, candidateLimit: 2,
  read: (id) => id === sortSectionId ? readMemorySection(indexed, sectionDir, id) : null }, toolAgent);
ok(toolResult.questions.length === 1 && toolResult.reads.length === 1 && toolResult.questions[0]?.sectionIds[0] === sortSectionId
  && toolResult.dropped[0]?.reason === '未读取目标指定的原文',
  'agent 按需取原文，程序拒绝未读目标原文的题目');
ok(!toolContexts[0].includes('渐进下界') && toolContexts[1].includes('渐进下界') && !toolContexts[1].includes('归并排序'),
  'JIT 工具只把申请的小节加入上下文，没有预载整个主题');
let multiReadRound = 0;
const multiReadAgent: Llm = {
  ask: async () => '',
  tool: async () => {
    multiReadRound++;
    if (multiReadRound <= 4) return { text: '', calls: [{ id: `read-${multiReadRound}`, name: 'read_source',
      arguments: JSON.stringify({ sectionId: sortSectionId }) }] };
    return { text: JSON.stringify({ questions: [{ knowledgeId: sortTarget, stem: '多轮 JIT 后可出题吗？',
      options: ['可以', '不可以'], answer: 0 }] }), calls: [] };
  },
};
const multiReadResult = await generateTopic({ topic: '复杂度', context: freshContext, candidateLimit: 2,
  read: (id) => id === sortSectionId ? readMemorySection(indexed, sectionDir, id) : null }, multiReadAgent);
ok(multiReadResult.questions.length === 1 && multiReadRound === 5,
  '多节主题连续 JIT 读取四轮后仍保留一轮合成题目的机会');
ok(toolRules.length === 2 && toolRules[0] === toolRules[1] && toolRules[0].includes('read_source')
  && !toolRules[0].includes('"read"')
  && toolRules[0].split('\n').slice(2).join('\n') === generationRules[0].split('\n').slice(2).join('\n'),
  '工具调用和兼容模式共享首次建库、覆盖和格式规则');
ok(res.questions.length === 3 && res.questions[0]?.sectionIds.join() === sectionId && res.questions[1]?.sectionIds.join() === sortSectionId
  && res.questions[2]?.sectionIds.join() === sectionId,
  '超过建议题量的有效候选照常校验，支持小节内多道题');
ok(res.questions[1]?.noShuffle === true, '位置依赖的选项自动补上「! 固定顺序」声明');
ok(res.dropped.length === 3
  && res.dropped.some((d) => d.reason.includes('重复'))
  && res.dropped.some((d) => d.reason.includes('越界')),
  `不合格的题被扔下并说明原因（${res.dropped.map((d) => d.reason).join(' / ')}）`);

// 经过模型审核后，只有明确放行的题可进入游戏题库。
const chainReviews = await reviewQuestions({ ask: async (_system, user) => {
  const q = JSON.parse(user) as { question: string; sourceSections: Array<{ text: string }> };
  if (q.question === '下界？') return '1。';
  return q.sourceSections.some((s) => s.text.includes('有序数组')) ? '1' : '0';
} }, res.questions.map((q) => ({ ...q, sources: q.sectionIds.map((id) => ({ sectionId: id, text: res.sources.get(id)! })) })));
const chain = emitPack('链路自检', [{ topic: '复杂度', questions: res.questions.filter((_q, i) => chainReviews[i]?.verdict === 'pass') }]);
const chainChk = checkPack(chain);
ok(chainReviews.map((r) => r.verdict).join() === 'pass,pending,pass'
  && chainChk.ok && chainChk.count === 2 && chain.includes('同一小节的第二道题') && !chain.includes('冒用来源'),
  `仅审核返回 1 的题能直接载入游戏（${chainChk.count} 道）`);

const basePack = emitPack('增量自检', [
  { topic: '甲', questions: [{ knowledgeId: 'a', qid: 'q_a', stem: '旧题', options: ['是', '否'], answer: 0 }] },
  { topic: '乙', questions: [{ knowledgeId: 'b', qid: 'q_b', stem: '另一题', options: ['是', '否'], answer: 1 }] },
]);
const deltaPack = emitPack('增量自检', [
  { topic: '甲', questions: [{ knowledgeId: 'c', qid: 'q_c', stem: '新题', options: ['是', '否'], answer: 0 }] },
]);
const appended = appendPack(basePack, deltaPack);
const appendedCheck = checkPack(appended);
ok(appendedCheck.ok && appendedCheck.count === 3
  && (appended.match(/^## 甲$/gm) ?? []).length === 1
  && Object.keys(parseQuestionBank(appended).byTopic).join(',') === '甲,乙'
  && appended.includes('### 旧题') && appended.includes('### 新题'),
'增量追加：保留旧题、合并同名主题且不改主题顺序');

const codeStem = lines('看 **这段代码**：', '```text', '## 不是主题', '', '  A) 不是选项', '= B', '```');
const codeOption = lines('~~~js', 'if (ok) {', '  run();', '}', '~~~');
const codeExplain = lines('使用 `run()`。', '', '> 第二段');
const codePack = emitPack('Markdown', [{ topic: '甲', questions: [{
  knowledgeId: 'code', qid: 'q_code', stem: codeStem, options: [codeOption, '`skip()`'], answer: 0, explain: codeExplain,
}] }]);
const codeBank = parseQuestionBank(appendPack(basePack, codePack));
const codeQuestion = codeBank.byTopic['甲']?.[1];
ok(!codeBank.issues.length && Object.keys(codeBank.byTopic).join(',') === '甲,乙'
  && codeQuestion?.q === codeStem && codeQuestion?.options[0] === codeOption && codeQuestion?.answer === 0
  && codeQuestion?.explain === codeExplain && codeQuestion?.qid === 'q_code',
'Markdown 字段经生成、追加与解析后保留换行、空行、缩进和 DSL 标记');

const bareCode = parseQuestionBank(lines('  ## 甲', '  ### 代码？', '  ```text', '    A) 内容', '  ```', '  A) 是', '  B) 否', '  = A'));
ok(!bareCode.issues.length && bareCode.byTopic['甲']?.[0]?.q === lines('代码？', '```text', '  A) 内容', '```'),
'兼容整体缩进的旧题库和未额外缩进的围栏');
ok(parseQuestionBank(codePack.replace('  ```\n', '')).issues.some((issue) => issue.includes('代码块未闭合')),
'未闭合的代码围栏报告导入错误');

// ── 划分计划：目录层 / 默认层 / 模型层，以及摘要合并 ──
const PLAN_DOC = lines(
  '# 上卷',
  '',
  '## 1.1 二分查找',
  '',
  '在有序数组上二分，每次比较折半。最坏比较 log n 次。',
  '',
  '```ts',
  'const mid = (lo + hi) >> 1;',
  '',
  'const x = mid + 1;',
  '```',
  '',
  '## 1.2 二分查找的变体',
  '',
  '下界与上界是二分的两种变体，仍然折半查找。',
  '',
  '## 1.3 哈希表',
  '',
  '哈希表用桶装冲突的键，查找平均 O(1)。',
);

// 段落：空行分组、代码块不拆、标题自成一段
const planSource = indexSource(PLAN_DOC);
const paras = paragraphsOf(planSource);
ok(paras.some((p) => p.text.includes('const mid') && p.text.includes('const x')),
  '段落：代码块里的空行没有把它拆成两段');
ok(paras.every((p) => p.text.trim().length > 0 && p.to > p.from),
  `段落：${paras.length} 段都有正文、区间都不为空`);
ok(paras.some((p) => p.text.startsWith('## 1.2')), '段落：标题单独成段（切点可以落在标题前）');
ok(JSON.stringify(paragraphsOf(planSource)) === JSON.stringify(paragraphsOf(planSource)),
  '段落：同一份文档切两次结果逐字相同');

// 默认层：段落装箱，绝不切段落
const blocks = blocksOf(planSource, 120);
ok(blocks.length >= 3, `默认划分：120 字目标切出 ${blocks.length} 节`);
ok(blocks.every((b) => {
  const text = planSource.slice(b.from, b.to);
  return text.includes('const mid') === text.includes('const x');
}), '默认划分：每一节要么整块含代码，要么整块不含（没在段落中间下刀）');
ok(blocks.every((b) => b.chars > 0 && b.title.length > 0), '默认划分：每节都有名字和正文');
ok(JSON.stringify(blocksOf(planSource, 120)) === JSON.stringify(blocksOf(planSource, 120)),
  '默认划分：纯函数，两次结果相同');

// 目录层
const tocPlaned = tocPlan(planSource, { name: '上卷', depth: 2, size: 4000 })!;
ok(!!tocPlaned && tocPlaned.topics.length === 3,
  `目录划分：第 2 级标题切出 ${tocPlaned.topics.length} 节`);
ok(tocPlaned.topics[0].title === '1.1 二分查找' && tocPlaned.topics[2].title === '1.3 哈希表',
  '目录划分：用标题当节名，顺序与原文一致');
ok(tocPlaned.topics.every((t, i, arr) => i === 0 || t.from === arr[i - 1].to),
  '目录划分：相邻节的区间首尾相接，没有空档也不重叠');
ok(tocPlaned.topics[0].chars > 0 && tocPlaned.topics[0].chars < tocPlaned.chars,
  '目录划分：单节字数已统计，且小于全文');
ok(tocPlan(planSource, { name: 'x', depth: 3, size: 4000 }) === null,
  '目录划分：该层级没有标题时返回 null（交给上层回落）');
{
  const source = indexSource('# 教材\n#### 甲\n甲正文\n#### 乙\n乙正文\n##### 例\n例题');
  const plan = tocPlan(source, { name: '教材', depth: 1, size: 4000 })!;
  const { topics: [chapter] } = prepareSections(plan, 'skip.md', source);
  const [root, a, b, example] = chapter.sections!;
  ok(source.headings.map(t => t.path.join('/')).join('|') === '教材|教材/甲|教材/乙|教材/乙/例'
    && a.parentId === root.id && b.parentId === root.id && example.parentId === b.id,
    '跳级标题按真实父节点归属，目录索引和题目原文索引一致');
}
const deeperOnly = '# 文档\n\n### 第一节\n\n内容一\n\n### 第二节\n\n内容二';
const autoDeep = titledPlan(indexSource(deeperOnly), { name: 'x', depth: 2, size: 4000 });
ok(autoDeep?.tier === 'toc' && autoDeep.depth === 3 && autoDeep.topics.length === 2,
  '自动划分：缺少二级标题时选择可用的三级标题');
const repeatedHeadingLevels = '# 文档\n\n## 唯一章节\n\n### 子节一\n\n内容一\n\n### 子节二\n\n内容二';
const autoSubsections = titledPlan(indexSource(repeatedHeadingLevels), { name: 'x', depth: 2, size: 4000 });
ok(autoSubsections?.depth === 3 && autoSubsections.topics.length === 2,
  '自动划分：单个章节标题下优先使用多个子节标题');
ok(AGENTIC_WINDOW === 8000 && MIN_AGENTIC_WINDOW === 2000 && MAX_AGENTIC_WINDOW === 20000,
  `agentic 窗口默认 8000 字，可设为 ${MIN_AGENTIC_WINDOW}-${MAX_AGENTIC_WINDOW} 字`);

ok(firstSentence('# 1. 入门指南\nch01-getting-started.md\n正文说明了 Rust 的安装步骤。')
  === '正文说明了 Rust 的安装步骤',
  '摘要：编号标题、页锚点和源文件名不冒充首句');

const paged = `<!-- cognirogue-page: 4 -->\n# 一节\n正文\n<!-- cognirogue-page: 5 -->\n续文\n`;
const pageSource = indexSource(paged);
ok(JSON.stringify(pageSource.pageRange(1, 6)) === JSON.stringify({ pageFrom: 4, pageTo: 5 }),
  `PDF 页锚点：计划行区间映射到原页 4-5`);
ok(planSource.pageRange(0, 2) === null, `Markdown 没有 PDF 页范围`);
ok(pageSource.pageRange(3, 4) === null && pageSource.pageRange(2, 4)?.pageTo === 4
  && pageSource.pageRange(4, 6)?.pageFrom === 5, '页标不算正文，区间起点继承所在页，末尾页标不扩展页范围');
const pageMem = newTopicMem('PDF 章节', 'book.pdf.md');
indexTopicMemory(pageMem, pageSource, { title: 'PDF 章节', from: 1, to: 6, chars: 10, summary: '', summarized: 'none' });
ok(pageMem.sections![0].pageFrom === 4 && pageMem.sections![0].pageTo === 5
  && initialGenerationContext(pageMem).text.includes('PDF 第 4-5 页'), '未出题的 PDF 主题记忆保存物理页表');

const treeMem = newTopicMem('基础', 'book.pdf');
useSourceSections(treeMem, [
  { ...pageMem.sections![0], id: 'sec_0000000000000001', title: '基础', directoryPath: ['上册', '第一篇'],
    directoryRange: { from: 4, to: 12 }, printedPage: 'iv', rangeSource: 'sampled_offset', hasBody: false },
  { ...pageMem.sections![0], id: 'sec_0000000000000002', title: '概念', parentId: 'sec_0000000000000001',
    directoryRange: { from: 4, to: 5 }, hasBody: true },
], '');
const treeContext = initialGenerationContext(treeMem);
ok(treeContext.text.includes('上册 / 第一篇 / 基础') && treeContext.text.includes('基础 | PDF 4–12')
  && treeContext.text.includes('上级 sec_0000000000000001 | 概念 | PDF 4–5') && treeContext.targets.size === 1
  && treeContext.text.includes('印刷 iv → PDF 4 | 定位 sampled_offset'),
  'PDF 保留目录祖先、父子关系与原始范围，只有正文节点成为出题目标');

// 每个窗口按段落编号，模型只选择段落起点。
const pad = '折半查找每次把区间减半，最坏比较次数随规模对数增长。'.repeat(14);
const flatDoc = lines(
  `第一步讲二分。${pad}`,
  '',
  `第二步讲哈希。${pad}`,
  '',
  `第三步讲排序。${pad}`,
);
const agenticLlm: Llm = {
  ask: async (_s, user) => {
    if (user.includes('# 原文顺序中的')) {
      const payload = user.split('\n\n')[1]!;
      const fragments = JSON.parse(payload) as Array<{ id: string; title: string; summary: string; subtopics: Array<{ id: string; title: string; summary: string }> }>;
      return JSON.stringify({ topics: fragments.map((fragment) => ({ title: fragment.title, summary: fragment.summary,
        fragmentIds: [fragment.id], subtopics: fragment.subtopics.map((sub) => ({
          title: sub.title, summary: sub.summary, fragmentIds: [sub.id],
        })) })) });
    }
    ok(user.includes('⟪1⟫') && user.includes('⟪3⟫'), '模型理解：每一窗段落带有序号');
    return JSON.stringify({ summary: '查找与排序', topics: [
      { title: '二分与哈希', summary: '介绍查找方法', start: 1,
        subtopics: [{ title: '二分查找', summary: '有序区间折半查找', start: 1 }] },
      { title: '排序', summary: '介绍排序方法', start: 2,
        subtopics: [{ title: '比较排序', summary: '通过比较排列元素', start: 2 }] },
    ] });
  },
};
const flatSource = indexSource(flatDoc);
const agented = (await agenticPlan(flatSource, { name: '散记', depth: 2, size: 4000 }, agenticLlm))!;
ok(!!agented && agented.tier === 'agentic' && agented.agenticWindow === AGENTIC_WINDOW
  && agented.agenticOverlapChars === AGENTIC_OVERLAP_CHARS && agented.topics.length === 2,
  `模型划分：按模型给的切点分成 ${agented.topics.length} 节`);
ok(agented.topics[0].title === '二分与哈希' && agented.topics[1].title === '排序'
  && agented.topics[0].subtopics?.[0]?.title === '二分查找', '模型划分：生成主题、摘要与子主题层级');
ok(agented.topics.every((t, i, arr) => i === 0 || t.from === arr[i - 1].to),
  '模型划分：区间首尾相接（窗首由我们强制断开）');

const section = (title: string, start: number) => ({ title, summary: `${title}的说明`, start });
const fragment = (title: string, start: number, ...subtopics: ReturnType<typeof section>[]) =>
  ({ ...section(title, start), subtopics });
const longSummary = '共享引用允许读取借用的值，同一时刻可以有多个共享引用，只要这些共享引用仍被使用，就不能创建指向同一数据的可变引用。引用的生命周期还必须受限于它所借用的数据。';
const localReplies = [
  { summary: '常量与借用开篇', topics: [fragment('常量', 1, section('常量声明', 1)), fragment('借用', 2, section('共享借用', 2))] },
  { summary: '借用续篇', topics: [fragment('借用规则', 1, { ...section('共享借用续', 1), summary: longSummary }, section('可变借用', 2))] },
];
const group = (title: string, ...fragmentIds: string[]) => ({ title, summary: `${title}的说明`, fragmentIds });
const mergedTopics = [
  { ...group('常量', 'f001'), subtopics: [group('常量声明', 'f001.s001')] },
  { ...group('借用', 'f002', 'f003'), subtopics: [group('共享借用', 'f002.s001', 'f003.s001'), group('可变借用', 'f003.s002')] },
];
const windowDoc = [
  '<!-- cognirogue-page: 4 -->', `定义常量。${'甲'.repeat(700)}`, '', `共享借用开篇。${'乙'.repeat(700)}`,
  '<!-- cognirogue-page: 5 -->', `共享借用续篇。${'丙'.repeat(700)}`, '', `介绍可变借用。${'丁'.repeat(700)}`,
].join('\n');
const customWindowOpts = { name: '带页码的教材', depth: 2, size: 4000, agenticWindow: 2000, agenticOverlapChars: 200 };
const runChunkFixture = (result: typeof mergedTopics, requests: string[] = []) => {
  let window = 0;
  return agenticPlan(indexSource(windowDoc), customWindowOpts, {
    ask: async (_system, user) => {
      requests.push(user);
      return JSON.stringify(user.startsWith('# 原文顺序中的') ? { topics: result } : localReplies[window++]);
    },
  });
};
const chunkRequests: string[] = [];
const customWindowPlan = (await runChunkFixture(mergedTopics, chunkRequests))!;
ok(longSummary.length > 60 && chunkRequests[2]?.includes(longSummary),
  '二级聚合：超过提示词长度的摘要保留完整内容并进入合并预算');
const mergeInput = JSON.parse(chunkRequests[2]!.split('\n\n')[1]!) as Array<{ id: string; startsWindow?: boolean }>;
ok(mergeInput.filter((fragment) => fragment.startsWindow).map((fragment) => fragment.id).join() === 'f003',
  '二级聚合：合并输入标记程序分窗边界，窗内主题不误标');
const [constants, borrowing] = customWindowPlan.topics;
const [shared, mutable] = borrowing.subtopics!;
ok(chunkRequests.length === 3 && customWindowPlan.agenticWindow === 2000 && customWindowPlan.topics.length === 2
  && borrowing.merged === 2 && shared.fragmentIds?.join() === 'f002.s001,f003.s001',
  '二级聚合：前一窗的第二个主题在后一窗延续，主题和子主题依次合并');
ok(customWindowPlan.agenticChunks?.map((chunk) => `${chunk.summary}:${chunk.pageFrom}-${chunk.pageTo}`).join()
  === '常量与借用开篇:4-4,借用续篇:5-5'
  && constants.pageTo === 4 && shared.pageFrom === 4 && shared.pageTo === 5 && mutable.pageFrom === 5,
  '二级聚合：保留块摘要，页锚点不会把前一段误算到下一页');
const memForChunks = newTopicMem(borrowing.title, 'sample.pdf.md');
const indexedChunks = indexTopicMemory(memForChunks, indexSource(windowDoc), borrowing);
ok(indexedChunks.length === 2 && indexedChunks[0].content.includes('共享借用开篇')
  && indexedChunks[0].content.includes('共享借用续篇') && !indexedChunks[0].content.includes('介绍可变借用')
  && indexedChunks[1].content.includes('介绍可变借用') && indexedChunks[0].id !== indexedChunks[1].id
  && initialGenerationContext(memForChunks).text.includes('PDF 第 4-5 页'), '二级聚合：跨窗子主题按 ID 单独存储原文，JIT 可定位页码');

for (const { windowSize, configuredOverlapChars } of [
  { windowSize: MIN_AGENTIC_WINDOW }, { windowSize: AGENTIC_WINDOW }, { windowSize: MAX_AGENTIC_WINDOW },
  { windowSize: MIN_AGENTIC_WINDOW, configuredOverlapChars: 337 },
]) {
  const overlapSize = configuredOverlapChars ?? 800;
  const codeFence = '```rust\n// \n```';
  const overlapTail = codeFence.replace('// ', `// ${'x'.repeat(overlapSize - codeFence.length)}`);
  const newBody = '乙'.repeat(windowSize - overlapSize - 2);
  const overlapDoc = ['甲'.repeat(windowSize - overlapSize - 2), overlapTail, newBody, '丙'.repeat(20)].join('\n\n');
  const overlapRequests: string[] = [];
  const overlapPlan = (await agenticPlan(indexSource(overlapDoc), {
    ...customWindowOpts, agenticWindow: windowSize, agenticOverlapChars: configuredOverlapChars,
  }, {
    ask: async (_system, user) => {
      overlapRequests.push(user);
      return JSON.stringify({ summary: '块摘要', topics: [fragment('局部主题', 1, section('局部子主题', 1))] });
    },
  }, { merge: false }))!;
  const [first, second, third] = overlapPlan.agenticChunks!;
  ok(overlapPlan.agenticOverlapChars === overlapSize && overlapRequests.length === 3 && overlapTail.length === overlapSize
    && overlapRequests[0]?.endsWith(`⟪2⟫ ${overlapTail}`)
    && overlapRequests[1] === `# 前置上下文\n\n${overlapTail}\n\n# 窗口 2/3 的编号原文\n\n⟪1⟫ ${newBody}`
    && overlapRequests[2]?.startsWith('# 窗口 3/3')
    && first?.contextFrom === first?.from && second?.contextFrom === 2 && third?.contextFrom === third?.from,
    `二级聚合：${windowSize} 字窗口复用上一窗末尾 ${overlapSize} 字完整代码段，并计入本窗预算`);
  ok(first?.to === second?.from && second?.to === third?.from
    && overlapPlan.topics[0]?.to === overlapPlan.topics[1]?.from
    && overlapPlan.topics[1]?.subtopics?.[0]?.chunkIds?.join() === second?.id
    && second?.contextTo === second?.to,
    `二级聚合：${windowSize} 字窗口的重叠上下文不计入最终原文`);
}
const noOverlapRequests: string[] = [];
const noOverlapPlan = await agenticPlan(indexSource(['甲'.repeat(1898), '乙'.repeat(100), '丙'.repeat(1900)].join('\n\n')),
  { ...customWindowOpts, agenticOverlapChars: 0 }, {
    ask: async (_system, user) => {
      noOverlapRequests.push(user);
      return JSON.stringify({ summary: '块摘要', topics: [fragment('局部主题', 1, section('局部子主题', 1))] });
    },
  }, { merge: false });
ok(noOverlapPlan?.agenticOverlapChars === 0 && noOverlapRequests.length === 2
  && noOverlapRequests[1]?.startsWith('# 窗口 2/2')
  && noOverlapPlan.agenticChunks?.every((chunk) => chunk.contextFrom === chunk.from) === true,
  '二级聚合：显式 0 字符关闭重叠，即使上一窗尾段可放入');
for (const agenticOverlapChars of [-1, customWindowOpts.agenticWindow + 1, 10.5]) {
  const rejected = await agenticPlan(flatSource, { ...customWindowOpts, agenticOverlapChars }, agenticLlm)
    .then(() => false, (error: unknown) => error instanceof RangeError);
  ok(rejected, `模型划分：拒绝无效的重叠字符数 ${agenticOverlapChars}`);
}
ok(borrowing.chunkIds?.join() === 'chunk_001,chunk_002'
  && shared.chunkIds?.join() === 'chunk_001,chunk_002' && mutable.chunkIds?.join() === 'chunk_002',
  '二级聚合：跨窗口主题和子主题追溯到各自的核心块 ID');

const malformedMerges: Array<{ label: string; topics: typeof mergedTopics; error: string }> = [
  { label: '遗漏主题', topics: [mergedTopics[0]], error: '遗漏主题片段' },
  { label: '重复主题', topics: [...mergedTopics, mergedTopics[1]], error: '主题引用无效' },
  { label: '主题乱序', topics: [...mergedTopics].reverse(), error: '主题引用无效' },
  { label: '跨父主题引用', topics: [{ ...mergedTopics[0], subtopics: [mergedTopics[1].subtopics[0]] }, mergedTopics[1]],
    error: '子主题引用无效' },
  { label: '遗漏子主题', topics: [mergedTopics[0], { ...mergedTopics[1], subtopics: [mergedTopics[1].subtopics[0]] }],
    error: '遗漏子主题片段' },
];
for (const { label, topics, error } of malformedMerges) {
  const actual = await runChunkFixture(topics).then(() => '', (err: Error) => err.message);
  ok(actual.includes(error), `二级聚合：拒绝${label}`);
}

let budgetCalls = 0;
const manyChunks = Array.from({ length: 25 }, () => Array(6).fill('文'.repeat(300)).join('\n\n')).join('\n\n');
const budgetError = await agenticPlan(indexSource(manyChunks), customWindowOpts, {
  ask: async () => {
    budgetCalls += 1;
    return JSON.stringify({ summary: '块摘要', topics: [{ title: '窗口主题', summary: '主题摘要', start: 1,
      subtopics: Array.from({ length: 6 }, (_, i) => ({ title: `子主题 ${i}`, start: i + 1, summary: '摘'.repeat(60) })),
    }] });
  },
}).then(() => '', (err: Error) => err.message);
ok(budgetCalls === 25 && budgetError.includes(String(AGENTIC_MERGE_MAX_CHARS))
  && budgetError.includes('增大窗口或拆分文档'), '二级聚合：超预算直接返回可操作错误，未发起全局合并请求');

let rejectedWindow = false;
try {
  await agenticPlan(flatSource, { name: '越界', depth: 2, size: 4000, agenticWindow: 20001 }, agenticLlm);
} catch (error) {
  rejectedWindow = error instanceof RangeError;
}
ok(rejectedWindow, '模型划分：拒绝超出范围的窗口参数');

// 模型不老实就整份放弃，让上层回落 —— 不做半份计划
const badLlm: Llm = { ask: async () => '{"topics":[{"title":"","start":0}]}' };
let invalidMapRejected = false;
try { await agenticPlan(flatSource, { name: '散记', depth: 2, size: 4000 }, badLlm); }
catch { invalidMapRejected = true; }
ok(invalidMapRejected, '二级聚合：局部输出不符合结构时拒绝生成计划');

// Split inside a Chinese character and a tool argument across streaming frames.
{
  const fetch = globalThis.fetch;
  const cfg = { apiKey: 'test', baseUrl: 'http://test.invalid/v1', model: 'stub', retries: 0 };
  const encoder = new TextEncoder();
  const frame = (delta: unknown, finish_reason?: string) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\r\n\r\n`;
  try {
    const toolCall = (args: string, name?: string) => ({ tool_calls: [{ index: 0,
      ...(name ? { id: 'read-1' } : {}), function: { name, arguments: args } }] });
    const wire = encoder.encode(frame({ content: '现场' }) + frame(toolCall('{"sectionId":"sec_', 'read_source'))
      + frame(toolCall('0123456789abcdef"}'), 'tool_calls') + 'data: [DONE]\n\n');
    const split = wire.indexOf(0xe7) + 1;
    globalThis.fetch = async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(wire.slice(0, split));
        controller.enqueue(wire.slice(split));
        controller.close();
      },
    }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
    const streamed = await openAiLlm(cfg).tool!('system', [{ role: 'user', content: '目录' }], []);
    ok(streamed.text === '现场' && streamed.calls[0]?.name === 'read_source'
      && streamed.calls[0]?.arguments === '{"sectionId":"sec_0123456789abcdef"}',
      'SSE 跨网络片段保留 UTF-8 内容并拼回完整的工具参数');

    const requests: Array<{ stream?: boolean; stream_options?: unknown }> = [];
    requests.length = 0;
    globalThis.fetch = async (_url, init) => {
      const request = JSON.parse(String(init?.body));
      requests.push(request);
      if (request.stream_options) return new Response('unsupported stream_options', { status: 400 });
      const delta = { tool_calls: [{ index: 0, id: 'read-1', function: {
        name: 'read_source', arguments: JSON.stringify({ sectionId: sortSectionId }),
      } }] };
      return new Response('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: 'tool_calls' }] })
        + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    };
    const fallbackTool = openAiLlm(cfg).tool!;
    const fallbackSpec = [{ name: 'read_source', description: '读取章节', parameters: { type: 'object' } }];
    const fallbackMessages = [{ role: 'user' as const, content: '目录' }];
    const streamedTool = await fallbackTool('system', fallbackMessages, fallbackSpec);
    await fallbackTool('system', fallbackMessages, fallbackSpec);
    ok(requests.length === 3 && !!requests[0].stream_options && requests[1].stream === true &&
      !requests[1].stream_options && requests[2].stream === true &&
      streamedTool.calls[0]?.arguments === JSON.stringify({ sectionId: sortSectionId }),
      'JIT 工具调用遇到用量流参数不兼容时降级为普通 SSE，始终保持流式');

    requests.length = 0;
    globalThis.fetch = async (_url, init) => {
      const request = JSON.parse(String(init?.body));
      requests.push(request);
      return request.stream ? new Response('stream unsupported', { status: 422 })
        : Response.json({ choices: [{ message: { tool_calls: [] } }] });
    };
    const streamRequiredError = await openAiLlm(cfg).tool!('system', fallbackMessages, fallbackSpec)
      .then(() => '', (error: Error) => error.message);
    ok(requests.length === 1 && requests[0]?.stream === true
      && streamRequiredError.includes('HTTP 422'), 'JIT 不支持 SSE 时明确失败，不静默退化为同步生成');

    globalThis.fetch = async () => new Response(frame({ content: '半截回复' }), { headers: { 'content-type': 'text/event-stream' } });
    const error = await openAiLlm(cfg).ask('system', 'user').catch((err: Error) => err.message);
    ok(error.includes('模型输出流提前结束'), '断开的输出流不会作为完整模型回复交给出题器');
  } finally {
    globalThis.fetch = fetch;
  }
}

const originalFetch = globalThis.fetch;
const originalBase = serviceBase();
try {
  const calls: string[] = [];
  setServiceBase('file:');
  globalThis.fetch = async (url) => { calls.push(String(url)); throw new Error('offline'); };
  ok(!await serviceInfo() && !calls.length, '离线版不探测本机服务');
  setServiceBase('http://offline-service.test');
  ok(!await serviceInfo() && !await serviceInfo() && calls.length === 1, '服务离线时短暂复用失败结果');
  calls.length = 0;
  setServiceBase('http://stale-service.test');
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return Response.json({ ok: true, version: '0.9' });
  };
  ok(!await serviceInfo(), '旧服务的健康响应不能作为可用的模型状态');
  const staleAccepted = await sendAnswers({ v: 2, bankId: 'words', events: [] });
  ok(!staleAccepted && calls.length === 1 && calls[0]!.endsWith('/api/health'),
    '旧服务即使接受了旧答题接口也不会确认并清除待同步记录');

  calls.length = 0;
  setServiceBase('http://current-service.test');
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return String(url).endsWith('/api/health')
      ? Response.json({ ok: true, apiVersion: 1 })
      : Response.json({ ok: true, written: 0 });
  };
  const [info, concurrent, accepted] = await Promise.all([
    serviceInfo(), serviceInfo(), sendAnswers({ v: 2, bankId: 'words', events: [] }),
  ]);
  ok(info?.ok === true && concurrent?.ok === true && calls.filter(url => url.endsWith('/api/health')).length === 1,
    '并发状态刷新和版本校验共享一次健康请求');
  ok(accepted && calls.length === 2
    && calls[0]!.endsWith('/api/health') && calls[1]!.endsWith('/api/answers'),
    '新服务通过 API 契约探测后才接收答题事件');

  globalThis.fetch = async () => Response.json([{ docId: 'book' }]);
  await refreshDocuments();
  globalThis.fetch = async () => Response.json({ docId: 'book' });
  ok((await remoteDocument('book'))?.docId === 'book' && await remoteDocument('other') === undefined,
    '只接收与请求编号一致的文档快照');
  for (const reply of [() => new Response(null, { status: 503 }), () => new Response('{', { headers: { 'content-type': 'application/json' } }),
    () => { throw new Error('offline'); }]) {
    globalThis.fetch = async () => reply();
    await refreshDocuments();
    ok(listDocuments()[0]?.docId === 'book' && await remoteBanks() === null
      && await remoteDocument('book') === undefined && await remoteBankData('book') === undefined,
      '服务不可用或响应中断时保留文档列表，不将题库和文档视为已删除');
  }
  globalThis.fetch = async () => new Response('## Markdown');
  ok((await remoteBankData('book'))?.text === '## Markdown', '纯文本题库不按 JSON 解析');
  globalThis.fetch = async () => new Response(null, { status: 404 });
  ok(await remoteDocument('book') === null && await remoteBankData('book') === null
    && await remoteQuestionSource('book', 'topic', 'qid') === undefined, '只有文档和题库详情用 404 确认删除');
  globalThis.fetch = async () => Response.json({ source: null });
  ok(await remoteQuestionSource('book', 'topic', 'qid') === null, '明确无出处和读取失败可区分');
  globalThis.fetch = async () => Response.json([]);
  await refreshDocuments();
  ok(listDocuments().length === 0 && (await remoteBanks())?.length === 0, '成功返回空列表时清除旧快照');

  let detailRequests = 0;
  let phase: 'offline' | 'running' | 'done' = 'offline';
  const job = { id: 'job-plan', taskType: 'plan', canRetry: false, canReview: false, title: '目录解析', ms: 0, tail: '' };
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/api/jobs')) {
      return phase === 'offline' ? new Response(null, { status: 503 }) : Response.json([{ ...job, state: phase }]);
    }
    detailRequests++;
    return new Response(null, { status: 404 });
  };
  let progressed = false;
  let settled = false;
  const watched = watchJob(job.id, (row) => { progressed = row.state === 'running'; })
    .then((result) => { settled = true; return result; });
  await tickJobs(0);
  ok(!settled, '分章等待遇到任务列表暂时不可用时继续等待');
  phase = 'running';
  await tickJobs(1000);
  ok(progressed && !detailRequests, '运行中的分章进度只从任务列表读取');
  phase = 'done';
  await tickJobs(2000);
  ok(settled && (await watched)?.state === 'done' && !detailRequests, '分章从任务列表确认完成，无需请求任务详情');

} finally {
  globalThis.fetch = originalFetch;
  setServiceBase(originalBase);
}

for (const file of sectionFiles) unlinkSync(join(sectionDir, `${file.id}.md`));
rmdirSync(sectionDir);
process.exitCode = fails ? 1 : 0;
