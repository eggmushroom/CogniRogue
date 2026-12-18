import { G, panelOf } from '../core/infra';
import type { PdfEdits, PdfNode, PlanView } from '../core/model';
import { AGENTIC_OVERLAP_CHARS, AGENTIC_WINDOW, MAX_AGENTIC_WINDOW, MIN_AGENTIC_WINDOW } from '../core/model/plan';
import {
  importDocumentTopics, readBank, refreshDocuments, refreshRemoteBanks, serviceInfo, remoteDocument, resetRemoteDocument, deleteRemoteDocument, startGenerate, startPlan, uploadDoc, previewPdf, previewPdfEdits, confirmPdf,
} from '../core/library';
import type { DocumentSnapshot, PdfExtraction } from '../core/library';
import { dialog } from './questioneditor';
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
    if (view.ok) view.msg = view.pdfDirectory ? '已重置题库，PDF 目录保留' : '已重置，可重新划分原文档';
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

/** PDF 先预览目录，确认后复用服务端的同一份目录和原文件。 */
export async function startDocFlow() {
  const f = await pickFile('.md,.markdown,.txt,.pdf');
  if (!f) return;

  const v = fresh('', f.name);
  v.busy = 'plan';
  v.msg = `上传「${f.name}」…`;
  show(v);

  if (/\.pdf$/i.test(f.name)) {
    v.msg = '读取 PDF 目录…';
    const toc = await previewPdf(f);
    if (panelOf('plan')?.data !== v) return;
    if ('error' in toc) { fail(v, toc.error); return; }
    if (!toc.previewId || !toc.topics?.length || !toc.levelOptions) {
      fail(v, 'PDF 目录不完整，未导入该文件。');
      return;
    }
    const source = toc.source === 'bookmark' ? 'PDF 书签' : '印刷目录';
    v.pdfPreview = { previewId: toc.previewId, pageCount: toc.pageCount, source: toc.source, missingPages: toc.missingPages,
      structure: toc.structure, offsetGroups: toc.offsetGroups, edits: { offsets: {}, overrides: {} },
      pages: {}, level: 1, maxLevel: toc.maxLevel, levelOptions: toc.levelOptions,
      label: `${source} · 原始结构 ${toc.structure.length} 个一级节点` };
    v.topics = toc.levelOptions['1'] ?? toc.topics;
    selectLearningUnits(v);
    v.busy = '';
    v.msg = toc.missingPages.length ? `${toc.missingPages.length} 个条目待定位，只需补齐所选单元及其边界。`
      : '确认后保存原 PDF 和目录；选章出题时才提取正文。';
    return;
  }
  await importFile(v, f);
}


function selectLearningUnits(v: PlanView) {
  const units = v.topics.flatMap((topic, i) => topic.auxiliary ? [] : [i]);
  v.selected = new Set(units.length ? units : v.topics.keys());
}

export function cyclePdfLevel(v: PlanView) {
  const preview = v.pdfPreview;
  if (!preview || v.busy || preview.maxLevel < 2) return;
  preview.level = preview.level >= preview.maxLevel ? 1 : preview.level + 1;
  v.topics = preview.levelOptions[String(preview.level)] ?? [];
  selectLearningUnits(v);
  preview.label = `PDF 目录 · 第 ${preview.level} 级划分 · ${v.topics.length} 个候选单元`;
  v.msg = preview.missingPages.length ? `${preview.missingPages.length} 个条目待定位，只需补齐所选单元及其边界。`
    : '勾选要学习的单元；保存时仍保留完整的原始目录。';
}

function selectedMissingPages(v: PlanView) {
  const ids = new Set(v.topics.flatMap((topic, i) => v.selected.has(i) ? topic.missingPageIds ?? [] : []));
  return v.pdfPreview?.missingPages.filter(page => ids.has(page.id)) ?? [];
}

/** Edits stay relative to the immutable upload preview, also when changing levels. */
export function adjustPdfPages(v: PlanView) {
  const preview = v.pdfPreview;
  if (!preview || v.busy) return;
  const { root, body } = dialog('调整页码');
  const form = document.createElement('form');
  const hint = document.createElement('p');
  hint.textContent = `PDF 共 ${preview.pageCount} 页，封面算第 1 页。区间偏移相对于初始定位，正数往后移，负数往前移。单条指定的页码优先。`;
  const select = document.createElement('select');
  select.setAttribute('aria-label', '选择编号区间或目录条目');
  select.style.maxWidth = '100%';
  const value = document.createElement('input');
  value.type = 'number'; value.required = true;
  const field = document.createElement('label');
  const report = document.createElement('p');
  const error = document.createElement('p');
  error.setAttribute('role', 'alert');
  const submit = document.createElement('button');
  submit.textContent = '应用到预览';
  const reset = document.createElement('button');
  reset.type = 'button'; reset.textContent = '还原全部定位';
  const nodes = new Map<string, PdfNode>();
  function visit(entries: PdfNode[]) {
    for (const n of entries) {
      if (n.pdfPage && n.rangeSource !== 'inherited') nodes.set(n.id, n);
      visit(n.children);
    }
  }
  visit(preview.structure);
  if (!nodes.size) {
    body.textContent = '尚无已定位的条目，请勾选学习单元后填写起始页。';
    return;
  }
  const { offsets, overrides } = preview.edits;
  const shifted = new Map<string, number>();
  for (const [id, ids] of Object.entries(preview.offsetGroups)) {
    const first = nodes.get(id)!;
    const last = nodes.get(ids[ids.length - 1])!;
    select.add(new Option(`连续区间 · 印刷 ${first.printedPage}–${last.printedPage} · ${ids.length} 项 · ${first.title}`, 'group:'+id));
    for (const uid of ids) shifted.set(uid, offsets[id] ?? 0);
  }
  const base = (id: string) => nodes.get(id)!.pdfPage! + (shifted.get(id) ?? 0);
  const current = (id: string) => overrides[id] ?? base(id);
  for (const [id, n] of nodes) {
    select.add(new Option(`第 ${n.level} 级 · PDF ${current(id)} · ${n.code ?? ''} ${n.title}`, id));
  }
  const group = () => select.value.startsWith('group:');
  const key = () => select.value.replace(/^group:/, '');
  function describe() {
    if (!preview) return;
    error.textContent = '';
    const id = key();
    const ids = group() ? preview.offsetGroups[id] : [id];
    const next = (uid: string) => group() ? overrides[uid] ?? nodes.get(uid)!.pdfPage! + value.valueAsNumber : value.valueAsNumber;
    const changes = ids.filter(uid => current(uid) !== next(uid));
    const samples = changes.length > 2 ? [changes[0], changes[changes.length - 1]] : changes;
    report.textContent = value.validity.valid ? `将调整 ${changes.length} 项。` + samples.map(uid =>
      `${nodes.get(uid)!.title}：PDF ${current(uid)} → ${next(uid)}`).join('；') : '请输入有效的整数页码或偏移量。';
  }
  select.onchange = () => {
    field.replaceChildren(group() ? '区间偏移量（页）' : '该条目的 PDF 实际起始页', value);
    value.min = group() ? String(-preview.pageCount) : '1'; value.max = String(preview.pageCount);
    value.value = String(group() ? offsets[key()] ?? 0 : current(key()));
    describe();
  };
  value.oninput = describe;
  async function apply(edits: PdfEdits) {
    if (!preview || submit.disabled) return;
    reset.disabled = submit.disabled = select.disabled = value.disabled = true;
    const result = await previewPdfEdits(preview.previewId, edits);
    if (!root.open || v.pdfPreview !== preview || panelOf('plan')?.data !== v) return;
    if ('error' in result) {
      error.textContent = result.error;
      reset.disabled = submit.disabled = select.disabled = value.disabled = false;
      return;
    }
    preview.edits = edits;
    preview.levelOptions = result.levelOptions;
    preview.missingPages = result.missingPages;
    v.topics = preview.levelOptions[String(preview.level)];
    v.msg = '已更新预览和章节范围，保存目录后生效。';
    root.close();
  }
  form.onsubmit = event => {
    event.preventDefault();
    const edits = { offsets: { ...offsets }, overrides: { ...overrides } };
    const target = group() ? edits.offsets : edits.overrides;
    if (value.valueAsNumber === (group() ? 0 : base(key()))) delete target[key()];
    else target[key()] = value.valueAsNumber;
    void apply(edits);
  };
  reset.onclick = () => void apply({ offsets: {}, overrides: {} });
  form.append(hint, select, field, report, error, submit, reset);
  body.append(form);
  select.dispatchEvent(new Event('change'));
  select.focus();
}

export async function continuePdfImport(v: PlanView) {
  if (!v.pdfPreview || v.busy || !v.selected.size) return;
  const preview = v.pdfPreview;
  const missing = selectedMissingPages(v);
  if (!missing.length) return savePdf(v, preview);
  const { root, body } = dialog('填写定位页码');
  const form = document.createElement('form');
  const hint = document.createElement('p');
  const canMap = missing.some(page => page.canMap);
  hint.textContent = canMap
    ? `目录中的页码是书内印刷页码，不一定等于 PDF 页序。若 PDF 没有页码标签，可填写一组对应关系（例如印刷第 1 页对应 PDF 第 23 页），程序会推导其余连续页码。`
    : `按 PDF 阅读器的实际页序填写起始页（封面算第 1 页，共 ${preview.pageCount} 页）。不确定时请勿保存。`;
  form.append(hint);
  let printedAnchor: HTMLInputElement | undefined;
  let pdfAnchor: HTMLInputElement | undefined;
  if (canMap) {
    const anchor = document.createElement('p');
    anchor.textContent = '印刷页码映射（可选）：';
    printedAnchor = document.createElement('input');
    printedAnchor.type = 'number'; printedAnchor.min = '1'; printedAnchor.placeholder = '印刷页';
    pdfAnchor = document.createElement('input');
    pdfAnchor.type = 'number'; pdfAnchor.min = '1'; pdfAnchor.max = String(preview.pageCount); pdfAnchor.placeholder = 'PDF 页';
    anchor.append(printedAnchor, document.createTextNode('  →  '), pdfAnchor);
    form.append(anchor);
  }
  for (const { id, title, printed, reason, canMap: acceptsAnchor } of missing) {
    const label = document.createElement('label');
    label.textContent = (printed ? `${title}（印刷页 ${printed}）` : title) + (reason ? ` · ${reason}` : '');
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '1';
    input.max = String(preview.pageCount);
    input.required = !acceptsAnchor;
    input.placeholder = 'PDF 起始页';
    if (preview.pages[id]) input.value = String(preview.pages[id]);
    input.oninput = () => {
      if (Number.isFinite(input.valueAsNumber)) preview.pages[id] = input.valueAsNumber;
      else delete preview.pages[id];
    };
    label.append(input);
    form.append(label);
  }
  const submit = document.createElement('button');
  submit.textContent = '保存目录并选章';
  submit.type = 'submit';
  const error = document.createElement('p');
  error.setAttribute('role', 'alert');
  form.append(error, submit);
  form.onsubmit = async event => {
    event.preventDefault();
    if (v.busy || panelOf('plan')?.data !== v) return;
    submit.disabled = true;
    const pageAnchor = printedAnchor && pdfAnchor && printedAnchor.valueAsNumber && pdfAnchor.valueAsNumber
      ? { printed: printedAnchor.valueAsNumber, pdf: pdfAnchor.valueAsNumber } : undefined;
    const message = await savePdf(v, preview, pageAnchor);
    if (!message) root.close();
    else {
      error.textContent = message;
      submit.disabled = false;
      error.scrollIntoView({ block: 'nearest' });
    }
  };
  body.append(form);
  form.querySelector('input')?.focus();
}

async function savePdf(v: PlanView, preview: NonNullable<PlanView['pdfPreview']>,
  pageAnchor?: { printed: number; pdf: number }) {
  v.busy = 'plan';
  v.msg = '正在保存原文件和目录…';
  const selectedIds = v.topics.flatMap((t, i) => v.selected.has(i) && t.sourceNodeId ? [t.sourceNodeId] : []);
  const pages = Object.fromEntries(selectedMissingPages(v).filter(p => p.id in preview.pages).map(p => [p.id, preview.pages[p.id]]));
  const saved = await confirmPdf(preview.previewId, pages, preview.level, selectedIds, preview.edits, pageAnchor);
  if (!saved.ok || !saved.docId) {
    v.busy = '';
    v.msg = saved.error ?? '保存失败';
    return v.msg;
  }
  v.docId = saved.docId;
  v.pdfPreview = undefined;
  void refreshDocuments();
  await loadDocument(v);
}

async function importFile(v: PlanView, f: File) {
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
  v.pdfDirectory = saved.pdfDirectory;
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
