import type { Question } from '../../core/model';
import { viewport } from '../../gfx/canvas';
import { drawMarkdown, layoutMarkdown } from '../../gfx/markdown';
import { ARCHIVE, C, FONT_NUM, UI_EDGE, withAlpha } from '../../gfx/theme';
import { paperFace } from '../../gfx/foreground';
import { cutRule, action, text } from '../../gfx/ui';
import { consumeModalWheel, onBlock, onDismiss } from '../../input';
import {
  menuFrame, overflowAffordance, resetScroll, scrollArea,
  MENU_BUTTON_H, MENU_H, MENU_PAD, MENU_W, MENU_X, MENU_Y,
} from './common';

const DETAIL = 'answers:detail';
export const resetAnswerReviewScroll = () => resetScroll(DETAIL);

interface ReviewEntry {
  type: 'answer' | 'reset';
  qid: string;
  topic?: string;
  right?: boolean;
  choice?: number;
}

interface QuestionLookup { question?: Question; missing?: string; retry?: () => void }

export interface AnswerReview<T extends ReviewEntry> {
  entries: readonly T[];
  index: number;
  loading?: boolean;
  retry?: () => void;
}

export function selectReviewEntry(run: AnswerReview<ReviewEntry>, index: number) {
  if (index < 0 || index >= run.entries.length) return;
  run.index = index;
  resetAnswerReviewScroll();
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
  const letterW = question.noShuffle ? 36 : 0;
  const options = answer ? question.options.map((value, i) => {
    const correct = i === question.answer, chosen = i === choice;
    const mark = correct && chosen ? '正确答案 · 你的选择' : correct ? '正确答案' : chosen ? '你的选择' : '';
    const letter = question.noShuffle ? String.fromCharCode(65 + i) : '';
    const md = layoutMarkdown(value, width - 2 * optionPad - letterW - (mark ? 200 : 0), 21);
    return { md, letter, mark, color: correct ? C.green : C.red, h: Math.max(60, md.h + 24) };
  }) : [];
  const explain = layoutMarkdown(answer ? question.explain : '', width, 21);
  const hint = !answer ? '' : !choiceKnown ? '这条记录未保留所选选项。'
    : typeof answer.right === 'boolean' && (choice === question.answer) !== answer.right ? '当前题库答案与历史判定不同。' : '';
  const contentH = stem.h + 24 + options.reduce((sum, o) => sum + o.h + 10, 0)
    + (hint ? 34 : 0) + (explain.h ? explain.h + 52 : 0);
  const view = scrollArea(left, top, width, viewH, contentH, DETAIL, wheel);
  drawMarkdown(stem, left, view.y);
  let cy = view.y + stem.h + 24;
  for (const opt of options) {
    paperFace(left, cy, width, opt.h, ARCHIVE.inset, opt.mark ? withAlpha(opt.color, 0.58) : UI_EDGE.control);
    const mid = cy + opt.h / 2;
    if (opt.letter) text(opt.letter, left + optionPad, mid, { size: 19, color: C.ink2, family: FONT_NUM });
    drawMarkdown(opt.md, left + optionPad + letterW, mid - opt.md.h / 2);
    if (opt.mark) text(opt.mark, left + width - optionPad, mid, { size: 18, weight: 600, color: opt.color, align: 'right' });
    cy += opt.h + 10;
  }
  if (hint) {
    text(hint, left, cy + 15, { size: 16, color: C.dim, maxW: width });
    cy += 34;
  }
  if (explain.h) {
    text('解析', left, cy + 20, { size: 20, weight: 600, color: C.ink });
    drawMarkdown(explain, left, cy + 42, C.ink2);
  }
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
  if (run.retry) {
    text(run.entries.length ? '仅显示本机待同步记录' : '本局记录暂时无法读取', left, y + 172,
      { size: 14, color: C.dim });
    action(left + width - 112, y + 150, 112, MENU_BUTTON_H, '重试记录', run.retry, 'ghost', { size: 14 });
  }
  const record = run.entries[run.index];
  if (!record) {
    if (!run.retry) text(empty, left, y + 172, { size: 16, color: C.dim });
    return;
  }
  const top = y + (run.retry ? 230 : 184), footer = y + h - 76;
  drawQuestionDetail(record, lookup(record), left, top, width, footer - 26 - top, wheel);
  cutRule(left, footer - 16, width, C.lineHi, 0.4);
  const mid = x + w / 2;
  action(mid - 176, footer, 112, MENU_BUTTON_H, '上一题', () => selectReviewEntry(run, run.index - 1),
    'ghost', { size: 18, disabled: run.index === 0 });
  text(`${run.index + 1} / ${run.entries.length}`, mid, footer + MENU_BUTTON_H / 2,
    { size: 18, family: FONT_NUM, align: 'center', color: C.ink2 });
  action(mid + 64, footer, 112, MENU_BUTTON_H, '下一题', () => selectReviewEntry(run, run.index + 1),
    'ghost', { size: 18, disabled: run.index === run.entries.length - 1 });
}
