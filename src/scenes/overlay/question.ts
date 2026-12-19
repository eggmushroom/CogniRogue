import { fillViewport, g, VH, VW, viewport } from '../../gfx/canvas';
import { C, CARD_PAPER, FONT_NUM, FONT_TITLE, withAlpha } from '../../gfx/theme';
import { cardStock, paperFace } from '../../gfx/foreground';
import { optionLetter } from '../../gfx/battle-ui';
import { hudMark } from '../../gfx/art/run-hud';
import { badge, stud } from './workbench';
import { CARD_SEALS, cutRule, text } from '../../gfx/ui';
import { consumeWheel, hover, onClick, pointer } from '../../input';
import { drawMarkdown, layoutMarkdown } from '../../gfx/markdown';
import type { QuestionMotion } from '../../gfx/motion';
import { clamp, G } from '../../core/infra';
import { cardKind, cardType, defOf, isUpgraded } from '../../core/cards';
import type { Panel } from '../../core/model';
import { overflowAffordance, PANEL_W, resetScroll, scrollArea } from './common';
import { chooseOption, questionCard, questionChoice, returnQuestionCard } from '../battle/question';

const QW = PANEL_W.menu;
const QX = (VW - QW) / 2;

/** 调试/冒烟用：答题面板的显示与几何。 */
type QuizFrame = {
  entry: 'travel' | 'ready';
  optionBottom: number;
  geom: { x: number; y: number; w: number; h: number };
};
let lastFrame: { panel: Panel; frame: QuizFrame } | undefined;
export const quizFrame = () => lastFrame?.panel === G.panel ? lastFrame.frame : null;

const QUIZ_SHEET = '#b7a281';
const QUIZ_FOOTER = 40;
const QUIZ_PAD = 42;
const QUIZ_MARGIN = 64;
const QUIZ_OPTION_INSET = 90;

let lastQuiz: { question: string; options: readonly string[]; layout: ReturnType<typeof layoutQuiz> } | undefined;

function quizPanel(question: string, options: readonly string[]) {
  if (lastQuiz?.options !== options) resetScroll('quiz-body');
  else if (lastQuiz.question === question) return lastQuiz.layout;
  // 题面是出题快照。悬停、滚动和转场时重用布局。
  const layout = layoutQuiz(question, options);
  lastQuiz = { question, options, layout };
  return layout;
}

function layoutQuiz(question: string, options: readonly string[]) {
  const width = QW - QUIZ_PAD * 2;
  const stem = layoutMarkdown(question, width - 12, 31, 700);
  const choices = options.map((option) => {
    const layout = layoutMarkdown(option, width - QUIZ_OPTION_INSET - 54, 23, 500);
    return { layout, h: Math.max(68, layout.h + 28) };
  });
  const headH = 94;
  const gap = 10;
  const contentH = stem.h + 26 + choices.reduce((sum, choice) => sum + choice.h, 0) + Math.max(0, choices.length - 1) * gap;
  const h = clamp(headH + contentH + QUIZ_FOOTER, 420, VH - 2 * QUIZ_MARGIN);
  const y = (VH - h) / 2;
  return { x: QX, y, w: QW, h, stem, choices, gap, contentH,
    bodyY: y + headH, footer: y + h - QUIZ_FOOTER };
}

function dimQuestion(k = 1) {
  const lg = g.createLinearGradient(0, 0, 0, VH);
  lg.addColorStop(0, withAlpha(C.void, 0.40 * k));
  lg.addColorStop(0.55, withAlpha(C.void, 0.48 * k));
  lg.addColorStop(1, withAlpha(C.void, 0.66 * k));
  g.fillStyle = lg;
  fillViewport();
}

export function drawQuestion(panel: Extract<Panel, { k: 'question' }>, entry: QuestionMotion | null) {
  const { idx, q, view } = panel;
  const ent = G.hand[idx];
  if (!ent) return;
  const card = defOf(ent);
  // 题面使用本次出题的快照，选项顺序在作答过程中不变。
  const options = view.options;
  const gm = quizPanel(q.q, options);
  const { x, y, w } = gm;
  const seal = CARD_SEALS[cardKind(card) === 'junk' ? 'junk' : cardType(card)];
  const origin = questionCard();
  const traveling = origin && entry && entry.progress < 1;
  if (import.meta.env.DEV) {
    const frame: QuizFrame = { geom: { x, y, w, h: gm.h }, entry: traveling ? 'travel' : 'ready', optionBottom: gm.footer };
    lastFrame = { panel, frame };
  }
  dimQuestion(entry?.progress ?? 1);
  g.save();
  if (traveling) {
    const p = entry.progress;
    const cx = x + w / 2, cy = y + gm.h / 2;
    const at = { x: origin.x + (cx - origin.x) * p, y: origin.y + (cy - origin.y) * p };
    const blend = clamp((p - 0.25) / 0.5, 0, 1);
    const scale = 1 + (gm.h / origin.h - 1) * p;
    g.translate(at.x, at.y);
    if (blend < 1) {
      g.save();
      g.globalAlpha *= 1 - blend;
      g.rotate(origin.rotation * (1 - p));
      g.scale(scale, scale);
      origin.drawFront();
      g.restore();
    }
    if (blend === 0) { g.restore(); return; }
    g.globalAlpha *= blend;
    const panelScale = (origin.h / gm.h) * (1 - p) + p;
    g.scale(panelScale, panelScale);
    g.translate(-cx, -cy);
  }
  cardStock(x, y, w, gm.h, QUIZ_SHEET, CARD_PAPER.edge, seal.ink);
  const headX = x + QUIZ_PAD;
  paperFace(x + 8, y + 8, w - 16, 62, '#263435', '#9a774b', 0, true);
  badge(seal.icon, headX + 20, y + 39, seal.ink);
  text(card.name, headX + 55, y + 40, {
    size: 23, weight: 700, family: FONT_TITLE, color: isUpgraded(ent) ? C.numRule : '#f7e6c4', maxW: w - 370,
  });
  const line = G.combo;
  if (line && line.cards.length > 1) {
    const right = x + w - QUIZ_PAD;
    const total = line.cards.length;
    text(`${line.at + 1} / ${total}`, right, y + 40,
      { size: 21, family: FONT_NUM, color: C.ink, align: 'right', weight: 600 });
  }
  for (const px of [x + 20, x + w - 20]) stud(px, y + 39);
  const ready = !traveling;
  const choice = questionChoice();
  if (ready && choice !== undefined && choice !== view.answer) {
    text('答错了，点击继续', x + w / 2, y + 39,
      { size: 23, color: '#ffcb99', weight: 700, align: 'center' });
    // 在滚动条之前注册，让长题仍可拖动、滚动查看。
    onClick(viewport.x, viewport.y, viewport.w, viewport.h, () => {
      if (G.panel === panel) returnQuestionCard();
    }, 'quiz-continue');
  }
  cutRule(headX, y + gm.h - 22, w - 2 * QUIZ_PAD, CARD_PAPER.brass, .48);

  drawQuizBody(gm, seal, view.answer, ready);
  g.restore();
}

function drawQuizBody(gm: ReturnType<typeof quizPanel>, seal: typeof CARD_SEALS[keyof typeof CARD_SEALS], correct: number, ready: boolean) {
  const question = G.panel;
  const { x, w, bodyY, footer, gap, stem, choices, contentH } = gm;
  const choice = questionChoice();
  const interactive = ready && choice === undefined;
  const left = x + QUIZ_PAD;
  const width = w - QUIZ_PAD * 2;
  const bodyH = footer - bodyY;
  const view = scrollArea(left, bodyY, width, bodyH, contentH, 'quiz-body', ready ? consumeWheel() : 0);
  drawMarkdown(stem, left + 6, view.y, CARD_PAPER.ink);
  let nextY = view.y + stem.h + 26;

  choices.forEach(({ layout, h: rowH }, i) => {
    const by = nextY;
    nextY += rowH + gap;
    const top = Math.max(by, bodyY);
    const hitH = Math.min(by + rowH, footer) - top;
    if (hitH <= 0) return;
    const mid = by + rowH / 2;
    const hot = interactive && hover(left, top, width, hitH);
    const result = choice === undefined ? undefined : i === correct ? 'right' : i === choice ? 'wrong' : undefined;
    const pressed = hot && pointer.down && pointer.dragDist < 8;
    const accent = result === 'right' ? '#2e6454' : result === 'wrong' ? '#943d2e' : seal.ink;
    const stock = result === 'right' ? '#b7c9a9' : result === 'wrong' ? '#dca58b' : hot ? '#e5d1aa' : '#d5c4a3';
    g.save();
    paperFace(left + 1, by + 1, width - 3, rowH - 3, pressed ? '#cbb58f' : stock,
      result || hot ? accent : '#967853');
    paperFace(left + 14, mid - 21, 42, 40, result || hot ? accent : '#3c3931', CARD_PAPER.brass);
    text(optionLetter(i), left + 35, mid, {
      size: 23, family: FONT_NUM, weight: 700, align: 'center', color: '#ffe7b3',
    });
    g.fillStyle = withAlpha(accent, result || hot ? .85 : .3);
    g.fillRect(left + 70, mid - 16, 1.5, 30);
    drawMarkdown(layout, left + QUIZ_OPTION_INSET, mid - layout.h / 2 - 1, CARD_PAPER.ink);
    if (result) hudMark(result, left + width - 30, mid, 1.08);
    g.restore();
    if (interactive) onClick(left, top, width, hitH, () => {
      if (G.panel !== question) return;
      chooseOption(i);
      if (i === correct) return;
      // 长题中正解可能在视口之外，只滚动到足以读到正确选项的位置。
      const target = choices[correct];
      const start = stem.h + 26 + choices.slice(0, correct).reduce((sum, row) => sum + row.h + gap, 0);
      if (start < view.cur || target.h > bodyH) view.scrollBy(start - view.cur);
      else if (start + target.h > view.cur + bodyH) view.scrollBy(start + target.h - view.cur - bodyH);
    }, 'opt', i);
  });
  view.restore();
  overflowAffordance(view, left, width, { interactive: ready, fill: QUIZ_SHEET });
}
