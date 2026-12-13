import type { Question, ReviewGroups } from '../../core/model';
import { viewport } from '../../gfx/canvas';
import { drawMarkdown, layoutMarkdown } from '../../gfx/markdown';
import { ARCHIVE, C, CARD_PAPER, FONT_NUM } from '../../gfx/theme';
import { paperFace } from '../../gfx/foreground';
import { cutRule, action, iconAction, text } from '../../gfx/ui';
import { consumeModalWheel, hover, onBlock, onClick, onDismiss } from '../../input';
import {
  menuFace, menuFrame, overflowAffordance, resetScroll, scrollArea,
  MENU_BUTTON_H, MENU_H, MENU_PAD, MENU_W, MENU_X, MENU_Y,
} from './common';

type Group = 'wrong' | 'right' | 'reset';
const groupNames = { wrong: '错题', right: '答对', reset: '重置' };
const groupKeys: Group[] = ['wrong', 'right', 'reset'];
const LIST = 'answers:list';
const DETAIL = 'answers:detail';
export function resetAnswerReviewScroll() { resetScroll(DETAIL); resetScroll(LIST); }

interface ReviewEntry {
  type: 'answer' | 'reset';
  qid: string;
  topic?: string;
  right?: boolean;
  choice?: number;
  optionOrder?: number[];
}

const listW = 276;
const titleInset = 50;
const titleLayouts = new WeakMap<ReviewEntry, ReturnType<typeof layoutMarkdown>>();

// 历史题库可能还在加载，只缓存已经取得的完整题干。
function listTitle<T extends ReviewEntry>(entry: T, lookup: (record: T) => QuestionLookup) {
  const cached = titleLayouts.get(entry);
  if (cached) return cached;
  const question = lookup(entry).question;
  const layout = layoutMarkdown(question?.q ?? entry.topic ?? entry.qid, listW - titleInset - 12, 16, 500);
  if (question) titleLayouts.set(entry, layout);
  return layout;
}

interface QuestionLookup { question?: Question; missing?: string; retry?: () => void }

export interface AnswerReview<T extends ReviewEntry> {
  groups: ReviewGroups<T>;
  index: number;
  attempt: number;
  filter?: Group;
  loading?: boolean;
  retry?: () => void;
}

function selectReviewEntry(run: AnswerReview<ReviewEntry>, index: number) {
  run.index = index;
  run.attempt = 0;
  resetScroll(DETAIL);
}

function drawQuestionDetail(record: ReviewEntry, { question, missing, retry }: QuestionLookup, left: number, top: number, width: number, viewH: number, wheel: number) {
  const answer = record.type === 'answer' ? record : undefined;
  const verdict = answer ? answer.right ? '答对' : '答错' : '已重置';
  const topic = question?.topicTitle ?? question?.topic ?? record.topic ?? '';
  const topicInset = answer ? 60 : 80;
  text(verdict, left, top - 24, { size: 19, weight: 700, color: answer ? answer.right ? C.green : C.red : C.dim });
  text(topic, left + topicInset, top - 24, { size: 18, color: C.dim, maxW: width - topicInset });
  if (!question) {
    text(missing ?? '原题库中已找不到这道题。', left, top + 14, { size: 18, color: C.dim, maxW: width });
    if (retry) action(left, top + 40, 96, MENU_BUTTON_H, '重试', retry, 'ghost', { size: 17 });
    return;
  }

  // 作答日志存的是洗牌前的 1-based 选项下标，不是玩家当时看到的字母。
  const choice = (answer?.choice ?? 0) - 1;
  const choiceKnown = Number.isInteger(choice) && choice >= 0 && choice < question.options.length;
  const stem = layoutMarkdown(question.q, width, 28, 600);
  const optionPad = 20;
  const order = answer?.optionOrder;
  const hasOrder = Array.isArray(order) && order.length === question.options.length
    && question.options.every((_, i) => order.includes(i));
  const letterW = hasOrder || question.noShuffle ? 36 : 0;
  const options = answer ? question.options.map((_, position) => {
    const i = hasOrder ? order[position] : position;
    const correct = i === question.answer, chosen = i === choice;
    const mark = correct && chosen ? '正确答案 · 你的选择' : correct ? '正确答案' : chosen ? '你的选择' : '';
    const letter = letterW ? String.fromCharCode(65 + position) : '';
    const md = layoutMarkdown(question.options[i], width - 2 * optionPad - letterW - (mark ? 200 : 0), 21);
    return { md, letter, mark, color: correct ? CARD_PAPER.heal : CARD_PAPER.attack, h: Math.max(60, md.h + 24) };
  }) : [];
  const hint = !answer ? '' : !choiceKnown ? '这条记录未保留所选选项。'
    : typeof answer.right === 'boolean' && (choice === question.answer) !== answer.right ? '当前题库答案与历史判定不同。' : '';
  const contentH = stem.h + 24 + options.reduce((sum, o) => sum + o.h + 10, 0)
    + (hint ? 34 : 0);
  const view = scrollArea(left, top, width, viewH, contentH, DETAIL, wheel);
  drawMarkdown(stem, left, view.y);
  let cy = view.y + stem.h + 24;
  for (const opt of options) {
    paperFace(left, cy, width, opt.h, opt.mark ? CARD_PAPER.hi : CARD_PAPER.lit, opt.mark ? opt.color : CARD_PAPER.edge);
    const mid = cy + opt.h / 2;
    if (opt.letter) text(opt.letter, left + optionPad, mid, { size: 19, color: CARD_PAPER.body, family: FONT_NUM });
    drawMarkdown(opt.md, left + optionPad + letterW, mid - opt.md.h / 2, CARD_PAPER.ink);
    if (opt.mark) text(opt.mark, left + width - optionPad, mid, { size: 18, weight: 600, color: opt.color, align: 'right' });
    cy += opt.h + 10;
  }
  if (hint) text(hint, left, cy + 15, { size: 16, color: C.dim, maxW: width });
  view.restore();
  overflowAffordance(view, left, width, { fill: ARCHIVE.panel });
}

export function drawAnswerReview<T extends ReviewEntry>(
  run: AnswerReview<T>, subtitle: string, close: () => void, lookup: (record: T) => QuestionLookup,
  empty = '本局暂无可查看的记录',
) {
  const x = MENU_X, y = MENU_Y, w = MENU_W, h = MENU_H;
  const left = x + MENU_PAD, width = w - 2 * MENU_PAD;
  onDismiss(viewport.x, viewport.y, viewport.w, viewport.h, close, '作答详情遮罩');
  onBlock(x, y, w, h, '作答详情窗口');
  menuFrame(x, y, w, h, '作答详情', { sub: subtitle, exit: { kind: 'close', run: close } });

  const wheel = consumeModalWheel();
  if (run.loading) {
    text('正在读取本局记录…', left, y + 172, { size: 16, color: C.dim });
    return;
  }
  const { groups } = run;
  const first = groupKeys.find(key => groups[key].length);
  if (run.retry) {
    text(first ? '仅显示本机待同步记录' : '本局记录暂时无法读取', left, y + 172,
      { size: 14, color: C.dim });
    action(left + width - 112, y + 150, 112, MENU_BUTTON_H, '重试记录', run.retry, 'ghost', { size: 14 });
  }
  const tabs = groups.reset.length ? groupKeys : groupKeys.slice(0, 2);
  const filter = run.filter ?? first ?? 'wrong';
  const entries = groups[filter];
  const tabY = y + (run.retry ? 204 : 112);
  tabs.forEach((key, i) => {
    const tx = left + 126 * i, selected = filter === key;
    const color = key === 'wrong' ? C.red : key === 'right' ? C.green : C.gold;
    const lit = hover(tx, tabY, 116, 38);
    text(groupNames[key] + '  ' + groups[key].length, tx + 58, tabY + 17,
      { size: 18, weight: 600, color: selected ? color : lit ? C.ink : C.dim, align: 'center', maxW: 112 });
    if (selected) cutRule(tx, tabY + 37, 116, color, 1);
    else onClick(tx, tabY, 116, 38, () => {
      run.filter = key;
      run.index = run.attempt = 0;
      resetAnswerReviewScroll();
    }, '查看' + groupNames[key]);
  });
  const current = entries[run.index];
  const record = current?.attempts[run.attempt];
  if (!record) {
    if (!run.retry) text(first ? '暂无' + groupNames[filter] + '记录' : empty, left, tabY + 88, { size: 18, color: C.dim });
    return;
  }
  const count = current.attempts.length;
  if (count > 1) {
    const gap = 78 + (String(count).length - 1) * 12;
    const cx = left + width - gap - 38;
    const change = (step: number) => { run.attempt += step; resetScroll(DETAIL); };
    iconAction(cx - gap - 38, tabY, 38, 38, 'back', '上一次作答', () => change(1), { disabled: run.attempt === count - 1 });
    text('第 ' + (count - run.attempt) + ' / ' + count + ' 次作答', cx, tabY + 19,
      { size: 17, color: C.ink2, align: 'center', maxW: gap * 2 - 10 });
    iconAction(cx + gap, tabY, 38, 38, 'forward', '下一次作答', () => change(-1), { disabled: run.attempt === 0 });
  }
  const footer = y + h - 76, top = tabY + 62, bottom = footer - 26;
  let contentH = 0;
  const rows = entries.map(({ attempts, misses }) => {
    const title = listTitle(attempts[0], lookup);
    const row = { title, misses, offset: contentH, h: Math.max(44, title.h + 20) + (misses ? 22 : 0) };
    contentH += row.h + 4;
    return row;
  });
  const list = scrollArea(left, top, listW, bottom - top, contentH, LIST, wheel);
  for (let i = 0; i < rows.length; i++) {
    const { title, misses, offset, h } = rows[i];
    const ry = list.y + offset;
    if (ry >= bottom) break;
    const sy = Math.max(ry, top), end = Math.min(ry + h, bottom);
    if (end <= sy) continue;
    const selected = i === run.index;
    if (selected || hover(left, sy, listW, end - sy)) menuFace(left, ry, listW, h, !selected, selected);
    text(String(i + 1).padStart(2, '0'), left + 12, ry + 22, { size: 15, family: FONT_NUM, color: selected ? C.gold : C.dim, maxW: 34 });
    drawMarkdown(title, left + titleInset, ry + 10, selected ? C.ink : C.ink2);
    if (misses) text('累计答错 ' + misses + ' 次', left + titleInset, ry + h - 19, { size: 15, color: C.red });
    onClick(left, sy, listW, end - sy, () => selectReviewEntry(run, i), '查看第' + (i + 1) + '题');
  }
  list.restore();
  overflowAffordance(list, left, listW);
  const page = (index: number) => {
    const row = rows[index];
    if (!row) return;
    selectReviewEntry(run, index);
    const rowY = row.offset - list.cur;
    if (rowY < 0 || row.h >= list.h) list.scrollBy(rowY);
    else if (rowY + row.h > list.h) list.scrollBy(rowY + row.h - list.h);
  };
  const detailX = left + listW + 38;
  drawQuestionDetail(record, lookup(record), detailX, top + 32, left + width - detailX, bottom - top - 32, wheel);
  cutRule(left, footer - 16, width, C.lineHi, 0.4);
  const mid = x + w / 2;
  action(mid - 176, footer, 112, MENU_BUTTON_H, '上一题', () => page(run.index - 1),
    'ghost', { size: 18, disabled: run.index === 0 });
  text(`${run.index + 1} / ${entries.length}`, mid, footer + MENU_BUTTON_H / 2,
    { size: 18, family: FONT_NUM, align: 'center', color: C.ink2 });
  action(mid + 64, footer, 112, MENU_BUTTON_H, '下一题', () => page(run.index + 1),
    'ghost', { size: 18, disabled: run.index === entries.length - 1 });
}
