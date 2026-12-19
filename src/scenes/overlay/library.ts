import { g, roundRect, VH, VW, wrapText } from '../../gfx/canvas';
import { ARCHIVE, C, FONT_NUM, font, FONT_UI } from '../../gfx/theme';
import { cutRule, action, BTN_H_SM, text } from '../../gfx/ui';
import { paperFace } from '../../gfx/foreground';
import { drawArtIcon } from '../../gfx/art/icons';
import { AccordionMotion } from '../../gfx/motion';
import { drawMarkdown, drawMarkdownTitle, layoutMarkdown } from '../../gfx/markdown';
import { hover, onClick } from '../../input';
import { panelOf } from '../../core/infra';
import {
  hasImportedPlan, bankTopicTitle, clearQuestionMemory, countQuestions, libraryCatalog, masteredCount, listBanks, listDocuments, practiceRows,
  bankSnapshot, type BankRow,
} from '../../core/library';
import type { BankPage, Panel, Question, QuestionBank, QuestionSourceSection, QuestionSourceView } from '../../core/model';
import {
  hint, menuFace, menuFrame, menuRow, overflowAffordance, PANEL_W, resetScroll, scrollArea, MENU_BUTTON_H,
  MENU_GAP, MENU_H, MENU_PAD, MENU_ROW_RADIUS, MENU_W, MENU_X, MENU_Y,
} from './common';
import {
  canManageQuestion, openBank, openBankTopic, selectBank, askToDeleteBank, confirmBankDeletion, openQuestionSource,
  closeQuestionSource, openSourceSection,
} from '../packio';
import { startDocFlow, openSavedDocument } from '../plangen';
import { panelExit } from '../navigation';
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
  const bank = row && bankSnapshot(row.id);
  if (row && page && bank) {
    lastPreview = row.id;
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
  const { builtin, standalone, linked, tests } = libraryCatalog(rows);
  const panel = panelOf('pack')!;
  const expanded = testLists.has(panel);
  const bankItem = (bank: BankRow, documentName?: string) => ({
    id: bank.id, name: documentName ?? bank.name,
    detail: `${bank.topics} 个主题 · ${bank.total} 道题`, selected: bank.on,
    run: () => void openBank(bank.id),
  });
  const groups = [
    { label: '内置题库', list: builtin.map(bank => bankItem(bank)) },
    { label: '我的题库', list: [
      ...standalone.map(bank => bankItem(bank)),
      ...linked.map(({ doc, bank }) => {
        if (bank) return bankItem(bank, doc.name);
        const imported = hasImportedPlan(doc);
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
      const mastered = masteredCount(questions, row.id);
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
  const list = practiceRows(bank.byTopic[topic] ?? [], page.bankId);
  packHeading(bankTopicTitle(bank, topic), name);
  let motion = questionMotion.get(page);
  if (!motion) questionMotion.set(page, motion = new AccordionMotion());
  const progress = motion.update(page.question, t);
  const gap = 9;
  const layouts = list.map(row => {
    const { q, ok, bad } = row;
    const amount = progress.get(q.qid) ?? 0;
    const evidence = page.questionSource?.qid === q.qid ? page.questionSource : undefined;
    const layout = amount > 0 ? questionLayout(q, listW, !!(ok + bad), evidence) : null;
    const h = layout ? QUESTION_HEADER_H + Math.round((layout.h - QUESTION_HEADER_H) * amount) : QUESTION_HEADER_H;
    return { row, layout, h, amount };
  });
  const anchor = questionAnchor.get(page);
  const viewH = packY + 688 - listTop;
  let anchorDelta = 0;
  let need = 0;
  for (const item of layouts) {
    // 只在展开时随行高调整：短题露出完整内容，长题从题干开始读。
    if (anchor?.id === item.row.q.qid && page.question === anchor.id) {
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

type PracticeRow = ReturnType<typeof practiceRows>[number];

function qStatusOf({ q, mastered, ok, bad }: PracticeRow) {
  if (q.disabled) return { label: '已停用', color: C.dim };
  if (mastered) return { color: C.green, label: '已掌握' };
  if (ok > 0) return { color: C.gold, label: `${ok} 对 / ${bad} 错` };
  if (bad > 0) return { color: C.red, label: `答错 ${bad}` };
  return null;
}

/** 热区按可见区域裁切，长题目超出一屏后仍能收起、重置。 */
function drawPackQuestion(
  view: { y0: number; y: number; h: number }, x: number, cy: number, w: number, page: BankPage, fromDocument: boolean,
  { row, layout, h: rowH, amount }: {
    row: PracticeRow; layout: ReturnType<typeof questionLayout> | null; h: number; amount: number;
  },
) {
  const hitTop = Math.max(cy, view.y0);
  const hitBottom = Math.min(cy + rowH, view.y0 + view.h);
  if (hitBottom <= hitTop) return;
  const hv = hover(x, hitTop, w, hitBottom - hitTop);
  const { q, ok, bad } = row;
  const st = qStatusOf(row);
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
    drawQuestionSource(page, q, fromDocument, layout, x, oy, w, hitTop, hitBottom);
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

function drawQuestionSource(page: BankPage, q: Question, fromDocument: boolean,
  layout: ReturnType<typeof questionLayout>, x: number, oy: number, w: number, hitTop: number, hitBottom: number) {
  const { ink, mutedInk: faded } = ARCHIVE;
  const left = x + 32;
  const { evidence, extracts } = layout;
  const canClickAt = (y: number) => page.question === q.qid && y >= hitTop && y + BTN_H_SM <= hitBottom;
  if (canClickAt(oy)) {
    action(left, oy, 92, BTN_H_SM, evidence ? '收起原文' : '查看原文',
      () => evidence ? closeQuestionSource(page) : void openQuestionSource(page, q, fromDocument),
      'ghost', { size: 15 });
    if (canManageQuestion(fromDocument, q)) {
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
