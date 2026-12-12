import { fillViewport, g, roundRect, VH, VW, wrapText } from '../gfx/canvas';
import { ARCHIVE, C, CARD_PAPER, UI_EDGE, font, FONT_NUM, FONT_TITLE, FONT_UI, topicColor, withAlpha } from '../gfx/theme';
import { cardStock, cutOutline, paperFace } from '../gfx/foreground';
import { BATTLE_UI, choicePanel } from '../gfx/battle-ui';
import { action, BTN_H, BTN_H_SM, CARD_SEALS, choiceCard, cutRule, drawCard, text } from '../gfx/ui';
import { drawPowerIcon } from '../gfx/art/powers';
import { drawArtIcon } from '../gfx/art/icons';
import { playBattleSound } from '../gfx/battle-audio';
import { consumeWheel, hover, onClick } from '../input';
import { drawMarkdown, layoutMarkdown } from '../gfx/markdown';
import { easeOut } from '../gfx/geom';
import { reduceMotion, type QuestionMotion } from '../gfx/motion';
import { BAL, MODES, POWER_BY_ID } from '../core/model';
import { clamp, G, shuffle } from '../core/infra';
import { curFloor } from '../core/map';
import { bankTopicTitle, isRetired, sourceBank } from '../core/library';
import {
  BASICS, basicDeck, cardKind, cardType, defOf, isUpgraded, upgradedId,
  rulesStatic, UP_MARK,
} from '../core/cards';
import { answer } from '../core/combat';
import { basicsSummary, planStrike } from '../core/combat/strike';
import {
  ackCardGet, ackPower, cancelPreview, cardPickSlots, chooseEventOption,
  acknowledgeStageReward, confirmReturnHome, copyPickedCard, eventOptionBlocker, forgetCard,
  previewUpgrade,
  runSaveFailed, runSaveInfo, startReview, startStudy, skipReward, takeCard, upgradeCard,
} from '../core/journey';
import type { CardPickMode, Panel, Question, QView } from '../core/model';
import { drawPackPanel, drawPlanPanel, drawSettingsPanel } from './overlay/library';
import { box, heading, hint, menuFrame, overflowAffordance, PANEL_W, resetScroll, scrollArea } from './overlay/common';
import { drawEndTest, drawTestDeck, TEST_CATALOG_SCROLL } from './overlay/test';
import { drawRelicDetail, drawRelicList, RELIC_SCOPE } from './overlay/relics';
import { drawReport } from './report';
import { drawGrowth } from './growth';
import { questionCard, returnQuestionCard } from './battle';
import { drawAnswerReview } from './overlay/answer-review';
import { panelExit } from './navigation';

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
      const partial = p.entries.length < G.runOk + G.runBad;
      return drawAnswerReview(p, partial ? '最近错题优先 · 旧存档明细不完整' : '本局作答 · 最近错题优先',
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
  box(x, y, w, h);
  const note = G.endless ? '本次测试将结束，已提交的答案会保留。'
    : runSaveFailed() || !runSaveInfo() ? '最新进度尚未存档，已提交的答案会保留。'
      : G.screen === 'battle' ? '续玩时从上一处断点开始，本场需要重打。'
        : '已保存断点，可从首页继续。';
  heading('回到首页？', x, y + 63, note, undefined, { inset: 34 });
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

const QUIZ_FOOTER = 48;
const QUIZ_PAD = 40;
const QUIZ_MARGIN = 64;
const QUIZ_OPTION_INSET = 74;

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
  const stem = layoutMarkdown(question, width, 32, 700);
  const choices = options.map((option) => {
    const layout = layoutMarkdown(option, width - QUIZ_OPTION_INSET - 24, 23);
    return { layout, h: Math.max(66, layout.h + 26) };
  });
  const headH = 86;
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
  if (origin && entry && !entry.ready) {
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
  cardStock(x, y, w, gm.h, CARD_PAPER.face, CARD_PAPER.edge, seal.ink);
  g.save();
  g.beginPath();
  cutOutline(g, x, y, w, gm.h);
  g.clip();
  g.fillStyle = withAlpha(seal.ink, 0.1);
  g.fillRect(x, y, w, gm.bodyY - y - 18);
  g.fillStyle = withAlpha(CARD_PAPER.ink, 0.22);
  g.fillRect(x + QUIZ_PAD, gm.bodyY - 19, w - QUIZ_PAD * 2, 1);
  g.restore();
  const headX = x + QUIZ_PAD;
  paperFace(headX, y + 18, 40, 40, seal.ink, CARD_PAPER.edge, 2);
  drawArtIcon(seal.icon, headX + 20, y + 38, 23, CARD_PAPER.lit);
  text(`${card.name}${isUpgraded(ent) ? '+' : ''}`, headX + 52, y + 38,
    { size: 21, weight: 700, family: FONT_TITLE, color: CARD_PAPER.ink, maxW: w - 304 });
  const line = G.combo;
  if (line && line.cards.length > 1) {
    text(`题目 ${line.at + 1} / ${line.cards.length}`, x + w - QUIZ_PAD, y + 38,
      { size: BATTLE_UI.label, color: CARD_PAPER.body, align: 'right', weight: 500 });
  }

  drawQuizBody(gm, seal, quizFrameInfo.entry === 'ready');
  g.restore();
}

function drawQuizBody(gm: ReturnType<typeof quizPanel>, seal: typeof CARD_SEALS[keyof typeof CARD_SEALS], interactive: boolean) {
  const question = G.panel;
  const { x, w, bodyY, footer, gap, stem, choices, contentH } = gm;
  const left = x + QUIZ_PAD;
  const width = w - QUIZ_PAD * 2;
  const bodyH = footer - bodyY;
  const view = scrollArea(left, bodyY, width, bodyH, contentH, 'quiz-body', interactive ? consumeWheel() : 0);
  drawMarkdown(stem, left, view.y, CARD_PAPER.ink);
  let nextY = view.y + stem.h + 26;

  choices.forEach(({ layout, h: rowH }, i) => {
    const by = nextY;
    nextY += rowH + gap;
    const top = Math.max(by, bodyY);
    const hitH = Math.min(by + rowH, footer) - top;
    if (hitH <= 0) return;
    const mid = by + rowH / 2;
    const hv = interactive && hover(left, top, width, hitH);
    choicePanel(left, by, width, rowH, hv, true);
    paperFace(left + 16, mid - 19, 40, 38, seal.ink, CARD_PAPER.edge, 2);
    text('ABCD'[i] ?? String(i + 1), left + 36, mid, {
      size: 21, family: FONT_NUM, weight: 700, align: 'center', color: CARD_PAPER.lit,
    });

    drawMarkdown(layout, left + QUIZ_OPTION_INSET, mid - layout.h / 2, CARD_PAPER.ink);
    if (interactive) onClick(left, top, width, hitH, () => {
      if (G.panel === question) returnQuestionCard(() => answer(i));
    }, 'opt');
  });
  view.restore();
  overflowAffordance(view, left, width, { interactive, fill: CARD_PAPER.face });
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
  const exit = { kind: 'close' as const, run: skipReward };
  box(x, y, w, h, null, exit);
  revealRule(x + 44, y + 122, w - 88, C.lineHi, age);

  // 普通战斗的副标题只复述"挑一张"（卡和「跳过，不要卡」按钮已经说清），所以不画；
  // 精英和账本那两条带的是额外信息，留下。
  heading('战斗结束', x, y + 66,
    isElite ? '精英倒下了。选牌之后领取宝物。'
      : p.ledger ? '账本翻开了：这一屏多一个选项，选中的牌直接精炼。'
        : undefined, undefined, { exit });
  const earnings = [
    p.gold ? `金币 +${p.gold}` : '',
    G.lastBattleXp > 0 ? `经验 +${G.lastBattleXp} XP` : '',
  ].filter(Boolean).join(' · ');
  // 与副标题同一基线，给右上角 40×40 的退出控件让出位置。
  if (earnings) text(earnings, x + w - 44, y + 98,
    { size: 17, color: C.gold, weight: 700, align: 'right' });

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
    const hv = hover(px, cy, cw, ch);
    const settle = reduceMotion() ? 1 : easeOut(clamp((age - i * 0.05) / 0.28, 0, 1));
    const lift = hv && !reduceMotion() ? -10 : 0;
    // 预览用牌本身的数值；直接画 c.atk 会和入牌组后的卡面不一致。
    const id = p.ledger ? c.id + UP_MARK : c.id;
    const face = defOf(id);
    g.save();
    g.globalAlpha = 0.66 + 0.34 * settle;
    drawCard(px, cy + lift - 10 * (1 - settle), cw, ch, face, planStrike(id, { noBoost: true }), {
      highlighted: hv, up: p.ledger,
    });
    g.restore();
    onClick(px, cy, cw, ch, () => {
      // 精英奖励会接着亮出宝物，优先让掉落提示响一次。
      if (takeCard(i) && G.panel.k !== 'powerdrop') playBattleSound('select');
    }, 'rewardcard');
  });

  action(x + w / 2 - 150, y + h - 64, 300, BTN_H, '跳过，不要卡', () => skipReward());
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
  box(x, y, w, h, pw.color, null);
  heading('获得宝物', x, y + 42, RELIC_SCOPE[pw.scope], undefined, { inset: pad, exit: null });
  revealRule(x + pad, y + rowTop - 10, w - pad * 2, pw.color, age);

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
  const lines = p.note ? wrapText(p.note, w - 120).slice(0, 3) : [];
  const top = 118;
  const h = top + chh + (lines.length ? 34 + lines.length * 24 : 0) + 134;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  box(x, y, w, h, null, null);

  heading(p.title ?? (n === 1 ? '拿到一张卡' : `拿到 ${n} 张卡`), x, y + 66, undefined, undefined, { exit: null });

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
  const h = items.length ? Math.min(740, 130 + gridH + 82) : 300;
  const x = (VW - w) / 2;
  const y = 90 + (740 - h) / 2;
  const gx0 = x + (w - totalW) / 2;
  // 三个模式共用 menuFrame：之前 up 用菜单框、rm/copy 用 box，标题位置和左侧色条都对不上。
  menuFrame(x, y, w, h,
    mode === 'up' ? '选择要精炼的卡牌' : copy ? '复制哪一张' : '遗忘哪一张',
    // 精炼的标题已经说清要做什么；复制和遗忘各带一条后果说明，留在副标题里。
    { sub: mode === 'up' ? undefined
      : copy ? '点选即复制，副本保留精炼状态。' : '选中的卡牌将从本局牌组移除。' });
  if (pending > 0) {
    // menuFrame 的副标题基线在 y+76，代价提示要和它同一行、靠右对齐。
    text(`选完要付 ${pending} 点生命；取消则不付。`, x + w - 44, y + 76, {
      size: 13, color: C.red, weight: 700, align: 'right',
    });
  }

  const areaH = h - 180;
  const area = scrollArea(x + 30, y + 130, w - 60, areaH, gridH, `pick:${mode}`);

  let first = 0;
  let last = 0;
  items.forEach((o, k) => {
    const col = k % cols;
    const row = Math.floor(k / cols);
    const px = gx0 + col * (cw + gapx);
    const py = area.y + row * (ch + gapy);
    const top = Math.max(py, area.y0);
    const bot = Math.min(py + ch, area.y0 + area.h);
    if (bot <= top) return;
    first ||= k + 1;
    last = k + 1;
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
    return;
  }
  const mid = x + w / 2;
  const footer = y + h - 41;
  const range = area.max > 0 ? `${first}–${last} / ` : '';
  const refined = mode === 'up' ? G.deck.length - items.length : 0;
  text(`${range}${items.length} 张可选${refined ? ` · 已精炼 ${refined} 张` : ''}`, mid, footer + 22,
    { size: 14, align: 'center', color: C.ink2 });
  if (area.max > 0) {
    action(mid - 252, footer, 92, BTN_H_SM, '上一屏', () => area.scrollBy(-area.h), 'ghost', { disabled: area.cur <= 0 });
    action(mid + 160, footer, 92, BTN_H_SM, '下一屏', () => area.scrollBy(area.h), 'ghost', { disabled: area.cur >= area.max });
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

  const w = PANEL_W.menu;
  const h = 640;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  menuFrame(x, y, w, h, '精炼预览');

  const cw = 300;
  const chh = 372;
  const cy = y + 114;
  const lx = x + w / 2 - cw - 44;
  const rx = x + w / 2 + 44;

  drawCard(lx, cy, cw, chh, before, planStrike(id, { noBoost: true }));
  drawCard(rx, cy, cw, chh, after, planStrike(upgradedId(id), { noBoost: true }),
    { up: true, highlighted: true });

  // 中间的箭头：两列之间的空隙就是它。
  text('→', x + w / 2, cy + chh / 2, { size: 40, align: 'center', color: C.gold, weight: 700 });

  // 代价只在确认时结算。
  const bw = 200;
  const by = y + h - 60;
  action(x + (w - bw) / 2, by, bw, BTN_H, '确认精炼', () => upgradeCard(i), 'primary');
}

/* ── 事件 ─────────────────────────────────────────────────── */

export function drawEventScene() {
  const p = G.panel;
  if (p.k !== 'event') return;
  const x = VW / 2 - 150;
  const w = 700;
  const pad = 32;
  const rowX = x + pad;
  const rowW = w - pad * 2;
  const gap = 12;
  g.font = font(20);
  const body = wrapText(p.ev.text, rowW);
  g.font = font(17);
  const options = p.ev.opts.map(option => {
    const blocked = eventOptionBlocker(option);
    const lines = wrapText(blocked ?? option.sub(), rowW - 80);
    return { title: option.t, blocked, lines, h: 54 + lines.length * 23 };
  });
  const bodyY = 94;
  const optionsY = bodyY + body.length * 29 + 8;
  const h = optionsY + options.reduce((total, option) => total + option.h, 0)
    + gap * (options.length - 1) + pad;
  const y = (VH + 60 - h) / 2;
  menuFrame(x, y, w, h, p.ev.title, { exit: null, pad });
  text(`第 ${curFloor()} 层`, x + w - pad, y + 44, { size: 16, align: 'right', color: C.dim });
  body.forEach((ln, i) => text(ln, rowX, y + bodyY + 10 + i * 29, { size: 20, color: C.ink2 }));

  let by = y + optionsY;
  options.forEach(({ title, blocked, lines, h }, i) => {
    const lit = !blocked && hover(rowX, by, rowW, h);
    choicePanel(rowX, by, rowW, h, lit);
    text(title, rowX + 20, by + 24, { size: 21, weight: 600, color: blocked ? C.dim : C.ink });
    lines.forEach((ln, j) => text(ln, rowX + 20, by + 52 + j * 23, {
      size: 17, color: blocked ? C.red : C.ink2,
    }));
    if (!blocked) {
      text('›', rowX + rowW - 23, by + h / 2, { size: 25, align: 'center', color: lit ? C.gold : C.dim });
      onClick(rowX, by, rowW, h, () => chooseEventOption(i), 'eventopt');
    }
    by += h + gap;
  });
}

/* ── 牌组 / 牌堆 ──────────────────────────────────────────── */

function drawGallery(title: string, list: string[]) {
  const w = list.length ? PANEL_W.wide : PANEL_W.narrow;
  const cols = 5;
  const cw = 196;
  const ch = 252;
  const gapx = 26;
  const gapy = 26;
  const totalW = cols * cw + (cols - 1) * gapx;
  const rows = Math.max(1, Math.ceil(list.length / cols));
  const gridH = list.length ? rows * (ch + gapy) : 0;
  // 面板跟着内容收高：牌堆只有几张牌时不该撑出一整屏空白；两排及以上仍是满高。
  const h = list.length ? Math.min(740, 130 + gridH + 54) : 300;
  const x = (VW - w) / 2;
  const y = 80 + (740 - h) / 2;
  const gx0 = x + (w - totalW) / 2;
  const nCards = list.filter((id) => defOf(id).kind !== 'junk').length;
  const nJunk = list.length - nCards;
  menuFrame(x, y, w, h, title, {
    sub: `${list.length} 张${nJunk ? `（含 ${nJunk} 张杂念）` : ''}`,
  });

  const areaH = h - 180;
  const area = scrollArea(x + 30, y + 130, w - 60, areaH, gridH, `gallery:${title}`);

  list.forEach((id, k) => {
    const col = k % cols;
    const row = Math.floor(k / cols);
    const px = gx0 - x - 30 + area.x + col * (cw + gapx);
    const py = area.y + row * (ch + gapy);
    const d = defOf(id);
    drawCard(px, py, cw, ch, d, planStrike(id, { noBoost: true }), { up: isUpgraded(id) });
  });
  area.restore();
  overflowAffordance(area, x + 30, w - 60);

  if (!list.length) text('空的。', x + w / 2, y + h / 2, { size: 18, align: 'center', color: C.faint });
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
  const h = 490;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  menuFrame(x, y, w, h, '选择模式', { pad: 44,
    sub: runSaveInfo() ? '新开学习或复习会替换旧断点；测试不会覆盖。' : undefined,
  });

  const pad = 44;
  const gap = 26;
  const cw = (w - pad * 2 - gap * 2) / 3;
  const ch = 270;
  const cy = y + 128;
  MODES.forEach((m, i) => {
    const cx = x + pad + i * (cw + gap);
    choiceCard(cx, cy, cw, ch, {
      color: m.color,
      icon: m.id === 'study' ? 'book' : m.id === 'review' ? 'records' : 'crossedBlades',
      title: m.name,
      desc: m.desc,
      hovered: hover(cx, cy, cw, ch),
      factLabel: `初始宝物 · ${m.powers.length}`,
      fact: m.powers.length
        ? m.powers.map((id) => POWER_BY_ID[id]?.name ?? id).join(' · ')
        : '无 · 固定牌组连续战斗',
      factMuted: !m.powers.length,
    });
    // 这个 label 是冒烟测试点开局的入口：坐标可以改，名字不能改。
    onClick(cx, cy, cw, ch, () => {
      if (m.id === 'study') {
        if (!startStudy()) G.panel = { k: 'boon', msg: '当前题库没有可学习的题目，请切换或导入题库。' };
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
  resetScroll(TEST_CATALOG_SCROLL);
  G.panel = { k: 'test-deck', picks: p.picks.slice(), deck: basicDeck() };
}

function drawTopics(p: Extract<Panel, { k: 'topic' }>) {
  const src = sourceBank();
  const names = Object.keys(src.byTopic).filter(name => src.byTopic[name].length > 0);
  const testing = p.mode === 'test';
  const pad = 44;
  const gap = 16;
  const cardH = 96;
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

  menuFrame(x, y, w, h, p.mode === 'review' ? '选择复习主题' : '选择测试主题', { pad, sub:
    p.mode === 'review' ? `选 1–${BAL.topicsMax} 个主题，优先复习未掌握的错题。`
      : `选 1–${BAL.topicsMax} 个主题，勾选顺序就是出题顺序。`,
  });

  const view = scrollArea(x + pad, y + 144, gridW, gridH, contentH, 'topic');
  names.forEach((name, i) => {
    const cx = view.x + (i % cols) * (cw + gap);
    const cy = view.y + Math.floor(i / cols) * (cardH + gap);
    // 滚出去的牌子必须一起失去热区，否则它会盖住下面那张的点击
    const shown = cy >= view.y0 - 1 && cy + cardH <= view.y0 + view.h + 1;
    const pool = src.byTopic[name] ?? [];
    const left = testing ? pool.length : pool.filter((q) => !isRetired(q)).length;
    const at = p.picks.indexOf(name);
    const on = at >= 0;
    const hv = shown && hover(cx, cy, cw, cardH);
    const tint = topicColor(name);

    paperFace(cx, cy, cw, cardH, hv ? ARCHIVE.hover : on ? ARCHIVE.row : ARCHIVE.inset,
      on ? tint : hv ? UI_EDGE.hover : UI_EDGE.divider);

    // 左侧色条：和卡面、地图节点用的是同一套主题色
    roundRect(cx + 12, cy + 14, 4, cardH - 28, 2);
    g.fillStyle = withAlpha(tint, on ? 1 : 0.5);
    g.fill();

    // 主题名是题库作者写的，长度不受控 —— 真语料里有
    // 「使用包、Crate 和模块管理不断增长的项目」这种，单行不截断会直接压到隔壁牌上。
    // 两行封顶，再放不下就把第二行收成省略号：截断必须留痕，静默截断会被读成"本来就叫这个"。
    const nameW = cw - 26 - 14;
    g.save();
    g.font = font(19, 700, FONT_UI);
    const wrapped = wrapText(bankTopicTitle(src, name), nameW);
    g.restore();
    const titleLines = wrapped.length > 2 ? [wrapped[0], `${wrapped[1]}…`] : wrapped;
    titleLines.forEach((ln, k) => {
      text(ln, cx + 26, cy + 25 + k * 23,
        { size: 19, weight: 700, color: on ? C.ink : C.ink2, maxW: nameW });
    });
    text(testing ? `${pool.length} 道题` : `${pool.length} 道 · 未掌握 ${left}`, cx + 26, cy + cardH - 26,
      { size: 16, color: left ? C.dim : C.red });

    // 右下角写的是**出题顺序**，不是序号：这张牌是第几个被勾上的
    if (on) {
      text(`${at + 1}`, cx + cw - 22, cy + cardH - 18,
        { size: 22, weight: 700, color: tint, align: 'right', family: FONT_TITLE });
    }

    if (shown) {
      onClick(cx, cy, cw, cardH, () => {
        const idx = p.picks.indexOf(name);
        if (idx >= 0) p.picks.splice(idx, 1);
        else if (p.picks.length < BAL.topicsMax) p.picks.push(name);
      }, `topic:${i}`);
    }
  });
  view.restore();
  overflowAffordance(view, x + pad, gridW, { fill: ARCHIVE.panel });

  const fy = y + h - 58;
  const bw = 190;

  if (names.length) {
    action(x + w - pad - bw * 2 - 14, fy, bw, BTN_H, '随机挑几个', () => {
      const want = BAL.topicsMin
        + Math.floor(Math.random() * (BAL.topicsMax - BAL.topicsMin + 1));
      p.picks = shuffle(names).slice(0, Math.min(want, names.length));
    }, 'ghost', { size: 15 });
  }

  if (p.picks.length) {
    action(x + w - pad - bw, fy, bw, BTN_H, testing ? '下一步：组牌' : '开始这一局', () => beginSelectedRun(p),
      'primary', { size: 17, sub: `${p.picks.length} 个主题` });
  } else {
    text('至少选 1 个主题', x + w - pad, fy + 27,
      { size: 15, color: withAlpha(C.red, 0.9), align: 'right' });
  }

  text(`已选 ${p.picks.length} / ${BAL.topicsMax}`, x + pad, fy + 14, { size: 14, color: C.ink2 });
  text(testing ? '所选主题全部入池，只有每道题的首次作答计入成绩。'
    : `答对比答错至少多 ${BAL.retireAt} 次即可通过。学习模式会安排到期复练。`,
    x + pad, fy + 38, { size: 12, color: C.faint });
  if (p.msg) hint(p.msg, x + pad, fy - 12);
}

/* ── 说明 ─────────────────────────────────────────────────── */

function drawHelp() {
  const w = PANEL_W.menu;
  const x = (VW - w) / 2;
  const colW = (w - 96 - 36) / 2;
  const cols = [x + 48, x + 48 + colW + 36];

  const blocks: Array<[string, string[]]> = [
    ['先排牌，再答题', [
      `默认牌组有 ${BASICS.length} 张卡牌（${basicsSummary()}）。每打出一张牌，就答一道题。`,
      '按想要的顺序点选手牌；再点一次取消，重新选会排到末尾。提交后锁定顺序。',
      '整组答完才逐张盖章。悬停队列金色标记，可看这一组全答对时的牌效。',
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
      '节点类型全部可见：战斗、精英、复习、事件、商店、Boss。',
      '复习点三选一：休息（楼层越高，回复越多）、精炼一张卡，或永久移除一张。',
      '精炼按张算：牌组里每份副本各占一格，只强化挑中的那一张，同名的另一张不动；精炼过的那张带一个 + 号。',
      '牌组会变厚。',
    ]],
    ['它会记住你', [
      '复习状态存在本地。',
      '结算页给出本局答题数、正确率和答错次数。',
    ]],
  ];

  // 先量后画，否则加一段说明会把最后一行挤出盒子。
  const bodySize = 16;
  g.font = font(bodySize, 400, FONT_UI);
  const measured = blocks.map(([t, lines]) => ({
    t, lines: lines.flatMap((ln) => wrapText(ln, colW - 8)),
  }));

  /**
   * 布局按内容量算，不写死块数 / 行距。
   *
   * 原来两件事都是魔数：切点写 `slice(0, 4)`，行距写 20。结果加一段说明就可能
   * 把右栏顶出面板，而加内容的人看不出来。这里改成：
   *   1. 切点取「两栏高度差最小」的保序位置（块的顺序有意义，不能重排）；
   *   2. 仍放不下时逐步收紧行距，直到真正放下；到下限还放不下才交给滚动。
   * 收紧只动行距和标题间距，不动字号 —— 折行结果不变，测量的行数一直有效。
   *
   * 下限是分开的：正文 16px 配 20px 行距仍清楚，但标题 20px 需要 26px，
   * 再低就会压到下一行。所以不能用一个统一比例直接乘。
   */
  const PAD_TOP = 20;
  const GAP_HEAD = 10;          // 块之间
  const NAT_LH = 23;
  const NAT_TH = 30;
  const MIN_LH = 20;
  const MIN_TH = 26;
  const CHROME_H = 122 + 28;
  const AVAIL_H = VH - 48 - CHROME_H;

  const heightsOf = (lh: number, th: number) =>
    measured.map((b) => th + b.lines.length * lh + GAP_HEAD);

  /** 保序最优切点：找使两栏高度差最小的位置。 */
  const splitAt = (hs: number[]) => {
    const total = hs.reduce((a, b) => a + b, 0);
    let at = 1;
    let best = Infinity;
    let acc = 0;
    for (let i = 1; i < hs.length; i++) {
      acc += hs[i - 1];
      const diff = Math.abs(acc - (total - acc));
      if (diff < best) { best = diff; at = i; }
    }
    return at;
  };
  const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
  const maxColOf = (hs: number[], at: number) => Math.max(sum(hs.slice(0, at)), sum(hs.slice(at)));

  let LH = NAT_LH;
  let TH = NAT_TH;
  let heights = heightsOf(LH, TH);
  let cut = splitAt(heights);
  let maxCol = maxColOf(heights, cut);
  // 逐步收紧而不是一次算出比例：行距要取整、切点还会随高度改变（实测一次估算
  // 会差 12px，结果「压紧了但没放下」—— 最后一行仍被渐隐压暗，比直接滚动更糟）。
  for (let k = 0.99; PAD_TOP + maxCol > AVAIL_H && k > 0; k -= 0.01) {
    LH = Math.max(MIN_LH, Math.round(NAT_LH * k));
    TH = Math.max(MIN_TH, Math.round(NAT_TH * k));
    heights = heightsOf(LH, TH);
    cut = splitAt(heights);
    maxCol = maxColOf(heights, cut);
    if (LH === MIN_LH && TH === MIN_TH) break;   // 到底了，剩下交给滚动
  }

  const halves = [measured.slice(0, cut), measured.slice(cut)];
  // 正文从 bodyTop + PAD_TOP 开始（fillText 的 y 是基线，标题要往下让），这段留白
  // 也是内容的一部分。不把它算进 contentH，面板就永远比内容矮一行 —— 底部那行被
  // 干净地切掉，看不出是「画不下」还是「就这么多」。
  const contentH = PAD_TOP + maxCol;
  const h = Math.min(VH - 48, CHROME_H + contentH);
  const y = Math.max(24, (VH - h) / 2);
  menuFrame(x, y, w, h, '玩法说明', { pad: 48, sub: '先排好手牌，整组答完后，答对的牌才依次生效。' });
  // 正文进滚动区；直接照画会把最后一块切掉半行，比看不到更糟。
  const bodyTop = y + 122;
  const bodyH = h - CHROME_H;
  // 这里传 contentH 而不是 contentH + 常数：多给的那一点会让 max > 0，从而点亮
  // 底部 68px 渐隐 —— 内容其实刚好放得下，却被自己的「还有更多」提示盖住了最后
  // 一块。只有真的超出（h 撞到 VH 上限）时 max 才为正，渐隐才该出现。
  const area = scrollArea(x + 24, bodyTop, w - 48, bodyH, contentH, 'help');

  halves.forEach((half, ci) => {
    let by = area.y + PAD_TOP;
    for (const b of half) {
      text(b.t, cols[ci], by, { size: 20, weight: 700, family: FONT_TITLE, color: C.ink });
      by += TH;
      g.font = font(bodySize, 400, FONT_UI);
      g.fillStyle = C.ink2;
      g.textAlign = 'left';
      for (const seg of b.lines) {
        g.fillText(seg, cols[ci] + 4, by);
        by += LH;
      }
      by += GAP_HEAD;
    }
  });

  area.restore();
  overflowAffordance(area, x + 24, w - 48, { fill: ARCHIVE.panel });
}
