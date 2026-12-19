/** 服务侧主题记忆由原文索引、题目目录和学习进度组成，生成时按主题组合读取。 */
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import type { AgentQuestionUse, Question } from '../../src/core/model/types';
import { isDocumentTopic, reviewSchedule } from '../../src/core/model/study';
import type { GenQuestion } from './emit';
import { indexSource, type SourceIndex } from './chunk';
import type { Plan, PlanTopic } from './plan';

export interface SourceSection {
  id: string;
  title: string;
  summary?: string;
  parentId?: string;
  directoryPath?: string[];
  printedPage?: string | number | null;
  rangeSource?: string;
  endBeforeId?: string | null;
  directoryRange?: { from: number; to: number };
  pageFrom?: number;
  pageTo?: number;
  hasBody?: boolean;
}

export interface SectionDocument {
  id: string;
  content: string;
}

export function sourceSectionId(source: string, path: string[], occurrence = 1): string {
  return `sec_${createHash('sha256').update(`${source}\0${path.join('\0')}\0${occurrence}`).digest('hex').slice(0, 16)}`;
}

export interface KnowledgeMem {
  target?: KnowledgeTarget;
  /** 用于核对及复用知识点 ID 的规范名称。 */
  label: string;
  /** 题目目录中保留最近一次审核通过的题干。 */
  stem: string;
  /** 生成过几次。 */
  gen: number;
  questions: Record<string, { stem: string; options: string[]; answer: number; sectionIds?: string[] }>;
}

export interface KnowledgeTarget {
  chapterId: string;
  sectionId: string;
  knowledgeId: string;
  sourceId: string;
  level: 'section' | 'knowledge';
}

interface QuestionStats { ok: number; bad: number; attempts: number[]; lastAnswerSeq?: number }

interface TopicSourceIndex {
  topicId: string;
  topic: string;
  source: string;
  /** 章节标题与文件 ID，PDF 同时保留物理页码。 */
  sections?: SourceSection[];
}

interface TopicQuestionCatalog {
  knowledge: Record<string, KnowledgeMem>;
}

interface TopicLearningProgress {
  cursor: number;
  stats: Record<string, QuestionStats>;
  agentUses?: Record<string, AgentQuestionUse>;
}

interface StoredLearningProgress extends TopicLearningProgress {
  stats: Record<string, QuestionStats & { recent?: Array<{ seq: number }> }>;
}

export interface PassedQuestionCycle {
  cycleAt?: number;
  step: number;
  resetId?: string;
}

export interface TopicMem extends TopicSourceIndex, TopicQuestionCatalog, TopicLearningProgress {
  v: typeof MEM_V;
}

export const MEM_V = 7;
const LEGACY_MEM_V = 6;

/** 玩家导出的快照里，这一段和 `library/stagemem.ts` 的 `StudySnapshot` 对齐。 */
export type StudySnapshot = {
  v: 2;
  topics: Record<string, { ok: number; bad: number; q: Record<string, { ok: number; bad: number; attempts?: number[] }> }>;
} | {
  v: 3;
  topicId: string;
  after: number;
  through: number;
  retiredQids?: string[];
  passedCycles?: Record<string, PassedQuestionCycle>;
  coolingQids?: string[];
  records: Array<{ seq: number; type: 'answer' | 'reset'; qid: string; right?: boolean | 0 | 1; choice?: number | null }>;
};

type MemoryPart = 'source' | 'questions' | 'progress';

function memoryPath(dir: string, topicId: string, part?: MemoryPart): string {
  if (!isDocumentTopic(topicId)) throw new Error(`Invalid topic ID: ${topicId}`);
  return resolve(dir, part ? `${topicId}.${part}.json` : `${topicId}.json`);
}

function readMemoryFile<T>(file: string, topicId: string, version: number): T | undefined {
  if (!existsSync(file)) return undefined;
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  if (raw?.v !== version || raw.topicId !== topicId) throw new Error(`Invalid topic memory: ${file}`);
  return raw as T;
}

function memoryFile(dir: string, topicId: string, part: MemoryPart, data: object) {
  return {
    target: memoryPath(dir, topicId, part),
    content: JSON.stringify({ v: MEM_V, topicId, ...data }, null, 2) + '\n',
  };
}

export function sourceIndexFile(dir: string, { topicId, topic, source, sections }: TopicSourceIndex) {
  return memoryFile(dir, topicId, 'source', { topic, source, sections });
}

/** 暂存新建或发生变化的组件，与题库一起提交。缺少的组件在此时从旧格式迁移。 */
export function changedTopicMemFiles(dir: string, mem: TopicMem) {
  const { topicId, cursor, stats, agentUses } = mem;
  return [
    sourceIndexFile(dir, mem),
    questionCatalogFile(dir, mem),
    memoryFile(dir, topicId, 'progress', { cursor, stats, agentUses }),
  ].filter(({ target, content }) => !existsSync(target) || readFileSync(target, 'utf8') !== content);
}

export function questionCatalogFile(dir: string, { topicId, knowledge }: Pick<TopicMem, 'topicId' | 'knowledge'>) {
  return memoryFile(dir, topicId, 'questions', { knowledge });
}

export function newTopicMem(topic: string, source: string, topicId = `t_${createHash('sha256').update(`${source}\0${topic}`).digest('hex').slice(0, 24)}`): TopicMem {
  return { v: MEM_V, topicId, topic, source, knowledge: {}, cursor: 0, stats: {} };
}

export function readTopicMem(dir: string, topic: string, source: string, topicId: string): TopicMem {
  const index = readMemoryFile<TopicSourceIndex>(memoryPath(dir, topicId, 'source'), topicId, MEM_V);
  const catalog = readMemoryFile<TopicQuestionCatalog>(memoryPath(dir, topicId, 'questions'), topicId, MEM_V);
  const progress = readMemoryFile<StoredLearningProgress>(memoryPath(dir, topicId, 'progress'), topicId, MEM_V);
  // 重新划分可以先于出题迁移索引，逐个组件回退到 v6。
  const legacy = index && catalog && progress ? undefined : readMemoryFile<TopicSourceIndex & TopicQuestionCatalog & StoredLearningProgress>(
    memoryPath(dir, topicId), topicId, LEGACY_MEM_V,
  );
  const stats = Object.fromEntries(Object.entries((progress ?? legacy)?.stats ?? {}).map(
    ([qid, { ok, bad, attempts, lastAnswerSeq, recent }]) =>
      [qid, { ok, bad, attempts, lastAnswerSeq: lastAnswerSeq ?? recent?.at(-1)?.seq }],
  ));
  return {
    ...newTopicMem(topic, source, topicId),
    sections: (index ?? legacy)?.sections,
    knowledge: (catalog ?? legacy)?.knowledge ?? {},
    cursor: (progress ?? legacy)?.cursor ?? 0,
    stats,
    agentUses: progress?.agentUses,
  };
}

/** 从题库回补旧题的选项；题库 DSL 不含证据，不覆盖未变化题目的记忆。 */
export function syncBankQuestions(mem: TopicMem, questions: readonly Question[]): void {
  for (const q of questions) {
    const knowledge = q.knowledgeId ? mem.knowledge[q.knowledgeId] : undefined;
    if (!knowledge) continue;
    const saved = knowledge.questions[q.qid];
    if (saved?.stem === q.q && saved.answer === q.answer
        && saved.options.length === q.options.length && saved.options.every((option, i) => option === q.options[i])) continue;
    knowledge.questions[q.qid] = { stem: q.q, options: q.options.slice(), answer: q.answer };
  }
}

export function topicIdOf(sourceId: string, source: SourceIndex, topic: PlanTopic, disambiguate = false): string {
  const heading = source.headingAtOrBefore(topic.from);
  const identity = `${sourceId}\0${heading?.path.join('\0') ?? topic.title}\0${heading?.occurrence ?? 0}`
    + (disambiguate ? `\0${topic.title}\0${topic.from}` : '');
  return `t_${createHash('sha256').update(identity).digest('hex').slice(0, 24)}`;
}

/** Before indexing or consuming a plan, each topic must own one distinct memory namespace. */
export function indexedTopics(plan: Plan) {
  if (plan.v !== 2 || !Array.isArray(plan.topics) || !plan.topics.length) throw new Error('无效的章节索引，请重新划分文档。');
  const ids = new Set<string>();
  for (const topic of plan.topics) {
    if (typeof topic?.id !== 'string' || !isDocumentTopic(topic.id) || ids.has(topic.id) || typeof topic.title !== 'string' || !topic.title.trim()) {
      throw new Error('章节编号无效、重复或标题为空，请重新划分文档。');
    }
    ids.add(topic.id);
  }
  return plan.topics as (PlanTopic & { id: string })[];
}

/** Both CLI entry points materialize the same sections before starting an agent. */
export function prepareSections(plan: Plan, sourceId: string, source: SourceIndex) {
  const ids = new Set<string>();
  for (const topic of plan.topics) {
    // A fixed-size split can produce multiple units under one heading. Keep existing unique IDs stable.
    const heading = topicIdOf(sourceId, source, topic, plan.tier === 'agentic');
    topic.id = ids.has(heading) ? topicIdOf(sourceId, source, topic, true) : heading;
    ids.add(topic.id);
  }
  plan.v = 2;
  const topics = indexedTopics(plan);
  const files = topics.flatMap(topic => {
    const mem: TopicSourceIndex = { topic: topic.title, topicId: topic.id, source: sourceId };
    const documents = indexTopicMemory(mem, source, topic);
    topic.sections = mem.sections;
    return documents;
  });
  return { topics, files };
}

/** 划分时切出独立原文文件；JIT 后续只凭 ID 读取，不再扫描整本书。 */
export function indexTopicMemory(mem: TopicSourceIndex, source: SourceIndex, topic: PlanTopic): SectionDocument[] {
  const sections: SourceSection[] = [];
  mem.sections = sections;
  function section(meta: SourceSection, from: number, to: number): SectionDocument {
    sections.push({ ...meta, hasBody: source.hasBody(from, to), ...source.pageRange(from, to) });
    return { id: meta.id, content: source.slice(from, to).trim() + '\n' };
  }
  if (topic.subtopics?.length) {
    return topic.subtopics.map(({ title, summary, from, to }) => {
      const id = sourceSectionId(mem.source, [mem.topicId, 'subtopic', String(from), String(to)]);
      return section({ id, title, summary }, from, to);
    });
  }
  // 当前学习单元之外的父标题统一落到本单元根节点。只转换相对路径，不再推断层级。
  const heads = source.headingsIn(topic.from + 1, topic.to);
  const root = { id: sourceSectionId(mem.source, [mem.topicId]), path: [mem.topicId] };
  const files = [section({ id: root.id, title: topic.title }, topic.from, heads[0]?.line ?? topic.to)];
  const nodes = new Map<number, typeof root>();
  const occurrences = new Map<string, number>();
  for (const [i, head] of heads.entries()) {
    const parent = nodes.get(head.parentLine) ?? root;
    const path = [...parent.path, head.text];
    const key = path.join('\0');
    const occurrence = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, occurrence);
    const id = sourceSectionId(mem.source, path, occurrence);
    nodes.set(head.line, { id, path });
    files.push(section({ id, title: head.text, parentId: parent.id }, head.line, heads[i + 1]?.line ?? topic.to));
  }
  return files;
}

export function readMemorySection(mem: TopicMem, directory: string, id: string): string | null {
  if (!/^sec_[a-f0-9]{16}$/.test(id) || !mem.sections?.some((section) => section.id === id)) return null;
  const file = join(directory, `${id}.md`);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

/** 旧索引缺少正文标记时，复用已迁移的值或从本地原文补齐。 */
export function useSourceSections(mem: TopicMem, sections: SourceSection[] | undefined, directory: string): void {
  if (!sections?.length) return;
  const previous = new Map(mem.sections?.map((section) => [section.id, section.hasBody]));
  mem.sections = sections;
  mem.sections = sections.map((section) => {
    if (section.hasBody !== undefined) return section;
    const saved = previous.get(section.id);
    if (saved !== undefined) return { ...section, hasBody: saved };
    const text = readMemorySection(mem, directory, section.id);
    return text === null ? section : { ...section, hasBody: indexSource(text).hasBody() };
  });
}

/** 追加同一主题的流水。整批通过校验后才更新统计和游标。 */
export function mergeSnapshot(
  mem: TopicMem,
  snapshot: StudySnapshot,
  knowledgeIdByQid: Record<string, string>,
): { merged: number; orphan: number } {
  const questionKnowledge = new Map(Object.entries(knowledgeIdByQid));
  for (const [id, knowledge] of Object.entries(mem.knowledge)) {
    for (const qid of Object.keys(knowledge.questions)) questionKnowledge.set(qid, id);
  }
  let orphan = 0;
  const touched = new Set<string>();
  const accept = (qid: string) => {
    const id = questionKnowledge.get(qid);
    if (!id) { orphan++; return false; }
    touched.add(id);
    return true;
  };
  if (snapshot.v === 3) {
    if (snapshot.topicId !== mem.topicId || !Number.isSafeInteger(snapshot.after) || snapshot.after < 0
        || !Number.isSafeInteger(snapshot.through) || snapshot.through < snapshot.after) {
      throw new Error('Invalid feedback scope');
    }
    if (snapshot.through <= mem.cursor) return { merged: 0, orphan: 0 };
    if (snapshot.after !== mem.cursor) throw new Error('Feedback does not follow the committed cursor');

    let cursor = mem.cursor;
    const updates = new Map<string, QuestionStats | null>();
    for (const row of snapshot.records) {
      if (!Number.isSafeInteger(row.seq) || row.seq <= cursor || row.seq > snapshot.through) throw new Error('Invalid feedback order');
      if (!row.qid || (row.type !== 'answer' && row.type !== 'reset')) throw new Error('Invalid feedback event');
      const validRight = row.right === true || row.right === false || row.right === 0 || row.right === 1;
      const validChoice = row.choice == null || (Number.isInteger(row.choice) && row.choice >= 1 && row.choice <= 4);
      if (row.type === 'answer' && (!validRight || !validChoice)) {
        throw new Error('Invalid feedback answer');
      }
      cursor = row.seq;
      if (!accept(row.qid)) continue;
      if (row.type === 'reset') { updates.set(row.qid, null); continue; }
      let stat = updates.get(row.qid);
      if (!stat) {
        const old = stat === undefined && Object.hasOwn(mem.stats, row.qid) ? mem.stats[row.qid] : undefined;
        stat = old ? { ...old, attempts: old.attempts.slice() } : { ok: 0, bad: 0, attempts: [] };
        updates.set(row.qid, stat);
      }
      stat[row.right ? 'ok' : 'bad']++;
      if (row.choice != null) stat.attempts.push(row.choice);
      stat.lastAnswerSeq = row.seq;
    }
    if (cursor !== snapshot.through) throw new Error('Incomplete feedback');
    const entries = new Map(Object.entries(mem.stats));
    for (const [qid, stat] of updates) {
      if (stat) entries.set(qid, stat);
      else entries.delete(qid);
    }
    mem.stats = Object.fromEntries(entries);
    mem.cursor = cursor;
  } else if (snapshot.v === 2) {
    const questions = snapshot.topics[mem.topicId]?.q;
    if (questions) {
      mem.stats = Object.fromEntries(Object.entries(questions).filter(([qid]) => accept(qid)).map(([qid, stat]) =>
        [qid, { ok: stat.ok, bad: stat.bad, attempts: stat.attempts?.slice() ?? [] }]));
    }
  } else throw new Error('Unsupported feedback version');
  return { merged: touched.size, orphan };
}

/** 审核通过的新题追加到原知识点。重复提交同一题号时保留原记录。 */
export function recordApprovedQuestions(mem: TopicMem, questions: readonly GenQuestion[], now = Date.now()): string[] {
  const used: string[] = [];
  for (const q of questions) {
    const knowledge = (mem.knowledge[q.knowledgeId] ??= {
      label: q.knowledgeLabel ?? q.knowledgeId, stem: q.stem, gen: 0, questions: {}, ...(q.target ? { target: q.target } : {}),
    });
    if (q.target) knowledge.target ??= q.target;
    if (Object.hasOwn(knowledge.questions, q.qid)) continue;
    knowledge.questions[q.qid] = { stem: q.stem, options: q.options.slice(), answer: q.answer, sectionIds: q.sectionIds?.slice() };
    knowledge.stem = q.stem;
    knowledge.gen++;
    const origin = q.agentOrigin;
    if (!origin) continue;
    const savedUse = mem.agentUses?.[origin.qid];
    const current = savedUse?.resetId === origin.resetId ? savedUse : undefined;
    if (current?.dueAt !== origin.cycleAt) continue;
    (mem.agentUses ??= Object.create(null))[origin.qid] = {
      ...reviewSchedule(now, origin.step), cycleAt: origin.cycleAt, resetId: origin.resetId,
    };
    used.push(origin.qid);
  }
  return used;
}

export interface InitialGenerationContext {
  text: string;
  targets: ReadonlyMap<string, PlannedTarget>;
}

export interface PlannedTarget {
  target: KnowledgeTarget;
  label: string;
}

export function sourceTarget(chapterId: string, source: SourceSection, index: ReadonlyMap<string, SourceSection>): KnowledgeTarget {
  let section = source;
  const seen = new Set([source.id]);
  let parent = section.parentId ? index.get(section.parentId) : undefined;
  while (parent?.parentId && !seen.has(parent.id)) {
    seen.add(parent.id);
    section = parent;
    parent = index.get(parent.parentId);
  }
  return { chapterId, sectionId: section.id, sourceId: source.id,
    knowledgeId: source.id === section.id ? 'section' : source.id,
    level: source.id === section.id ? 'section' : 'knowledge' };
}

export function initialGenerationContext(mem: TopicMem): InitialGenerationContext {
  const index = new Map((mem.sections ?? []).map(section => [section.id, section]));
  const targets = new Map<string, PlannedTarget>();
  const rows: string[] = [];
  const root = mem.sections?.[0];
  if (root?.directoryRange) {
    rows.push(`原目录路径：${[...(root.directoryPath ?? []), root.title].join(' / ')}`,
      '目录范围含交界页，按标题和上下文核对正文，不要使用相邻章节内容。');
    for (const node of index.values()) {
      if (!node.directoryRange) continue;
      const { from, to } = node.directoryRange;
      const printed = node.printedPage == null ? '' : ` | 印刷 ${node.printedPage} → PDF ${from}`;
      const source = node.rangeSource ? ` | 定位 ${node.rangeSource}` : '';
      const stop = node.endBeforeId ? ` | 截止于 ${node.endBeforeId} 之前` : '';
      rows.push(`${node.id} | 上级 ${node.parentId ?? '无'} | ${node.title} | PDF ${from}–${to}${printed}${source}${stop}`);
    }
  }
  rows.push('目标 ID | 标题 | sectionId');
  for (const section of index.values()) {
    if (section.hasBody === false) continue;
    const target = sourceTarget(mem.topicId, section, index);
    const id = `${target.chapterId}:${target.sectionId}:${target.knowledgeId}`;
    targets.set(id, { target, label: section.title });
    const pages = section.pageFrom ? `｜PDF 第 ${section.pageFrom}-${section.pageTo} 页` : '';
    const parent = section.parentId ? index.get(section.parentId)?.title : undefined;
    const title = parent && parent !== mem.topic ? `${parent} / ${section.title}` : section.title;
    rows.push(`- ${id} | ${title} | ${section.id}${pages}`);
  }
  return { text: rows.join('\n'), targets };
}
