import { adjustPdfPages } from '../pdfpages';
import { g, VH, VW, wrapText } from '../../gfx/canvas';
import { ARCHIVE, C, CONTROL, CONTROL_FOCUS, font, FONT_UI, UI_EDGE } from '../../gfx/theme';
import { action, BTN_H, BTN_H_SM, text } from '../../gfx/ui';
import { paperFace } from '../../gfx/foreground';
import { drawArtIcon } from '../../gfx/art/icons';
import { hover, onClick } from '../../input';
import { MAX_AGENTIC_WINDOW, MIN_AGENTIC_WINDOW } from '../../core/model/plan';
import type { PlanView } from '../../core/model';
import {
  hint, menuFace, menuFrame, overflowAffordance, PANEL_W, scrollArea, MENU_BUTTON_H,
  MENU_X, MENU_Y, MENU_H, MENU_W, MENU_PAD,
} from './common';
import { jobsSnapshot } from '../../core/library/jobs';
import { planTopicState, selectedTopicIndices } from '../../core/library/generation';
import { generationLabel, jobFailureReason } from '../job-labels';
import { openTaskDetail } from '../taskbar';
import {
  startDocFlow, continuePdfImport, cyclePdfLevel, replan, adjustAgenticWindow, approvePlan,
  generateSelectedTopics, requestDocumentAction, cancelDocumentAction, confirmDocumentAction,
} from '../plangen';
import { drawField } from '../textfield';

const PLAN_ROW_GAP = 8;
const left = MENU_X + MENU_PAD;
const width = MENU_W - MENU_PAD * 2;
const right = left + width;
const footerY = MENU_Y + 628;
type PlanRows = ReturnType<typeof layoutPlanRows>;
let previousPlanRows: PlanRows | undefined;

function layoutPlanRows(v: PlanView, jobs: ReturnType<typeof jobsSnapshot> | undefined) {
  const { latest, blocked, available } = planTopicState(v, jobs);
  const titleW = width - (v.imported ? 216 : v.pdfPreview ? 80 : 40);
  let height = 0;
  g.save();
  const rows = v.topics.map(topic => {
    g.font = font(16, 500, FONT_UI);
    const title = wrapText(topic.title, titleW);
    g.font = font(13, 400, FONT_UI);
    const summary = v.imported ? [] : wrapText(topic.summary, width - 40);
    const children = v.imported ? [] : (topic.subtopics ?? []).map((sub) => {
      const pages = planPages(sub);
      const heading = `· ${sub.title}${pages ? `  ·  ${pages}` : ''}`;
      return { title: wrapText(heading, width - 56), summary: wrapText(sub.summary, width - 68) };
    });
    const childrenH = children.reduce((sum, sub) => sum + 6 + (sub.title.length + sub.summary.length) * 20, 0);
    const job = latest.get(topic.id);
    const failureLines = job?.state === 'fail'
      ? wrapText('原因：' + jobFailureReason(job), width - 40).slice(0, 2) : [];
    const h = 40 + title.length * 24 + (topic.pageFrom ? 24 : 0) + summary.length * 20 + childrenH + failureLines.length * 18;
    const top = height;
    height += h + PLAN_ROW_GAP;
    return { title, summary, children, failureLines, h, top, job };
  });
  g.restore();
  return { topics: v.topics, docId: v.docId, planId: v.planId, jobs, rows, titleW, height, available, blocked };
}

function planPages({ pageFrom, pageTo }: { pageFrom?: number; pageTo?: number }) {
  return pageFrom ? `第 ${pageFrom}${pageTo && pageTo !== pageFrom ? `–${pageTo}` : ''} 页` : '';
}

function drawDocumentConfirmation(v: PlanView) {
  // 确认框和「删除题库？」同构：510 宽的紧凑对话框，不再占满整块面板。
  const deleting = v.confirmAction === 'delete';
  const dw = PANEL_W.dialog, dpad = 32;
  const dleft = dw - dpad * 2;
  g.font = font(15, 400, FONT_UI);
  const body = wrapText(deleting ? '原文件、主题划分、生成题目和出题记忆都会删除。'
    : v.pdfDirectory ? '生成题目、出题记忆和正文缓存会清除；原 PDF 和目录保留。'
    : '生成题目、主题划分和出题记忆会清除；原文件保留，可重新划分和生成。', dleft);
  const noteY = 131 + (body.length - 1) * 22 + 25;
  const btnY = noteY + 37;
  const dh = btnY + MENU_BUTTON_H + 51;
  const dx = (VW - dw) / 2, dy = (VH - dh) / 2;
  const dl = dx + dpad, dr = dx + dw - dpad;
  menuFrame(dx, dy, dw, dh, deleting ? '删除上传文档？' : '重置文档题库？', { icon: 'discard', pad: dpad });
  text(v.name, dl, dy + 103, { size: 18, weight: 600, maxW: dleft });
  body.forEach((ln, i) => text(ln, dl, dy + 131 + i * 22, { size: 15, color: C.ink2 }));
  text('已有答题记录会保留。', dl, dy + noteY, { size: 15, color: C.dim });
  if (v.busy) {
    text(v.msg || '处理中…', dr, dy + btnY + 22, { size: 15, color: C.dim, align: 'right' });
    return;
  }
  action(dr - 252, dy + btnY, 104, MENU_BUTTON_H, '取消', cancelDocumentAction, 'ghost');
  action(dr - 128, dy + btnY, 128, MENU_BUTTON_H, deleting ? '确认删除' : '确认重置',
    () => void confirmDocumentAction(), 'danger');
  if (v.msg) hint(v.msg, dl, dy + dh - 20, false, dleft);
}

export function drawPlanPanel(v: PlanView) {
  if (v.confirmAction) return drawDocumentConfirmation(v);
  const planned = !!v.planId && v.topics.length > 0;
  const jobs = v.imported ? jobsSnapshot() : undefined;
  if (previousPlanRows?.topics !== v.topics || previousPlanRows.jobs !== jobs
    || previousPlanRows.docId !== v.docId || previousPlanRows.planId !== v.planId) {
    previousPlanRows = layoutPlanRows(v, jobs);
  }
  menuFrame(MENU_X, MENU_Y, MENU_W, MENU_H, v.pdfPreview ? 'PDF 目录预览' : v.imported ? '选择出题主题' : '文档主题', { icon: 'tasks' });
  menuFace(left, MENU_Y + 96, width, 64);

  text(v.name, left + 20, MENU_Y + 120, { size: 16, weight: 600, color: C.ink, maxW: width - 240 });
  const split = v.tier === 'toc' ? '按目录划分' : v.tier === 'agentic' ? '模型分章' : '按段落划分';
  if (v.pdfPreview || planned) text(v.pdfPreview?.label ?? `${v.topics.length} 个主题 · ${split}`, left + 20, MENU_Y + 146,
    { size: 12, color: C.dim });
  if (v.pdfWarning) text(v.pdfWarning, right - 20, MENU_Y + 146,
    { size: 12, color: C.orange, align: 'right', maxW: width - 270 });

  if (v.pdfPreview && v.pdfPreview.structure.some(n => n.pdfPage || n.children.length)) {
    action(right - 152, MENU_Y + 106, 132, BTN_H, '调整页码', () => adjustPdfPages(v), 'ghost', { size: 15 });
  }
  drawTopicList(v, previousPlanRows);
  drawPlanActions(v, previousPlanRows, planned);
  if (!v.busy) {
    const tip = v.docId && !v.canAgentic ? '请在「设置 › 全局模型」配置模型' : '';
    g.font = font(15, 400, FONT_UI);
    wrapText([v.msg, tip].filter(Boolean).join(' · '), width).slice(0, 2)
      .forEach((ln, i) => hint(ln, left, MENU_Y + 700 + i * 20, v.ok));
  }
}

function drawTopicList(v: PlanView, { rows, available, height, titleW }: PlanRows) {
  const listTop = MENU_Y + 184;
  const listH = 404;
  const view = scrollArea(left, listTop, width, listH, height, v.docId + (v.pdfPreview ? `${v.pdfPreview.previewId}:${v.pdfPreview.level}` : v.imported ? ':topics' : ':preview'));

  if (!v.topics.length && !v.busy) {
    text(!v.ok && !v.docId ? '文档未导入' : '暂无主题', right / 2, listTop + 90,
      { size: 14, color: C.dim, align: 'center' });
  }
  for (const [i, layout] of rows.entries()) {
    const cy = view.y + layout.top;
    const rowH = layout.h;
    const hitTop = Math.max(cy, view.y0);
    const hitBottom = Math.min(cy + rowH, view.y0 + listH);
    if (hitBottom <= hitTop) continue;
    const selectable = !v.busy && available.has(i);
    const checked = available.has(i) && v.selected.has(i);
    const hv = selectable && hover(view.x, hitTop, width, hitBottom - hitTop);
    menuFace(view.x, cy, width, rowH, hv, checked);

    layout.title.forEach((line, j) => text(line, view.x + 20, cy + 28 + j * 24,
      { size: 16, weight: 500, color: C.ink, maxW: titleW }));
    const pages = planPages(v.topics[i]);
    let detailY = cy + 28 + layout.title.length * 24;
    if (pages) {
      text(pages, view.x + 20, detailY, { size: 12, color: C.dim, maxW: titleW });
      detailY += 24;
    }
    for (const line of layout.summary) {
      text(line, view.x + 20, detailY, { size: 13, color: C.dim, maxW: width - 40 });
      detailY += 20;
    }
    for (const sub of layout.children) {
      detailY += 6;
      for (const line of sub.title) {
        text(line, view.x + 36, detailY, { size: 13, color: C.ink, maxW: width - 56 });
        detailY += 20;
      }
      for (const line of sub.summary) {
        text(line, view.x + 48, detailY, { size: 13, color: C.dim, maxW: width - 68 });
        detailY += 20;
      }
    }
    layout.failureLines.forEach((line, j) => text(line, view.x + 20, detailY + j * 18,
      { size: 12, color: C.red, maxW: width - 40 }));
    if (v.imported || v.pdfPreview) {
      const job = layout.job;
      const bx = view.x + width - 54;
      const by = cy + 18;
      if (available.has(i)) {
        // 复选框用全站的切角纸面，不用圆角方块。
        paperFace(bx, by, 24, 24, checked ? CONTROL.selected.fill : ARCHIVE.inset, checked ? CONTROL_FOCUS : UI_EDGE.control);
        if (selectable) onClick(view.x, hitTop, width, hitBottom - hitTop, () => {
          if (checked) v.selected.delete(i);
          else v.selected.add(i);
        }, `select-topic:${i}`);
        if (checked) drawArtIcon('check', bx + 12, by + 12, 20, CONTROL_FOCUS);
      }
      if (job && by - 4 >= hitTop && by + 28 <= hitBottom) {
        action(bx - 144, by - 4, 132, BTN_H_SM, generationLabel(job) + ' ›',
          () => openTaskDetail(job.id), 'ghost', { size: 13 });
      }
    }
  }
  view.restore();
  overflowAffordance(view, left, width, { fill: ARCHIVE.panel });
}

function drawSelectAll(v: PlanView, x: number, available: Set<number>, selected: number) {
  const all = selected === available.size;
  action(x, footerY, 120, BTN_H, all ? '取消全选' : '全选', () => {
    v.selected = new Set(all ? [] : available);
  }, 'ghost', { size: 15 });
}

function drawPlanActions(v: PlanView, { available, blocked }: PlanRows, planned: boolean) {
  g.fillStyle = UI_EDGE.divider;
  g.fillRect(left, MENU_Y + 608, width, 1);

  const mid = footerY + BTN_H / 2;
  if (v.busy) {
    text(v.msg || '处理中…', left, mid, { size: 14, color: C.ink2, maxW: width });
    return;
  }
  const selected = selectedTopicIndices(available, v.selected);
  if (!v.docId) {
    action(left, footerY, 150, BTN_H, '更换文档', () => void startDocFlow(), 'ghost', { size: 15 });
    if (v.pdfPreview) {
      action(left + 160, footerY, 150, BTN_H, `第 ${v.pdfPreview.level} 级划分`, () => cyclePdfLevel(v), 'ghost', { disabled: v.pdfPreview.maxLevel < 2 });
      drawSelectAll(v, left + 320, available, selected.length);
      text(`已选 ${selected.length} / ${available.size} 个单元`, left + 458, mid, { size: 14, color: C.dim });
      action(right - 176, footerY, 176, BTN_H, selected.some(i => v.topics[i].missingPageIds?.length) ? '填写定位页码' : '保存目录并选章',
        () => void continuePdfImport(v), 'primary', { disabled: !selected.length });
    }
  } else if (v.imported) {
    if (available.size) drawSelectAll(v, left, available, selected.length);
    text(blocked ? '文档任务进行中' : `已选 ${selected.length} 个主题`, left + (available.size ? 136 : 0), mid,
      { size: 14, color: C.dim });
    drawDocumentActions(left + 300);
    action(right - 176, footerY, 176, BTN_H, '生成所选主题', () => void generateSelectedTopics(v), 'primary', {
      disabled: !selected.length || !v.canAgentic,
    });
  } else {
    if (planned) action(right - 176, footerY, 176, BTN_H, '确认主题划分', () => void approvePlan(v), 'primary');
    else action(right - 176, footerY, 176, BTN_H, '划分主题', () => void replan('auto'), 'primary');
    if (v.canAgentic) drawAgenticControls(v, mid);
    action(left, footerY, 150, BTN_H, '更换文档', () => void startDocFlow(), 'ghost', { size: 15 });
    drawDocumentActions(left + 600);
  }
}

function drawDocumentActions(x: number) {
  action(x, footerY, 76, BTN_H, '重置', () => requestDocumentAction('reset'), 'ghost', { size: 15 });
  action(x + 88, footerY, 96, BTN_H, '删除文档', () => requestDocumentAction('delete'), 'ghost', { size: 15 });
}

function drawAgenticControls(v: PlanView, mid: number) {
  const controlX = left + 158;
  action(controlX, footerY, 36, BTN_H, '−', () => adjustAgenticWindow(-1000), 'ghost', {
    size: 18, disabled: v.agenticWindow <= MIN_AGENTIC_WINDOW,
  });
  menuFace(controlX + 42, footerY, 80, BTN_H);
  text(`${v.agenticWindow.toLocaleString()} 字`, controlX + 82, mid,
    { size: 13, weight: 600, color: C.ink, align: 'center' });
  action(controlX + 128, footerY, 36, BTN_H, '+', () => adjustAgenticWindow(1000), 'ghost', {
    size: 18, disabled: v.agenticWindow >= MAX_AGENTIC_WINDOW,
  });
  const overlapX = controlX + 176;
  const overlapText = v.agenticOverlapChars.toLocaleString();
  text('重叠', overlapX, mid, { size: 13, color: C.ink2 });
  drawField(overlapX + 38, footerY, 120, BTN_H, v.agenticOverlapInput ?? '', {
    label: '重叠字符数', placeholder: overlapText, rightGap: 34, numeric: true,
    maxLength: String(MAX_AGENTIC_WINDOW).length,
    update: value => { v.agenticOverlapInput = value; },
  });
  text('字符', overlapX + 146, mid, { size: 13, color: C.dim, align: 'right' });
  action(overlapX + 164, footerY, 96, BTN_H, '模型分章', () => void replan('agentic'), 'ghost', {
    size: 15,
  });
}
