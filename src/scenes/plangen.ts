import { G, panelOf } from '../core/infra';
import type { PlanView } from '../core/model';
import { AGENTIC_OVERLAP_CHARS, AGENTIC_WINDOW, MAX_AGENTIC_WINDOW, MIN_AGENTIC_WINDOW } from '../core/model/plan';
import {
  importDocumentTopics, readBank, refreshDocuments, refreshRemoteBanks, serviceInfo, remoteDocument, resetRemoteDocument, deleteRemoteDocument, startGenerate, startPlan, uploadDoc,
} from '../core/library';
import type { DocumentSnapshot, PdfExtraction } from '../core/library';
import { pickFile } from './filepick';
import { jobFailureReason, observeJob, refreshJobsSoon, registerJobs } from './jobstate';

let stopFollowingPlan: (() => void) | undefined;

const fresh = (docId: string, name: string): PlanView => ({
  docId, name, tier: '', chars: 0, topics: [], notes: [],
  agenticWindow: AGENTIC_WINDOW, agenticOverlapChars: AGENTIC_OVERLAP_CHARS,
  canAgentic: false, imported: false, selected: new Set(), busy: '', msg: '', ok: true, planId: '',
});

/** 面板上的数据一直是同一份对象：界面每帧重画，改它就是刷新。 */
function show(v: PlanView) {
  stopFollowingPlan?.();
  G.panel = { k: 'plan', data: v, returnPage: panelOf('pack')?.page };
}

function fail(v: PlanView, msg: string) {
  v.busy = '';
  v.ok = false;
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
  stopFollowingPlan?.();
  stopFollowingPlan = undefined;
  const page = p.returnPage;
  const parent = G.panel = { k: 'pack', msg: '', ok: true, page };
  if (page && p.data.docId === page.bankId) {
    void readBank(page.bankId).then((result) => {
      if (result.ok && G.panel === parent && parent.page === page) page.bank = result.bank;
    });
  }
}

/** 已上传文档从档案恢复；读档不触发划分或模型调用。 */
export async function openSavedDocument(docId: string) {
  const v = fresh(docId, '');
  v.busy = 'plan';
  v.msg = '读取文档…';
  show(v);
  await loadDocument(v);
}

async function loadDocument(v: PlanView) {
  const [saved, info] = await Promise.all([remoteDocument(v.docId), serviceInfo()]);
  if (panelOf('plan')?.data !== v) return;
  if (!saved) { fail(v, saved === null ? '文档已删除' : '文档暂时无法读取，请重试'); return; }
  applyDocument(v, saved);
  v.canAgentic = !!info?.canGenerate;
  if (saved.job) {
    followPlan(v, saved.job.id, saved.job.title);
  }
}

/** 换一种切法。`agentic` 会调模型，所以只有玩家点它才会走到这儿。 */
export async function replan(mode: 'auto' | 'fixed' | 'agentic') {
  if (G.panel.k !== 'plan' || G.panel.data.busy || G.panel.data.imported) return;
  const v = G.panel.data;
  if (mode === 'agentic' && !commitAgenticOverlap(v)) return;
  v.agenticOverlapInput = undefined;
  await runPlan(v, mode);
}

export function adjustAgenticWindow(delta: number) {
  if (G.panel.k !== 'plan' || G.panel.data.busy || G.panel.data.imported) return;
  const v = G.panel.data;
  v.agenticWindow = Math.max(MIN_AGENTIC_WINDOW, Math.min(MAX_AGENTIC_WINDOW, v.agenticWindow + delta));
  v.agenticOverlapChars = Math.min(v.agenticOverlapChars, v.agenticWindow);
}

function commitAgenticOverlap(v: PlanView): boolean {
  const value = v.agenticOverlapInput?.value;
  if (value) {
    const chars = Number(value);
    if (chars > v.agenticWindow) {
      fail(v, `重叠字符数请输入 0–${v.agenticWindow.toLocaleString()} 之间的整数`);
      return false;
    }
    v.agenticOverlapChars = chars;
    if (!v.ok) { v.ok = true; v.msg = ''; }
  }
  v.agenticOverlapInput = undefined;
  return true;
}

export async function approvePlan(v: PlanView) {
  if (v.busy || v.imported || !v.planId || !v.topics.length) return;
  v.busy = 'submit';
  v.msg = '正在保存主题…';
  const result = await importDocumentTopics(v.docId, v.planId);
  if (!result.ok) { fail(v, result.error ?? '主题导入失败'); return; }
  v.imported = true;
  v.busy = '';
  v.ok = true;
  v.msg = '';
  void refreshDocuments();
}

export function requestDocumentAction(action: 'reset' | 'delete') {
  if (G.panel.k !== 'plan' || G.panel.data.busy || !G.panel.data.docId) return;
  G.panel.data.confirmAction = action;
}

export function cancelDocumentAction() {
  if (G.panel.k === 'plan' && !G.panel.data.busy) G.panel.data.confirmAction = undefined;
}

export async function confirmDocumentAction() {
  if (G.panel.k !== 'plan') return;
  const view = G.panel.data;
  const action = view.confirmAction;
  if (!action || view.busy) return;
  view.busy = action;
  view.msg = action === 'reset' ? '正在重置文档题库…' : '正在删除文档…';
  const result = action === 'reset' ? await resetRemoteDocument(view.docId) : await deleteRemoteDocument(view.docId);
  if (!result.ok) {
    view.busy = '';
    view.ok = false;
    view.msg = result.error ?? '操作失败';
    return;
  }
  refreshJobsSoon();
  if (action === 'reset') {
    Object.assign(view, fresh(view.docId, view.name), { confirmAction: undefined, busy: 'plan' });
    await refreshRemoteBanks();
    await loadDocument(view);
    if (view.ok && !view.planId) view.msg = '已重置，可重新划分原文档';
    return;
  }
  await Promise.all([refreshDocuments(), refreshRemoteBanks()]);
  G.panel = { k: 'pack', msg: '已删除上传文档及其生成内容', ok: true };
}

export async function generateSelectedTopics(v: PlanView, selected: number[]) {
  if (v.busy || !v.imported || !v.canAgentic || !selected.length) return;
  v.busy = 'submit';
  v.msg = '提交出题任务…';
  const topics = selected.map(index => v.topics[index].id);
  const result = await startGenerate(v.docId, v.planId, topics);
  if (!result.ok) { fail(v, result.error ?? '无法提交出题任务'); return; }
  if (!result.jobs?.length) {
    v.busy = '';
    v.ok = true;
    v.msg = '请先作答上一批新题中的至少一道';
    return;
  }
  registerJobs(result.jobs);
  v.selected.clear();
  v.busy = '';
  v.ok = true;
  v.msg = `已提交 ${result.jobs.length} 个主题的出题任务`;
}

/** 入口：选一份文档，上传，然后自动跑一次「有目录按目录、没有按固定大小」。 */
export async function startDocFlow() {
  const f = await pickFile('.md,.markdown,.txt,.pdf');
  if (!f) return;

  const v = fresh('', f.name);
  v.busy = 'plan';
  v.msg = `上传「${f.name}」…`;
  show(v);

  const up = await uploadDoc(f.name, await f.arrayBuffer());
  if (!up.ok || !up.docId) {
    fail(v, up.error ?? '上传失败。');
    return;
  }
  v.docId = up.docId;
  v.chars = up.chars ?? 0;
  v.pdfWarning = pdfWarning(up.pdfExtraction);
  void refreshDocuments();
  await loadDocument(v);
  if (v.busy || v.planId || !v.ok || panelOf('plan')?.data !== v) return;
  await runPlan(v, 'auto');
}

async function runPlan(v: PlanView, mode: 'auto' | 'fixed' | 'agentic') {
  v.busy = 'plan';
  v.ok = true;
  const label = mode === 'agentic' ? '模型分章' : '解析文档主题';
  v.msg = `${label}…`;
  const started = await startPlan(v.docId, mode, v.agenticWindow, v.agenticOverlapChars);
  if (!started.ok || !started.job) {
    fail(v, started.error ?? '划分任务起不来。');
    return;
  }

  if (panelOf('plan')?.data === v) followPlan(v, started.job, label, mode === 'auto');
}

function followPlan(v: PlanView, id: string, label: string, automatic = false) {
  v.busy = 'plan';
  v.msg = `${label}…`;
  stopFollowingPlan?.();
  stopFollowingPlan = observeJob(id, async job => {
    if (panelOf('plan')?.data !== v) return true;
    if (!job || job.state === 'fail') {
      fail(v, job ? jobFailureReason(job) : '任务已移除，请查看文档状态');
      return true;
    }
    if (job.state !== 'done') {
      v.msg = `${job.progress?.label ?? label}… ${Math.round(job.ms / 1000)} 秒`;
      return false;
    }

    v.msg = '分章已完成，正在读取结果…';
    const saved = await remoteDocument(v.docId);
    if (panelOf('plan')?.data !== v) return true;
    if (saved === undefined) return false;
    if (saved === null) fail(v, '文档已删除');
    else if (saved.job) followPlan(v, saved.job.id, saved.job.title);
    else {
      applyDocument(v, saved);
      if (automatic && v.tier === 'fixed' && (!job.planId || job.planId === saved.planId)) {
        v.msg = '未识别到目录主题，已按段落划分';
      }
    }
    void refreshDocuments();
    return true;
  });
}

function applyDocument(v: PlanView, saved: DocumentSnapshot) {
  const { plan } = saved;
  v.name = saved.name;
  v.chars = plan?.chars || saved.chars;
  v.pdfWarning = pdfWarning(saved.pdfExtraction);
  v.tier = plan?.tier ?? '';
  if (plan?.agenticWindow) v.agenticWindow = plan.agenticWindow;
  if (plan?.tier === 'agentic') {
    // 旧分章计划按窗口的 10% 重叠，当时没有单独保存这个值。
    v.agenticOverlapChars = plan.agenticOverlapChars ?? Math.floor(v.agenticWindow / 10);
  }
  v.topics = plan?.topics ?? [];
  v.notes = plan?.notes ?? [];
  v.planId = plan ? saved.planId : '';
  v.imported = !!v.planId && saved.importedPlanId === v.planId;
  v.selected.clear();
  v.busy = '';
  v.ok = true;
  v.msg = plan ? '' : '尚未划分主题';
}
