/**
 * 本机题库服务的客户端：查询题库和原文、同步作答、生成新题。
 * 本局抽题由游戏独立完成，不依赖服务。
 *
 * 服务不在是**正常状态**，不是错误：`dist/index.html` 双击打开、没起服务，
 * 玩家仍可用随程序的英语题库。所以这里的每个函数失败都返回空值，不抛。
 */
import { AGENTIC_OVERLAP_CHARS, AGENTIC_WINDOW } from '../model/plan';
import type { PdfNode, PdfEdits, PlanTopicView, QuestionBank, QuestionSource, QuestionSourceSection } from '../model/types';

/**
 * 服务地址由 `main.ts` 按页面来源设置：
 *
 *   · `file:` 禁用本地服务（离线构建或双击 HTML），只用英语内置题库；
 *   · 开发服务器（默认 5178）和 `npm run serve`（默认 7777）都走同源 `/api`。
 *
 * 这样浏览器里始终只有一个来源，既没有跨域，也不用记两个地址。
 * core 不碰 DOM，所以这件事由组合根算好再交进来。
 */
export const DEFAULT_SERVICE = 'http://127.0.0.1:7777';
let base = DEFAULT_SERVICE;
let compatibleUntil = 0;
let compatibleValue = false;
let compatibilityCheck: Promise<boolean> | null = null;

export const serviceBase = (): string => base;

/** 空串使用当前页面的源；`file:` 禁用服务请求。 */
export function setServiceBase(url: string) {
  const next = url.replace(/\/+$/, '');
  if (base !== next) {
    base = next;
    compatibleUntil = 0;
    compatibilityCheck = null;
  }
}

/** Refuse to send data to an older local service that still acknowledges the retired API. */
async function serviceCompatible(): Promise<boolean> {
  if (base === 'file:') return false;
  if (Date.now() < compatibleUntil) return compatibleValue;
  if (compatibilityCheck) return compatibilityCheck;
  const checkedBase = base;
  compatibilityCheck = (async () => {
    let ok = false;
    try {
      const response = await fetch(checkedBase + '/api/health', { signal: AbortSignal.timeout(1500) });
      if (response.ok) {
        const payload = await response.json() as { apiVersion?: unknown };
        ok = payload.apiVersion === 1;
      }
    } catch { /* The local service is optional. */ }
    if (base === checkedBase) {
      compatibleValue = ok;
      compatibleUntil = Date.now() + (ok ? 15000 : 2000);
    }
    return ok;
  })();
  try { return base === checkedBase && await compatibilityCheck; }
  finally { if (base === checkedBase) compatibilityCheck = null; }
}

export interface RemoteBank {
  id: string;
  name: string;
  /** `pack` 是仓库里那几份，`generated` 是从文档生成出来的。 */
  kind: 'pack' | 'generated';
  bytes: number;
}

async function get(path: string, ms: number, allowMissing = false): Promise<Response | null> {
  if (!await serviceCompatible()) return null;
  try {
    const r = await fetch(serviceBase() + path, { signal: AbortSignal.timeout(ms) });
    return r.ok || (allowMissing && r.status === 404) ? r : null;
  } catch {
    // 没服务、端口不对、超时、被浏览器拦了：都当"没有服务"，回落到内置题库
    return null;
  }
}

async function post(path: string, body: unknown, ms: number): Promise<Response | null> {
  if (!await serviceCompatible()) return null;
  try {
    const r = await fetch(serviceBase() + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ms),
    });
    return r.ok ? r : null;
  } catch {
    return null;
  }
}

export async function remoteBanks(ms = 2000): Promise<RemoteBank[] | null> {
  const r = await get('/api/banks', ms);
  if (!r) return null;
  try {
    const list = (await r.json()) as unknown;
    if (!Array.isArray(list)) return null;
    return list.filter((b): b is RemoteBank =>
      !!b && typeof b.id === 'string' && typeof b.name === 'string');
  } catch {
    return null;
  }
}

/** null = definitively absent; undefined = temporarily unreadable. */
export async function remoteBankData(id: string, ms = 15000): Promise<{
  text: string;
  agentQuestions?: QuestionBank['agentQuestions'];
} | null | undefined> {
  const r = await get('/api/banks/' + encodeURIComponent(id) + '?study=true', ms, true);
  if (r?.status === 404) return null;
  try {
    if (!r) return undefined;
    if (r.headers.get('content-type')?.includes('application/json')) {
      const data = await r.json();
      return typeof data?.text === 'string' ? data : undefined;
    }
    return { text: await r.text() };
  }
  catch { return undefined; }
}

function questionSourcePath(bankId: string, topic: string, qid: string) {
  const [bank, group, question] = [bankId, topic, qid].map(encodeURIComponent);
  return `/api/banks/${bank}/topics/${group}/questions/${question}/source`;
}

/** null = no recorded evidence; undefined = request failed and can be retried. */
export async function remoteQuestionSource(bankId: string, topic: string, qid: string): Promise<QuestionSource | null | undefined> {
  const r = await get(questionSourcePath(bankId, topic, qid), 8000);
  if (!r) return undefined;
  try {
    const data = await r.json() as { source?: QuestionSource | null };
    return data.source === null || (data.source && Array.isArray(data.source.sections)) ? data.source : undefined;
  } catch {
    return undefined;
  }
}

export async function remoteSourceSection(bankId: string, topic: string, qid: string, sectionId: string): Promise<QuestionSourceSection | null | undefined> {
  const r = await get(questionSourcePath(bankId, topic, qid) + '?section=' + encodeURIComponent(sectionId), 8000);
  if (!r) return undefined;
  try {
    const { section } = await r.json() as { section?: QuestionSourceSection | null };
    if (section === null) return null;
    return section?.id === sectionId && typeof section.text === 'string' && Array.isArray(section.pages) ? section : undefined;
  } catch {
    return undefined;
  }
}

/** 把尚未确认的答题事件交给服务；服务确认前保留本地记录。 */
export async function sendAnswers(payload: unknown): Promise<boolean> {
  return !!(await post('/api/answers', payload, 4000));
}

export interface RemoteAnswerRecord {
  id: string;
  clientId?: string;
  bankId: string;
  runId?: string;
  topic: string;
  qid: string;
  type: 'answer' | 'reset';
  right?: boolean;
  choice?: number;
  optionOrder?: number[];
  archived: boolean;
  at: string;
}

export interface RemoteAnswerRun { bankId: string; runId: string; latest: number; at: string; total: number; correct: number }

export interface ProgressEvent {
  id: string;
  bankId: string;
  topic: string;
  qid: string;
  type: 'answer' | 'reset';
  right: boolean | number | null;
  choice: number | null;
  review?: boolean | number;
  answeredAt?: number | null;
  cycleAt?: number | null;
}

/** One-time migration from the ordered, bank-scoped local ledger. */
export async function remoteProgressEvents(): Promise<ProgressEvent[] | null> {
  const r = await get('/api/answers/progress-events', 4000);
  try {
    const rows = await r?.json() as unknown;
    return Array.isArray(rows) ? rows as ProgressEvent[] : null;
  } catch { return null; }
}

export async function remoteAnswerRuns(archived: boolean): Promise<RemoteAnswerRun[] | null> {
  const r = await get(`/api/answers/runs?archived=${archived}`, 5000);
  if (!r) return null;
  try {
    const rows = await r.json() as unknown;
    return Array.isArray(rows) ? rows as RemoteAnswerRun[] : null;
  } catch {
    return null;
  }
}

export async function remoteAnswerRun(bankId: string, runId: string): Promise<RemoteAnswerRecord[] | null> {
  const path = `/api/answers/runs/${encodeURIComponent(bankId)}/${encodeURIComponent(runId)}`;
  const limit = 100;
  const rows: RemoteAnswerRecord[] = [];
  let before = '';
  try {
    for (;;) {
      const r = await get(`${path}?limit=${limit}${before ? `&before=${before}` : ''}`, 5000);
      if (!r) return null;
      const page = await r.json() as RemoteAnswerRecord[];
      if (!Array.isArray(page)) return null;
      rows.push(...page);
      if (page.length < limit) return rows;
      // 详情接口按序号倒序分页，id 是原始序号的字符串，不能转成浮点数。
      const cursor = page.at(-1)?.id;
      if (!cursor || !/^\d+$/.test(cursor) || cursor === before) return null;
      before = cursor;
    }
  } catch { return null; }
}

export async function deleteRemoteBank(id: string): Promise<boolean> {
  const result = await postJson<{ ok: boolean }>('/api/banks/delete', { id }, 5000,
    '题库没有删除，请检查本机服务。');
  return result.ok;
}

export interface ServiceInfo {
  ok: boolean;
  version: string;
  banks: number;
  generated: number;
  /** 服务有没有配置模型 key。**key 本身永远不下发到浏览器**。 */
  canGenerate: boolean;
  model: string;
  /** 模型接口地址。不是秘密，设置页要拿它当默认值填进输入框。 */
  baseUrl: string;
}

export async function serviceInfo(ms = 1200): Promise<ServiceInfo | null> {
  const r = await get('/api/health', ms);
  if (!r) return null;
  try {
    return (await r.json()) as ServiceInfo;
  } catch {
    return null;
  }
}

export interface PdfExtraction {
  pageCount: number;
  imagePages: number[];
  unreadablePages: number[];
  blankPages: number[];
}

export interface DocUpload {
  ok: boolean;
  docId?: string;
  name?: string;
  chars?: number;
  kind?: string;
  pdfExtraction?: PdfExtraction;
  error?: string;
}

export interface RemoteDocument {
  docId: string;
  name: string;
  kind: 'pdf' | 'md';
  chars: number;
  createdAt: string;
  planId: string;
  importedPlanId?: string;
  pdfExtraction?: PdfExtraction;
  pdfDirectory?: boolean;
}

export async function remoteDocuments(): Promise<RemoteDocument[]> {
  const r = await get('/api/docs', 3000);
  if (!r) return [];
  try {
    const rows = await r.json() as unknown;
    return Array.isArray(rows) ? rows as RemoteDocument[] : [];
  } catch { return []; }
}

export type DocumentSnapshot = RemoteDocument & { plan?: PlanRemote | null; job?: JobState | null };

/** null 表示文档已不存在，undefined 表示本次未读到。 */
export async function remoteDocument(id: string): Promise<DocumentSnapshot | null | undefined> {
  const r = await get('/api/docs/' + encodeURIComponent(id), 5000, true);
  if (r?.status === 404) return null;
  try {
    const snapshot = await r?.json() as DocumentSnapshot | undefined;
    return snapshot?.docId === id ? snapshot : undefined;
  } catch { return undefined; }
}


async function mutateDocument(id: string, method: 'POST' | 'DELETE'): Promise<SubmitResult> {
  if (!await serviceCompatible()) return { ok: false, error: '本机服务没有响应' };
  try {
    const r = await fetch(serviceBase() + '/api/docs/' + encodeURIComponent(id) + (method === 'POST' ? '/reset' : ''), {
      method, signal: AbortSignal.timeout(45_000),
    });
    const data = await r.json().catch(() => null) as { detail?: string } | null;
    return r.ok ? { ok: true } : { ok: false, error: data?.detail ?? `请求失败（${r.status}）` };
  } catch {
    return { ok: false, error: '本机服务没有响应' };
  }
}

/** 清除文档派生的主题划分和生成题目，但保留已上传的原文件。 */
export function resetRemoteDocument(id: string): Promise<SubmitResult> {
  return mutateDocument(id, 'POST');
}

/** 删除已上传文档及其派生题库、划分、记忆和章节文件。 */
export function deleteRemoteDocument(id: string): Promise<SubmitResult> {
  return mutateDocument(id, 'DELETE');
}

interface PdfDirectory {
  pageCount: number;
  missingPages: Array<{ id: string; title: string; printed: number | string | null; canMap: boolean; reason?: string }>;
  previewId: string;
  topics: PlanTopicView[];
  maxLevel: number;
  levelOptions: Record<string, PlanTopicView[]>;
  structure: PdfNode[];
  offsetGroups: Record<string, string[]>;
  source: 'bookmark' | 'printed';
  pageNumbering: 'pdf' | 'printed';

}

/** 临时读取目录，不创建文档、转换正文或提交划分任务。 */
export async function previewPdf(file: File): Promise<PdfDirectory | { error: string }> {
  try {
    const r = await fetch(serviceBase() + '/api/docs/parse-toc', {
      method: 'POST', headers: { 'x-doc-name': encodeURIComponent(file.name) },
      body: file, signal: AbortSignal.timeout(60_000),
    });
    const data = await r.json();
    return r.ok ? data : { error: data.detail ?? '无法读取 PDF 目录。' };
  } catch {
    return { error: '无法连接本机服务或目录读取超时。' };
  }
}

export async function previewPdfEdits(previewId: string, edits: PdfEdits):
  Promise<Pick<PdfDirectory, 'levelOptions' | 'missingPages'> | { error: string }> {
  try {
    const response = await fetch(serviceBase() + '/api/docs/adjust-pdf', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId, ...edits }),
    });
    const result = await response.json();
    return response.ok ? result : { error: result.detail ?? '无法调整页码。' };
  } catch {
    return { error: '无法连接本机服务。' };
  }
}

export async function confirmPdf(previewId: string, pages: Record<string, number>, level: number,
  selectedIds: string[], edits: PdfEdits, pageAnchor?: { printed: number; pdf: number }): Promise<DocUpload> {
  try {
    const response = await fetch(serviceBase() + '/api/docs/confirm-pdf', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId, pages, pageAnchor, level, selectedIds, ...edits }),
    });
    const result = await response.json();
    return response.ok ? result : { ok: false, error: result.detail ?? '保存目录失败。' };
  } catch {
    return { ok: false, error: '无法连接本机服务。' };
  }
}

/** 上传 Markdown，或显式走 PDF 全文转换，不走目录导入。 */
export async function uploadDoc(name: string, body: ArrayBuffer, pdfText = false): Promise<DocUpload> {
  try {
    const r = await fetch(serviceBase() + '/api/docs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'x-doc-name': encodeURIComponent(name),
        ...(pdfText ? { 'x-pdf-import': 'text' } : {}) },
      body,
      // 大 PDF 抽文字要时间，给足 120 秒
      signal: AbortSignal.timeout(120_000),
    });
    const data = await r.json() as DocUpload & { detail?: string };
    return r.ok ? data : { ok: false, error: data.detail ?? '上传失败。' };
  } catch {
    return { ok: false, error: '连不上本机服务 —— 先跑 npm run serve。' };
  }
}

interface SubmitResult {
  ok: boolean;
  error?: string;
}

/**
 * POST 一份 JSON，**把 4xx 的 error 也带回来**。
 *
 * `post()` 把非 2xx 一律当"没有服务"，可生成和划分这两条路上的 400
 * （没配模型、没有这份文档）恰恰是最需要说给玩家听的那种回答 ——
 * 用「服务没有回答」盖掉它，玩家会去查服务是不是没起。
 */
async function postJson<T>(path: string, body: unknown, ms: number, down: string): Promise<T> {
  if (!await serviceCompatible()) return { ok: false, error: down } as T;
  try {
    const r = await fetch(serviceBase() + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ms),
    });
    const data = (await r.json().catch(() => null)) as (T & { detail?: string }) | null;
    if (!r.ok) return { ok: false, error: typeof data?.detail === 'string' ? data.detail : `请求失败（${r.status}）` } as T;
    if (data) return data;
    return { ok: false, error: `服务回了 ${r.status}，没有说明。` } as T;
  } catch {
    return { ok: false, error: down } as T;
  }
}

export interface QuestionDraft {
  stem: string;
  options: string[];
  answer: number;
  explain: string;
  noShuffle: boolean;
}

export interface ReviewCandidate {
  id: string;
  verdict: 'pass' | 'reject' | 'pending';
  issue?: string;
  question: QuestionDraft;
  sources: QuestionSource['sections'];
}

export function updateBankQuestion(bank: string, topic: string, qid: string, change: { draft: QuestionDraft } | { disabled: boolean }) {
  const path = questionSourcePath(bank, topic, qid).replace(/\/source$/, '');
  return postJson<SubmitResult & { qid?: string }>(path, change, 18_000, '暂时无法保存，请稍后再试。');
}

export async function remoteReviewCandidates(job: string): Promise<ReviewCandidate[] | null> {
  const response = await get(`/api/jobs/${encodeURIComponent(job)}/candidates`, 8000);
  if (!response?.ok) return null;
  return (await response.json().catch(() => null))?.candidates ?? null;
}

export async function remoteCandidateSource(job: string, candidate: string, section: string): Promise<QuestionSourceSection | null> {
  const path = [job, candidate, section].map(encodeURIComponent);
  const response = await get(`/api/jobs/${path[0]}/candidates/${path[1]}/source/${path[2]}`, 8000);
  return response?.ok ? (await response.json().catch(() => null))?.section ?? null : null;
}

export function submitCandidateReview(job: string, candidate: string, draft?: QuestionDraft) {
  return postJson<SubmitResult & { job?: JobState }>(
    `/api/jobs/${encodeURIComponent(job)}/candidates/${encodeURIComponent(candidate)}/review`, { draft }, 8000,
    '暂时无法提交重审，请稍后再试。');
}

export async function importDocumentTopics(docId: string, plan: string): Promise<SubmitResult> {
  return postJson<SubmitResult>(`/api/docs/${encodeURIComponent(docId)}/topics`, { plan }, 5000, '本机服务没有响应');
}

export async function startGenerate(docId: string, plan: string, topics: string[]) {
  return postJson<SubmitResult & { jobs?: JobState[] }>('/api/generate', { docId, plan, topics }, 15_000,
    '本机服务没有响应');
}

/** A retry is a new task; submitting the same failed task again returns its direct successor. */
export function retryGeneration(id: string) {
  return postJson<SubmitResult & { job?: JobState }>(`/api/jobs/${encodeURIComponent(id)}/retry`, {}, 8000,
    '本机服务没有响应，请稍后再试。');
}

export interface PlanRemote {
  tier: 'toc' | 'agentic' | 'fixed';
  agenticWindow?: number;
  agenticOverlapChars?: number;
  chars: number;
  topics: PlanTopicView[];
  notes: string[];
}

export interface PlanStart {
  ok: boolean;
  job?: string;
  error?: string;
}

/**
 * 起一次划分。`mode=auto` 有目录就按目录切，没有就按固定大小装箱；
 * `agentic` 要玩家先授权（它会调模型），`fixed` 是永远可用的兜底。
 */
export async function startPlan(
  docId: string, mode: 'auto' | 'toc' | 'fixed' | 'agentic',
  agenticWindow = AGENTIC_WINDOW, agenticOverlapChars = AGENTIC_OVERLAP_CHARS,
): Promise<PlanStart> {
  return postJson<PlanStart>('/api/plan', { docId, mode, agenticWindow, agenticOverlapChars }, 15_000,
    '服务没有回答 —— 先跑 npm run serve。');
}

export type JobActivityEvent =
  | { kind: 'index' | 'draft'; active: boolean }
  | { kind: 'source'; title: string; active: false }
  | { kind: 'review'; total: number; active: boolean }
  | { kind: 'reviewed'; passed: number; rejected: number; pending: number; active: false };

export type JobActivity = JobActivityEvent & { ms: number };

export interface JobFailure {
  stage: 'plan' | 'prepare' | 'generate' | 'review' | 'commit';
  code: string;
}

export interface JobState {
  id: string;
  state: 'queued' | 'running' | 'done' | 'fail';
  taskType: 'plan' | 'generate' | 'review';
  title: string;
  bankId?: string | null;
  planId?: string | null;
  topic?: number | null;
  topicId?: string | null;
  name?: string | null;
  ms: number;
  tail: string;
  traceId?: string;
  retryOfJobId?: string;
  trigger?: 'study-refill';
  failure?: JobFailure;
  progress?: { phase: string; completed: number; total: number; label?: string; written?: number };
  activity?: JobActivity[];
}

export function jobTraceUrl(traceId: string): string {
  return serviceBase() + '/api/traces/' + encodeURIComponent(traceId);
}

export async function serviceJobs(ms = 3000): Promise<JobState[] | null> {
  const r = await get('/api/jobs', ms);
  if (!r) return null;
  try {
    const rows = (await r.json()) as unknown;
    return Array.isArray(rows) ? rows as JobState[] : null;
  } catch {
    return null;
  }
}

/**
 * 把模型配置交给服务（存在服务那侧，浏览器只过一手）。
 *
 * `key` 传空串表示**不改**：设置页的密钥框平时是空的 —— 服务从不下发 key，
 * 前端也就没有"把原来的 key 再提交一遍"的可能。
 */
export type ModelConfig = { baseUrl: string; key: string; model: string };
export function configureModel(action: 'models' | 'test' | 'save', cfg: ModelConfig) {
  const path = action === 'save' ? '/api/config' : `/api/config/${action}`;
  return postJson<SubmitResult & { models?: string[]; elapsedMs?: number }>(path, cfg, 16_000,
    '本机服务没有响应，请确认已启动或稍后重试。');
}
