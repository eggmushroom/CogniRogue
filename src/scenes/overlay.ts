import { g, roundRect, VH, VW, wrapText } from '../gfx/canvas';
import { C, PRESS, font, FONT_NUM, FONT_TITLE, FONT_UI, topicColor, withAlpha } from '../gfx/theme';
import { BATTLE_UI, battleRule } from '../gfx/battle-ui';
import { action, choiceCard, cutRule, drawCard, panel, text } from '../gfx/ui';
import { drawPowerIcon } from '../gfx/art/powers';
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
  BASICS, basicDeck, defOf, isUpgraded, upgradedId,
  rulesStatic, UP_MARK,
} from '../core/cards';
import { answer } from '../core/combat';
import { basicsSummary, planStrike } from '../core/combat/strike';
import {
  ackCardGet, ackPower, cancelPreview, cardPickSlots, chooseEventOption,
  confirmReturnHome, copyPickedCard, eventOptionBlocker, forgetCard,
  openCardPick, previewUpgrade,
  restHeal, restWanted, runSaveFailed, runSaveInfo, startReview, startStudy, skipReward, takeCard, upgradeCard,
} from '../core/journey';
import type { CardPickMode, Panel, Question, QView } from '../core/model';
import { drawPackPanel, drawPlanPanel, drawSettingsPanel } from './overlay/library';
import { box, heading, overflowAffordance, resetScroll, scrollArea } from './overlay/common';
import { drawShop } from './overlay/shop';
import { drawEndTest, drawTestDeck, TEST_CATALOG_SCROLL } from './overlay/test';
import { drawRelicList, RELIC_SCOPE } from './overlay/relics';
import { drawReport } from './report';
import { drawGrowth } from './growth';
import { questionCard, type QuizFlipCard } from './battle';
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
    case 'shop': return drawShop(p);
    case 'relics': return drawRelicList(p.from?.powers ?? G.powers);
    case 'powerdrop': return drawPowerDrop(age);
    case 'cardget': return drawCardGet();
    case 'rest': return drawRest(t);
    case 'cardpick': return drawCardPick(p.mode);
    case 'event': return drawEvent();
    case 'deck': return drawGallery('牌组', G.deck);
    case 'pile': return drawGallery(p.kind === 'draw' ? '抽牌堆' : '弃牌堆',
      p.kind === 'draw' ? G.draw.slice().reverse() : [...G.discard, ...G.spentCards]);
    case 'help': return drawHelp();
    case 'pack': return drawPackPanel(t);
    case 'settings': return drawSettingsPanel(t, showLibraryTools);
    case 'plan': return drawPlanPanel(p.data);
    case 'report': return drawReport(p.data);
    case 'growth': return drawGrowth(p);
    default: return;
  }
}

function drawRunHome(p: Extract<Panel, { k: 'run-home' }>) {
  const w = 560, h = 246;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  box(x, y, w, h, C.gold);
  const note = G.endless ? '本次测试会结束，已提交的答案会保留。'
    : runSaveFailed() || !runSaveInfo() ? '本次最新进度尚未存档，已提交的答案会保留。'
      : G.screen === 'battle' ? '续玩时从上一处断点开始，本场需要重打。'
        : '已保留当前断点，可以从首页继续本局。';
  heading('回到首页？', x + 34, y + 63, note);
  action(x + 34, y + 151, 232, 50, '留下', () => { G.panel = p.from; });
  action(x + 294, y + 151, 232, 50, '确认返回首页', confirmReturnHome, 'primary');
}
/* ── 答题 ─────────────────────────────────────────────────── */

const QW = 892;
const QX = (VW - QW) / 2;

/** 调试/冒烟用：答题面板的显示与几何。 */
export interface QuizFrameInfo {
  drawn: boolean;
  phase: 'idle' | 'ask';
  entry: 'front' | 'question' | 'ready';
  flipAt?: { x: number; y: number };
  optionBottom?: number;
  geom: { x: number; y: number; w: number; h: number };
}
const quizIdleFrame: QuizFrameInfo = {
  drawn: false, phase: 'idle', geom: { x: QX, y: 48, w: QW, h: 700 }, entry: 'ready',
};
let quizFrameInfo = quizIdleFrame;
export const quizFrame = () => quizFrameInfo;

const QUIZ_FOOTER = 44;
const QUIZ_PAD = 32;
const QUIZ_MARGIN = 64;

let lastQuiz: { question: string; options: readonly string[]; layout: ReturnType<typeof layoutQuiz> } | undefined;

function quizPanel(question: string, options: readonly string[]) {
  if (lastQuiz?.options !== options) resetScroll('quiz-body');
  else if (lastQuiz.question === question) return lastQuiz.layout;
  // 题面是出题快照。悬停、滚动、翻面时重用布局，不在每帧重新处理长题干与代码。
  const layout = layoutQuiz(question, options);
  lastQuiz = { question, options, layout };
  return layout;
}

function layoutQuiz(question: string, options: readonly string[]) {
  const width = QW - QUIZ_PAD * 2;
  const stem = layoutMarkdown(question, width, 26, 700);
  const choices = options.map((option) => {
    const layout = layoutMarkdown(option, width - 104, 18);
    return { layout, h: Math.max(56, layout.h + 24) };
  });
  const headH = 76;
  const gap = 12;
  const contentH = stem.h + 24 + choices.reduce((sum, choice) => sum + choice.h, 0) + (choices.length - 1) * gap;
  const h = clamp(headH + contentH + QUIZ_FOOTER, 420, VH - 2 * QUIZ_MARGIN);
  const y = (VH - h) / 2;
  return { x: QX, y, w: QW, h, stem, choices, gap, contentH,
    bodyY: y + headH, footer: y + h - QUIZ_FOOTER };
}

function dimQuestion(k = 1) {
  const lg = g.createLinearGradient(0, 0, 0, VH);
  lg.addColorStop(0, withAlpha(C.void, 0.66 * k));
  lg.addColorStop(0.55, withAlpha(C.void, 0.70 * k));
  lg.addColorStop(1, withAlpha(C.void, 0.80 * k));
  g.fillStyle = lg;
  g.fillRect(0, 0, VW, VH);
}

/** 面板和牌面共用同一个变换，过侧边时只换内容，不换位置、尺寸或角度。 */
function drawQuizFlip({ x, y, w, h }: QuizFrameInfo['geom'], origin: QuizFlipCard, motion: QuestionMotion) {
  const p = motion.progress;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const lerp = (from: number, to: number, k: number) => from + (to - from) * k;
  const width = lerp(origin.w, w, p);
  const height = lerp(origin.h, h, p);
  const face = Math.cos(Math.PI * p);
  const at = { x: lerp(origin.x, cx, p), y: lerp(origin.y, cy, p) };
  quizFrameInfo.flipAt = at;
  g.translate(at.x, at.y);
  g.rotate(origin.rotation * (1 - p));
  g.scale(Math.max(0.01, Math.abs(face)), 1);
  if (face > 0) {
    quizFrameInfo.entry = 'front';
    g.scale(width / origin.w, height / origin.h);
    origin.drawFront();
    return false;
  }
  quizFrameInfo.entry = 'question';
  g.scale(width / w, height / h);
  g.translate(-cx, -cy);
  return true;
}

function drawQuestion(idx: number, q: Question, view: QView, entry: QuestionMotion | null) {
  const ent = G.hand[idx];
  if (!ent) return;
  const card = defOf(ent);
  // 题面使用本次出题的快照，选项顺序在作答过程中不变。
  const options = view.options;
  const gm = quizPanel(q.q, options);
  const { x, y, w } = gm;
  const geom = { x, y, w, h: gm.h };
  quizFrameInfo = { drawn: true, phase: 'ask', geom, entry: 'ready', optionBottom: gm.footer };

  const origin = questionCard();
  dimQuestion(entry?.progress ?? 1);
  g.save();
  if (origin && entry && !entry.ready && !drawQuizFlip(geom, origin, entry)) {
    g.restore();
    return;
  }
  panel(x, y, w, gm.h, { fill: BATTLE_UI.raised, stroke: BATTLE_UI.edge });
  battleRule(x + QUIZ_PAD, gm.bodyY - 15, w - QUIZ_PAD * 2);
  const headX = x + QUIZ_PAD;
  text(`${card.name}${isUpgraded(ent) ? '+' : ''}`, headX, y + 38, {
    size: 24, weight: 600, family: FONT_TITLE, maxW: w - 200,
  });
  const line = G.combo;
  if (line && line.cards.length > 1) {
    text(`题目 ${line.at + 1} / ${line.cards.length}`, x + w - QUIZ_PAD, y + 38,
      { size: BATTLE_UI.label, color: C.ink2, align: 'right', weight: 500 });
  }

  drawQuizBody(gm, quizFrameInfo.entry === 'ready');
  g.restore();
}

function drawQuizBody(gm: ReturnType<typeof quizPanel>, interactive: boolean) {
  const question = G.panel;
  const { x, w, bodyY, footer, gap, stem, choices, contentH } = gm;
  const left = x + QUIZ_PAD;
  const width = w - QUIZ_PAD * 2;
  const bodyH = footer - bodyY;
  const view = scrollArea(left, bodyY, width, bodyH, contentH, 'quiz-body', interactive ? consumeWheel() : 0);
  drawMarkdown(stem, left, view.y);
  let nextY = view.y + stem.h + 24;

  choices.forEach(({ layout, h: rowH }, i) => {
    const by = nextY;
    nextY += rowH + gap;
    const top = Math.max(by, bodyY);
    const hitH = Math.min(by + rowH, footer) - top;
    if (hitH <= 0) return;
    const mid = by + 28;
    const hv = interactive && hover(left, top, width, hitH);
    panel(left, by, width, rowH, {
      radius: BATTLE_UI.radius,
      fill: hv ? BATTLE_UI.hover : BATTLE_UI.surface,
      stroke: hv ? withAlpha(C.ink, 0.36) : BATTLE_UI.edge,
    });
    text('ABCD'[i] ?? String(i + 1), left + 28, mid, {
      size: BATTLE_UI.label, family: FONT_NUM, weight: 600, align: 'center', color: hv ? C.ink : C.dim,
    });

    drawMarkdown(layout, left + 52, by + (rowH - layout.h) / 2, hv ? C.ink : C.ink2);
    if (interactive) onClick(left, top, width, hitH, () => { if (G.panel === question) answer(i); }, 'opt');
  });
  view.restore();
  overflowAffordance(view, left, width, interactive);
}

/* ── 奖励 ─────────────────────────────────────────────────── */

function drawReward(age: number) {
  const p = G.panel;
  if (p.k !== 'reward') return;
  const isElite = G.node?.type === 'elite';

  const w = 1220;
  const h = 640;
  const x = (VW - w) / 2;
  const y = 130;
  box(x, y, w, h, C.gold, { kind: 'close', run: skipReward });
  revealRule(x + 44, y + 122, w - 88, C.gold, age);

  heading('战斗结束', x + 44, y + 66,
    isElite ? '精英倒下了。选牌之后领取宝物。'
      : p.ledger ? '账本翻开了：这一屏多一个选项，选中的牌直接精炼。'
        : '挑一张放进牌组。');
  const earnings = [
    p.gold ? `金币 +${p.gold}` : '',
    G.lastBattleXp > 0 ? `经验 +${G.lastBattleXp} XP` : '',
  ].filter(Boolean).join(' · ');
  if (earnings) text(earnings, x + w - 44, y + 68,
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

  action(x + w / 2 - 340, y + h - 74, 300, 54, '跳过，不要卡', () => skipReward());
  text('牌组会变厚。', x + w / 2 + 40, y + h - 46, { size: 13, color: C.faint });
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
  const w = 640;
  const pad = 36;
  const size = 72;
  const gap = 24;
  const width = w - pad * 2 - size - gap;
  g.font = font(17);
  const effect = wrapText(pw.card, width);
  g.font = font(14);
  const details = pw.desc ? wrapText(pw.desc, width) : [];
  const earnings = [
    p.gold ? `金币 +${p.gold}` : '',
    G.lastBattleXp > 0 ? `经验 +${G.lastBattleXp} XP` : '',
  ].filter(Boolean).join(' · ');
  if (earnings) details.push(earnings);
  const rowTop = 99;
  const effectTop = 42;
  const detailTop = effectTop + effect.length * 24 + 4;
  const rowH = Math.max(size, details.length ? detailTop + (details.length - 1) * 21 + 10 : detailTop - 18);
  const h = rowTop + rowH + 78;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  box(x, y, w, h, pw.color, null);
  heading('获得宝物', x + pad, y + 42, RELIC_SCOPE[pw.scope]);
  revealRule(x + pad, y + rowTop - 10, w - pad * 2, pw.color, age);

  const tx = x + pad + size + gap;
  const ty = y + rowTop;
  drawPowerIcon(x + pad, ty, size, pw.id);
  text(pw.name, tx, ty + 12, { size: 24, weight: 700, family: FONT_TITLE, color: pw.color });
  effect.forEach((ln, i) => text(ln, tx, ty + effectTop + i * 24, { size: 17 }));
  details.forEach((ln, i) => text(ln, tx, ty + detailTop + i * 21, {
    size: 14, color: earnings && i === details.length - 1 ? C.gold : C.dim,
  }));
  action(x + w / 2 - 92, y + h - 62, 184, 44, '知道了', () => ackPower());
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
  const w = Math.max(700, rowW + 160);
  const lines = p.note ? wrapText(p.note, w - 120).slice(0, 3) : [];
  const top = 118;
  const h = top + chh + (lines.length ? 34 + lines.length * 24 : 0) + 134;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  box(x, y, w, h, C.gold, null);

  heading(p.title ?? (n === 1 ? '拿到一张卡' : `拿到 ${n} 张卡`), x + 44, y + 66);

  const x0 = x + (w - rowW) / 2;
  p.ids.forEach((id, i) => {
    const cx = x0 + i * (cw + gap);
    const cy = y + top;
    const hv = hover(cx, cy, cw, chh);
    drawCard(cx, cy, cw, chh, defOf(id), planStrike(id, { noBoost: true }), {
      up: isUpgraded(id), highlighted: hv,
    });
    onClick(cx, cy, cw, chh, () => ackCardGet(), `cardget:${i}`);
  });

  g.font = font(14, 400, FONT_UI);
  lines.forEach((ln, i) => {
    text(ln, x + 60, y + top + chh + 34 + i * 24, { size: 14, color: C.ink2 });
  });

  action(x + w / 2 - 110, y + h - 84, 220, 50, p.returnShop ? '返回商店' : '知道了', ackCardGet, 'primary');
}

/* ── 复习点 ───────────────────────────────────────────────── */

function drawRest(t: number) {
  const w = 1000;
  const h = 412;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  box(x, y, w, h, C.cyan, null);

  heading('复习', x + 44, y + 66, `第 ${curFloor()} 层 · 休息，或者动一动牌组。`);

  const opts: Array<{ t: string; s: string; fn: () => void; col: string }> = [
    // 回复量走 restWanted()：它和 restHeal() 是同一个算法，修书胶、地图册都算进去了。
    // 近似满血时会被当前生命截断，但那是结算时的事，这里报的是「这一下给多少」。
    { t: '休息', s: `最多回复 ${restWanted()} 点生命`, col: C.green, fn: restHeal },
    // 下面两条说明都压在两行内：wrapText 按 240px 折，长句会把最后一个
    // 括号挤成孤零零一行（以前「遗忘」末尾只剩「删）」两个字）。
    // 精炼的方向由每张牌自己的 `up` 决定，界面不承诺具体加多少。
    { t: '精炼一张卡', s: '按这张牌自己的方向变强，同名的其余几张不变', col: C.gold, fn: () => openCardPick('up', { k: 'rest' }) },
    { t: '遗忘', s: '永久移除一张卡；只剩 4 张时不可删', col: C.purple, fn: () => openCardPick('rm', { k: 'rest' }) },
  ];

  const bw = 288;
  const bh = 200;
  const gap = 32;
  const totalW = opts.length * bw + (opts.length - 1) * gap;
  const bx0 = x + (w - totalW) / 2;

  opts.forEach((o, i) => {
    const bx = bx0 + i * (bw + gap);
    const by = y + 170;
    const hv = hover(bx, by, bw, bh);
    const bob = hv ? Math.sin(t * 6) * 2 : 0;
    roundRect(bx, by + bob, bw, bh, 14);
    g.fillStyle = hv ? withAlpha(o.col, 0.16) : 'rgba(255,255,255,.035)';
    g.fill();
    g.strokeStyle = hv ? o.col : withAlpha(o.col, 0.35);
    g.lineWidth = hv ? 2 : 1.3;
    g.stroke();

    text(o.t, bx + bw / 2, by + 80 + bob, { size: 25, weight: 700, align: 'center', color: hv ? o.col : C.ink, family: FONT_TITLE });
    g.font = font(13, 400, FONT_UI);
    g.fillStyle = C.ink2;
    wrapText(o.s, bw - 48).slice(0, 3).forEach((ln, k) => {
      g.textAlign = 'center';
      g.fillText(ln, bx + bw / 2, by + 122 + k * 20 + bob);
    });
    g.textAlign = 'left';
    onClick(bx, by, bw, bh, o.fn, o.t);
  });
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
  const w = 1280;
  const h = 740;
  const x = (VW - w) / 2;
  const y = 90;
  const copy = mode === 'copy';
  box(x, y, w, h, mode === 'up' ? C.gold : C.purple);

  const pending = G.pendingCost;
  heading(mode === 'up' ? '精炼哪一张' : copy ? '复制哪一张' : '遗忘哪一张', x + 44, y + 66,
    mode === 'up'
      ? '只显示未精炼的牌。点选后可预览强化效果。'
      : copy ? '点选即复制，副本保留精炼状态。'
        : '移除后这张卡本局不会再出现。牌组会更薄，也更好抽；基础牌也能丢。');
  if (pending > 0) {
    // heading 的副标题基线在 y+100，代价提示要和它同一行、靠右对齐。
    // 早先放在 (x+44, y+106)，两行只差 6px，带代价的事件里会直接叠成一团。
    text(`选完要付 ${pending} 点生命；取消则不付。`, x + w - 44, y + 100, {
      size: 13, color: C.red, weight: 700, align: 'right',
    });
  }

  // 每一份副本单独一格；精炼按张，`i`（牌组下标）才是身份。
  const items = cardPickSlots(mode)
    .map(i => ({ id: G.deck[i], i, d: defOf(G.deck[i]) }))
    .sort((a, b) => a.d.name.localeCompare(b.d.name) || a.i - b.i);

  // 初始牌组能放进两排，不用滚动。
  const cols = 5;
  const cw = 196;
  const ch = 248;
  const gapx = 26;
  const gapy = 32;
  const totalW = cols * cw + (cols - 1) * gapx;
  const gx0 = x + (w - totalW) / 2;
  const rows = Math.ceil(items.length / cols);
  const gridH = Math.max(0, rows * (ch + gapy) - gapy);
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
    action(mid - 252, footer, 92, 32, '上一屏', () => area.scrollBy(-area.h), 'ghost', { disabled: area.cur <= 0 });
    action(mid + 160, footer, 92, 32, '下一屏', () => area.scrollBy(area.h), 'ghost', { disabled: area.cur >= area.max });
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

  const w = 900;
  const h = 640;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  box(x, y, w, h, C.gold);
  heading('精炼这张？', x + 40, y + 66, '左边是现在，右边是精炼后；确认了才会改牌组。');

  const cw = 300;
  const chh = 372;
  const cy = y + 132;
  const lx = x + w / 2 - cw - 44;
  const rx = x + w / 2 + 44;

  drawCard(lx, cy, cw, chh, before, planStrike(id, { noBoost: true }));
  drawCard(rx, cy, cw, chh, after, planStrike(upgradedId(id), { noBoost: true }),
    { up: true, highlighted: true });

  // 中间的箭头：两列之间的空隙就是它。
  text('→', x + w / 2, cy + chh / 2, { size: 40, align: 'center', color: C.gold, weight: 700 });

  // 代价只在确认时结算。
  const bw = 200;
  const bh = 52;
  const by = y + h - 68;
  action(x + (w - bw) / 2, by, bw, bh, '确认精炼', () => upgradeCard(i), 'primary');
}

/* ── 事件 ─────────────────────────────────────────────────── */

function drawEvent() {
  const p = G.panel;
  if (p.k !== 'event') return;
  const w = 980;
  const x = (VW - w) / 2;

  g.font = font(16, 400, FONT_UI);
  const body = wrapText(p.ev.text, w - 130);
  const bodyH = body.length * 26 + 40;
  const optH = p.ev.opts.length * 88;
  const h = 130 + bodyH + 26 + optH + 24;
  const y = Math.max(80, (VH - h) / 2);
  box(x, y, w, h, C.purple, null);

  // 层号只从 curFloor() 出：这里原来读 G.node.r + 1，在第三幕事件面板上会
  // 显示「第 3 层」，而同一屏地图抬头写着「第 43 / 100 层」。
  heading(p.ev.title, x + 44, y + 66, `事件 · 第 ${curFloor()} 层`);

  const textY = y + 130;
  roundRect(x + 44, textY, w - 88, bodyH, 12);
  g.fillStyle = 'rgba(255,255,255,.035)';
  g.fill();
  g.font = font(16, 400, FONT_UI);
  g.fillStyle = C.ink2;
  body.forEach((ln, i) => g.fillText(ln, x + 66, textY + 30 + i * 26));

  const oy = textY + bodyH + 26;
  p.ev.opts.forEach((o, i) => {
    const by = oy + i * 88;
    // 规则入口与界面共用限制；不可选时在副标题解释原因。
    const blocked = eventOptionBlocker(o);
    const hv = !blocked && hover(x + 44, by, w - 88, 74);
    roundRect(x + 44, by, w - 88, 74, 10);
    g.fillStyle = hv ? withAlpha(C.purple, 0.16) : 'rgba(255,255,255,.03)';
    g.fill();
    g.strokeStyle = hv ? C.purple : C.line;
    g.lineWidth = hv ? 1.8 : 1.2;
    g.stroke();
    text(o.t, x + 70, by + 26, {
      size: 19, weight: 600, color: blocked ? C.faint : hv ? C.ink : C.ink2,
    });
    text(blocked ?? o.sub(), x + 70, by + 52, { size: 13, color: blocked ? C.red : C.dim });
    if (!blocked) onClick(x + 44, by, w - 88, 74, () => chooseEventOption(i), 'eventopt');
  });
}

/* ── 牌组 / 牌堆 ──────────────────────────────────────────── */

function drawGallery(title: string, list: string[]) {
  const w = 1280;
  const h = 740;
  const x = (VW - w) / 2;
  const y = 80;
  box(x, y, w, h, C.line);

  const nCards = list.filter((id) => defOf(id).kind !== 'junk').length;
  const nJunk = list.length - nCards;
  heading(title, x + 44, y + 66,
    `${list.length} 张${nJunk ? `（含 ${nJunk} 张杂念）` : ''} · 抽到关键卡的概率随牌组变厚而下降`);

  const cols = 5;
  const cw = 196;
  const ch = 252;
  const gapx = 26;
  const gapy = 26;
  const totalW = cols * cw + (cols - 1) * gapx;
  const gx0 = x + (w - totalW) / 2;
  const rows = Math.max(1, Math.ceil(list.length / cols));
  const gridH = rows * (ch + gapy);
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

  if (!list.length) {
    text('空的。', x + w / 2, y + h / 2, { size: 18, align: 'center', color: C.faint });
  } else if (area.max > 0) {
    text('滚轮查看更多', x + w / 2, y + h - 24, { size: 12, align: 'center', color: C.faint });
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
  const w = 1060;
  const h = 490;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  box(x, y, w, h, C.gold);
  heading('这次从哪个模式开始', x + 44, y + 62,
    runSaveInfo() ? '新开学习或复习会替换旧断点；测试不会覆盖。' : '学习按题库顺序推进；复习和测试可以选主题。');

  const pad = 44;
  const gap = 26;
  const cw = (w - pad * 2 - gap * 2) / 3;
  const ch = 270;
  const cy = y + 144;
  MODES.forEach((m, i) => {
    const cx = x + pad + i * (cw + gap);
    choiceCard(cx, cy, cw, ch, {
      color: m.color,
      tag: `0${i + 1}`,
      mark: m.icon,
      title: m.name,
      desc: m.desc,
      hovered: hover(cx, cy, cw, ch),
      factLabel: `初始宝物 · ${m.powers.length}`,
      fact: m.powers.length
        ? m.powers.map((id) => POWER_BY_ID[id]?.name ?? id).join(' · ')
        : '无 · 固定牌组连续战斗',
      factMuted: !m.powers.length,
      descLines: 2,
      cta: ['点击选择', '从这里开始 →'],
    });
    // 这个 label 是冒烟测试点开局的入口：坐标可以改，名字不能改。
    onClick(cx, cy, cw, ch, () => {
      if (m.id === 'study') {
        if (!startStudy()) G.panel = { k: 'boon', msg: '当前题库没有可学习的题目，请切换或导入题库。' };
      } else G.panel = { k: 'topic', mode: m.id, picks: [] };
    }, `mode:${m.id}`);
  });
  if (msg) text(msg, x + pad, y + h - 40, { size: 15, color: C.gold });

  text('选定后整局不变。',
    x + 44, y + h - 26, { size: 12, color: C.faint });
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
  const w = 1040;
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

  box(x, y, w, h, C.gold);
  heading(p.mode === 'review' ? '选择复习主题' : '选择测试主题', x + pad, y + 66,
    p.mode === 'review' ? `选 1–${BAL.topicsMax} 个主题，优先复习未掌握的错题。`
      : `选 1–${BAL.topicsMax} 个主题，勾选顺序就是出题顺序。`);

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

    panel(cx, cy, cw, cardH, {
      fill: on ? withAlpha(tint, 0.13) : hv ? C.panelHi : PRESS.sheet,
      stroke: on ? tint : hv ? C.lineHi : C.line,
    });

    // 左侧色条：和卡面、地图节点用的是同一套主题色
    roundRect(cx + 12, cy + 14, 4, cardH - 28, 2);
    g.fillStyle = withAlpha(tint, on ? 1 : 0.5);
    g.fill();

    // 主题名是题库作者写的，长度不受控 —— 真语料里有
    // 「使用包、Crate 和模块管理不断增长的项目」这种，单行不截断会直接压到隔壁牌上。
    // 两行封顶，再放不下就把第二行收成省略号：截断必须留痕，静默截断会被读成"本来就叫这个"。
    const nameW = cw - 26 - 14;
    g.save();
    g.font = font(17, 700, FONT_UI);
    const wrapped = wrapText(bankTopicTitle(src, name), nameW);
    g.restore();
    const titleLines = wrapped.length > 2 ? [wrapped[0], `${wrapped[1]}…`] : wrapped;
    titleLines.forEach((ln, k) => {
      text(ln, cx + 26, cy + 34 + k * 19,
        { size: 17, weight: 700, color: on ? C.ink : C.ink2, maxW: nameW });
    });
    text(testing ? `${pool.length} 道题` : `${pool.length} 道 · 未掌握 ${left}`, cx + 26, cy + cardH - 26,
      { size: 12, color: left ? C.dim : withAlpha(C.red, 0.85) });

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
  overflowAffordance(view, x + pad, gridW);

  const fy = y + h - 64;
  const bw = 190;

  if (names.length) {
    action(x + w - pad - bw * 2 - 14, fy, bw, 50, '随机挑几个', () => {
      const want = BAL.topicsMin
        + Math.floor(Math.random() * (BAL.topicsMax - BAL.topicsMin + 1));
      p.picks = shuffle(names).slice(0, Math.min(want, names.length));
    }, 'ghost', { size: 15 });
  }

  if (p.picks.length) {
    action(x + w - pad - bw, fy, bw, 50, testing ? '下一步：组牌' : '开始这一局', () => beginSelectedRun(p),
      'primary', { size: 17, sub: `${p.picks.length} 个主题` });
  } else {
    text('至少选 1 个主题', x + w - pad, fy + 30,
      { size: 15, color: withAlpha(C.red, 0.9), align: 'right' });
  }

  text(`已选 ${p.picks.length} / ${BAL.topicsMax}`, x + pad, fy + 18, { size: 14, color: C.ink2 });
  text(testing ? '所选主题全部入池，只有每道题的首次作答计入成绩。'
    : `答过至少 ${BAL.retireAt} 次且答对多于答错，视为已掌握。复习优先练未掌握的题。`,
    x + pad, fy + 42, { size: 12, color: C.faint });
  if (p.msg) text(p.msg, x + pad, fy - 12, { size: 13, color: C.red });
}

/* ── 说明 ─────────────────────────────────────────────────── */

function drawHelp() {
  const w = 1120;
  const x = (VW - w) / 2;
  const colW = (w - 96 - 36) / 2;
  const cols = [x + 48, x + 48 + colW + 36];

  const blocks: Array<[string, string[]]> = [
    ['先排牌，再答题', [
      `默认牌组有 ${BASICS.length} 张基础牌（${basicsSummary()}）。每张牌对应一道题。`,
      '按想要的顺序点选手牌；再点一次取消，重新选会排到末尾。提交后锁定顺序。',
      '整组答完才逐张盖章。悬停队列金色标记，可看这一组全答对时的牌效。',
      '攻击、格挡的蓄势各自叠加，留给下一张有对应效果的牌；答错不消耗，换场清空。',
      '新抽到的牌从下一批开始选。',
    ]],
    ['体力只在答错时扣除', [
      `每回合恢复 ${BAL.staminaPerTurn} 点体力，抽 ${rulesStatic().draw} 张牌（宝物可增加抽牌）。`,
      '答错：当前牌失效，扣 1 点体力。体力耗尽后，跳过未回答的牌，不能再出牌。',
      '答对不消耗体力。即使没牌或没体力，也要手动结束回合。',
      '1–4 选答案；空格 / 回车提交连招；未选牌时结束回合。',
    ]],
    ['题目跟章走，牌不绑定题目', [
      '学习按章节顺序开始，不用选题；复习和测试可自行选主题。',
      '新题用完会复用旧题，不会堵住连招；体力耗尽后没问的牌不计入答题记录。',
    ]],
    ['战后奖励与宝物', [
      '基础牌可精炼或遗忘。知识卡从战后奖励、商店、事件和部分宝物中随机获得。',
      '学习开局有课表与镇纸，复习只有课表，测试没有初始宝物。',
      '宝物不进牌组，同种只能持有一件。精英与过幕首领会掉落，商店也会出售。',
      `商店最多陈列 ${BAL.economy.relicStock} 件未拥有的宝物，每件 ${BAL.economy.relicPrice} 金币，每家限购一件。`,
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
  g.font = font(14, 400, FONT_UI);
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
   * 下限是分开的：正文 14px 配 16px 行距仍清楚，但标题 18px 需要 22px，
   * 再低就会压到下一行。所以不能用一个统一比例直接乘。
   */
  const PAD_TOP = 20;
  const GAP_HEAD = 10;          // 块之间
  const NAT_LH = 20;            // 常规行距
  const NAT_TH = 26;            // 常规标题行高
  const MIN_LH = 16;
  const MIN_TH = 22;
  const CHROME_H = 128 + 46;    // 标题区 + 底部快捷键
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
  box(x, y, w, h, C.gold);
  heading('怎么玩', x + 48, y + 70, '先排好手牌；整组答完后，答对的牌才依次生效。');
  // 正文进滚动区；直接照画会把最后一块切掉半行，比看不到更糟。
  const bodyTop = y + 128;
  const bodyH = h - 128 - 46;
  // 这里传 contentH 而不是 contentH + 常数：多给的那一点会让 max > 0，从而点亮
  // 底部 68px 渐隐 —— 内容其实刚好放得下，却被自己的「还有更多」提示盖住了最后
  // 一块。只有真的超出（h 撞到 VH 上限）时 max 才为正，渐隐才该出现。
  const area = scrollArea(x + 24, bodyTop, w - 48, bodyH, contentH, 'help');

  halves.forEach((half, ci) => {
    let by = area.y + PAD_TOP;
    for (const b of half) {
      text(b.t, cols[ci], by, { size: 18, weight: 700, color: C.gold });
      by += TH;
      g.font = font(14, 400, FONT_UI);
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
  overflowAffordance(area, x + 24, w - 48);

  text('快捷键：Esc 取消 · 空格继续 · 数字键选选项', x + 48, y + h - 30, { size: 12, color: C.faint });
}
