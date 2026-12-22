import { isDocumentTopic } from '../../src/core/model/study';
/** 出题命令入口：解析参数、选择计划、断点恢复，最后统一提交题库和记忆。
 * npm run tool -- gen --src=book.md --out=packs/gen.md
 * 模型密钥只从环境读取，不接受命令行参数。
 */
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DEFAULT_BUDGET, indexSource, splitText, tocPreview, type SourceIndex } from './chunk';
import { parseOptions } from './cli';
import { planText, tocPlan } from './plan';
import type { Plan } from './plan';
import { knowledgeIdByQid } from './emit';
import { preparePack, publicationFiles } from './publication';
import type { GenTopic } from './emit';
import { configFromEnv, LlmRequestError, modelFailureCode, openAiLlm, type LlmConfig } from './llm';
import { traceIdentity, tracedSync } from './trace';
import {
  MEM_V, changedTopicMemFiles, indexedTopics, mergeSnapshot, prepareSections,
  readTopicMem, recordApprovedQuestions, syncBankQuestions,
  useSourceSections,
  type StudySnapshot, type TopicMem,
} from './memory';
import { parseQuestionBank } from '../../src/core/library/parse';
import { atomicWrite, commitFiles } from './files';
import { createTopicRunner } from './topic-task';
import { reviewSummary } from './review';

function checkpointPath(outPath: string): string { return `${outPath}.checkpoint.json`; }

function reportFailure(stage: 'generate' | 'review' | 'commit', code: string) {
  console.log('@@failure ' + JSON.stringify({ stage, code }));
}

interface Opts {
  src: string;
  out: string;
  depth: number;
  per: number;
  budget: number;
  memory: string;
  sections: string;
  feedback?: string;
  /** 划分计划 json（`npm run tool -- plan` 的产物）。给了就不再看标题层级。 */
  plan?: string;
  /** 只生成划分计划中的一个主题（从 0 开始）。 */
  topic?: number;
  /** 服务按稳定主题 ID 单独调度的生成任务。 */
  topicId?: string;
  /** 服务任务的完成回执路径；只在所有文件提交后写。 */
  complete?: string;
  batch?: string;
  dryRun: boolean;
}

/** 白名单解析：认不出的 `--xxx` 直接退出，不许静默忽略。 */
function parseArgs(argv: string[]): Opts | null {
  const known = new Set(['src', 'out', 'depth', 'per', 'budget', 'memory', 'sections', 'feedback', 'plan', 'topic', 'topic-id', 'complete', 'batch']);
  const flags = new Set(['dry-run']);
  const { val, on, num } = parseOptions(argv, known, flags);
  if (!val.src) {
    console.log('用法：npm run tool -- gen --src=<源文档.md> [--out=packs/gen.md] [--depth=2] [--per=6]\n' +
      '       [--budget=6000] [--memory=gen/memory] [--feedback=<导出的错题.json>] [--dry-run]');
    return null;
  }
  if (val['topic-id'] !== undefined && !isDocumentTopic(val['topic-id'])) {
    throw new Error(`--topic-id 要求有效的 t_ 主题 ID，拿到 ${val['topic-id']}`);
  }
  if (val.topic !== undefined && val['topic-id'] !== undefined) throw new Error('--topic 与 --topic-id 不能同时使用');
  if (val.topic !== undefined && !/^\d+$/.test(val.topic)) {
    throw new Error(`--topic 要从 0 开始的非负整数，拿到 ${val.topic}`);
  }
  if (!val.plan && (val.topic !== undefined || val['topic-id'] !== undefined)) {
    throw new Error(`--${val.topic !== undefined ? 'topic' : 'topic-id'} 只适用于带 --plan 的生成任务。`);
  }
  return {
    src: val.src,
    out: val.out ?? 'packs/generated.md',
    depth: num('depth', 2),
    per: num('per', 6),
    budget: num('budget', DEFAULT_BUDGET),
    memory: val.memory ?? 'gen/memory',
    sections: val.sections ?? (val.plan && !val.memory ? `${val.plan}.sections` : `${val.memory ?? 'gen/memory'}/sections`),
    feedback: val.feedback,
    ...(val.plan ? { plan: val.plan } : {}),
    ...(val.topic !== undefined ? { topic: Number(val.topic) } : {}),
    ...(val['topic-id'] ? { topicId: val['topic-id'] } : {}),
    ...(val.complete ? { complete: val.complete } : {}),
    batch: val.batch,
    dryRun: on.has('dry-run'),
  };
}

/** 已确认的计划直接用章节索引；只有标题切分和旧计划升级才读整份源文件。 */
function prepareInput(opts: Opts) {
  const srcLabel = resolve(opts.src);
  let planData = opts.plan ? readFileSync(resolve(opts.plan), 'utf8') : '';
  let source: SourceIndex | undefined;
  const loadSource = () => source ??= indexSource(readFileSync(srcLabel, 'utf8'));

  const preview = new Map<string, string>();
  const plan: Plan | null = opts.plan
    ? (JSON.parse(planData) as Plan)
    : tocPlan(loadSource(), { name: loadSource().title || opts.src, depth: opts.depth, size: opts.budget });
  const prepared = plan?.v === 1 ? prepareSections(plan, srcLabel, loadSource()) : undefined;
  if (prepared) {
    const { files } = prepared;
    if (opts.dryRun) {
      for (const file of files) preview.set(file.id, file.content);
    } else {
      for (const file of files) atomicWrite(resolve(opts.sections, `${file.id}.md`), file.content);
      if (opts.plan) {
        planData = JSON.stringify(plan, null, 2) + '\n';
        atomicWrite(resolve(opts.plan), planData);
      }
    }
  }
  const topics = prepared?.topics ?? (plan ? indexedTopics(plan) : []);
  let jobs = topics;
  if (opts.topic !== undefined || opts.topicId !== undefined) {
    const selected = opts.topic !== undefined ? topics[opts.topic] : topics.find(t => t.id === opts.topicId);
    if (!selected) {
      console.error(opts.topic !== undefined
        ? `✗ 主题序号 ${opts.topic} 不存在；计划共有 ${topics.length} 节。`
        : `✗ 主题 ID ${opts.topicId} 不在当前计划中。`);
      process.exitCode = 2;
      return;
    }
    jobs = [selected];
  }
  if (!jobs.length) {
    console.error(opts.plan
      ? '✗ 计划里一节都没有。先跑 `npm run tool -- plan` 看看切分结果。'
      : `✗ 源文档里没有第 ${opts.depth} 级标题，切不出主题。先看看目录：\n${tocPreview(loadSource())}`);
    process.exitCode = 1;
    return;
  }

  return { srcLabel, loadSource, planData, plan, jobs, preview };
}

type GenerationInput = NonNullable<ReturnType<typeof prepareInput>>;

function describeTopics(opts: Opts, { jobs, loadSource, preview }: GenerationInput) {
  console.log('（--dry-run：只切分，不调模型、不写文件）');
  for (const section of jobs) {
    const text = section.sections?.length
      ? section.sections.map(({ id }) => preview.get(id) ?? readFileSync(resolve(opts.sections, `${id}.md`), 'utf8')).join('\n')
      : planText(loadSource(), section);
    const sizes = splitText(text, opts.budget).map(part => part.length);
    console.log(`  ${section.title}｜${text.trim().length} 字｜${sizes.length} 块｜最大 ${Math.max(0, ...sizes)} 字`);
  }
}

// 审核和反馈统计属于对应的主题，不能只累加本次进程执行的那一部分。
type StagedTopic = GenTopic & {
  review?: ReturnType<typeof reviewSummary>;
  feedback?: ReturnType<typeof mergeSnapshot>;
};

function resumeCheckpoint(opts: Opts, input: GenerationInput, feedback: string | null, cfg: LlmConfig) {
  const { jobs, loadSource, srcLabel, planData } = input;
  const checkpoint = checkpointPath(resolve(opts.out));
  const saved = existsSync(checkpoint)
    ? JSON.parse(readFileSync(checkpoint, 'utf8')) as { key: string; results: StagedTopic[]; memories: TopicMem[]; reviewRun?: string; declinedTopics?: string[] }
    : { key: '', results: [], memories: [] };
  const digest = (text: string) => createHash('sha256').update(text).digest('hex');
  // 键的字段顺序也参与字符串比较，须能继续使用旧版本的检查点。
  const runKey = JSON.stringify({
    v: MEM_V, generation: 'prompt-only-quantity', srcLabel,
    source: jobs.every((topic) => topic.sections?.length) ? '' : digest(loadSource().text),
    plan: digest(planData),
    feedback: feedback === null ? '' : digest(feedback),
    memory: resolve(opts.memory), sections: resolve(opts.sections), depth: opts.depth, topic: opts.topic ?? opts.topicId ?? null, per: opts.per,
    // 服务重启恢复会重用同一回执；用户重试会获得新回执，不能复用空结果检查点。
    complete: opts.complete ? resolve(opts.complete) : null,
    batch: opts.batch ? resolve(opts.batch) : null,
    reviewer: `${cfg.baseUrl}|${cfg.model}`,
  });
  const resumable = saved.key === runKey;
  const reviewRun = (resumable && saved.reviewRun) || traceIdentity()?.jobId || randomUUID();
  const completed = new Map<string, { result: StagedTopic; memory: TopicMem }>(
    resumable ? saved.results.map((result, i) => [saved.memories[i].topicId, { result, memory: saved.memories[i] }]) : [],
  );
  const declinedTopics = new Set(resumable ? saved.declinedTopics : []);
  return { checkpoint, runKey, reviewRun, completed, declinedTopics };
}

async function generateBatch(opts: Opts, input: GenerationInput) {
  const { jobs, srcLabel } = input;
  const outPath = resolve(opts.out);
  // 已有题库是增量更新的基底，成功生成后只追加新题。
  const oldPack = existsSync(outPath) ? readFileSync(outPath, 'utf8') : '';
  const oldBank = parseQuestionBank(oldPack);
  const oldQids = new Set(Object.values(oldBank.byTopic).flat().map((question) => question.qid));
  const feedback = opts.feedback ? readFileSync(resolve(opts.feedback), 'utf8') : null;
  const snapshot = feedback === null ? null : JSON.parse(feedback) as StudySnapshot;
  if (opts.batch && (!opts.plan || !opts.topicId || snapshot?.v !== 3)) throw new Error('缺少服务端生成批次上下文');

  if (snapshot) console.log(`答题增量 ${opts.feedback}：${snapshot.v === 3 ? snapshot.records.length : Object.keys(snapshot.topics).length} 条`);

  const cfg = configFromEnv();
  if (!cfg.apiKey) {
    console.error('✗ 没有 GEN_API_KEY。先设置环境变量：\n' +
      '  PowerShell:  $env:GEN_API_KEY="sk-…"; $env:GEN_BASE_URL="https://api.deepseek.com"\n' +
      '  bash:        export GEN_API_KEY=sk-…');
    process.exitCode = 1;
    return;
  }
  const llm = openAiLlm(cfg);
  console.log(`出题与审核：${cfg.model}`);
  const { checkpoint, runKey, reviewRun, completed, declinedTopics } = resumeCheckpoint(opts, input, feedback, cfg);
  const runTopic = createTopicRunner({
    llm, model: cfg.model, reviewRun, snapshot, oldQids,
    sections: opts.sections, memory: opts.memory, per: opts.per, batch: !!opts.batch,
  });
  const results: StagedTopic[] = [];
  // 记忆先攒着：题库没过校验就整份不写，记忆也不能先记一笔 "出过这些题"。
  const memories: TopicMem[] = [];
  console.log('@@progress ' + JSON.stringify({ phase: 'topics', completed: completed.size, total: jobs.length, label: '按主题生成题目' }));

  for (const [index, section] of jobs.entries()) {
    const topic = section.title;
    const topicId = section.id;
    const cached = completed.get(topicId);
    const mem = cached?.memory ?? readTopicMem(opts.memory, topic, srcLabel, topicId);
    useSourceSections(mem, section.sections ?? mem.sections, opts.sections);
    const oldQuestions = oldBank.byTopic[topicId] ?? oldBank.byTopic[topic] ?? [];
    syncBankQuestions(mem, oldQuestions);

    if (cached) {
      // 旧检查点没有审核摘要，报告已在检查点之前落盘，不需要重跑审核。
      if (!cached.result.review) {
        const report = resolve(opts.memory, 'reviews', reviewRun, `${topicId}.json`);
        if (existsSync(report)) cached.result.review = reviewSummary(JSON.parse(readFileSync(report, 'utf8')).reviewed);
      }
      results.push(cached.result);
      for (const q of cached.result.questions) oldQids.add(q.qid);
      memories.push(mem);
      tracedSync('topic.resume', { topicId, reviewRun, passed: cached.result.questions.length }, () => {});
      console.log(`阶段 ${index + 1}/${jobs.length} 已从检查点恢复：${topic}`);
      continue;
    }

    const merged = snapshot ? mergeSnapshot(mem, snapshot, knowledgeIdByQid(oldQuestions)) : undefined;
    if (merged && (merged.merged || merged.orphan)) {
      console.log(`  ${topic}：并进 ${merged.merged} 个概念的战绩${merged.orphan ? `，${merged.orphan} 个 qid 对不上概念（跳过）` : ''}`);
    }
    const outcome = await runTopic(topic, topicId, mem, oldQuestions).catch(error => {
      const failure = error instanceof LlmRequestError ? error.failures.at(-1) : undefined;
      if (failure) reportFailure('generate', modelFailureCode(failure));
      throw error;
    });
    const { fresh } = outcome;
    if (outcome.declined) declinedTopics.add(topicId);
    else declinedTopics.delete(topicId);
    for (const q of fresh) oldQids.add(q.qid);
    const used = recordApprovedQuestions(mem, fresh);
    if (used.length) tracedSync('refill.consume', { topicId }, finish => finish('staged', { qids: used }));
    memories.push(mem);
    results.push({ topic, topicId, questions: fresh, review: outcome.review, feedback: merged });
    const checkpointData = {
      key: runKey,
      reviewRun,
      results,
      memories,
      declinedTopics: [...declinedTopics],
    };
    atomicWrite(checkpoint, JSON.stringify(checkpointData, null, 2) + '\n');
    if (index + 1 < jobs.length) {
      console.log(`@@progress ${JSON.stringify({ phase: 'topics', completed: index + 1, total: jobs.length, label: topic })}`);
    }
  }
  return { outPath, oldPack, snapshot, checkpoint, results, memories, declinedTopics };
}

type StagedBatch = NonNullable<Awaited<ReturnType<typeof generateBatch>>>;

function commitGeneration(opts: Opts, { jobs, plan }: GenerationInput, stage: StagedBatch) {
  const { outPath, oldPack, snapshot, checkpoint, results, memories, declinedTopics } = stage;
  const { pack, qids, check } = preparePack(oldPack, plan?.name || '生成的题库', results);
  const newCount = qids.length;
  if (!newCount && (opts.batch || !oldPack.trim() || declinedTopics.size !== results.length)) {
    const candidateCount = results.reduce((n, t) => n + (t.review?.candidateCount ?? 0), 0);
    const reviewFailureCodes = new Set(results.flatMap(t => t.review?.failureCodes ?? []));
    tracedSync('bank.commit', { candidates: candidateCount }, (finish) => finish('skipped', { written: 0 }));
    if (candidateCount) {
      reportFailure('review', reviewFailureCodes.size === 1 ? [...reviewFailureCodes][0]!
        : reviewFailureCodes.size ? 'review-pending' : 'rejected');
    } else reportFailure('generate', 'no-candidates');
    // 整轮已跑完，清掉空检查点，避免下次原样恢复一个没有新题的结果。
    unlinkSync(checkpoint);
    console.error(candidateCount
      ? `\n✗ 候选题均未通过审核或仍待审核；题库和主题记忆均未改动。`
      : `\n✗ 生成器没有产出可审核的新题；请查看上方 JIT 读取与模型输出诊断。题库和主题记忆均未改动。`);
    process.exitCode = 1;
    return;
  }

  if (!check.ok) {
    tracedSync('bank.commit', {}, (finish) => finish('invalid-bank', { written: 0, issues: check.issues.length }));
    reportFailure('commit', 'invalid-bank');
    console.error(`\n✗ 生成的题库没通过游戏自己的解析器（${check.issues.length} 处），没有写入：`);
    for (const i of check.issues.slice(0, 10)) console.error(`  ${i}`);
    process.exitCode = 1;
    return;
  }

  const updates = memories.flatMap(mem => changedTopicMemFiles(opts.memory, mem));
  const files = publicationFiles(outPath, pack, updates, opts.batch && snapshot?.v === 3 ? {
    target: resolve(opts.batch), after: snapshot.through, qids,
  } : undefined);
  console.log('@@progress ' + JSON.stringify({ phase: 'commit', completed: jobs.length, total: jobs.length, label: '正在提交题库与主题记忆', written: newCount }));
  tracedSync('bank.commit', { files: files.length }, (finish) => {
    commitFiles(outPath, files, opts.complete ? resolve(opts.complete) : undefined);
    finish('ok', { written: newCount, qids });
  });
  unlinkSync(checkpoint);

  console.log(`\n✓ 写入 ${opts.out}：${newCount} 道题 / ${results.filter((t) => t.questions.length).length} 个主题，` +
    `已过 parse.ts 校验（${check.count} 道可载入）`);
  if (snapshot) {
    const mergedAll = results.reduce((n, t) => n + (t.feedback?.merged ?? 0), 0);
    const orphanAll = results.reduce((n, t) => n + (t.feedback?.orphan ?? 0), 0);
    console.log(`  记忆并进 ${mergedAll} 个概念${orphanAll ? `，${orphanAll} 个 qid 没有对应概念` : ''}`);
  }
  console.log('  下一步：看 diff（git diff ' + opts.out + '），跑 npm test，满意了再提交。');
  console.log('@@progress ' + JSON.stringify({ phase: 'complete', completed: jobs.length, total: jobs.length,
    label: newCount ? '文件已完整写入' : '本轮未新增题目', written: newCount }));
}

async function main(): Promise<void> {
  let opts: Opts | null;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`✗ ${(err as Error).message}`);
    process.exitCode = 2;
    return;
  }
  if (!opts) return;

  const input = prepareInput(opts);
  if (!input) return;
  const selection = opts.topic !== undefined ? `（计划第 ${opts.topic + 1} 节）` : opts.topicId ? `（主题 ID ${opts.topicId}）` : '';
  const basis = input.plan ? `计划：${input.plan.tier}` : `第 ${opts.depth} 级标题`;
  console.log(`源文档 ${opts.src}｜主题 ${input.jobs.length} 个${selection}（${basis}）`);
  if (opts.dryRun) return describeTopics(opts, input);
  const stage = await generateBatch(opts, input);
  if (stage) commitGeneration(opts, input, stage);
}

main().catch((err: unknown) => {
  console.error(`✗ ${(err as Error).message}`);
  process.exitCode = 1;
});
