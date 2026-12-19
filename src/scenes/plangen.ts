import { G, panelOf } from '../core/infra';
import type { PdfPageAnchor, PlanView } from '../core/model';
import {
  AGENTIC_OVERLAP_CHARS, AGENTIC_WINDOW, pdfLevel, pdfSelection, resizeAgenticWindow, validAgenticOverlap,
} from '../core/model/plan';
import { refreshBank, startPlan, previewPdf, type DocumentSnapshot, type PdfExtraction } from '../core/library';
import {
  approveDocumentTopics, changeDocument, documentPlan, observeDocumentPlan, readDocument, saveDocument, type DocumentSource,
} from '../core/library/documents';
import { requestPageLocations } from './pdfpages';
import { submitSelectedTopics } from '../core/library/generation';
import { jobFailureReason } from './job-labels';

let stopFollowingPlan: (() => void) | undefined;

const isCurrent = (v: PlanView) => panelOf('plan')?.data === v;

const fresh = (docId: string, name: string): PlanView => ({
  docId, name, tier: '', chars: 0, topics: [], notes: [],
  agenticWindow: AGENTIC_WINDOW, agenticOverlapChars: AGENTIC_OVERLAP_CHARS,
  canAgentic: false, imported: false, selected: new Set(), busy: '', msg: '', ok: true, planId: '',
});

function stopPlan() {
  stopFollowingPlan?.();
  stopFollowingPlan = undefined;
}

function show(v: PlanView) {
  stopPlan();
  G.panel = { k: 'plan', data: v, returnPage: panelOf('pack')?.page };
}

function status(v: PlanView, state: PlanView['busy'] | 'error', msg = '') {
  v.busy = state === 'error' ? '' : state;
  v.ok = state !== 'error';
  v.msg = msg;
}

function pdfWarning(report?: PdfExtraction): string {
  if (!report) return '';
  const pages = [...report.imagePages, ...report.unreadablePages].sort((a, b) => a - b);
  if (!pages.length) return '';
  const sample = pages.slice(0, 10).join('、');
  const more = pages.length > 10 ? `等 ${pages.length} 页` : '';
  return `PDF 第 ${sample} 页${more}未提取到正文；出题仅使用已提取的正文。`;
}

/** 回到原题库预览；任务可能已经追加题目，不继续用打开工作台前的原文。 */
export function closePlan() {
  const p = panelOf('plan');
  if (!p) return;
  stopPlan();
  const page = p.returnPage;
  G.panel = { k: 'pack', msg: '', ok: true, page };
  if (page && p.data.docId === page.bankId) void refreshBank(page.bankId);
}

/** 已上传文档从档案恢复；读档不触发划分或模型调用。 */
export async function openSavedDocument(docId: string) {
  const v = fresh(docId, '');
  show(v);
  await loadDocument(v);
}

async function loadDocument(v: PlanView, reason: 'open' | 'upload' | 'reset' = 'open') {
  status(v, 'plan', '读取文档…');
  const { saved, canAgentic, unplannedText } = await readDocument(v.docId);
  if (!isCurrent(v)) return;
  if (!saved) return status(v, 'error', saved === null ? '文档已删除' : '文档暂时无法读取，请重试');
  applyDocument(v, saved);
  v.canAgentic = canAgentic;
  if (saved.job) return followPlan(v, saved.job.id, saved.job.title);
  if (reason === 'upload' && unplannedText) return runPlan(v, 'auto');
  if (reason === 'reset') v.msg = saved.pdfDirectory ? '已重置题库，PDF 目录保留' : '已重置，可重新划分原文档';
}

/** 只有玩家主动选择模型分章时才提交输入框里的重叠量。 */
export async function replan(mode: 'auto' | 'agentic') {
  const v = panelOf('plan')?.data;
  if (!v || v.busy || v.imported) return;
  if (mode === 'agentic' && v.agenticOverlapInput) {
    const chars = Number(v.agenticOverlapInput);
    if (!validAgenticOverlap(chars, v.agenticWindow)) {
      return status(v, 'error', `重叠字符数请输入 0–${v.agenticWindow.toLocaleString()} 之间的整数`);
    }
    v.agenticOverlapChars = chars;
  }
  v.agenticOverlapInput = undefined;
  await runPlan(v, mode);
}

export function adjustAgenticWindow(delta: number) {
  const v = panelOf('plan')?.data;
  if (!v || v.busy || v.imported) return;
  Object.assign(v, resizeAgenticWindow(v.agenticWindow + delta, v.agenticOverlapChars));
}

export async function approvePlan(v: PlanView) {
  if (v.busy || v.imported || !v.planId || !v.topics.length) return;
  status(v, 'submit', '正在保存主题…');
  const result = await approveDocumentTopics(v.docId, v.planId);
  if (!isCurrent(v)) return;
  if (!result.ok) return status(v, 'error', result.error ?? '主题导入失败');
  v.imported = true;
  status(v, '');
}

export function requestDocumentAction(action: 'reset' | 'delete') {
  const v = panelOf('plan')?.data;
  if (!v?.docId || v.busy) return;
  status(v, '');
  v.confirmAction = action;
}

export function cancelDocumentAction() {
  const v = panelOf('plan')?.data;
  if (!v?.confirmAction || v.busy) return;
  v.confirmAction = undefined;
  status(v, '');
}

export async function confirmDocumentAction() {
  const panel = panelOf('plan');
  if (!panel) return;
  const v = panel.data;
  const action = v.confirmAction;
  if (!action || v.busy) return;
  status(v, action, action === 'reset' ? '正在重置文档题库…' : '正在删除文档…');
  const result = await changeDocument(v.docId, action);
  if (!isCurrent(v)) return;
  if (!result.ok) return status(v, 'error', result.error ?? '操作失败');
  if (action === 'reset') {
    panel.data = fresh(v.docId, v.name);
    return loadDocument(panel.data, 'reset');
  }
  G.panel = { k: 'pack', msg: '已删除上传文档及其生成内容', ok: true };
}

export async function generateSelectedTopics(v: PlanView) {
  if (v.busy || !v.imported || !v.canAgentic || !v.selected.size) return;
  status(v, 'submit', '提交出题任务…');
  const result = await submitSelectedTopics(v);
  if (!isCurrent(v)) return;
  if (!result.ok) return status(v, 'error', result.error ?? '无法提交出题任务');
  if (!result.jobs?.length) return status(v, '', '请先作答上一批新题中的至少一道');
  v.selected.clear();
  status(v, '', `已提交 ${result.jobs.length} 个主题的出题任务`);
}

function pickDocument(): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.md,.markdown,.txt,.pdf';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** PDF 先预览目录，确认后复用服务端的同一份目录和原文件。 */
export async function startDocFlow() {
  const parent = G.panel;
  const f = await pickDocument();
  if (!f || G.panel !== parent) return;

  const v = fresh('', f.name);
  status(v, 'plan', `上传「${f.name}」…`);
  show(v);

  if (/\.pdf$/i.test(f.name)) {
    v.msg = '读取 PDF 目录…';
    const toc = await previewPdf(f);
    if (!isCurrent(v)) return;
    if ('error' in toc) return status(v, 'error', toc.error);
    if (!toc.previewId || !toc.levelOptions?.[1]?.length) {
      return status(v, 'error', 'PDF 目录不完整，未导入该文件。');
    }
    const source = toc.source === 'bookmark' ? 'PDF 书签' : '印刷目录';
    v.pdfPreview = { ...toc, edits: { offsets: {}, overrides: {} }, pages: {}, level: 1,
      label: `${source} · 原始结构 ${toc.structure.length} 个一级节点` };
    Object.assign(v, pdfLevel(toc, 1));
    pdfHint(v, toc.missingPages.length, '确认后保存原 PDF 和目录；选章出题时才提取正文。');
    return;
  }
  await importDocument(v, { file: f });
}

function pdfHint(v: PlanView, missing: number, message: string) {
  status(v, '', missing ? `${missing} 个条目待定位，只需补齐所选单元及其边界。` : message);
}

export function cyclePdfLevel(v: PlanView) {
  const preview = v.pdfPreview;
  if (!preview || v.busy || preview.maxLevel < 2) return;
  preview.level = preview.level >= preview.maxLevel ? 1 : preview.level + 1;
  Object.assign(v, pdfLevel(preview, preview.level));
  preview.label = `PDF 目录 · 第 ${preview.level} 级划分 · ${v.topics.length} 个候选单元`;
  pdfHint(v, preview.missingPages.length, '勾选要学习的单元；保存时仍保留完整的原始目录。');
}

export async function continuePdfImport(v: PlanView) {
  if (!v.pdfPreview || v.busy || !v.selected.size) return;
  const preview = v.pdfPreview;
  const selection = pdfSelection(v.topics, v.selected, preview);
  const save = (pageAnchor?: PdfPageAnchor) => importDocument(v, { preview, selection, pageAnchor });
  if (!selection.missing.length) return save();
  requestPageLocations(preview, selection.missing, save);
}

async function importDocument(v: PlanView, source: DocumentSource) {
  if (!isCurrent(v)) return;
  if ('preview' in source) {
    if (v.busy || v.pdfPreview !== source.preview) return;
    status(v, 'plan', '正在保存原文件和目录…');
  }
  const saved = await saveDocument(source);
  if (!isCurrent(v)) return;
  if (!saved.ok || !saved.docId) {
    const error = saved.error ?? ('file' in source ? '上传失败。' : '保存失败');
    status(v, 'error', error);
    return error;
  }
  v.docId = saved.docId;
  v.pdfPreview = undefined;
  await loadDocument(v, 'file' in source ? 'upload' : 'open');
}

async function runPlan(v: PlanView, mode: 'auto' | 'agentic') {
  const label = mode === 'agentic' ? '模型分章' : '解析文档主题';
  status(v, 'plan', `${label}…`);
  const started = await startPlan(v.docId, mode, v.agenticWindow, v.agenticOverlapChars);
  if (!isCurrent(v)) return;
  if (!started.ok || !started.job) {
    return status(v, 'error', started.error ?? '无法启动划分任务。');
  }

  followPlan(v, started.job, label, mode === 'auto');
}

function followPlan(v: PlanView, id: string, label: string, automatic = false) {
  stopPlan();
  status(v, 'plan', `${label}…`);
  const stop = observeDocumentPlan(v.docId, id, event => {
    // 读取结果期间面板可能已经关闭，旧回包不能清掉新任务的订阅。
    if (stopFollowingPlan !== stop) return;
    if (!isCurrent(v)) return stopPlan();
    if (event.kind === 'failed' || event.kind === 'complete') stopFollowingPlan = undefined;
    switch (event.kind) {
      case 'failed': return status(v, 'error', event.job ? jobFailureReason(event.job) : '任务已移除，请查看文档状态');
      case 'progress':
        v.msg = `${event.job.progress?.label ?? label}… ${Math.round(event.job.ms / 1000)} 秒`;
        return;
      case 'reading': v.msg = '分章已完成，正在读取结果…'; return;
      case 'complete': {
        const { saved, planId } = event;
        if (!saved) return status(v, 'error', '文档已删除');
        if (saved.job) return followPlan(v, saved.job.id, saved.job.title);
        applyDocument(v, saved);
        if (automatic && v.tier === 'fixed' && (!planId || planId === saved.planId)) {
          v.msg = '未识别到目录主题，已按段落划分';
        }
      }
    }
  });
  stopFollowingPlan = stop;
}

function applyDocument(v: PlanView, saved: DocumentSnapshot) {
  Object.assign(v, documentPlan(saved, v));
  v.pdfWarning = pdfWarning(saved.pdfExtraction);
  v.selected.clear();
  status(v, '', saved.plan ? '' : '尚未划分主题');
}
