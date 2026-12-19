/**
 * 本机题库服务的客户端：查询题库和原文、同步作答、生成新题。
 * 本局抽题由游戏独立完成，不依赖服务。
 *
 * 服务不在是**正常状态**，不是错误：`dist/index.html` 双击打开、没起服务，
 * 玩家仍可用随程序的英语题库。所以这里的每个函数失败都返回空值，不抛。
 */
import { AGENTIC_OVERLAP_CHARS, AGENTIC_WINDOW } from '../model/plan';
import type { PdfDirectory, PdfEdits, PdfPageAnchor, PlanTopicView, QuestionBank, QuestionSource, QuestionSourceSection } from '../model/types';

/**
 * 服务地址由 `main.ts` 按页面来源设置：
 *
 *   · `file:` 禁用本地服务（离线构建或双击 HTML），只用英语内置题库；
 *   · 开发服务器（默认 5178）和 `npm start`（默认 7777）都走同源 `/api`。
 *
 * 这样浏览器里始终只有一个来源，既没有跨域，也不用记两个地址。
 * core 不碰 DOM，所以这件事由组合根算好再交进来。
 */
const DEFAULT_SERVICE = 'http://127.0.0.1:7777';
const SERVICE_UNAVAILABLE = '无法连接本机服务，请重新启动 CogniRogue（源码版运行 npm start）。';
let base = DEFAULT_SERVICE;
let compatibleUntil = 0;
let compatibleValue = false;
let healthCheck: Promise<ServiceInfo | null> | null = null;

export const serviceBase = (): string => base;

/** 空串使用当前页面的源；`file:` 禁用服务请求。 */
export function setServiceBase(url: string) {
  const next = url.replace(/\/+$/, '');
  if (base !== next) {
    base = next;
    compatibleUntil = 0;
    healthCheck = null;
  }
}

/** 普通请求只需要兼容性；设置页等显式刷新仍然要拿最新模型状态。 */
async function serviceCompatible(): Promise<boolean> {
  if (!healthCheck && Date.now() < compatibleUntil) return compatibleValue;
  return !!await serviceInfo(1500);
}

interface RemoteBank {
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

// 传输或解码失败不是空列表。只有详情接口显式处理 404，不能把中断的请求当作删除。
async function readJson<T>(response: Response | null): Promise<T | undefined> {
  try { return await response?.json() ?? undefined; }
  catch { return undefined; }
}

async function getJson<T>(path: string, ms: number) {
  return readJson<T>(await get(path, ms));
}

async function getRows<T>(path: string, ms: number): Promise<T[] | null> {
  const rows = await getJson<unknown>(path, ms);
  return Array.isArray(rows) ? rows : null;
}

// 只负责 JSON 请求的编码；答题同步看状态码，文档和生成接口还需要错误正文。
function postJsonRequest(path: string, body: unknown, ms?: number): Promise<Response> {
  return fetch(serviceBase() + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: ms === undefined ? undefined : AbortSignal.timeout(ms),
  });
}

export async function remoteBanks(ms = 2000): Promise<RemoteBank[] | null> {
  const rows = await getRows<RemoteBank>('/api/banks', ms);
  return rows?.every(b => typeof b?.id === 'string' && typeof b.name === 'string') ? rows : null;
}

type RemoteBankData = { text: string; agentQuestions?: QuestionBank['agentQuestions'] };

/** null = definitively absent; undefined = temporarily unreadable. */
export async function remoteBankData(id: string, ms = 15000): Promise<RemoteBankData | null | undefined> {
  const r = await get('/api/banks/' + encodeURIComponent(id) + '?study=true', ms, true);
  if (r?.status === 404) return null;
  if (!r) return undefined;
  if (r.headers.get('content-type')?.includes('application/json')) {
    const data = await readJson<RemoteBankData>(r);
    return typeof data?.text === 'string' ? data : undefined;
  }
  try { return { text: await r.text() }; }
  catch { return undefined; }
}

function questionSourcePath(bankId: string, topic: string, qid: string) {
  const [bank, group, question] = [bankId, topic, qid].map(encodeURIComponent);
  return `/api/banks/${bank}/topics/${group}/questions/${question}/source`;
}

/** null = no recorded evidence; undefined = request failed and can be retried. */
export async function remoteQuestionSource(bankId: string, topic: string, qid: string): Promise<QuestionSource | null | undefined> {
  const data = await getJson<{ source?: QuestionSource | null }>(questionSourcePath(bankId, topic, qid), 8000);
  const source = data?.source;
  return source === null || Array.isArray(source?.sections) ? source : undefined;
}

export async function remoteSourceSection(bankId: string, topic: string, qid: string, sectionId: string): Promise<QuestionSourceSection | null | undefined> {
  const path = questionSourcePath(bankId, topic, qid) + '?section=' + encodeURIComponent(sectionId);
  const section = (await getJson<{ section?: QuestionSourceSection | null }>(path, 8000))?.section;
  if (section === null) return null;
  return section?.id === sectionId && typeof section.text === 'string' && Array.isArray(section.pages) ? section : undefined;
}

/** 把尚未确认的答题事件交给服务；服务确认前保留本地记录。 */
export async function sendAnswers(payload: unknown): Promise<boolean> {
  if (!await serviceCompatible()) return false;
  try {
    return (await postJsonRequest('/api/answers', payload, 4000)).ok;
  } catch {
    return false;
  }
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

export interface RemoteAnswerRun { bankId: string; runId: string; latest: number; at: string; total: number; correct: number; syncedIds?: string[] }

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
export const remoteProgressEvents = () => getRows<ProgressEvent>('/api/answers/progress-events', 4000);
export async function remoteAnswerRuns(pending: readonly { bankId: string; id: string }[] = []) {
  const path = '/api/answers/runs';
  if (!pending.length) return getRows<RemoteAnswerRun>(path, 5000);
  const rows = await postJson<RemoteAnswerRun[]>(path, pending.map(row => [row.bankId, row.id]), 5000, SERVICE_UNAVAILABLE);
  return Array.isArray(rows) ? rows : null;
}

export async function remoteAnswerRun(bankId: string, runId: string): Promise<RemoteAnswerRecord[] | null> {
  const path = `/api/answers/runs/${encodeURIComponent(bankId)}/${encodeURIComponent(runId)}`;
  const limit = 100;
  const rows: RemoteAnswerRecord[] = [];
  let before = '';
  for (;;) {
    const page = await getRows<RemoteAnswerRecord>(`${path}?limit=${limit}${before ? `&before=${before}` : ''}`, 5000);
    if (!page) return null;
    rows.push(...page);
    if (page.length < limit) return rows;
    // 详情接口按序号倒序分页，id 是原始序号的字符串，不能转成浮点数。
    const cursor = page.at(-1)?.id;
    if (!cursor || !/^\d+$/.test(cursor) || cursor === before) return null;
    before = cursor;
  }
}

export async function deleteRemoteBank(id: string): Promise<boolean> {
  const result = await postJson<{ ok: boolean }>('/api/banks/delete', { id }, 5000,
    '题库没有删除，请检查本机服务。');
  return result.ok;
}

export interface ServiceInfo {
  ok: boolean;
  apiVersion: number;
  version: string;
  banks: number;
  generated: number;
  /** 服务有没有配置模型 key。**key 本身永远不下发到浏览器**。 */
  canGenerate: boolean;
  model: string;
  /** 模型接口地址。不是秘密，设置页要拿它当默认值填进输入框。 */
  baseUrl: string;
}

async function readHealth(ms: number): Promise<ServiceInfo | null> {
  try {
    const response = await fetch(serviceBase() + '/api/health', { signal: AbortSignal.timeout(ms) });
    if (!response.ok) return null;
    const info = await readJson<ServiceInfo>(response);
    return info?.apiVersion === 1 ? info : null;
  } catch { return null; }
}

export async function serviceInfo(ms = 1200): Promise<ServiceInfo | null> {
  if (base === 'file:' || (!compatibleValue && Date.now() < compatibleUntil)) return null;
  if (healthCheck) return healthCheck;
  const check = readHealth(ms).then(info => {
    if (healthCheck !== check) return null; // 请求期间已切换服务地址。
    healthCheck = null;
    compatibleValue = !!info;
    compatibleUntil = Date.now() + (info ? 15000 : 2000);
    return info;
  });
  healthCheck = check;
  return check;
}

export interface PdfExtraction {
  pageCount: number;
  imagePages: number[];
  unreadablePages: number[];
  blankPages: number[];
}

interface DocUpload {
  ok: boolean;
  docId?: string;
  name?: string;
  chars?: number;
  kind?: string;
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

export function hasImportedPlan(doc: RemoteDocument): boolean {
  return !!doc.planId && doc.importedPlanId === doc.planId;
}

export async function remoteDocuments(): Promise<RemoteDocument[] | null> {
  const rows = await getRows<RemoteDocument>('/api/docs', 3000);
  return rows?.every(doc => typeof doc?.docId === 'string') ? rows : null;
}

export type DocumentSnapshot = RemoteDocument & { plan?: PlanRemote | null; job?: JobState | null };

/** null 表示文档已不存在，undefined 表示本次未读到。 */
export async function remoteDocument(id: string): Promise<DocumentSnapshot | null | undefined> {
  const r = await get('/api/docs/' + encodeURIComponent(id), 5000, true);
  if (r?.status === 404) return null;
  const snapshot = await readJson<DocumentSnapshot>(r);
  return snapshot?.docId === id ? snapshot : undefined;
}

async function mutateDocument(id: string, method: 'POST' | 'DELETE'): Promise<SubmitResult> {
  if (!await serviceCompatible()) return { ok: false, error: '本机服务没有响应' };
  try {
    const r = await fetch(serviceBase() + '/api/docs/' + encodeURIComponent(id) + (method === 'POST' ? '/reset' : ''), {
      method, signal: AbortSignal.timeout(45_000),
    });
    const data = await readJson<{ detail?: string }>(r);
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

function postFile(path: string, name: string, body: File | ArrayBuffer, ms: number) {
  const headers: Record<string, string> = { 'x-doc-name': encodeURIComponent(name) };
  if (body instanceof ArrayBuffer) headers['Content-Type'] = 'application/octet-stream';
  return fetch(serviceBase() + path, { method: 'POST', headers, body, signal: AbortSignal.timeout(ms) });
}

/** 临时读取目录，不创建文档、转换正文或提交划分任务。 */
export function previewPdf(file: File) {
  return submit<PdfDirectory>(() => postFile('/api/docs/parse-toc', file.name, file, 60_000),
    '无法连接本机服务或目录读取超时。', '无法读取 PDF 目录。');
}

export function previewPdfEdits(previewId: string, edits: PdfEdits) {
  return submit<Pick<PdfDirectory, 'levelOptions' | 'missingPages'>>(
    () => postJsonRequest('/api/docs/adjust-pdf', { previewId, ...edits }), '无法连接本机服务。', '无法调整页码。');
}

export function confirmPdf(previewId: string, pages: Record<string, number>, level: number,
  selectedIds: string[], edits: PdfEdits, pageAnchor?: PdfPageAnchor): Promise<DocUpload> {
  const body = { previewId, pages, pageAnchor, level, selectedIds, ...edits };
  return submit<DocUpload>(() => postJsonRequest('/api/docs/confirm-pdf', body), '无法连接本机服务。', '保存目录失败。');
}

/** 上传 Markdown 或纯文本；PDF 走目录预览与确认。 */
export function uploadDoc(name: string, body: ArrayBuffer): Promise<DocUpload> {
  return submit<DocUpload>(() => postFile('/api/docs', name, body, 120_000), SERVICE_UNAVAILABLE, '上传失败。');
}

interface SubmitResult {
  ok: boolean;
  error?: string;
}

type SubmitFailure = { ok: false; error: string };

/** 文件和 JSON 提交共用响应处理。保留服务端的业务错误，不把 4xx 当成离线。 */
async function submit<T>(send: () => Promise<Response>, down: string, fallback?: string): Promise<T | SubmitFailure> {
  try {
    const r = await send();
    const data = await readJson<T & { detail?: string }>(r);
    if (r.ok && data) return data;
    if (!data && fallback) return { ok: false, error: down };
    if (r.ok) return { ok: false, error: `服务回了 ${r.status}，没有说明。` };
    const error = typeof data?.detail === 'string' ? data.detail : fallback ?? `请求失败（${r.status}）`;
    return { ok: false, error };
  } catch {
    return { ok: false, error: down };
  }
}

async function postJson<T>(path: string, body: unknown, ms: number, down: string): Promise<T | SubmitFailure> {
  if (!await serviceCompatible()) return { ok: false, error: down };
  return submit<T>(() => postJsonRequest(path, body, ms), down);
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
  const path = `/api/jobs/${encodeURIComponent(job)}/candidates`;
  const data = await getJson<{ candidates: ReviewCandidate[] }>(path, 8000);
  return Array.isArray(data?.candidates) ? data.candidates : null;
}

export async function remoteCandidateSource(job: string, candidate: string, section: string): Promise<QuestionSourceSection | null> {
  const [id, item, part] = [job, candidate, section].map(encodeURIComponent);
  const data = await getJson<{ section: QuestionSourceSection }>(`/api/jobs/${id}/candidates/${item}/source/${part}`, 8000);
  return data?.section ?? null;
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

interface PlanRemote {
  tier: 'toc' | 'agentic' | 'fixed';
  agenticWindow?: number;
  agenticOverlapChars?: number;
  chars: number;
  topics: PlanTopicView[];
  notes: string[];
}

interface PlanStart {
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
    SERVICE_UNAVAILABLE);
}

export type JobActivityEvent =
  | { kind: 'index' | 'draft'; active: boolean }
  | { kind: 'source'; title: string; active: false }
  | { kind: 'review'; total: number; active: boolean }
  | { kind: 'reviewed'; passed: number; rejected: number; pending: number; active: false };

export type JobActivity = JobActivityEvent & { ms: number };

interface JobFailure {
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
  canReview: boolean;
  canRetry: boolean;
  retryOfJobId?: string;
  trigger?: 'study-refill';
  failure?: JobFailure;
  progress?: { phase: string; completed: number; total: number; label?: string; written?: number };
  activity?: JobActivity[];
}

export function jobTraceUrl(traceId: string): string {
  return serviceBase() + '/api/traces/' + encodeURIComponent(traceId);
}

export const serviceJobs = (ms = 3000) => getRows<JobState>('/api/jobs', ms);

/**
 * 把模型配置交给服务（存在服务那侧，浏览器只过一手）。
 *
 * `key` 传空串表示**不改**：设置页的密钥框平时是空的 —— 服务从不下发 key，
 * 前端也就没有"把原来的 key 再提交一遍"的可能。
 */
type ModelConfig = { baseUrl: string; key: string; model: string };
export function configureModel(action: 'models' | 'test' | 'save', cfg: ModelConfig) {
  const path = action === 'save' ? '/api/config' : `/api/config/${action}`;
  return postJson<SubmitResult & { models?: string[]; elapsedMs?: number }>(path, cfg, 16_000,
    '本机服务没有响应，请确认已启动或稍后重试。');
}
