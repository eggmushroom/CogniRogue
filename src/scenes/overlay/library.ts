import { g, RENDER_RESOLUTIONS, renderResolution, resolutionSize, roundRect, setRenderResolution, VH, VW, wrapText } from '../../gfx/canvas';
import { ARCHIVE, C, CONTROL, CONTROL_FOCUS, FONT_NUM, font, FONT_UI, PRINT, UI_EDGE } from '../../gfx/theme';
import { cutRule, action, BTN_H, BTN_H_SM, text } from '../../gfx/ui';
import { paperFace } from '../../gfx/foreground';
import { controlFace, fader, switchPlate } from '../../gfx/controls';
import { drawArtIcon } from '../../gfx/art/icons';
import { hudMark } from '../../gfx/art/run-hud';
import { legend, workbench } from './workbench';
import { AccordionMotion } from '../../gfx/motion';
import { battleSoundEnabled, musicEnabled, toggleBattleSound, toggleMusic, volume, setVolume } from '../../gfx/battle-audio';
import { drawMarkdown, drawMarkdownTitle, layoutMarkdown } from '../../gfx/markdown';
import { hover, onClick, onDrag, pointer } from '../../input';
import { MAX_AGENTIC_WINDOW, MIN_AGENTIC_WINDOW } from '../../core/model/plan';
import { G, panelOf } from '../../core/infra';
import { bankTopicTitle, clearQuestionMemory, countQuestions, isRetired, listBanks, listDocuments, rightCount, serviceModelName, serviceReady, sourceBank, wrongCount, type BankRow } from '../../core/library';
import type { BankPage, ModelForm, Panel, PlanView, Question, QuestionBank, QuestionSourceSection, QuestionSourceView } from '../../core/model';
import {
  hint, menuFace, menuFrame, menuRow, overflowAffordance, PANEL_W, resetScroll, scrollArea,
  MENU_BUTTON_H, MENU_GAP, MENU_H, MENU_PAD, MENU_ROW_RADIUS,
  MENU_W, MENU_X, MENU_Y,
} from './common';
import { openBank, openBankTopic, selectBank, askToDeleteBank, confirmBankDeletion, openQuestionSource, closeQuestionSource, openSourceSection } from '../packio';
import { generationLabel, jobFailureReason, jobsSnapshot } from '../jobstate';
import { openTaskDetail } from '../taskbar';
import { startDocFlow, adjustPdfPages, continuePdfImport, cyclePdfLevel, openSavedDocument, replan, adjustAgenticWindow, approvePlan, generateSelectedTopics, requestDocumentAction, cancelDocumentAction, confirmDocumentAction } from '../plangen';
import { openDisplaySettings, openModelForm, toggleFullscreen, modelFields, MODEL_FIELD_LIMITS, requestModel, editModel, chooseModel } from '../settings';
import { drawShortcutSettings } from './shortcuts';
import { panelExit } from '../navigation';
import { drawField } from '../textfield';
import { openQuestionEditor } from '../questioneditor';

/* ── 题库 ─────────────────────────────────────────────────── */

// Menu polish informed by Unslop by Damir Sokolovsky (CC BY 4.0).
const questionMotion = new WeakMap<BankPage, AccordionMotion>();
const questionAnchor = new WeakMap<BankPage, { id: string; offset: number; top: number }>();
const readerLayouts = new WeakMap<QuestionSourceSection, ReturnType<typeof layoutMarkdown>>();
const READER_SCROLL = 'pack:source-reader';
let lastPreview: string | undefined;
const QUESTION_HEADER_H = 56;
const QUESTION_TITLE_SIZE = 18;
const QUESTION_TITLE_WIDTH = 208;
const packW = MENU_W;
const packH = MENU_H;
const packX = MENU_X;
const packY = MENU_Y;
const listX = packX + MENU_PAD;
const listW = packW - MENU_PAD * 2;
const listTop = packY + 128;
const footerY = packY + 640;

export function drawPackPanel(t: number) {
  const p = panelOf('pack');
  if (!p) return;
  if (p.deletion) return drawBankDeletion(p.deletion);

  const rows = listBanks();
  const page = p.page;
  const row = page && rows.find((bank) => bank.id === page.bankId);
  if (page?.sourceReader) return drawSourceReader(page, page.sourceReader);
  let noticeY = packY + 704;
  if (row && page) {
    lastPreview = row.id;
    const bank = row.on ? sourceBank() : page.bank;
    const doc = listDocuments().find((entry) => entry.docId === row.id);
    const name = doc?.name ?? row.name;
    if (page.topic) drawBankQuestions(page, name, !!doc, bank, page.topic, t);
    else drawBankTopics(row, name, !!doc, bank, !!p.loading, page.lastTopic);
  } else {
    noticeY = drawBankList(rows, !!p.loading);
  }
  if (p.msg) {
    g.font = font(15, 400, FONT_UI);
    wrapText(p.msg, listW).slice(0, 2).forEach((line, i) => hint(line, listX, noticeY + i * 20, p.ok));
  }
}

function packHeading(name: string, summary = '') {
  menuFrame(packX, packY, packW, packH, name, { sub: summary || undefined });
}

const testLists = new WeakSet<Extract<Panel, { k: 'pack' }>>();

function drawBankList(rows: BankRow[], loading: boolean) {
  const documents = listDocuments();
  const panel = panelOf('pack')!;
  const tests = rows.filter(bank => !bank.on && bank.remote && bank.total === 1 && bank.topics === 1 &&
    /^A 库\s*\d{13}$/.test(bank.name) && !documents.some(doc => doc.docId === bank.id));
  const expanded = testLists.has(panel);
  const bankItem = (bank: BankRow, documentName?: string) => ({
    id: bank.id, name: documentName ?? bank.name,
    detail: `${bank.topics} 个主题 · ${bank.total} 道题`, selected: bank.on,
    run: () => void openBank(bank.id),
  });
  const groups = [
    { label: '内置题库', list: rows.filter((bank) => bank.builtin).map((bank) => bankItem(bank)) },
    { label: '我的题库', list: [
      ...rows.filter((bank) => bank.remote && !tests.includes(bank) && !documents.some((doc) => doc.docId === bank.id)).map((bank) => bankItem(bank)),
      ...documents.map((doc) => {
        const bank = rows.find((entry) => entry.id === doc.docId);
        if (bank) return bankItem(bank, doc.name);
        const imported = doc.importedPlanId && doc.importedPlanId === doc.planId;
        const detail = imported ? '未出题' : doc.planId ? '待确认' : '未划分';
        return { id: doc.docId, name: doc.name, detail, selected: false, run: () => void openSavedDocument(doc.docId) };
      }),
    ] },
    { label: '测试题库', list: expanded ? tests.map(bank => bankItem(bank)) : [] },
  ].filter((group) => group.list.length);
  const count = groups.reduce((n, group) => n + group.list.length, 0);
  const rowH = 76;
  const groupH = 38;
  const gap = MENU_GAP;
  const contentH = count * (rowH + gap) + groups.length * groupH;
  const h = Math.min(footerY - listTop - 24, Math.max(140, contentH));
  const height = h + 252;
  const top = (VH - height) / 2;
  const actionsY = top + height - 96;
  menuFrame(packX, top, packW, height, '题库', { sub: `题库与文档 · ${count}` });
  if (tests.length) {
    const tx = listX + listW - 216;
    const lit = hover(tx, top + 28, 166, 42);
    text('测试题库 · ' + tests.length, tx + 130, top + 49,
      { size: 17, color: expanded || lit ? C.gold : C.ink2, align: 'right' });
    drawArtIcon(expanded ? 'collapse' : 'expand', tx + 148, top + 49, 20, C.ink2);
    if (!loading) onClick(tx, top + 28, 166, 42, () => {
      if (expanded) testLists.delete(panel); else testLists.add(panel);
      resetScroll('pack:list');
    }, '测试题库');
  }
  const view = scrollArea(listX, top + 132, listW, h, contentH, 'pack:list');
  let y = view.y;
  for (const group of groups) {
    text(group.label, listX + 8, y + 14, { size: 17, weight: 600, color: C.ink2 });
    y += groupH;
    for (const bank of group.list) {
      menuRow(view, y, rowH, { name: bank.name, detail: bank.detail, label: `bank:${bank.id}`,
        run: loading ? undefined : bank.run, current: bank.selected, visited: bank.id === lastPreview });
      y += rowH + gap;
    }
  }
  view.restore();
  overflowAffordance(view, listX, listW, { fill: ARCHIVE.panel });
  cutRule(listX, actionsY - 14, listW, C.lineHi, 0.4);

  if (loading) {
    text('正在读取题库…', listX, actionsY + 22, { size: 14, color: C.dim });
  } else {
    action(listX, actionsY, 184, MENU_BUTTON_H, '从文档建题库', () => void startDocFlow(), 'primary', { size: 18, mark: 'book' });
  }
  return actionsY + 64;
}

function drawBankTopics(row: BankRow, title: string, fromDocument: boolean, bank: QuestionBank, loading: boolean, lastTopic?: string) {
  const topics = Object.entries(bank.byTopic);
  packHeading(title, `${topics.length} 个主题 · ${countQuestions(bank)} 道题`);
  text('已掌握', listX + listW - 142, packY + 78, { size: 16, color: C.ink2, align: 'right' });
  const rowH = topics.length <= 5 ? 80 : 62;
  const gap = MENU_GAP;
  const h = footerY - 24 - listTop;
  const view = scrollArea(listX, listTop, listW, h, topics.length * (rowH + gap), `pack:topics:${row.id}`);
  let y = view.y;
  for (const [name, questions] of topics) {
    if (y + rowH > view.y0 && y < view.y0 + view.h) {
      const mastered = questions.filter((q) => isRetired(q, row.id)).length;
      menuRow(view, y, rowH, { name: bankTopicTitle(bank, name),
        status: `${mastered}/${questions.length}`, label: `topic:${name}`,
        run: loading ? undefined : () => openBankTopic(name), visited: name === lastTopic,
        progress: questions.length ? mastered / questions.length : 0 });
    }
    y += rowH + gap;
  }
  view.restore();
  overflowAffordance(view, listX, listW, { fill: ARCHIVE.panel });
  cutRule(listX, footerY - 14, listW, C.lineHi, 0.4);

  const selectW = 160;
  action(listX + listW - selectW, footerY, selectW, MENU_BUTTON_H,
    loading ? '正在切换…' : row.on ? '已选择此题库' : '选择此题库',
    () => void selectBank(), 'primary', { size: 17, mark: row.on ? 'check' : undefined, disabled: loading || row.on });
  if (loading || !row.remote || row.builtin) return;
  if (fromDocument) action(listX, footerY, 160, MENU_BUTTON_H, '文档主题', () => void openSavedDocument(row.id), 'ghost');
  action(listX + (fromDocument ? 172 : 0), footerY, 140, MENU_BUTTON_H, fromDocument ? '删除生成题目' : '删除题库',
    () => askToDeleteBank(row, fromDocument), 'ghost', { size: 16 });
}

function drawBankQuestions(page: BankPage, name: string, fromDocument: boolean, bank: QuestionBank, topic: string, t: number) {
  const list = packSorted(bank.byTopic[topic] ?? [], page.bankId);
  packHeading(bankTopicTitle(bank, topic), name);
  let motion = questionMotion.get(page);
  if (!motion) questionMotion.set(page, motion = new AccordionMotion());
  const progress = motion.update(page.question, t);
  const gap = 9;
  const layouts = list.map((q) => {
    const ok = rightCount(q.topic, q.qid, page.bankId);
    const bad = wrongCount(q.topic, q.qid, page.bankId);
    const amount = progress.get(q.qid) ?? 0;
    const evidence = page.questionSource?.qid === q.qid ? page.questionSource : undefined;
    const layout = amount > 0 ? questionLayout(q, listW, !!(ok + bad), evidence) : null;
    const h = layout ? QUESTION_HEADER_H + Math.round((layout.h - QUESTION_HEADER_H) * amount) : QUESTION_HEADER_H;
    return { q, ok, bad, layout, h, amount };
  });
  const anchor = questionAnchor.get(page);
  const viewH = packY + 688 - listTop;
  let anchorDelta = 0;
  let need = 0;
  for (const item of layouts) {
    // 只在展开时随行高调整：短题露出完整内容，长题从题干开始读。
    if (anchor?.id === item.q.qid && page.question === anchor.id) {
      const top = Math.max(0, Math.min(anchor.top, viewH - item.h - 24));
      anchorDelta = need - anchor.offset + anchor.top - top;
      anchor.offset = need;
      anchor.top = top;
      if (item.amount >= 1 && progress.size === 1) questionAnchor.delete(page);
    }
    need += item.h + gap;
  }
  const view = scrollArea(listX, listTop, listW, viewH, need, `pack:questions:${page.bankId}:${topic}`, undefined, anchorDelta);
  let y = view.y;
  for (const item of layouts) {
    drawPackQuestion(view, listX, y, listW, page, fromDocument, item);
    y += item.h + gap;
  }
  view.restore();
  overflowAffordance(view, listX, listW, { fill: ARCHIVE.panel });
}

function questionTitle(q: Question, w: number) {
  return layoutMarkdown(q.q, w - QUESTION_TITLE_WIDTH, QUESTION_TITLE_SIZE, 500);
}

function questionLayout(q: Question, w: number, answered: boolean, evidence?: QuestionSourceView) {
  const title = questionTitle(q, w);
  const options = q.options.map((opt) => layoutMarkdown(opt, w - 136, 18));
  const explain = layoutMarkdown(q.explain, w - 100, 17);
  const extracts = evidence?.state === 'ready' ? evidence.source.sections.map((section) => ({
    ...section, md: layoutMarkdown(section.excerpt, w - 80, 16),
  })) : [];
  const sourceH = evidence?.state === 'ready' ? 44 + extracts.reduce((n, row) => n + row.md.h + 52, 0)
    : evidence ? 32 : 0;
  const h = 16 + title.h + 22
    + options.reduce((n, option) => n + option.h + 16, 0)
    + (explain.h ? explain.h + 30 : 0) + 60 + sourceH + (answered ? 40 : 0);
  return { title, options, explain, evidence, extracts, h };
}

function evidencePages(pages: number[]): string {
  const ranges: Array<[number, number]> = [];
  for (const page of pages) {
    const last = ranges.at(-1);
    if (last && page === last[1] + 1) last[1] = page;
    else ranges.push([page, page]);
  }
  return ranges.length ? `PDF 第 ${ranges.map(([a, b]) => a === b ? a : `${a}–${b}`).join('、')} 页` : '';
}

function drawSourceReader(page: BankPage, reader: NonNullable<BankPage['sourceReader']>) {
  const pages = reader.state === 'ready' ? evidencePages(reader.section.pages) : '';
  packHeading(reader.title, [reader.documentName, pages].filter(Boolean).join(' · '));
  if (reader.state !== 'ready') {
    const message = reader.state === 'loading' ? '正在读取本节全文…'
      : reader.state === 'error' ? '本节全文读取失败' : '此小节原文已无法定位';
    text(message, listX, listTop + 20, { size: 15, color: C.dim });
    if (reader.state === 'error') {
      action(listX, listTop + 48, 86, BTN_H_SM, '重试', () => void openSourceSection(page, reader.id),
        'ghost', { size: 13 });
    }
    return;
  }
  const x = listX + 64;
  const w = listW - 128;
  let layout = readerLayouts.get(reader.section);
  if (!layout) {
    layout = layoutMarkdown(reader.section.text, w, 19);
    readerLayouts.set(reader.section, layout);
    resetScroll(READER_SCROLL);
  }
  paperFace(listX, listTop - 4, listW, packY + 710 - listTop, ARCHIVE.inset, ARCHIVE.edge);
  const view = scrollArea(x, listTop + 14, w, packY + 668 - listTop, layout.h + 16, READER_SCROLL);
  const origin = view.y + 8;
  // Find the visible line range without repainting every line of a long chapter.
  const lineAt = (offset: number) => {
    let start = 0;
    let end = layout.rows.length;
    while (start < end) {
      const middle = (start + end) >>> 1;
      if (layout.rows[middle]!.y < offset) start = middle + 1;
      else end = middle;
    }
    return start;
  };
  drawMarkdown(layout, x, origin, C.ink2, lineAt(view.y0 - origin - layout.lineH), lineAt(view.y0 + view.h - origin));
  view.restore();
  overflowAffordance(view, x, w, { fill: ARCHIVE.panel });
}

/**
 * 题目列的顺序：没掌握的排前面，掌握的沉到最后。
 *
 * 排的是"接下来该练哪道"，所以键是 错的次数多 → 对的次数少 → 题库原序。
 * 原序当兜底：没有历史的题按题库的顺序读，比按题号 hash 排好找得多。
 */
function packSorted(list: Question[], bankId: string): Question[] {
  const key = (q: Question) => ({
    done: isRetired(q, bankId),
    ok: rightCount(q.topic, q.qid, bankId),
    bad: wrongCount(q.topic, q.qid, bankId),
  });
  return list
    .map((q, i) => ({ q, i, k: key(q) }))
    .sort((a, b) =>
      Number(a.k.done) - Number(b.k.done)
      || b.k.bad - a.k.bad
      || a.k.ok - b.k.ok
      || a.i - b.i)
    .map((x) => x.q);
}

/** 状态和抽题共用掌握判据。 */
function qStatusOf(q: Question, ok: number, bad: number, bankId: string): { color: string; label: string } | null {
  if (isRetired(q, bankId)) return { color: C.green, label: '已掌握' };
  if (ok > 0) return { color: C.gold, label: `${ok} 对 / ${bad} 错` };
  if (bad > 0) return { color: C.red, label: `答错 ${bad}` };
  return null;
}

/** 热区按可见区域裁切，长题目超出一屏后仍能收起、重置。 */
function drawPackQuestion(
  view: { y0: number; y: number; h: number }, x: number, cy: number, w: number, page: BankPage, fromDocument: boolean,
  { q, ok, bad, layout, h: rowH, amount }: {
    q: Question; ok: number; bad: number; layout: ReturnType<typeof questionLayout> | null; h: number; amount: number;
  },
) {
  const hitTop = Math.max(cy, view.y0);
  const hitBottom = Math.min(cy + rowH, view.y0 + view.h);
  if (hitBottom <= hitTop) return;
  const hv = hover(x, hitTop, w, hitBottom - hitTop);
  const st = q.disabled ? { label: '已停用', color: C.dim } : qStatusOf(q, ok, bad, page.bankId);
  let infoY = 0;

  onClick(x, hitTop, w, hitBottom - hitTop, () => {
    if (panelOf('pack')?.page !== page) return;
    page.question = page.question === q.qid ? undefined : q.qid;
    closeQuestionSource(page);
    if (page.question) questionAnchor.set(page, { id: q.qid, offset: cy - view.y, top: cy - view.y0 });
    else questionAnchor.delete(page);
  }, `q:${q.qid}`);

  const open = amount > 0;
  const { ink, mutedInk: faded, correctInk: green } = ARCHIVE;
  if (open) paperFace(x, cy, w, rowH, ARCHIVE.paper, ARCHIVE.rim, 2, true);
  else menuFace(x, cy, w, rowH, hv);
  g.save();
  roundRect(x, cy, w, rowH, MENU_ROW_RADIUS);
  g.clip();

  const title = layout?.title ?? questionTitle(q, w);
  const titleY = cy + 16 - (title.rows[0]?.y ?? 0);
  drawMarkdownTitle(title, x + 32, titleY, open ? ink : C.ink, rowH > QUESTION_HEADER_H ? amount : 0);
  if (!open && title.rows[0] && !title.rows[0].codeLine) {
    const first = title.rows[0].runs;
    const end = first[first.length - 1];
    const start = (end ? end.x + end.w : 0) + 50;
    const room = w - start - QUESTION_TITLE_WIDTH + 32;
    if (room > 124) {
      const code = title.rows.filter(row => row.codeLine)
        .map(row => row.runs.map(run => run.value).join('').trim())
        .filter(line => line && !/^(?:fn main\(\)|int main\(\))?\s*[{}]$/.test(line));
      if (code.length) text(code.join('  '), x + start, cy + 28,
        { family: FONT_NUM, color: C.cyan, size: 16, maxW: room });
    }
  }
  if (st) text(st.label, x + w - 44, cy + 28, { size: 16, color: open ? faded : st.color, align: 'right' });
  g.save();
  g.translate(x + w - 20, cy + 28);
  g.rotate(Math.PI * amount);
  drawArtIcon('expand', 0, 0, 20, open ? ink : hv ? C.ink : C.dim);
  g.restore();

  if (layout && rowH > QUESTION_HEADER_H) {
    g.save();
    g.globalAlpha *= amount;
    let oy = titleY + title.h + 22;
    layout.options.forEach((option, i) => {
      const right = i === q.answer;
      if (right) {
        paperFace(x + 24, oy - 4, w - 48, option.h + 8, ARCHIVE.correct, '#7c9a83');
        drawArtIcon('check', x + 46, oy + 13, 22, green);
      }
      text(String.fromCharCode(65 + i), x + 66, oy + 13, { size: 18, weight: 700, color: right ? green : faded, family: FONT_NUM });
      drawMarkdown(option, x + 96, oy, right ? green : ink);
      oy += option.h + 16;
    });
    if (layout.explain.h) {
      cutRule(x + 32, oy, w - 64, '#956b47', .58);
      text('解析', x + 32, oy + 26, { size: 16, weight: 700, color: ARCHIVE.wrongInk });
      drawMarkdown(layout.explain, x + 80, oy + 13, faded);
      oy += layout.explain.h + 30;
    }
    oy += 4;
    const left = x + 32;
    const { evidence, extracts } = layout;
    const canClickAt = (y: number) => page.question === q.qid && y >= hitTop && y + BTN_H_SM <= hitBottom;
    if (canClickAt(oy)) {
      action(left, oy, 92, BTN_H_SM, evidence ? '收起原文' : '查看原文',
        () => evidence ? closeQuestionSource(page) : void openQuestionSource(page, q, fromDocument),
        'ghost', { size: 15 });
      if (fromDocument && /^t_[a-f0-9]{24}$/.test(q.topic)) {
        action(left + 102, oy, 96, BTN_H_SM, '管理题目', () => openQuestionEditor(page, q), 'ghost', { size: 15 });
      }
    }
    oy += 50;
    if (evidence?.state === 'ready') {
      text(evidence.source.documentName, left, oy + 9, { size: 16, color: ink, weight: 600, maxW: w - 64 });
      text('章节原文节选', left, oy + 29, { size: 15, color: faded });
      oy += 44;
      for (const row of extracts) {
        const pages = evidencePages(row.pages);
        text(row.title, left, oy + 12, { size: 16, color: ink, weight: 600, maxW: w - 192 });
        if (row.id && canClickAt(oy)) {
          action(x + w - 144, oy, 112, BTN_H_SM, '阅读本节全文',
            () => void openSourceSection(page, row.id), 'ghost', { size: 15 });
        }
        if (pages) {
          text(pages, left, oy + 30, { size: 15, color: faded, maxW: w - 64 });
        }
        drawMarkdown(row.md, left, oy + (pages ? 42 : 32), ink);
        oy += row.md.h + 52;
      }
    } else if (evidence) {
      const status = evidence.state === 'loading' ? '正在查询原文…'
        : evidence.state === 'error' ? '原文查询失败' : '暂无原文出处';
      text(status, left, oy + 12, { size: 15, color: faded });
      if (evidence.state === 'error' && canClickAt(oy)) {
        action(left + 108, oy, 64, BTN_H_SM, '重试', () => void openQuestionSource(page, q, fromDocument), 'ghost', { size: 15 });
      }
    }
    infoY = cy + layout.h - 20;
    if (ok + bad > 0) {
      g.fillStyle = '#b49971';
      g.fillRect(x + 32, infoY - 20, w - 64, 1);
      text(`跨局累计   答对 ${ok} 次 · 答错 ${bad} 次`, x + 32, infoY, { size: 15, color: faded });
    }
    g.restore();
  }

  // 子按钮在整行热区之后注册，且只在完整可见时响应。
  if (page.question === q.qid && ok + bad > 0 && infoY - 16 >= hitTop && infoY + 8 <= hitBottom) {
    const rx = x + w - 16;
    const rh = hover(rx - 60, infoY - 16, 64, 24);
    text('重置', rx, infoY, { size: 16, color: rh ? '#943724' : faded, align: 'right' });
    onClick(rx - 60, infoY - 16, 64, 24,
      () => clearQuestionMemory(page.bankId, q.topic, q.qid), 'reset:' + q.qid);
  }
  g.restore();
}

function drawBankDeletion(target: NonNullable<Extract<Panel, { k: 'pack' }>['deletion']>) {
  const w = PANEL_W.dialog;
  const h = 264;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  const left = x + 32;
  const right = x + w - 32;
  menuFrame(x, y, w, h, target.fromDocument ? '删除题目？' : '删除题库？', { icon: 'discard', pad: 32 });
  text(`「${target.name}」`, left, y + 103, { size: 18, weight: 600, maxW: right - left });
  text(target.fromDocument ? '将删除这份题库的全部生成题目。' : '将删除整份题库及其中的所有题目。',
    left, y + 131, { size: 15, color: C.ink2 });
  if (target.fromDocument) {
    text('来源文档、主题和答题记录会保留。', left, y + 156, { size: 15, color: C.dim });
  }
  if (target.pending) {
    text('正在删除…', right, y + 215, { size: 15, color: C.dim, align: 'right' });
    return;
  }
  action(right - 252, y + 193, 104, MENU_BUTTON_H, '取消', () => panelExit()?.run(), 'ghost');
  action(right - 128, y + 193, 128, MENU_BUTTON_H, '确认删除', () => void confirmBankDeletion(), 'danger');
}

const PLAN_ROW_GAP = 8;
let previousPlanRows: ReturnType<typeof layoutPlanRows> | undefined;

function layoutPlanRows(v: PlanView, width: number, jobs: ReturnType<typeof jobsSnapshot> | undefined) {
  const latest = new Map<string, NonNullable<typeof jobs>[number]>();
  let blocked = false;
  for (const job of jobs ?? []) {
    if (job.bankId !== v.docId) continue;
    if (job.taskType !== 'generate' || !job.topicId) {
      if (job.state === 'running' || job.state === 'queued') blocked = true;
    } else if (job.planId === v.planId && !latest.has(job.topicId)) latest.set(job.topicId, job);
  }
  const available = new Set<number>();
  const titleW = width - (v.imported ? 216 : v.pdfPreview ? 80 : 40);
  let height = 0;
  g.save();
  const rows = v.topics.map((topic, i) => {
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
    if ((v.imported || v.pdfPreview) && !blocked && job?.state !== 'running' && job?.state !== 'queued') available.add(i);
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

export function drawPlanPanel(v: PlanView) {
  const w = PANEL_W.menu;
  const pad = MENU_PAD;
  const cw = w - pad * 2;
  const x = (VW - w) / 2;
  const h = MENU_H;
  const y = (VH - h) / 2;
  if (v.confirmAction) {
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
    return;
  }

  const planned = !!v.planId && v.topics.length > 0;
  const jobs = v.imported ? jobsSnapshot() : undefined;
  if (previousPlanRows?.topics !== v.topics || previousPlanRows.jobs !== jobs
    || previousPlanRows.docId !== v.docId || previousPlanRows.planId !== v.planId) {
    previousPlanRows = layoutPlanRows(v, cw, jobs);
  }
  const { rows, available, blocked, height, titleW } = previousPlanRows;
  const selected = [...available].filter((i) => v.selected.has(i));
  menuFrame(x, y, w, h, v.pdfPreview ? 'PDF 目录预览' : v.imported ? '选择出题主题' : '文档主题', { icon: 'tasks' });
  menuFace(x + pad, y + 96, cw, 64);

  text(v.name, x + pad + 20, y + 120, { size: 16, weight: 600, color: C.ink, maxW: cw - 240 });
  const split = v.tier === 'toc' ? '按目录划分' : v.tier === 'agentic' ? '模型分章' : '按段落划分';
  if (v.pdfPreview || planned) text(v.pdfPreview?.label ?? `${v.topics.length} 个主题 · ${split}`, x + pad + 20, y + 146,
    { size: 12, color: C.dim });
  if (v.pdfWarning) text(v.pdfWarning, x + pad + cw - 20, y + 146,
    { size: 12, color: C.orange, align: 'right', maxW: cw - 270 });

  if (v.pdfPreview && v.pdfPreview.structure.some(n => n.pdfPage || n.children.length)) {
    action(x + pad + cw - 152, y + 106, 132, BTN_H, '调整页码', () => adjustPdfPages(v), 'ghost', { size: 15 });
  }
  const listTop = y + 184;
  const listH = 404;
  const view = scrollArea(x + pad, listTop, cw, listH, height, v.docId + (v.pdfPreview ? `${v.pdfPreview.previewId}:${v.pdfPreview.level}` : v.imported ? ':topics' : ':preview'));

  if (!v.topics.length && !v.busy) {
    text(!v.ok && !v.docId ? '文档未导入' : '暂无主题', x + pad + cw / 2, listTop + 90,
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
    const hv = selectable && hitBottom > hitTop && hover(view.x, hitTop, cw, hitBottom - hitTop);
    menuFace(view.x, cy, cw, rowH, hv, checked);

    layout.title.forEach((line, j) => text(line, view.x + 20, cy + 28 + j * 24,
      { size: 16, weight: 500, color: C.ink, maxW: titleW }));
    const pages = planPages(v.topics[i]);
    let detailY = cy + 28 + layout.title.length * 24;
    if (pages) {
      text(pages, view.x + 20, detailY, { size: 12, color: C.dim, maxW: titleW });
      detailY += 24;
    }
    for (const line of layout.summary) {
      text(line, view.x + 20, detailY, { size: 13, color: C.dim, maxW: cw - 40 });
      detailY += 20;
    }
    for (const sub of layout.children) {
      detailY += 6;
      for (const line of sub.title) {
        text(line, view.x + 36, detailY, { size: 13, color: C.ink, maxW: cw - 56 });
        detailY += 20;
      }
      for (const line of sub.summary) {
        text(line, view.x + 48, detailY, { size: 13, color: C.dim, maxW: cw - 68 });
        detailY += 20;
      }
    }
    layout.failureLines.forEach((line, j) => text(line, view.x + 20, detailY + j * 18,
      { size: 12, color: C.red, maxW: cw - 40 }));
    if (v.imported || v.pdfPreview) {
      const job = layout.job;
      const bx = view.x + cw - 54;
      const by = cy + 18;
      if (available.has(i)) {
        // 复选框用全站的切角纸面，不用圆角方块。
        paperFace(bx, by, 24, 24, checked ? CONTROL.selected.fill : ARCHIVE.inset, checked ? CONTROL_FOCUS : UI_EDGE.control);
        if (selectable && hitBottom > hitTop) onClick(view.x, hitTop, cw, hitBottom - hitTop, () => {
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
  overflowAffordance(view, x + pad, cw, { fill: ARCHIVE.panel });

  g.fillStyle = UI_EDGE.divider;
  g.fillRect(x + pad, y + 608, cw, 1);

  const fy = y + 628;
  const mid = fy + BTN_H / 2;
  if (v.busy) {
    text(v.msg || '处理中…', x + pad, mid, { size: 14, color: C.ink2, maxW: cw });
  } else if (!v.docId) {
    action(x + pad, fy, 150, BTN_H, '更换文档', () => void startDocFlow(), 'ghost', { size: 15 });
    if (v.pdfPreview) {
      action(x + pad + 160, fy, 150, BTN_H, `第 ${v.pdfPreview.level} 级划分`, () => cyclePdfLevel(v), 'ghost', { disabled: v.pdfPreview.maxLevel < 2 });
      const all = selected.length === available.size;
      action(x + pad + 320, fy, 120, BTN_H, all ? '取消全选' : '全选', () => {
        v.selected = new Set(all ? [] : available);
      }, 'ghost', { size: 15 });
      text(`已选 ${selected.length} / ${available.size} 个单元`, x + pad + 458, mid, { size: 14, color: C.dim });
      action(x + w - pad - 176, fy, 176, BTN_H, selected.some(i => v.topics[i].missingPageIds?.length) ? '填写定位页码' : '保存目录并选章',
        () => void continuePdfImport(v), 'primary', { disabled: !selected.length });
    }
  } else if (v.imported) {
    if (available.size) {
      const allSelected = selected.length === available.size;
      action(x + pad, fy, 120, BTN_H, allSelected ? '取消全选' : '全选', () => {
        v.selected = new Set(allSelected ? [] : available);
      }, 'ghost', { size: 15 });
    }
    text(blocked ? '文档任务进行中' : `已选 ${selected.length} 个主题`, x + pad + (available.size ? 136 : 0), mid,
      { size: 14, color: C.dim });
    // 两种状态下都是「重置 → 删除文档」，按钮顺序不再随是否已导入翻转。
    action(x + pad + 300, fy, 76, BTN_H, '重置', () => requestDocumentAction('reset'), 'ghost', { size: 15 });
    action(x + pad + 388, fy, 96, BTN_H, '删除文档', () => requestDocumentAction('delete'), 'ghost', { size: 15 });
    action(x + w - pad - 176, fy, 176, BTN_H, '生成所选主题', () => void generateSelectedTopics(v, selected), 'primary', {
      disabled: !selected.length || !v.canAgentic,
    });
  } else {
    if (planned) {
      action(x + w - pad - 176, fy, 176, BTN_H, '确认主题划分', () => void approvePlan(v), 'primary');
    } else if (v.docId) {
      action(x + w - pad - 176, fy, 176, BTN_H, '划分主题', () => void replan('auto'), 'primary');
    }
    if (v.docId && v.canAgentic) {
      const controlX = x + pad + 158;
      const canAdjust = !v.busy && !v.imported;
      action(controlX, fy, 36, BTN_H, '−', () => adjustAgenticWindow(-1000), 'ghost', {
        size: 18, disabled: !canAdjust || v.agenticWindow <= MIN_AGENTIC_WINDOW,
      });
      menuFace(controlX + 42, fy, 80, BTN_H);
      text(`${v.agenticWindow.toLocaleString()} 字`, controlX + 82, mid,
        { size: 13, weight: 600, color: C.ink, align: 'center' });
      action(controlX + 128, fy, 36, BTN_H, '+', () => adjustAgenticWindow(1000), 'ghost', {
        size: 18, disabled: !canAdjust || v.agenticWindow >= MAX_AGENTIC_WINDOW,
      });
      const overlapX = controlX + 176;
      const overlapText = v.agenticOverlapChars.toLocaleString();
      text('重叠', overlapX, mid, { size: 13, color: C.ink2 });
      drawField(overlapX + 38, fy, 120, BTN_H, v.agenticOverlapInput?.value ?? '', {
        label: '重叠字符数', placeholder: overlapText, rightGap: 34, numeric: true,
        maxLength: String(MAX_AGENTIC_WINDOW).length,
        update: canAdjust ? value => { v.agenticOverlapInput = { value }; } : undefined,
      });
      text('字符', overlapX + 146, mid, { size: 13, color: C.dim, align: 'right' });
      action(overlapX + 164, fy, 96, BTN_H, '模型分章', () => void replan('agentic'), 'ghost', {
        size: 15, disabled: !canAdjust,
      });
    }
    action(x + pad, fy, 150, BTN_H, '更换文档', () => void startDocFlow(), 'ghost', { size: 15 });
    action(x + pad + 600, fy, 76, BTN_H, '重置', () => requestDocumentAction('reset'), 'ghost', { size: 15 });
    action(x + pad + 688, fy, 96, BTN_H, '删除文档', () => requestDocumentAction('delete'), 'ghost', { size: 15 });
  }

  if (!v.busy) {
    const tip = v.docId && !v.canAgentic ? '请在「设置 › 出题模型」配置模型' : '';
    g.font = font(15, 400, FONT_UI);
    wrapText([v.msg, tip].filter(Boolean).join(' · '), cw).slice(0, 2)
      .forEach((ln, i) => hint(ln, x + pad, y + 700 + i * 20, v.ok));
  }
}

export function drawSettingsPanel(showLibraryTools: boolean) {
  const p = G.panel;
  if (p.k !== 'settings') return;
  if (p.shortcuts) return drawShortcutSettings(p.shortcuts);
  if (p.display) return drawDisplaySettings(p.msg);
  if (showLibraryTools && p.form) return drawModelForm(p.form, p.msg, p.ok);
  const w = 720;
  const rowH = 66;
  const rows = [
    {
      name: '玩法说明',
      icon: 'book',
      run: () => { G.panel = { k: 'help', fromSettings: { msg: p.msg, ok: p.ok } }; },
    },
    ...(showLibraryTools ? [{
      name: '出题模型',
      icon: 'settings' as const,
      status: serviceReady() ? serviceModelName() || '默认模型' : '未配置',
      run: openModelForm,
    }] : []),
    { name: '显示', icon: 'monitor', run: openDisplaySettings },
    { name: '快捷键', icon: 'keyboard', run: () => { p.shortcuts = {}; } },
    {
      name: '游戏音效',
      icon: 'sound',
      toggle: battleSoundEnabled(),
      run: toggleBattleSound,
    },
    { name: '背景音乐', icon: 'music', toggle: musicEnabled(), run: toggleMusic },
  ] as const;
  const rowSpace = rows.length * (rowH + MENU_GAP) - MENU_GAP;
  const h = 102 + rowSpace + 20 + (p.msg ? 78 : 40);
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  workbench(x, y, w, h, '设置', 'settings');
  text('v0.4.0 · MIT License', x + w - 90, y + 44, { size: 14, color: C.dim, align: 'right' });
  const start = x + MENU_PAD, width = w - 2 * MENU_PAD;
  rows.forEach((r, i) => {
    const sound = 'toggle' in r;
    const top = y + 102 + i * (rowH + MENU_GAP) + (sound ? 20 : 0);
    const cy = top + rowH / 2, right = start + width;
    const lit = hover(start, top, width, rowH);
    if (r.icon === 'sound') cutRule(start, top - 15, width);
    menuFace(start, top, width, rowH, lit);
    drawArtIcon(r.icon, start + 32, cy, 26, lit ? C.numRule : PRINT.parchment);
    text(r.name, start + 60, cy, { size: 19, weight: 600 });
    if (!sound) {
      if ('status' in r) text(r.status, right - 58, cy, {
        size: 16, align: 'right', color: C.ink2, maxW: width - 270,
      });
      drawArtIcon('forward', right - 30, cy, 24, lit ? C.numRule : C.ink2);
      onClick(start, top, width, rowH, r.run, r.name);
      return;
    }
    const channel = r.run === toggleMusic ? 'music' : 'effects';
    const value = volume(channel);
    const left = start + 195, track = width - 390;
    const sliding = hover(left - 14, top, track + 28, rowH);
    const ink = r.toggle ? C.numRule : C.dim;
    fader(left, cy, track, value, r.toggle, sliding);
    text(`${value}%`, right - 115, cy, { size: 18, weight: 600, family: FONT_NUM, align: 'right', color: ink });
    const tx = right - 90;
    const switching = hover(tx - 10, top, 100, rowH) || hover(start, top, left - 14 - start, rowH);
    switchPlate(tx, cy, r.toggle, switching);
    text(r.toggle ? '开' : '关', tx + (r.toggle ? 22 : 50), cy, { size: 16, weight: 600, align: 'center' });
    onClick(start, top, left - 14 - start, rowH, r.run, r.name);
    onClick(tx - 10, top, 100, rowH, r.run, r.name + '开关');
    onDrag(left - 14, top, track + 28, rowH,
      () => setVolume(channel, (pointer.x - left) / track * 100), `${r.name}音量`);
  });

  const fy = y + h - 36;
  if (p.msg) {
    g.font = font(15, 400, FONT_UI);
    const lines = wrapText(p.msg, w - MENU_PAD * 2).slice(0, 2);
    lines.forEach((ln, i) => hint(ln, x + MENU_PAD, fy - (lines.length - 1 - i) * 21, p.ok));
  }
}

function drawDisplaySettings(msg: string) {
  const w = 720, h = msg ? 432 : 390;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + MENU_PAD, width = w - MENU_PAD * 2;
  workbench(x, y, w, h, '显示', 'monitor');
  const fullscreen = !!document.fullscreenElement;
  action(left, y + 106, width, BTN_H, fullscreen ? '退出全屏' : '进入全屏',
    () => { void toggleFullscreen(); }, 'primary');

  legend('渲染分辨率', left, y + 193, width);
  const current = renderResolution();
  const optionWidth = (width - MENU_GAP) / 2;
  RENDER_RESOLUTIONS.forEach((option, i) => {
    const ox = left + (i % 2) * (optionWidth + MENU_GAP);
    const oy = y + 225 + Math.floor(i / 2) * 64;
    const { width: renderWidth, height } = resolutionSize(option);
    const label = `${renderWidth} × ${height}`;
    const on = option === current, lit = hover(ox, oy, optionWidth, 54);
    const top = controlFace(ox, oy, optionWidth, 54, on ? 'selected' : 'ghost', lit);
    text(label, ox + 31, top + 27, { size: 20, family: FONT_NUM, weight: on ? 700 : 500 });
    if (on) hudMark('right', ox + optionWidth - 39, top + 27, .86);
    onClick(ox, oy, optionWidth, 54, () => setRenderResolution(option), label);
  });
  if (msg) hint(msg, left, y + h - 44, false, width);
}

function drawModelForm(f: ModelForm, msg: string, ok: boolean) {
  const w = 720, h = f.picking ? 660 : f.connection ? 552 : 466;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + MENU_PAD, width = w - MENU_PAD * 2, right = left + width;
  const bottom = y + h - 72;
  workbench(x, y, w, h, f.picking ? '选择模型' : '出题模型', 'settings');
  g.fillStyle = UI_EDGE.divider;
  g.fillRect(left, bottom - 22, width, 1);
  if (msg) hint(msg, left, bottom - 44, ok, width);
  const disabled = !!f.busy;
  if (f.picking) {
    const query = f.search.trim().toLowerCase();
    const ids = query ? f.ids.filter(id => id.toLowerCase().includes(query)) : f.ids;
    const pages = Math.max(1, Math.ceil(ids.length / 7));
    drawField(left, y + 102, width - 128, BTN_H, f.search, {
      label: '搜索模型', placeholder: '搜索模型名称', maxLength: 512,
      update: value => { f.search = value; f.page = 0; },
    });
    action(right - 116, y + 102, 116, BTN_H, '刷新列表', () => void requestModel('models', true), 'ghost', { disabled });
    ids.slice(f.page * 7, f.page * 7 + 7).forEach((id, i) => {
      const active = id === f.model.value.trim();
      action(left, y + 166 + i * 51, width, BTN_H, id, () => chooseModel(f, id), active ? 'primary' : 'ghost', { disabled, size: 15 });
    });
    if (!ids.length) text('没有匹配的模型，可返回手动填写', left + width / 2, y + 320, { align: 'center', color: C.dim, size: 16 });
    text(`共 ${ids.length} 个模型`, left, bottom + BTN_H / 2, { size: 15, color: C.ink2 });
    action(right - 310, bottom, 100, BTN_H, '上一页', () => { f.page--; }, 'ghost', { disabled: !f.page || disabled });
    text(`${f.page + 1} / ${pages}`, right - 155, bottom + BTN_H / 2, { size: 15, align: 'center' });
    action(right - 100, bottom, 100, BTN_H, '下一页', () => { f.page++; }, 'ghost', { disabled: f.page + 1 >= pages || disabled });
    return;
  }
  const field = (index: number, top: number, label: string, placeholder: string, gap: number) => {
    const value = modelFields(f)[index].value;
    const fw = width - gap;
    text(label, left, top - 18, { size: 16, weight: 600, color: C.ink2 });
    drawField(left, top, fw, BTN_H, value, {
      label, placeholder, masked: index === 2 && !f.reveal, rightGap: 36,
      maxLength: MODEL_FIELD_LIMITS[index], update: disabled ? undefined : v => editModel(f, index, v),
    });
    if (value && !disabled) {
      const cx = left + fw - 20;
      text('×', cx, top + BTN_H / 2, { align: 'center', size: 19, color: hover(cx - 16, top, 32, BTN_H) ? C.gold : C.dim });
      onClick(cx - 16, top, 32, BTN_H, () => editModel(f, index, ''), '清空' + label);
    }
  };
  field(1, y + 122, '模型名称', '填写模型 ID，或从列表选择', 136);
  action(right - 124, y + 122, 124, BTN_H, f.ids.length ? '选择模型' : '获取模型', () => void requestModel('models'), 'ghost', { disabled });
  field(2, y + 208, '密钥', serviceReady() ? '地址不变时，留空沿用已保存密钥' : '输入 API 密钥', 136);
  action(right - 124, y + 208, 124, BTN_H, f.reveal ? '隐藏密钥' : '显示密钥', () => { f.reveal = !f.reveal; }, 'ghost', { disabled });
  const cy = y + 288;
  text(f.connection ? '▾' : '▸', left + 8, cy, { size: 18, color: C.gold });
  text('连接设置', left + 26, cy, { size: 16, color: hover(left, cy - 18, width, 36) ? C.gold : C.ink });
  if (!f.connection) text(f.base.value || '填写接口地址', right, cy, { size: 14, color: C.dim, align: 'right', maxW: width - 144 });
  onClick(left, cy - 18, width, 36, () => { f.connection = !f.connection; }, '连接设置');
  if (f.connection) field(0, y + 346, '接口地址', 'https://api.deepseek.com/v1', 0);
  if (!msg) text('测试会发送一条简短消息，可能产生少量费用。', left, bottom - 44, { size: 14, color: C.dim });
  action(left, bottom, 132, BTN_H, '测试连接', () => void requestModel('test'), 'ghost', { disabled });
  action(right - 124, bottom, 124, BTN_H, '保存', () => void requestModel('save'), 'primary', { disabled });
}
