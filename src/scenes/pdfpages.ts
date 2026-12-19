/** PDF 页码校对与手动定位表单，不负责导入或保存文档。 */
import type { PdfEdits, PdfPageAnchor, PdfPreview, PlanView } from '../core/model';
import { pdfLocations } from '../core/model/plan';
import { previewPdfEdits } from '../core/library';
import { panelOf } from '../core/infra';
import { dialog, element } from './dialog';

/** Edits stay relative to the immutable upload preview, also when changing levels. */
export function adjustPdfPages(v: PlanView) {
  const preview = v.pdfPreview;
  if (!preview || v.busy) return;
  const { root, body } = dialog('调整页码');
  const form = element('form');
  const hint = element('p');
  hint.textContent = `PDF 共 ${preview.pageCount} 页，封面算第 1 页。区间偏移相对于初始定位，正数往后移，负数往前移。单条指定的页码优先。`;
  const select = element('select');
  select.setAttribute('aria-label', '选择编号区间或目录条目');
  select.style.maxWidth = '100%';
  const value = element('input');
  value.type = 'number'; value.required = true;
  const field = element('label');
  const report = element('p');
  const error = element('p');
  error.setAttribute('role', 'alert');
  const submit = element('button', '应用到预览');
  const reset = element('button', '还原全部定位');
  reset.type = 'button';
  const { nodes, base, current } = pdfLocations(preview);
  if (!nodes.size) {
    body.textContent = '尚无已定位的条目，请勾选学习单元后填写起始页。';
    return;
  }
  const { offsets, overrides } = preview.edits;
  for (const [id, ids] of Object.entries(preview.offsetGroups)) {
    const first = nodes.get(id)!;
    const last = nodes.get(ids[ids.length - 1])!;
    select.add(new Option(`连续区间 · 印刷 ${first.printedPage}–${last.printedPage} · ${ids.length} 项 · ${first.title}`, 'group:'+id));
  }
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
    const next = (uid: string) => group() ? current(uid, value.valueAsNumber) : value.valueAsNumber;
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

export function requestPageLocations(preview: PdfPreview, missing: PdfPreview['missingPages'],
  save: (anchor?: PdfPageAnchor) => Promise<string | undefined>) {
  const { root, body } = dialog('填写定位页码');
  const form = element('form');
  const hint = element('p');
  const canMap = missing.some(page => page.canMap);
  hint.textContent = canMap
    ? `目录中的页码是书内印刷页码，不一定等于 PDF 页序。若 PDF 没有页码标签，可填写一组对应关系（例如印刷第 1 页对应 PDF 第 23 页），程序会推导其余连续页码。`
    : `按 PDF 阅读器的实际页序填写起始页（封面算第 1 页，共 ${preview.pageCount} 页）。不确定时请勿保存。`;
  form.append(hint);
  let printedAnchor: HTMLInputElement | undefined;
  let pdfAnchor: HTMLInputElement | undefined;
  if (canMap) {
    const anchor = element('p', '印刷页码映射（可选）：');
    printedAnchor = element('input');
    printedAnchor.type = 'number'; printedAnchor.min = '1'; printedAnchor.placeholder = '印刷页';
    pdfAnchor = element('input');
    pdfAnchor.type = 'number'; pdfAnchor.min = '1'; pdfAnchor.max = String(preview.pageCount); pdfAnchor.placeholder = 'PDF 页';
    anchor.append(printedAnchor, document.createTextNode('  →  '), pdfAnchor);
    form.append(anchor);
  }
  for (const { id, title, printed, reason, canMap: acceptsAnchor } of missing) {
    const label = element('label');
    label.textContent = (printed ? `${title}（印刷页 ${printed}）` : title) + (reason ? ` · ${reason}` : '');
    const input = element('input');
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
  const submit = element('button', '保存目录并选章');
  submit.type = 'submit';
  const error = element('p');
  error.setAttribute('role', 'alert');
  form.append(error, submit);
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    const pageAnchor = printedAnchor && pdfAnchor && printedAnchor.valueAsNumber && pdfAnchor.valueAsNumber
      ? { printed: printedAnchor.valueAsNumber, pdf: pdfAnchor.valueAsNumber } : undefined;
    const message = await save(pageAnchor);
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
