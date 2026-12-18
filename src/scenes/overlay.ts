import { fillViewport, g, VH, VW, viewport, wrapText } from '../gfx/canvas';
import { ARCHIVE, C, CARD_PAPER, font, FONT_NUM, FONT_TITLE, FONT_UI, withAlpha } from '../gfx/theme';
import { cardStock, paperFace } from '../gfx/foreground';
import { optionLetter } from '../gfx/battle-ui';
import { hudMark } from '../gfx/art/run-hud';
import { badge, legend, stud, workbench } from './overlay/workbench';
import { action, BTN_H, CARD_SEALS, choiceCard, cutRule, drawCard, text } from '../gfx/ui';
import { drawPowerIcon, relicTint } from '../gfx/art/powers';
import { drawArtIcon } from '../gfx/art/icons';
import { playBattleSound } from '../gfx/battle-audio';
import { consumeWheel, hover, onClick, pointer } from '../input';
import { drawMarkdown, layoutMarkdown } from '../gfx/markdown';
import { easeOut } from '../gfx/geom';
import { reduceMotion, type QuestionMotion } from '../gfx/motion';
import { BAL, MODES, POWER_BY_ID } from '../core/model';
import { clamp, G, shuffle } from '../core/infra';
import { bankTopicTitle, isRetired, sourceBank } from '../core/library';
import {
  BASICS, basicDeck, cardKind, cardType, defOf, isUpgraded, upgradedId,
  rulesStatic, UP_MARK,
} from '../core/cards';
import { basicsSummary, planStrike } from '../core/combat/strike';
import {
  ackCardGet, ackPower, cancelPreview, cardPickSlots,
  acknowledgeStageReward, confirmReturnHome, copyPickedCard, forgetCard,
  previewUpgrade,
  runSaveFailed, runSaveInfo, startReview, startStudy, skipReward, takeCard, upgradeCard,
} from '../core/journey';
import type { CardPickMode, Panel, Question, QView } from '../core/model';
import { drawPackPanel, drawPlanPanel, drawSettingsPanel } from './overlay/library';
import { confirmFrame, hint, menuFace, menuFrame, overflowAffordance, PANEL_W, resetScroll, scrollArea } from './overlay/common';
import { drawEndTest, drawTestDeck, TEST_CATALOG_SCROLL } from './overlay/test';
import { drawRelicDetail, drawRelicList, RELIC_SCOPE } from './overlay/relics';
import { drawReport } from './report';
import { drawGrowth } from './growth';
import { chooseOption, questionCard, questionChoice, returnQuestionCard } from './battle';
import { drawAnswerReview } from './overlay/answer-review';
import { panelExit } from './navigation';
import { pulseDeck } from './run-hud';

let openPickMode: CardPickMode | undefined;

export function drawOverlay(t: number, entry: QuestionMotion | null, age: number, showLibraryTools: boolean) {
  const p = G.panel;
  const pickMode = p.k === 'cardpick' ? p.mode : undefined;
  if (pickMode !== openPickMode) {
    if (pickMode) resetScroll(`pick:${pickMode}`);
    openPickMode = pickMode;
  }
  quizFrameInfo = quizIdleFrame;
  switch (p.k) {
    case 'question': return drawQuestion(p.idx, p.q, p.view, entry);
    case 'answer-review': {
      const partial = G.runAnswers.length < G.runOk + G.runBad;
      return drawAnswerReview(p, partial ? '本局作答 · 旧存档明细不完整' : '本局作答',
        () => panelExit()?.run(), ({ qid }) => ({ question: G.runQuestions.find(q => q.qid === qid) }),
        '旧存档未保留作答明细，继续答题后可在此查看。');
    }
    case 'boon': return drawBoon(p.msg);
    case 'topic': return drawTopics(p);
    case 'test-deck': return drawTestDeck(p);
    case 'test-end': return drawEndTest(p);
    case 'run-home': return drawRunHome(p);
    case 'reward': return drawReward(age);
    case 'relics': return p.focus ? drawRelicDetail(POWER_BY_ID[p.focus.id], p) : drawRelicList(p);
    case 'powerdrop': return drawPowerDrop(age);
    case 'cardget': return drawCardGet();
    case 'cardpick': return drawCardPick(p.mode);
    case 'deck': return drawGallery('牌组', G.deck);
    case 'pile': return drawGallery(p.kind === 'draw' ? '抽牌堆' : '弃牌堆',
      p.kind === 'draw' ? G.draw.slice().reverse() : [...G.discard, ...G.spentCards]);
    case 'help': return drawHelp();
    case 'pack': return drawPackPanel(t);
    case 'settings': return drawSettingsPanel(showLibraryTools);
    case 'plan': return drawPlanPanel(p.data);
    case 'report': return drawReport(p.data);
    case 'growth': return drawGrowth(p);
    default: return;
  }
}

function drawRunHome(p: Extract<Panel, { k: 'run-home' }>) {
  const w = PANEL_W.dialog, h = 244;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const note = G.endless ? '本次测试将结束，已提交的答案会保留。'
    : runSaveFailed() || !runSaveInfo() ? '最新进度尚未存档，已提交的答案会保留。'
      : G.screen === 'battle' ? '续玩时从上一处断点开始，本场需要重打。'
        : '已保存断点，可从首页继续。';
  confirmFrame(x, y, w, h, '回到首页？', 'home', note);
  action(x + 34, y + 157, 211, BTN_H, '留下', () => { G.panel = p.from; });
  action(x + 265, y + 157, 211, BTN_H, '确认返回首页', confirmReturnHome, 'primary');
}
/* ── 答题 ─────────────────────────────────────────────────── */

const QW = PANEL_W.menu;
const QX = (VW - QW) / 2;

/** 调试/冒烟用：答题面板的显示与几何。 */
export interface QuizFrameInfo {
  drawn: boolean;
  phase: 'idle' | 'ask';
  entry: 'travel' | 'ready';
  travelAt?: { x: number; y: number };
  optionBottom?: number;
  geom: { x: number; y: number; w: number; h: number };
}
const quizIdleFrame: QuizFrameInfo = {
  drawn: false, phase: 'idle', geom: { x: QX, y: 48, w: QW, h: 700 }, entry: 'ready',
};
let quizFrameInfo = quizIdleFrame;
export const quizFrame = () => quizFrameInfo;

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

function drawQuestion(idx: number, q: Question, view: QView, entry: QuestionMotion | null) {
  const ent = G.hand[idx];
  if (!ent) return;
  const card = defOf(ent);
  // 题面使用本次出题的快照，选项顺序在作答过程中不变。
  const options = view.options;
  const gm = quizPanel(q.q, options);
  const { x, y, w } = gm;
  const seal = CARD_SEALS[cardKind(card) === 'junk' ? 'junk' : cardType(card)];
  const geom = { x, y, w, h: gm.h };
  quizFrameInfo = { drawn: true, phase: 'ask', geom, entry: 'ready', optionBottom: gm.footer };

  const origin = questionCard();
  dimQuestion(entry?.progress ?? 1);
  g.save();
  if (origin && entry && entry.progress < 1) {
    const p = entry.progress;
    const cx = x + w / 2, cy = y + gm.h / 2;
    const at = { x: origin.x + (cx - origin.x) * p, y: origin.y + (cy - origin.y) * p };
    const blend = clamp((p - 0.25) / 0.5, 0, 1);
    const scale = 1 + (gm.h / origin.h - 1) * p;
    quizFrameInfo.entry = 'travel';
    quizFrameInfo.travelAt = at;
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
  const ready = quizFrameInfo.entry === 'ready';
  const choice = questionChoice();
  if (ready && choice !== undefined && choice !== view.answer) {
    const panel = G.panel;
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

/* ── 奖励 ─────────────────────────────────────────────────── */

function drawReward(age: number) {
  const p = G.panel;
  if (p.k !== 'reward') return;
  const isElite = G.node?.type === 'elite';

  const w = PANEL_W.stage;
  const h = 640;
  const x = (VW - w) / 2;
  const y = 130;
  workbench(x, y, w, h, '战斗结束', 'crown', { exit: null, divider: false });
  revealRule(x + 40, y + 77, w - 80, C.lineHi, age);
  legend('选择一张卡加入牌组', x + w / 2 - 245, y + 112, 490);
  let end = x + w - 42;
  if (G.lastBattleXp > 0) {
    text(`+${G.lastBattleXp} XP`, end, y + 45,
      { size: 22, weight: 700, family: FONT_NUM, color: C.cyan, align: 'right' });
    end -= 136;
  }
  if (p.gold) {
    hudMark('coin', end - 84, y + 44, .9);
    text(`+${p.gold}`, end, y + 45, { size: 22, family: FONT_NUM, weight: 700, color: C.numRule, align: 'right' });
  }

  // 张数是活的；四张时按可用宽度等比缩放，保留面板左右两侧的留白。
  const n = p.cards.length;
  const baseCw = 280;
  const baseCh = 356;
  const baseGap = 34;
  const pad = 72;
  const natural = n * baseCw + (n - 1) * baseGap;
  const k = Math.min(1, (w - pad * 2) / Math.max(1, natural));
  const cw = Math.floor(baseCw * k);
  const ch = Math.floor(baseCh * k);
  const gap = Math.floor(baseGap * k);
  const totalW = n * cw + (n - 1) * gap;
  const cx0 = x + (w - totalW) / 2;
  const cy = y + 142 + (baseCh - ch) / 2;

  p.cards.forEach((c, i) => {
    const px = cx0 + i * (cw + gap);
    const still = reduceMotion();
    const settle = still ? 1 : easeOut(clamp((age - i * .04) / .22, 0, 1));
    const baseY = cy + (1 - settle) * 14;
    const lift = still ? 0 : 8;
    const hv = hover(px, baseY - lift, cw, ch + lift);
    const faceY = baseY - (hv ? lift : 0);
    // 预览用牌本身的数值；直接画 c.atk 会和入牌组后的卡面不一致。
    const id = p.ledger ? c.id + UP_MARK : c.id;
    const face = defOf(id);
    g.save();
    g.globalAlpha *= .48 + .52 * settle;
    drawCard(px, faceY, cw, ch, face, planStrike(id, { noBoost: true }), {
      highlighted: hv, up: p.ledger,
    });
    g.restore();
    onClick(px, faceY, cw, ch + (hv ? lift : 0), () => {
      // 精英奖励会接着亮出宝物，优先让掉落提示响一次。
      if (!takeCard(i)) return;
      pulseDeck();
      if (G.panel.k !== 'powerdrop') playBattleSound('select');
    }, 'rewardcard');
  });

  const notes = [p.ledger && '账本：选中的牌自动精炼', isElite && '跳过选牌仍可获得宝物'].filter(Boolean);
  if (notes.length) text(notes.join('  ·  '), VW / 2, y + h - 109, {
    size: 17, color: C.numRule, align: 'center',
  });
  action(x + w / 2 - 110, y + h - 84, 220, 50, '跳过选牌', skipReward, 'ghost', { size: 21, mark: 'forward' });
}

/* ── 宝物掉落 ─────────────────────────────────────────────── */

function revealRule(x: number, y: number, w: number, color: string, age: number) {
  const k = reduceMotion() ? 1 : easeOut(clamp(age / 0.36, 0, 1));
  cutRule(x, y, Math.max(6, w * k), color, 0.44);
}

function drawPowerDrop(age: number) {
  const p = G.panel;
  if (p.k !== 'powerdrop') return;
  const pw = POWER_BY_ID[p.id];
  if (!pw) return;
  const w = PANEL_W.narrow;
  const pad = 36;
  const size = 112;
  const gap = 24;
  const width = w - pad * 2 - size - gap;
  g.font = font(17);
  const effect = wrapText(pw.card, width);
  const earnings = [
    p.gold ? `金币 +${p.gold}` : '',
    G.lastBattleXp > 0 ? `经验 +${G.lastBattleXp} XP` : '',
  ].filter(Boolean).join(' · ');
  const rowTop = 99;
  const effectTop = 42;
  const detailTop = effectTop + effect.length * 24 + 4;
  const textH = earnings ? detailTop + 10 : detailTop - 18;
  const rowH = Math.max(size, textH);
  const h = rowTop + rowH + 78;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  workbench(x, y, w, h, '获得宝物', 'power', { pad, exit: null, divider: false });
  text(RELIC_SCOPE[pw.scope], x + w - pad, y + 44, { size: 17, align: 'right', color: C.ink2 });
  revealRule(x + pad, y + 77, w - pad * 2, relicTint(pw.id), age);

  const tx = x + pad + size + gap;
  const ty = y + rowTop;
  const textY = ty + (rowH - textH) / 2;
  drawPowerIcon(x + pad, ty + (rowH - size) / 2, size, pw.id);
  text(pw.name, tx, textY + 12, { size: 24, weight: 700, family: FONT_TITLE, color: C.ink });
  effect.forEach((ln, i) => text(ln, tx, textY + effectTop + i * 24, { size: 17 }));
  if (earnings) text(earnings, tx, textY + detailTop, { size: 14, color: C.gold });
  action(x + w / 2 - 92, y + h - 62, 184, BTN_H, '知道了', () => {
    if (p.nextStageGold !== undefined) acknowledgeStageReward();
    else ackPower();
  }, 'primary');
}

/* ── 白送的卡 ─────────────────────────────────────────────── */

/**
 * 把刚进牌组的那几张牌摆出来。
 *
 * 事件给的是随机卡，选项上只能写「获得一张随机知识卡」—— 卡名要到选完才知道；
 * 宝物「藏书票」也会给牌。只报名字，玩家仍然不知道那张牌打出来是几点。
 * 这一屏让他看见牌面本身。
 *
 * 没有"要不要"：卡在发的时候就进牌组了，按哪里都是同一个结果。
 */
function drawCardGet() {
  const p = G.panel;
  if (p.k !== 'cardget') return;
  const n = p.ids.length;
  const cw = 300;
  const chh = 372;
  const gap = 44;
  const rowW = n * cw + (n - 1) * gap;
  const w = Math.max(PANEL_W.narrow, rowW + 160);
  const lines = p.note && G.screen !== 'event' ? wrapText(p.note, w - 120).slice(0, 3) : [];
  const top = 118;
  const h = top + chh + (lines.length ? 34 + lines.length * 24 : 0) + 134;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  workbench(x, y, w, h, p.title ?? (n === 1 ? '拿到一张卡' : `拿到 ${n} 张卡`), 'cards', { exit: null });

  const x0 = x + (w - rowW) / 2;
  p.ids.forEach((id, i) => {
    const cx = x0 + i * (cw + gap);
    const cy = y + top;
    const hv = hover(cx, cy, cw, chh);
    drawCard(cx, cy, cw, chh, defOf(id), planStrike(id, { noBoost: true }), {
      up: isUpgraded(id), highlighted: hv,
    });
    onClick(cx, cy, cw, chh, () => {
      if (p.nextStageGold !== undefined) acknowledgeStageReward();
      else ackCardGet();
    }, `cardget:${i}`);
  });

  g.font = font(14, 400, FONT_UI);
  lines.forEach((ln, i) => {
    text(ln, x + 60, y + top + chh + 34 + i * 24, { size: 14, color: C.ink2 });
  });

  action(x + w / 2 - 110, y + h - 78, 220, BTN_H, p.returnShop ? '返回商店' : '知道了', () => {
    if (p.nextStageGold !== undefined) acknowledgeStageReward();
    else ackCardGet();
  }, 'primary');
}

/* ── 选一张牌 ─────────────────────────────────────────────── */

/**
 * 精炼 / 遗忘 / 复制面板。
 *
 * 精炼分两态：先在**未精炼的牌**里挑一张（列表里画的都是原样），
 * 点中之后切到预览态 —— 这时才画「精炼后会变成什么样」，再由玩家确认或返回。
 * 精炼候选不含已精炼的牌；遗忘和复制则按副本当前状态显示 `+`。
 *
 * 遗忘只有一态：点哪张删哪张，本来就没有"之后"。
 * 取消不付 `G.pendingCost`，选了才付。
 */
function drawCardPick(mode: CardPickMode) {
  const p = G.panel;
  const pick = p.k === 'cardpick' ? p.pick : undefined;
  if (mode === 'up' && pick !== undefined) { drawUpPreview(pick); return; }
  const copy = mode === 'copy';
  const pending = G.pendingCost;

  // 每一份副本单独一格；精炼按张，`i`（牌组下标）才是身份。
  const items = cardPickSlots(mode)
    .map(i => ({ id: G.deck[i], i, d: defOf(G.deck[i]) }))
    .sort((a, b) => a.d.name.localeCompare(b.d.name) || a.i - b.i);

  // 空态没有网格可摆，用窄一档的面板。
  const w = items.length ? PANEL_W.wide : PANEL_W.narrow;

  // 初始牌组能放进两排，不用滚动。
  const cols = 5;
  const cw = 196;
  const ch = 248;
  const gapx = 26;
  const gapy = 32;
  const totalW = cols * cw + (cols - 1) * gapx;
  const rows = Math.ceil(items.length / cols);
  const gridH = items.length ? rows * (ch + gapy) - gapy : 0;
  // 面板跟着内容收高：可选的牌不足两排时不撑满，空态只留一行字的高度。
  const gridTop = pending ? 130 : 106;
  const bottomPad = 28;
  const h = items.length ? Math.min(740, gridTop + gridH + bottomPad) : 300;
  const x = (VW - w) / 2;
  const y = 90 + (740 - h) / 2;
  const visibleCols = Math.min(cols, items.length);
  const gx0 = x + (w - totalW + (cols - visibleCols) * (cw + gapx)) / 2;
  workbench(x, y, w, h,
    mode === 'up' ? '精炼卡牌' : copy ? '复制卡牌' : '遗忘卡牌',
    mode === 'up' ? 'flame' : copy ? 'cards' : 'discard');
  if (pending > 0) {
    text(`生命 −${pending}`, x + w - 44, y + 88, {
      size: 16, color: C.red, weight: 700, align: 'right',
    });
  }

  const areaH = h - gridTop - bottomPad;
  const area = scrollArea(x + 30, y + gridTop, w - 60, areaH, gridH, `pick:${mode}`);

  items.forEach((o, k) => {
    const col = k % cols;
    const row = Math.floor(k / cols);
    const px = gx0 + col * (cw + gapx);
    const py = area.y + row * (ch + gapy);
    const top = Math.max(py, area.y0);
    const bot = Math.min(py + ch, area.y0 + area.h);
    if (bot <= top) return;
    drawCard(px, py, cw, ch, o.d, planStrike(o.id, { noBoost: true }), {
      highlighted: hover(px, top, cw, bot - top), up: isUpgraded(o.id),
    });
    // 热区只登记当前露在列表里的那一段；按整卡登记会点到被裁掉的牌。
    onClick(px, top, cw, bot - top, () => {
      const picked = mode === 'up' ? previewUpgrade(o.i) : copy ? copyPickedCard(o.i) : forgetCard(o.i);
      if (picked) playBattleSound('select');
    }, 'pick', o.i);
  });
  area.restore();
  overflowAffordance(area, x + 30, w - 60);

  if (!items.length) {
    text(mode === 'up' ? '所有能精炼的牌都精炼过了。' : copy ? '没有可以复制的牌。' : '没有可以移除的牌。',
      x + w / 2, y + h / 2, { size: 17, align: 'center', color: C.faint });
  }
}

/**
 * 精炼预览：左边原样、右边精炼后，两张卡并排比。
 *
 * **不再单独列一行「伤害 4 → 10」**：卡面本身已经写着两边的数，
 * 再排一行等于把同一件事说两遍。玩家读两张卡就知道变了什么。
 */
function drawUpPreview(i: number) {
  const id = G.deck[i];
  if (!id) { cancelPreview(); return; }
  const before = defOf(id);
  const after = defOf(upgradedId(id));

  const w = 920, h = 624;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  workbench(x, y, w, h, '精炼预览', 'flame');
  const cw = 300, chh = 372;
  const cy = y + 142;
  const lx = VW / 2 - cw - 55, rx = VW / 2 + 55;
  legend('当前', lx, cy - 32, cw, C.ink2);
  legend('精炼后', rx, cy - 32, cw, C.numRule);
  drawCard(lx, cy, cw, chh, before, planStrike(id, { noBoost: true }));
  drawCard(rx, cy, cw, chh, after, planStrike(upgradedId(id), { noBoost: true }), { up: true });
  for (const offset of [-10, 10]) {
    drawArtIcon('forward', VW / 2 + offset, cy + chh / 2, 52, offset < 0 ? C.goldDim : C.numRule);
  }
  if (G.pendingCost > 0) text(`消耗 ${G.pendingCost} 点生命`, x + w - 40, y + 44, {
    size: 17, color: C.red, align: 'right', weight: 600,
  });
  action(VW / 2 - 108, y + h - 76, 216, BTN_H, '确认精炼', () => upgradeCard(i), 'primary', { mark: 'flame' });
}


/* ── 牌组 / 牌堆 ──────────────────────────────────────────── */

function drawGallery(title: string, list: string[]) {
  const cols = Math.min(5, Math.max(1, list.length));
  const cw = 196;
  const ch = 252;
  const gapx = 26;
  const gapy = 26;
  const totalW = cols * cw + (cols - 1) * gapx;
  const w = Math.max(PANEL_W.narrow, totalW + 120);
  const rows = Math.max(1, Math.ceil(list.length / cols));
  const gridH = list.length ? rows * (ch + gapy) : 0;
  // 面板跟着内容收高：牌堆只有几张牌时不该撑出一整屏空白；两排及以上仍是满高。
  const h = list.length ? Math.min(740, 130 + gridH + 54) : 300;
  const x = (VW - w) / 2;
  const y = 80 + (740 - h) / 2;
  const gx0 = x + (w - totalW) / 2;
  const nCards = list.filter((id) => defOf(id).kind !== 'junk').length;
  const nJunk = list.length - nCards;
  const icon = title === '牌组' ? 'cards' : title === '抽牌堆' ? 'draw' : 'discard';
  menuFrame(x, y, w, h, title, { icon });
  text(`${list.length} 张${nJunk ? `（含 ${nJunk} 张杂念）` : ''}`, x + w - 90, y + 44,
    { size: 19, color: C.numRule, weight: 600, align: 'right' });

  const areaH = h - 144;
  const area = scrollArea(x + 30, y + 108, w - 60, areaH, gridH, `gallery:${title}`);

  list.forEach((id, k) => {
    const col = k % cols;
    const row = Math.floor(k / cols);
    const rowCols = Math.min(cols, list.length - row * cols);
    const px = gx0 + (cols - rowCols) * (cw + gapx) / 2 + col * (cw + gapx);
    const py = area.y + row * (ch + gapy);
    if (py + ch <= area.y0 || py >= area.y0 + area.h) return;
    const d = defOf(id);
    drawCard(px, py, cw, ch, d, planStrike(id, { noBoost: true }), { up: isUpgraded(id) });
  });
  area.restore();
  overflowAffordance(area, x + 30, w - 60);

  if (!list.length) {
    hudMark('deck', VW / 2, y + 151, 1.6);
    text(`${title}为空`, VW / 2, y + 207, { size: 19, align: 'center', color: C.ink2 });
  }
}

/* ── 开局前：选模式 ───────────────────────────────────────── */

/**
 * 开局三选一；学习直接进入章节，复习和测试先选范围。
 *
 * 三张卡读的是 MODES 自带的身色与徽记：模式是"身份"，不是"难度条"。
 * 之前刻意把三张都压成同色金边，结果它们既不像卡、也不像徽记，只像
 * 三个并排的网页按钮 —— 和战后选卡、宝物掉落那一套语言断开。
 * 视觉细节全部交给 choiceCard()，这里只负责布局与命中。
 */
function drawBoon(msg?: string) {
  const w = PANEL_W.menu;
  const h = msg ? 556 : 524;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  menuFrame(x, y, w, h, '选择模式', { icon: 'map', pad: 44,
    sub: runSaveInfo() ? '新开学习或复习会替换旧断点；测试不会覆盖。' : undefined,
  });

  const pad = 44;
  const gap = 26;
  const cw = (w - pad * 2 - gap * 2) / 3;
  const ch = 346;
  const cy = y + (runSaveInfo() ? 134 : 116);
  MODES.forEach((m, i) => {
    const cx = x + pad + i * (cw + gap);
    choiceCard(cx, cy, cw, ch, {
      color: m.color,
      icon: m.id === 'study' ? 'book' : m.id === 'review' ? 'records' : 'crossedBlades',
      title: m.name,
      desc: m.desc,
      hovered: hover(cx, cy, cw, ch),
      powers: m.powers.map(id => POWER_BY_ID[id]?.name ?? id),
    });
    // 这个 label 是冒烟测试点开局的入口：坐标可以改，名字不能改。
    onClick(cx, cy, cw, ch, () => {
      if (m.id === 'study') {
        if (!startStudy()) G.panel = { k: 'boon', msg: '当前题库没有可学习的题目，请切换题库或从文档建题库。' };
      } else G.panel = { k: 'topic', mode: m.id, picks: [] };
    }, `mode:${m.id}`);
  });
  if (msg) hint(msg, x + pad, y + h - 40);
}

/* ── 开局前：选主题 ───────────────────────────────────────── */

/**
 * 复习和测试可以只选一个主题。测试按勾选顺序，复习按错题优先。
 *
 * 测试全量覆盖；复习显示未掌握题量。
 */
function beginSelectedRun(p: Extract<Panel, { k: 'topic' }>) {
  if (!p.picks.length) return;
  if (p.mode === 'review') {
    if (!startReview(p.picks)) p.msg = '所选主题没有可复习的题。';
    return;
  }
  if (!p.draft) resetScroll(TEST_CATALOG_SCROLL);
  G.panel = { k: 'test-deck', picks: p.picks.slice(), deck: p.draft ?? basicDeck(), undo: p.undo };
}

function drawTopics(p: Extract<Panel, { k: 'topic' }>) {
  const src = sourceBank();
  const names = Object.keys(src.byTopic).filter(name => src.byTopic[name].length > 0);
  const testing = p.mode === 'test';
  const pad = 44;
  const gap = 16;
  const cardH = 110;
  const w = PANEL_W.menu;
  // 列数按主题数取：题库里的 `## 主题` 数量不设限，三列在 5 个主题时最像一排卡，
  // 再多就该加列而不是把面板拉出屏幕。
  const cols = names.length <= 3 ? Math.max(1, names.length)
    : names.length <= 8 ? 3
      : names.length <= 15 ? 4 : 5;
  const rows = Math.max(1, Math.ceil(names.length / cols));
  const contentH = rows * (cardH + gap) - gap;
  // 面板最高 780：再高就压到屏幕上沿，宁可让网格自己滚
  const gridH = Math.min(contentH, 780 - 188 - 76);
  const h = 188 + gridH + 76;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  const gridW = w - pad * 2;
  const cw = (gridW - gap * (cols - 1)) / cols;

  menuFrame(x, y, w, h, p.mode === 'review' ? '选择复习主题' : '选择测试主题', { icon: testing ? 'crossedBlades' : 'records', pad, sub:
    testing ? '按选择顺序出题，每题只计首次作答。' : '优先复习尚未掌握的错题。',
  });

  const view = scrollArea(x + pad, y + 144, gridW, gridH, contentH, 'topic');
  names.forEach((name, i) => {
    const cx = view.x + (i % cols) * (cw + gap);
    const cy = view.y + Math.floor(i / cols) * (cardH + gap);
    const top = Math.max(cy, view.y0), bottom = Math.min(cy + cardH, view.y0 + view.h);
    if (bottom <= top) return;
    const pool = src.byTopic[name] ?? [];
    const left = testing ? pool.length : pool.filter((q) => !isRetired(q)).length;
    const at = p.picks.indexOf(name);
    const on = at >= 0;
    const available = on || p.picks.length < BAL.topicsMax;
    const hv = available && hover(cx, top, cw, bottom - top);
    menuFace(cx + 1, cy + 1, cw - 3, cardH - 3, hv, on);
    const mx = cx + cw - 35, my = cy + cardH - 27;
    if (on) {
      // 书签只在选中时出现；测试的出题顺序与书签编号一致。
      g.save();
      g.translate(mx, cy + 1);
      g.beginPath();
      g.moveTo(-16, 0);
      g.lineTo(16, 0);
      g.lineTo(16, 46);
      g.lineTo(0, 38);
      g.lineTo(-16, 46);
      g.closePath();
      g.fillStyle = '#d5b47c';
      g.fill();
      g.strokeStyle = CARD_PAPER.brass;
      g.stroke();
      text(String(at + 1), 0, 21, {
        size: 20, weight: 700, color: CARD_PAPER.ink, align: 'center', family: FONT_NUM,
      });
      g.restore();
    }

    // 主题名是题库作者写的，长度不受控 —— 真语料里有
    // 「使用包、Crate 和模块管理不断增长的项目」这种，单行不截断会直接压到隔壁牌上。
    // 两行封顶，再放不下就把第二行收成省略号：截断必须留痕，静默截断会被读成"本来就叫这个"。
    const nameW = cw - 40 - (on ? 40 : 0);
    g.save();
    g.font = font(18, 700, FONT_UI);
    const wrapped = wrapText(bankTopicTitle(src, name), nameW);
    g.restore();
    const titleLines = wrapped.length > 2 ? [wrapped[0], `${wrapped[1]}…`] : wrapped;
    titleLines.forEach((ln, k) => {
      text(ln, cx + 20, cy + (titleLines.length === 1 ? 35 : 24) + k * 23,
        { size: 18, weight: 700, color: on || hv ? C.numRule : available ? C.ink : C.dim, maxW: nameW });
    });
    const count = testing ? `${pool.length} 道题` : left ? `未掌握 ${left} / ${pool.length}` : '已全部掌握';
    text(count, cx + 20, my, { size: 16, color: left ? C.ink2 : C.green, maxW: cw - 40 });
    if (available) {
      onClick(cx, top, cw, bottom - top, () => {
        const idx = p.picks.indexOf(name);
        if (idx >= 0) p.picks.splice(idx, 1);
        else if (p.picks.length < BAL.topicsMax) p.picks.push(name);
      }, `topic:${i}`);
    }
  });
  view.restore();
  overflowAffordance(view, x + pad, gridW, { fill: ARCHIVE.panel });

  const fy = y + h - 76;
  const bw = 190;
  cutRule(x + pad, fy - 18, gridW, C.lineHi);

  if (names.length) {
    action(x + w - pad - bw * 2 - 14, fy, bw, BTN_H, '随机挑几个', () => {
      const want = BAL.topicsMin
        + Math.floor(Math.random() * (BAL.topicsMax - BAL.topicsMin + 1));
      p.picks = shuffle(names).slice(0, Math.min(want, names.length));
    }, 'ghost', { size: 15 });
  }

  action(x + w - pad - bw, fy, bw, BTN_H, testing ? '下一步：组牌' : '开始这一局', () => beginSelectedRun(p),
    'primary', { size: 18, disabled: !p.picks.length, mark: 'forward' });
  if (p.msg) hint(p.msg, x + pad, fy + BTN_H / 2, false, gridW - bw * 2 - 34);
  else text(`已选 ${p.picks.length} / ${Math.min(names.length, BAL.topicsMax)}`, x + pad, fy + BTN_H / 2,
    { size: 18, weight: 600, color: p.picks.length ? C.numRule : C.ink2 });
}

/* ── 说明 ─────────────────────────────────────────────────── */

const helpPages = new WeakMap<object, number>();

function drawHelp() {
  const w = PANEL_W.menu, h = 700;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const blocks: Array<[string, string[]]> = [
    ['先排牌，再答题', [
      `默认牌组有 ${BASICS.length} 张卡牌（${basicsSummary()}）。每打出一张牌，就答一道题。`,
      '按想要的顺序点选手牌；再点一次取消，重新选会排到末尾。提交后锁定顺序。',
      '答错后在题面查看正解，点击继续。整组答完后依次盖章，答对的牌按顺序生效。',
      '攻击、格挡的蓄势各自叠加，留给下一张有对应效果的牌；答错不消耗，换场清空。',
      '新抽到的牌从下一批开始选。',
    ]],
    ['体力只在答错时扣除', [
      `每回合恢复 ${BAL.staminaPerTurn} 点体力，抽 ${rulesStatic().draw} 张牌（宝物可增加抽牌）。`,
      '答错：当前牌失效，扣 1 点体力。体力耗尽后，跳过未回答的牌，不能再出牌。',
      '答对不消耗体力。即使没牌或没体力，也要手动结束回合。',
    ]],
    ['题目跟章走，牌不绑定题目', [
      '学习按章节顺序开始，不用选题；复习和测试可自行选主题。',
      '新题用完会复用旧题，不会堵住连招；体力耗尽后没问的牌不计入答题记录。',
    ]],
    ['战后奖励与宝物', [
      '卡牌可精炼或遗忘，也可从战后奖励、商店、事件和部分宝物中获得。',
      '学习开局有课表与镇纸，复习只有课表，测试没有初始宝物。',
      '宝物不进牌组，同种只能持有一件。精英与过幕首领会掉落，商店也会出售。',
      `商店提供当前尚未拥有的宝物，每件 ${BAL.economy.relicPrice} 金币，可购买多件。`,
      `开局有 ${BAL.economy.start} 金币；普通战、精英和过幕各给 ${BAL.economy.fight} / ${BAL.economy.elite} / ${BAL.economy.boss} 金币。余额跨幕保留。`,
    ]],
    ['地图与无尽测试', [
      '学习和复习走地图；测试可用已解锁的牌自组牌组，直接开战。',
      '测试打赢后直接换敌并重抽手牌，生命不自动恢复，也没有战后掉落。',
      '测试中可主动结束，阵亡自动结算；只有每道题的首次作答计入成绩。',
      '节点类型全部可见：战斗、精英、营地、事件、商店、Boss。',
      '营地三选一：休息（楼层越高，回复越多）、精炼一张卡，或遗忘一张卡。',
      '精炼只强化选中的那一张牌。高亮牌名代表已精炼，同名的其他牌保持原样。',
    ]],
    ['记录与复习', [
      '复习进度保存在本地。下次进入时，可以继续上次的进度。',
      '从首页的答题记录进入作答详情。同一题按最后一次作答归类，可以逐次回看你的选择。',
      '结算页给出本局答题数、正确率和答错次数。',
    ]],
  ];

  const tabs = ['出牌顺序', '体力与回合', '学习与选题', '奖励与宝物', '地图与测试', '记录与复习'];
  const icons = ['cards', 'flame', 'book', 'crown', 'map', 'records'] as const;
  const page = helpPages.get(G.panel) ?? 0;
  const open = (i: number) => { helpPages.set(G.panel, i); resetScroll('help'); };
  menuFrame(x, y, w, h, '玩法说明', { icon: 'book' });
  const start = x + 312, width = w - 352;
  tabs.forEach((tab, i) => {
    const top = y + 106 + i * 82, active = i === page;
    const lit = hover(x + 40, top, 244, 70);
    menuFace(x + 40, top, 244, 70, lit, active);
    drawArtIcon(icons[i], x + 77, top + 35, 34, active ? C.numRule : C.ink2);
    text(tab, x + 110, top + 35, { size: 20, weight: 600, color: active ? C.numRule : C.ink });
    onClick(x + 40, top, 244, 70, () => open(i), tab);
  });
  const [title, lines] = blocks[page];
  paperFace(start, y + 106, width, 480, ARCHIVE.paper, ARCHIVE.rim, 3, true);
  text(title, start + 36, y + 153, { size: 27, color: ARCHIVE.ink, weight: 700, family: FONT_TITLE });
  cutRule(start + 36, y + 187, width - 72, ARCHIVE.rim);
  g.save();
  g.font = font(20, 400, FONT_UI);
  const paragraphs = lines.map(line => wrapText(line, width - 104));
  g.restore();
  const need = paragraphs.reduce((sum, lines) => sum + lines.length * 31 + 18, 0) - 14;
  const area = scrollArea(start + 26, y + 202, width - 52, 360, need, 'help');
  let top = area.y + 16;
  paragraphs.forEach(lines => {
    drawArtIcon('forward', start + 43, top, 18, ARCHIVE.mutedInk);
    lines.forEach(line => {
      text(line, start + 65, top, { size: 20, color: ARCHIVE.ink });
      top += 31;
    });
    top += 18;
  });
  area.restore();
  overflowAffordance(area, area.x, area.w, { fill: ARCHIVE.paper });
  cutRule(x + 40, y + 608, w - 80, ARCHIVE.rim);
  text(`第 ${page + 1} / ${tabs.length} 节`, x + 44, y + 648, { size: 18, color: C.ink2 });
  action(x + w - 316, y + 626, 130, BTN_H, '上一节', () => open(page - 1), 'ghost', { disabled: !page });
  action(x + w - 170, y + 626, 130, BTN_H, '下一节', () => open(page + 1), 'primary', { disabled: page === tabs.length - 1 });
}
