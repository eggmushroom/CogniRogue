import { g, roundRect, VH, VW, wrapText } from '../gfx/canvas';
import { C, PRESS, font, FONT_NUM, withAlpha } from '../gfx/theme';
import { action, bar, cutRule, drawCard, icon, panel, text } from '../gfx/ui';
import type { IconName } from '../gfx/ui';
import { BATTLE_UI, battleCommand, battleFigure, battlePile, battleRail } from '../gfx/battle-ui';
import { playBattleSound } from '../gfx/battle-audio';
import { drawArtIcon } from '../gfx/art/icons';
import { drawPowerIcon } from '../gfx/art/powers';
import { onClick, hover, pointer, setInputLock } from '../input';
import { groundGlow, shieldDome } from '../gfx/aura';
import { clamp01, easeOut } from '../gfx/geom';
import { questionEntry, reduceMotion } from '../gfx/motion';
import * as FX from '../gfx/fx';
import { drawEnemy as drawCreatureEnemy, drawHero as drawCreatureHero, enemyWeapon, heroBlade } from '../gfx/creatures';
import { BAL, POWER_BY_ID, mechAmt, mechNote } from '../core/model';
import type { EffOut } from '../core/model';
import { G, panelOf } from '../core/infra';
import { planCardStrike, planStrike } from '../core/combat/strike';
import { rulesOf } from '../core/cards/powers';
import { BOOST_CAP } from '../core/combat/link';
import { boostText } from '../core/cards/synergy';
import { cardKind, defOf, isUpgraded } from '../core/cards';
import { curFloor } from '../core/map';
import { runQuestionProgress, studyCanPlayDirectly } from '../core/library';
import { canEndTest, canReturnHome, requestEndTest, requestReturnHome } from '../core/journey';
import {
  canAsk, COMBO_STAMP_MS, COMBO_SWEEP_MS, comboSweepGap, endTurn, intentText, keepsComboCard, submitCombo, toggleCard,
} from '../core/combat';
import type { CardDef, Combo, Foe, Mech } from '../core/model';
import { resetAnswerReviewScroll } from './overlay/answer-review';
import { retryStudyRefill, studyRefillNotice } from './study-refill';

/** 双方立绘与各自下方状态区的水平锚点。 */
const BATTLE_AXIS = VW / 2;
const SIDE_OFFSET = 400;
export const ENEMY = { x: BATTLE_AXIS + SIDE_OFFSET, y: 455 };
export const HERO = { x: BATTLE_AXIS - SIDE_OFFSET, y: ENEMY.y + 27 };

/**
 * 敌人脚下那一片地面。立绘是浮空的，光要托在它视觉下沿附近，
 * 又要收在状态牌上沿之上 —— 直接取立绘方框底边会被状态牌盖掉一半。
 */
const ENEMY_GROUND = { x: ENEMY.x, y: ENEMY.y + 165 };
const HAND = { cx: BATTLE_AXIS, cy: 806, w: 178, h: 210, spread: 146, span: 872, lift: 66 };
const HERO_ART = { size: 410, x: HERO.x, y: ENEMY.y };
const HERO_GROUND = { x: HERO_ART.x, y: ENEMY_GROUND.y };
const QUEUE = { x: BATTLE_AXIS, y: 208, scale: 0.56, spread: 76, span: 500 };
const QUEUE_TRAVEL = 0.34;
const QUEUE_FOCUS = { grow: 0.34, lift: 16, time: 0.12 };
const CREATURE_SCALE = 0.55;
/** 双方血量读数同高对齐，不占用完整面板。 */
const STATUS = { y: 642, w: 208, trackH: 22 };
const TOPBAR = { x: 0, y: 0, w: VW, h: 56, inset: 32 };
const DRAW_PILE = { x: 32, y: VH - 86, w: 144, h: 60 };
const DISCARD_PILE = { ...DRAW_PILE, x: VW - DRAW_PILE.x - DRAW_PILE.w };
const HOME = { x: VW - TOPBAR.inset - 118, y: 8, w: 118, h: 38 };
const DECK = { ...HOME, x: HOME.x - HOME.w - 10 };
const STAMINA = { x: DRAW_PILE.x + DRAW_PILE.w / 2, y: VH - 132, r: 27 };
const END_TURN = { x: VW - 224, y: VH - 146, w: 192, h: 50 };
const SUBMIT = { ...END_TURN, y: END_TURN.y - END_TURN.h - 10 };
let battleT = 0;

function queueState(line = G.combo) {
  const hidden = new Set<number>();
  const slots: number[] = [];
  if (!line) return { slots: G.selected, hidden };
  if (line.phase !== 'discard') {
    const filtered = line.phase === 'filter' || line.phase === 'effect';
    line.slots.forEach((slot, i) => {
      if (filtered && !keepsComboCard(line.cards[i])) hidden.add(slot);
      else slots.push(slot);
    });
  }
  return { slots, hidden };
}
type Point = { x: number; y: number };

function scaledCreaturePoint(p: Point, foot: Point) {
  return { x: foot.x + (p.x - foot.x) * CREATURE_SCALE, y: foot.y + (p.y - foot.y) * CREATURE_SCALE };
}

function scaleAtFoot(foot: Point) {
  g.translate(foot.x, foot.y);
  g.scale(CREATURE_SCALE, CREATURE_SCALE);
  g.translate(-foot.x, -foot.y);
}

const heroPose = () => ({
  ...HERO_ART, t: battleT, lunge: FX.heroLunge(), recoil: FX.heroRecoil(),
  flash: FX.heroFlash(), guard: FX.heroGuard(),
});

const foePose = (e: Foe) => ({
  ...ENEMY, t: battleT, size: e.type === 'boss' ? 427 : e.type === 'elite' ? 389 : 350,
  art: e.art, hue: e.hue, boss: e.type === 'boss', lunge: FX.enemyLunge(), recoil: FX.enemyRecoil(),
  flash: FX.enemyFlash(), guard: FX.enemyGuard(),
});

// FX uses these anchors rather than tracking another copy of the rig's transforms.
export const heroHand = () => scaledCreaturePoint(heroBlade(heroPose()), HERO_GROUND);
export const enemyHand = () => G.enemy ? scaledCreaturePoint(enemyWeapon(foePose(G.enemy)), ENEMY_GROUND) : ENEMY;
export const heroTarget = () => scaledCreaturePoint(HERO, HERO_GROUND);
export const enemyTarget = (ward = false) => scaledCreaturePoint(
  { x: ENEMY.x - (ward ? 92 : 0), y: ENEMY.y }, ENEMY_GROUND,
);

let lastEnemy: Foe | null = null;
let wardEnemy: Foe | null = null;

/** 换敌人时把战斗内的临时选择清掉，避免索引指向上一场的手牌。 */
export function syncBattle() {
  if (G.enemy !== lastEnemy) {
    lastEnemy = G.enemy;
    // 记录跨战斗复用；不清的话，新手牌会带着上一场的坐标出现。
    resetHandFx();
  }
}

/** 世界层：立绘、状态牌、HUD 和手牌；书库版画由背景层绘制。 */
export function drawBattle(t: number, dt: number, defeat = 0) {
  battleT = reduceMotion() ? 0 : t;
  battleTooltip = null;
  if (wardEnemy !== G.enemy) { wardEnemy = G.enemy; FX.resetWards(); }
  FX.updateWards(dt, G.block > 0, (G.enemy?.block ?? 0) > 0);
  if (G.enemy && defeat < 1) drawEnemy(G.enemy, t, defeat);
  drawHero(t);
  drawHand(dt);
}

/** 操作栏、宝物和提示固定在画幅上，不跟随战场震动。 */
export function drawBattleForeground(dt: number) {
  drawRelics();
  advanceDiscards(dt);
  drawBattleDock();
  for (const f of discardFx) drawDiscardCard(f);
  drawRefillHint();
}

function drawRefillHint() {
  if (!G.practice?.study || !G.studyTurnBlocked || !G.hand.length || G.stamina <= 0 || !battleControlsReady()) return;
  const notice = studyRefillNotice(G.runId, G.runBankId, G.topics);
  if (!notice) return;
  const w = 224, h = 28, x = QUEUE.x - w / 2, y = QUEUE.y + 22;
  const lit = hover(x, y, w, h);
  if (lit || notice.retryId) panel(x, y, w, h, { fill: BATTLE_UI.surface, stroke: BATTLE_UI.edge, radius: BATTLE_UI.radius });
  const color = notice.failed ? C.red : lit ? C.ink : C.ink2;
  text(notice.label, QUEUE.x, y + h / 2, { size: BATTLE_UI.label, color, align: 'center', maxW: w - 12 });
  if (lit) battleTooltip = { cx: QUEUE.x, y: y + h + 6, title: notice.label, detail: notice.detail, color };
  const id = notice.retryId;
  if (id) onClick(x, y, w, h, () => void retryStudyRefill(id), 'retry-study-refill');
}

function battleProgress() {
  return { floor: G.endless ? G.endless.kills + 1 : curFloor(), ...runQuestionProgress() };
}

/** 固定在战斗画幅顶部，不随战场震动或答题遮罩移动。 */
export function drawBattleTopbar(interactive: boolean) {
  const { floor, answered, unanswered } = battleProgress();
  const { x, y, w, h, inset } = TOPBAR;
  const cy = y + h / 2 - 2;
  g.save();
  battleRail(x, y, w, h);
  cutRule(x + inset, y + h - 6, w - inset * 2, C.gold, 0.28);

  icon('heart', x + inset + 10, cy, 18, C.hpFoe);
  battleFigure(`${Math.max(0, G.hp)} / ${G.maxHp}`, x + inset + 32, cy, { color: C.gold, size: 21 });
  if (G.endless) {
    action(x + inset + 170, y + 8, 118, 38, '结束测试', requestEndTest,
      'ghost', { size: 14, disabled: !interactive || !canEndTest() });
  }
  icon('floor', BATTLE_AXIS - 40, cy, 16, C.goldDim);
  text(G.endless ? '场次' : '楼层', BATTLE_AXIS - 24, cy, { size: BATTLE_UI.label, color: C.ink2 });
  battleFigure(floor, BATTLE_AXIS + 24, cy, { color: C.gold, size: 21 });

  const divider = DECK.x - 181;
  const reviewX = divider - 164, reviewW = 156;
  const canReview = interactive && battleControlsReady() && (answered > 0 || G.runAnswers.length > 0);
  if (canReview) {
    const lit = hover(reviewX, DECK.y, reviewW, DECK.h);
    panel(reviewX, DECK.y, reviewW, DECK.h, {
      fill: lit ? BATTLE_UI.hover : BATTLE_UI.surface, stroke: lit ? C.goldDim : BATTLE_UI.edge,
    });
    drawArtIcon('records', divider - 148, cy, BATTLE_UI.icon, lit ? C.gold : C.goldDim);
    onClick(reviewX, DECK.y, reviewW, DECK.h, () => {
      if (!battleControlsReady()) return;
      // 提交顺序比时间戳可靠；稳定分组后保留各组内的新到旧顺序。
      const entries = G.runAnswers.slice().reverse().sort((a, b) => Number(a.right) - Number(b.right));
      G.panel = { k: 'answer-review', entries, index: 0 };
      resetAnswerReviewScroll();
    }, '本局已答');
  }
  text('本局已答', divider - 132, cy, { size: BATTLE_UI.label, color: C.ink2 });
  battleFigure(answered, divider - 20, cy, { align: 'right', size: 21 });
  g.fillStyle = BATTLE_UI.divider;
  g.fillRect(divider, cy - 12, 1, 24);
  text('尚未作答', divider + 20, cy, { size: BATTLE_UI.label, color: C.ink2 });
  battleFigure(unanswered, DECK.x - 24, cy, { align: 'right', size: 21 });

  drawPileControl(DECK, '牌组', 'deck', '查看本局牌组。', { marker: 'cards', count: G.deck.length, engraved: true },
    interactive && battleControlsReady(),
    () => { G.panel = { k: 'deck' }; });
  action(HOME.x, HOME.y, HOME.w, HOME.h, '回到首页', requestReturnHome,
    'ghost', { size: 14, disabled: !interactive || !canReturnHome() });
  g.restore();
}

/* ── 宝物与悬停说明 ───────────────────────────────────── */

interface BattleTooltip { cx: number; y: number; title: string; detail: string; color?: string; above?: boolean; layers?: number }
let battleTooltip: BattleTooltip | null = null;

export function drawBattleTooltip() {
  if (G.panel.k !== 'none' || !battleTooltip) return;
  const { cx, y: anchor, title, detail, color = C.ink, above } = battleTooltip;
  const w = 284;
  const x = Math.max(12, Math.min(VW - w - 12, cx - w / 2));
  g.save();
  g.font = font(BATTLE_UI.detail, 400);
  const lines = detail.split('\n').flatMap((line) => wrapText(line, w - 32));
  const h = 48 + Math.max(0, lines.length - 1) * 21 + (lines.length ? 11 : 0);
  const y = Math.max(12, Math.min(VH - h - 12, above ? anchor - h : anchor));
  panel(x, y, w, h, { fill: BATTLE_UI.raised, stroke: withAlpha(C.ink, 0.36) });
  text(title, x + 16, y + 17, { size: BATTLE_UI.label, weight: 600, color, maxW: w - 32 });
  lines.forEach((line, i) => text(line, x + 16, y + 39 + i * 21, { size: BATTLE_UI.detail, color: C.ink2 }));
  g.restore();
}

const RELIC_STRIP = { x: TOPBAR.inset, y: TOPBAR.h + 8, size: 32, gap: 8, columns: 12 };

function drawRelics() {
  if (!G.powers.length) return;
  const { x: x0, y: y0, size, gap, columns } = RELIC_STRIP;
  for (let i = 0; i < G.powers.length; i++) {
    const p = POWER_BY_ID[G.powers[i]];
    if (!p) continue;
    const x = x0 + (i % columns) * (size + gap);
    const y = y0 + Math.floor(i / columns) * (size + gap);
    const hv = hover(x, y, size, size);
    panel(x, y, size, size, {
      fill: hv ? BATTLE_UI.hover : BATTLE_UI.surface,
      stroke: withAlpha(p.color, hv ? 0.95 : 0.48),
      radius: BATTLE_UI.radius,
    });
    drawPowerIcon(x + 1, y + 1, size - 2, p.id);
    if (hv) battleTooltip = {
      cx: x + size / 2, y: y + size + 8, title: p.name, detail: p.desc ? p.card + '\n' + p.desc : p.card, color: p.color,
    };
  }
}

/* ── 双方共用的战斗状态 ─────────────────────────────────── */

interface StatusEffect { icon: IconName; layers: number; title: string; detail: string; color: string }
interface StatusOpts {
  cx: number;
  name?: string;
  hp: number;
  maxHp: number;
  hpColor: string;
  tag?: string;
  block: number;
  effects: StatusEffect[];
}

const WARD_COLOR = C.numBlk;
const EFFECT_SIZE = 32;
const EFFECT_STEP = 40;
const hpTop = () => STATUS.y + 16;
const effectTop = () => hpTop() + STATUS.trackH + 8;

function drawStatus(o: StatusOpts) {
  const { w, y, trackH } = STATUS;
  const x = o.cx - w / 2;
  const top = hpTop();
  const shielded = o.block > 0;
  g.save();

  if (o.name) {
    g.save();
    g.shadowColor = C.void;
    g.shadowBlur = 4;
    text(o.name, o.cx, y, { size: BATTLE_UI.label, weight: 500, maxW: w, align: 'center' });
    g.restore();
    if (o.tag && hover(x, y - 13, w, 26)) {
      battleTooltip = { cx: o.cx, y: y - 16, title: o.name, detail: o.tag, above: true };
    }
  }

  bar(x, top, w, trackH, o.hp / o.maxHp, o.hpColor, { label: `${Math.max(0, o.hp)} / ${o.maxHp}` });

  if (shielded) {
    roundRect(x - 2, top - 2, w + 4, trackH + 4, 3);
    g.lineWidth = 2;
    g.strokeStyle = WARD_COLOR;
    g.stroke();
  }

  const effects = shielded ? [{
    icon: 'shield' as const, layers: o.block, title: '护盾',
    detail: `当前有 ${o.block} 点格挡，可抵挡接下来的伤害。`, color: WARD_COLOR,
  }, ...o.effects] : o.effects;
  effects.forEach((effect, i) => drawStatusEffect(effect, x + i * EFFECT_STEP, effectTop()));
  g.restore();
}

function drawStatusEffect(effect: StatusEffect, x: number, y: number) {
  const hv = hover(x, y, EFFECT_SIZE, EFFECT_SIZE);
  panel(x, y, EFFECT_SIZE, EFFECT_SIZE, {
    fill: hv ? BATTLE_UI.hover : BATTLE_UI.surface, stroke: hv ? BATTLE_UI.edge : 'none',
  });
  icon(effect.icon, x + 13, y + 13, BATTLE_UI.icon, effect.color);
  const count = String(effect.layers);
  const w = Math.max(17, count.length * 8 + 5);
  panel(x + EFFECT_SIZE - w + 2, y + EFFECT_SIZE - 14, w, 16, { fill: PRESS.groove, stroke: 'none' });
  battleFigure(count, x + EFFECT_SIZE - w / 2 + 2, y + EFFECT_SIZE - 6, {
    size: 14, align: 'center', color: effect.color,
  });
  if (hv) battleTooltip = { cx: x + EFFECT_SIZE / 2, y: y + EFFECT_SIZE + 8, ...effect };
}

const MECH_BADGES: Record<Mech, Pick<StatusEffect, 'icon' | 'title' | 'color'>> = {
  reviewer: { icon: 'check', title: '复习审查', color: C.gold },
  pierce: { icon: 'attack', title: '穿透', color: C.red },
  oblivion: { icon: 'junk', title: '遗忘', color: C.purple },
  leech: { icon: 'heart', title: '吸血', color: C.red },
  lethe: { icon: 'buff', title: '吞噬失误', color: C.purple },
  thorns: { icon: 'attack', title: '反伤', color: C.orange },
  bulwark: { icon: 'shield', title: '失误加固', color: C.blue },
  fog: { icon: 'cards', title: '迷雾', color: C.purple },
  haste: { icon: 'turn', title: '加速', color: C.orange },
};

function foeEffects(e: Foe): StatusEffect[] {
  const effects: StatusEffect[] = [];
  const detail = mechNote(e);
  const layers = mechAmt(e);
  if (e.mech && detail && layers > 0) effects.push({ ...MECH_BADGES[e.mech], layers, detail });
  const gain = e.dmg - e.baseDmg;
  if (gain > 0) effects.push({
    icon: 'buff', layers: gain, title: '强化', detail: `攻击伤害增加 ${gain} 点。`, color: C.orange,
  });
  return effects;
}

function heroEffects(): StatusEffect[] {
  const effects: StatusEffect[] = [];
  const b = G.nextBoost;
  if (b) effects.push({
    icon: 'buff', layers: 1, title: '蓄势',
    detail: `${boostText(b)}。攻击与格挡各自兑现，可叠加；倍率最多 ×${BOOST_CAP.mul}，追加打击最多 ${BOOST_CAP.hits} 次。`, color: C.gold,
  });
  if (G.edge) effects.push({
    icon: 'attack', layers: G.edge, title: '锋芒',
    detail: `本回合之后每次打击 +${G.edge} 伤害，换回合清空。`, color: C.orange,
  });
  if (G.drawCut > 0) effects.push({
    icon: 'cards', layers: G.drawCut, title: '少抽牌',
    detail: `受迷雾影响，每回合少抽 ${G.drawCut} 张牌。`, color: C.purple,
  });
  return effects;
}

/* ── 敌人 ─────────────────────────────────────────────────── */

function drawIntent(e: Foe, size: number) {
  const intent = intentText(e);
  const color = { attack: C.red, shield: C.blue, junk: C.orange, buff: C.purple }[intent.icon];
  const h = 36;
  const y = Math.max(92, scaledCreaturePoint({ x: ENEMY.x, y: ENEMY.y - size * 0.51 }, ENEMY_GROUND).y - h - 6);
  g.save();
  g.font = font(20, 600, FONT_NUM);
  const w = Math.ceil(g.measureText(intent.text).width) + 50;
  const x = ENEMY.x - w / 2;
  const bottom = y + h;
  const r = BATTLE_UI.radius;
  const edge = BATTLE_UI.edge;
  g.fillStyle = BATTLE_UI.surface;
  g.strokeStyle = edge;
  g.lineWidth = 1;
  // 先画订签的尖角，再用标签盖住接缝。
  g.beginPath();
  g.moveTo(ENEMY.x + 6, bottom - 3);
  g.lineTo(ENEMY.x, bottom + 6);
  g.lineTo(ENEMY.x - 6, bottom - 3);
  g.closePath();
  g.fill();
  g.stroke();
  panel(x, y, w, h, { radius: r, fill: BATTLE_UI.surface, stroke: edge });
  icon(intent.icon, x + 18, y + h / 2, BATTLE_UI.icon, color);
  battleFigure(intent.text, x + 34, y + h / 2, { size: 20 });
  g.restore();
  if (hover(x, y, w, h)) {
    const title = { attack: '攻击', shield: '格挡', junk: '干扰', buff: '强化' }[intent.icon];
    battleTooltip = { cx: ENEMY.x, y: y - 8, title, detail: intent.detail, color, above: true };
  }
}

function drawEnemy(e: Foe, t: number, defeat: number) {
  const pose = foePose(e);
  const ward = { x: ENEMY_GROUND.x - pose.lunge * 58, y: ENEMY_GROUND.y,
    rx: pose.size * 0.37, ry: 24, t: battleT, power: FX.wardPower('enemy') };
  g.save();
  g.globalAlpha *= 1 - defeat;
  g.save();
  scaleAtFoot(ENEMY_GROUND);
  groundGlow({
    x: ENEMY_GROUND.x - pose.lunge * 58, y: ENEMY_GROUND.y, rx: pose.size * 0.39, ry: 27,
    color: C.hpFoe, t, power: 0.22, phase: 2.1, motes: 0,
    boost: pose.flash * 0.3,
  });
  shieldDome(ward);
  if (defeat > 0) {
    const sink = defeat * defeat;
    g.save();
    g.translate(pose.x + 18 * sink, pose.y + 44 * sink);
    g.rotate(0.16 * sink);
    g.scale(1, 1 - 0.12 * sink);
    g.translate(-pose.x, -pose.y);
    drawCreatureEnemy(pose);
    g.restore();
  } else drawCreatureEnemy(pose);
  g.restore();

  drawIntent(e, pose.size);
  drawStatus({
    cx: ENEMY.x,
    name: e.name,
    hp: e.hp, maxHp: e.maxHp,
    hpColor: e.type === 'boss' ? C.hpBoss : C.hpFoe,
    tag: e.type !== 'fight' ? e.tag : undefined,
    block: e.block,
    effects: foeEffects(e),
  });
  g.restore();
}

/* ── 玩家 ─────────────────────────────────────────────────── */

function drawHero(t: number) {
  const pose = heroPose();
  const ward = { x: pose.x + pose.lunge * 60, y: pose.y + 160,
    rx: 144, ry: 24, t: battleT, power: FX.wardPower('hero') };
  g.save();
  scaleAtFoot(HERO_GROUND);
  groundGlow({
    x: pose.x + pose.lunge * 60, y: pose.y + 160, rx: 144, ry: 26,
    color: pose.flash > 0 ? C.red : C.gold, t, power: 0.22, phase: 0.6, motes: 0, boost: pose.flash * 0.3,
  });
  shieldDome(ward);
  drawCreatureHero({ ...pose, dim: FX.lampDim() });
  g.restore();

  const hpPct = G.hp / G.maxHp;
  drawStatus({
    cx: HERO.x,
    hp: G.hp, maxHp: G.maxHp,
    hpColor: hpPct > 0.5 ? C.hpCalm : hpPct > 0.25 ? C.hpWarn : C.hpDanger,
    block: G.block,
    effects: heroEffects(),
  });
}

/* ── 战场四角的操作与资源 ────────────────────────────────── */

const battleControlsReady = () => G.panel.k === 'none' && !G.busy && !G.combo && !G.pending;
type BattleRect = { x: number; y: number; w: number; h: number };

function drawPileControl({ x, y, w, h }: BattleRect, title: string, key: string, detail: string,
  style: Parameters<typeof battlePile>[5], ready: boolean, action: () => void) {
  const lit = ready && hover(x, y, w, h);
  g.save();
  if (!ready) g.globalAlpha *= 0.60;
  battlePile(x, y, w, h, title, { ...style, hover: lit });
  g.restore();
  if (lit) {
    const above = y > VH / 2;
    battleTooltip = { cx: x + w / 2, y: above ? y - 8 : y + h + 10, title, detail, above };
  }
  if (ready) onClick(x, y, w, h, action, key);
}

function drawStamina() {
  const { x, y, r } = STAMINA;
  const w = DRAW_PILE.w;
  const left = x - w / 2;
  g.save();
  const lit = G.panel.k === 'none' && hover(left, y - r, w, 2 * r);
  panel(left, y - r, w, 2 * r, {
    fill: lit ? BATTLE_UI.hover : BATTLE_UI.surface, stroke: lit ? BATTLE_UI.edge : 'none',
  });
  const low = G.stamina <= 1;
  const ink = low ? C.red : C.ink;
  const step = (w - 20) / BAL.staminaPerTurn;
  for (let i = 0; i < BAL.staminaPerTurn; i++) {
    g.fillStyle = i < G.stamina ? withAlpha(ink, 0.72) : C.line;
    g.fillRect(left + 12 + i * step, y + 12, step - 4, 3);
  }
  text('体力', left + 12, y - 5, { size: BATTLE_UI.label, color: C.ink2 });
  battleFigure(`${G.stamina}/${BAL.staminaPerTurn}`, left + w - 12, y - 5, { align: 'right', size: 18, color: ink });
  g.restore();
  if (lit) {
    battleTooltip = { cx: x, y: y - r - 8, title: '体力', above: true,
      detail: '答错扣 1 点。耗尽后，连招中未回答的牌失效，不能再出牌。' };
  }
}

function drawBattleDock() {
  drawStamina();
  const ready = battleControlsReady();
  // 等卡牌飞抵时再更新计数，返还给手牌的卡不计入弃牌堆。
  const incoming = discardFx.filter((f) => f.counted).length;
  drawPileControl(DRAW_PILE, '抽牌堆', 'draw-pile', '点击查看还没抽到的牌。', { marker: 'cards', count: G.draw.length }, ready,
    () => { G.panel = { k: 'pile', kind: 'draw' }; });
  drawPileControl(DISCARD_PILE, '弃牌堆', 'discard-pile', '点击查看弃置的牌。抽牌堆见底时会重新洗入。', {
    marker: 'discard', count: Math.max(0, G.discard.length + G.spentCards.length - incoming),
    landing: discardPulse,
  }, ready, () => { G.panel = { k: 'pile', kind: 'discard' }; });

  const queued = G.selected.length > 0;
  const direct = queued && G.practice?.study && studyCanPlayDirectly();
  const command = ({ x, y, w, h }: BattleRect, label: string, key: string, primary: boolean, action: () => void) => {
    const lit = ready && hover(x, y, w, h);
    battleCommand(x, y, w, h, label, primary, ready, lit);
    if (lit) {
      const detail = primary && queued ? (direct ? '当前没有待答题，按选牌顺序直接结算。' : '答完后统一判定，只有答对的牌按顺序生效。也可以按 Enter。')
        : queued ? '放弃当前已选的牌，让敌人行动。' : '弃掉剩余手牌，让敌人行动。也可以按 Enter。';
      battleTooltip = { cx: x + w / 2, y: y - 8, title: label, detail, above: true };
    }
    if (ready) onClick(x, y, w, h, action, key);
  };
  if (queued) command(SUBMIT, direct ? '确认出牌' : '答题出牌', 'submit-combo', true, commitSelectedCards);
  command(END_TURN, '结束回合', 'endturn', !queued, endTurn);
}

/* ── 手牌 ─────────────────────────────────────────────────── */

interface Slot { x: number; y: number; rot: number; i: number }
interface CardPose { x: number; y: number; scale: number; rot: number }
interface QueueMove {
  from: CardPose;
  /** null 表示撤回，终点跟随原手牌槽。 */
  to: CardPose | null;
  age: number;
}

/**
 * 抽牌在逻辑层是瞬间的；这里补牌从牌堆出来的 0.3 秒，每张牌排队起飞。
 * 飞行记录按 `G.hand` 下标存，不按 id：同名四张斩击共用一条记录，打掉一张就看不出来。
 */
interface DrawFx {
  age: number;
  cue?: boolean;
  px: number;
  py: number;
  /** 常规绘制姿态：下一段队列飞行和翻题从这里接续。 */
  shown: CardPose;
  /** 出招时的叠层姿态，不改变这张牌在队列里的落点。 */
  focused?: CardPose;
  queueMove?: QueueMove;
  /** 上一帧画出来的卡面数值：离手动画要沿用它，别在加成已兑现后重算成旧数字。 */
  out?: EffOut;
}

/** 飞行起点与终点跟随操作栏上的牌堆按钮。 */
const pileCenter = ({ x, y, w, h }: BattleRect) => ({ x: x + w / 2, y: y + h / 2 });
const DRAW_FROM = pileCenter(DRAW_PILE);
export const DISCARD_TO = pileCenter(DISCARD_PILE);
const DRAW_START: CardPose = { ...DRAW_FROM, rot: -0.26, scale: 0.30 };
const DRAW_DUR = 0.30;
const DISCARD_DUR = COMBO_SWEEP_MS / 1000;
const smooth = (p: number) => p * p * (3 - 2 * p);
const lerp = (from: number, to: number, p: number) => from + (to - from) * p;

function cardArc(from: Point, to: Point, p: number, lift: number) {
  return { x: lerp(from.x, to.x, p), y: lerp(from.y, to.y, p) - lift * 4 * p * (1 - p) };
}

/** 从牌背滑出，在弧线中段翻成正面，进入扇面前已经摊平。 */
const drawFace = (p: number) => -Math.cos(Math.PI * clamp01((p - 0.14) / 0.51));

/** 出牌在逻辑层是瞬时的；不补这段飞行，牌就是凭空消失。 */
interface DiscardFx extends CardPose {
  card: CardDef;
  cue?: boolean;
  /** 离手瞬间的卡面数值快照。 */
  out: EffOut;
  applied?: boolean;
  up: boolean;
  result?: 'right' | 'wrong';
  stampExposure?: number;
  /** 整组收尾时才统一记账，提前飞走的错牌还不计入弃牌堆。 */
  counted: boolean;
  /** 负数 = 还在排队 */
  age: number;
}

/** 与上一份手牌快照平行；只有牌序/回合变化时才重排飞行记录。 */
let handFx: DrawFx[] = [];
const discardFx: DiscardFx[] = [];
let prevHand: string[] = [];
/** 上一帧的回合号：跨回合时整手牌换人，同 id 的副本也不能当「同一张」认。 */
let prevTurn = G.turn;
/** 同步出牌产生的手牌变化已在结算时选过音效，飞行只负责画面。 */
let cardHandChange = false;
export function markCardHandChange() { cardHandChange = true; }
let sweptCombo: Combo | null = null;
let filteredCombo: Combo | null = null;
let queueCue: { line: Combo; phase: 'stamp' | 'effect'; at: number; age: number } | undefined;
interface CardBounds {
  x: number; y: number; w: number; h: number; rotation: number;
}
export interface QuizFlipCard extends CardBounds {
  drawFront(): void;
}
let questionOrigin: (QuizFlipCard & { panel: NonNullable<ReturnType<typeof panelOf<'question'>>> }) | null = null;

export function questionCard() {
  return questionOrigin?.panel === G.panel && !reduceMotion() ? questionOrigin : null;
}

export function animateQuestion(age: number) {
  prepareQuestionCard();
  return questionCard() ? questionEntry(age) : null;
}
let discardPulse = 0;

function layoutHand(size: number, queued: ReadonlyMap<number, number>, hidden: ReadonlySet<number>): Slot[] {
  const n = size - queued.size - hidden.size;
  // 已排队的槽位仍保留原索引，但不占据底部位置。
  const spread = n <= 1 ? 0 : Math.min(HAND.spread, HAND.span / (n - 1));
  const totalW = (n - 1) * spread;
  let rank = 0;
  const slots: Slot[] = [];
  for (let i = 0; i < size; i++) {
    if (hidden.has(i)) continue;
    if (queued.has(i)) {
      slots.push({ x: HAND.cx, y: HAND.cy, rot: 0, i });
      continue;
    }
    const x = HAND.cx - totalW / 2 + rank++ * spread;
    const off = (x - HAND.cx) / (HAND.span / 2);
    slots.push({ x, y: HAND.cy + off * off * 62, rot: off * 0.24, i });
  }
  return slots;
}

const queueOrders = (queue: readonly number[]) => new Map(queue.map((slot, i) => [slot, i]));
const sameHand = (hand: readonly string[]) => hand.length === prevHand.length
  && hand.every((id, i) => id === prevHand[i]);

/**
 * 对齐上一帧与这一帧的同一张牌，返回 `keep[j] = 上一帧下标`（-1 = 新抽到）。
 * 确定离手的槽位先剔除，否则重复牌会被错当成仍在手里的副本。
 */
function alignHand(prev: string[], hand: string[], removed?: ReadonlySet<number>): number[] {
  const src: number[] = [];
  for (let i = 0; i < prev.length; i++) if (!removed?.has(i)) src.push(i);
  const n = src.length;
  const m = hand.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = prev[src[i]] === hand[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const keep: number[] = new Array(m).fill(-1);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (prev[src[i]] === hand[j]) { keep[j] = src[i]; i += 1; j += 1; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i += 1;
    else j += 1;
  }
  return keep;
}

/**
 * 手牌点击只在这里注册：热区用上一帧的槽位，闭包里的 slot 可能已经指向别的牌。
 * 拆出来之后 `drawHand` 只负责布局、飞行和绘制。
 */
function bindHandCard(pose: CardPose, id: string, slot: number, fx: DrawFx, queued: boolean) {
  const junk = cardKind(defOf(id)) === 'junk';
  const { x, y, w, h, contains } = cardHitArea(pose);
  if (w <= 0 || h <= 0) return;
  onClick(x, y, w, h, () => {
    if (G.hand[slot] !== id || handFx[slot] !== fx || G.selected.includes(slot) !== queued) return;
    if (junk) {
      FX.shake(4);
      return;
    }
    if (toggleCard(slot)) playBattleSound(queued ? 'returnCard' : 'select');
  }, junk ? 'junk' : 'card', slot, 'pointer', contains);
}

function boundsOf({ x, y, scale, rot }: CardPose): CardBounds {
  return { x, y, w: HAND.w * scale, h: HAND.h * scale, rotation: rot };
}

/** 点击与倾斜卡面同形；超出逻辑画幅的牌边不注册热区。 */
function cardHitArea(pose: CardPose) {
  const { x: cx, y: cy, w, h, rotation } = boundsOf(pose);
  const c = Math.cos(rotation), s = Math.sin(rotation);
  const rx = (w * Math.abs(c) + h * Math.abs(s)) / 2;
  const ry = (w * Math.abs(s) + h * Math.abs(c)) / 2;
  const x = Math.max(0, cx - rx), y = Math.max(0, cy - ry);
  return { x, y, w: Math.min(VW, cx + rx) - x, h: Math.min(VH, cy + ry) - y,
    contains: (px: number, py: number) => {
      const dx = px - cx, dy = py - cy;
      return Math.abs(dx * c + dy * s) <= w / 2 && Math.abs(-dx * s + dy * c) <= h / 2;
    },
  };
}

function hoverCard(pose: CardPose) {
  const { x, y, w, h, contains } = cardHitArea(pose);
  return hover(x, y, w, h) && contains(pointer.x, pointer.y);
}

function prepareQuestionCard() {
  const quiz = panelOf('question');
  const line = G.combo;
  if (!quiz || !line || line.at !== 0 || reduceMotion() || questionOrigin?.panel === quiz) return;
  const id = G.hand[quiz.idx];
  const fx = handFx[quiz.idx];
  if (!id || !fx || prevHand[quiz.idx] !== id) return;
  const bounds = boundsOf(fx.shown);
  const scale = fx.shown.scale;
  questionOrigin = { panel: quiz, ...bounds,
    drawFront: () => drawHandFace(scale, defOf(id), planStrike(id), isUpgraded(id)),
  };
}

export function commitSelectedCards() {
  if (!submitCombo()) return false;
  prepareQuestionCard();
  if (questionCard()) setInputLock(true);
  return true;
}

const queueGap = (count: number) => Math.min(QUEUE.spread, QUEUE.span / Math.max(1, count - 1));

function queuePose(order: number, count: number, gap: number): CardPose {
  return {
    x: QUEUE.x + (order - (count - 1) / 2) * gap,
    y: QUEUE.y,
    rot: 0, scale: QUEUE.scale,
  };
}

function moveViaQueue(fx: DrawFx, to: CardPose | null, hand: CardPose, dt: number): CardPose {
  const prev = fx.queueMove;
  if (!to && !prev) return hand;
  if (!prev || to?.x !== prev.to?.x || to?.y !== prev.to?.y) {
    fx.queueMove = { from: fx.shown, to, age: 0 };
  }
  const move = fx.queueMove!;
  move.age += dt;
  const p = reduceMotion() ? 1 : clamp01(move.age / QUEUE_TRAVEL);
  const end = to ?? hand;
  if (p === 1) {
    if (!to) fx.queueMove = undefined;
    return end;
  }
  const e = p * p * (3 - 2 * p);
  const from = move.from;
  const arc = Math.min(34, Math.abs(end.y - from.y) * 0.12);
  return {
    x: from.x + (end.x - from.x) * e,
    y: from.y + (end.y - from.y) * e - arc * 4 * e * (1 - e),
    scale: from.scale + (end.scale - from.scale) * e,
    rot: from.rot + (end.rot - from.rot) * e,
  };
}

function drawQueueSlot() {
  const w = 136, h = 44;
  const x = QUEUE.x - w / 2, y = QUEUE.y - h / 2;
  const lit = hover(x, y, w, h);
  panel(x, y, w, h, { fill: withAlpha(PRESS.groove, lit ? 0.76 : 0.42), stroke: lit ? BATTLE_UI.edge : 'none' });
  icon('cards', x + 36, QUEUE.y, BATTLE_UI.icon, C.dim);
  text('出牌区', x + 52, QUEUE.y, { size: BATTLE_UI.label, color: C.dim });
  if (lit) {
    battleTooltip = { cx: QUEUE.x, y: y + h + 8, title: '出牌顺序',
      detail: '按结算顺序点选手牌。' };
  }
}

function flyDiscard(fx: DrawFx, id: string, cue: boolean, age: number, counted: boolean,
  played?: Combo['cards'][number], stampExposure?: number) {
  if (reduceMotion()) {
    if (cue) playBattleSound('discard');
    return;
  }
  const result = played?.result;
  discardFx.push({
    card: defOf(id), out: played?.applied ?? fx.out ?? planStrike(id, { noBoost: true }), up: isUpgraded(id),
    applied: !!played?.applied,
    ...(fx.focused ?? fx.shown),
    result: result === 'right' || result === 'wrong' ? result : undefined,
    stampExposure, counted, cue, age,
  });
}

function flyComboDiscards(line: Combo, filtering: boolean) {
  const visible = line.cards.map((_, i) => i).filter((i) => filtering || keepsComboCard(line.cards[i]));
  const leavingCount = filtering ? line.cards.filter((card) => !keepsComboCard(card)).length : visible.length;
  const gap = comboSweepGap(leavingCount) / 1000;
  let lane = 0;
  visible.forEach((order, rank) => {
    const card = line.cards[order];
    if (filtering && keepsComboCard(card)) return;
    const fx = handFx[line.slots[order]];
    if (!fx) return;
    const exposure = rank < visible.length - 1 ? queueGap(visible.length) : undefined;
    flyDiscard(fx, card.id, lane === 0, -lane * gap, !filtering, card, exposure);
    lane += 1;
  });
}

function syncHandFx(hand: string[], turn: number, line: Combo | null) {
  /**
   * 回合边界：上一回合的整手牌都要飞进弃牌堆，新手牌全部从抽牌堆飞进来。
   * 不能走 alignHand —— 它按 id 找最长公共子序列，新抽到的同名副本会被认成
   * 「这张牌没动过」，玩家看到的就是「有的牌没回弃牌堆」。
   */
  const turnChanged = turn !== prevTurn;
  const withCard = cardHandChange && !turnChanged;
  cardHandChange = false;

  if (line?.phase === 'filter' && line !== filteredCombo) {
    filteredCombo = line;
    flyComboDiscards(line, true);
  } else if (!line) filteredCombo = null;
  const sweep = line?.phase === 'discard' && line !== sweptCombo ? line : null;
  sweptCombo = line?.phase === 'discard' ? line : null;
  if (!turnChanged && !sweep && sameHand(hand)) return;

  const removed = sweep ? new Set(sweep.slots) : undefined;
  const keep = turnChanged
    ? new Array<number>(hand.length).fill(-1)
    : alignHand(prevHand, hand, removed);
  const kept = new Set(keep.filter((i) => i >= 0));
  const nextFx: DrawFx[] = new Array(hand.length);
  keep.forEach((pi, j) => { if (pi >= 0) nextFx[j] = handFx[pi]; });

  // 连招按槽位收牌，已经飞走的错牌只记账、不重复播放。
  if (sweep) flyComboDiscards(sweep, false);
  else {
    let laneOut = 0;
    const clearingHand = turnChanged || hand.length === 0;
    const leaving = prevHand.map((_, i) => i).filter(i => !kept.has(i) && handFx[i]?.age > 0);
    const gap = comboSweepGap(leaving.length) / 1000;
    for (const pi of leaving) {
      flyDiscard(handFx[pi], prevHand[pi], !withCard && clearingHand && laneOut === 0, -laneOut * gap, true);
      laneOut += 1;
    }
  }

  let lane = 0;
  const drawGap = Math.min(0.044, 0.16 / Math.max(1, hand.length - kept.size - 1));
  for (let j = 0; j < hand.length; j++) {
    if (nextFx[j]) continue;
    nextFx[j] = {
      age: -lane * drawGap,
      cue: !withCard && lane === 0,
      px: DRAW_START.x, py: DRAW_START.y,
      shown: DRAW_START,
    };
    lane += 1;
  }
  handFx = nextFx;
  prevHand = hand.slice();
  prevTurn = turn;
}

interface HandCard { idx: number; id: string; fx: DrawFx; out: EffOut }
interface FanCard extends HandCard { last: CardPose; flying: boolean; face: number }
interface QueuedCard extends HandCard { order: number; comboOrder: number; moving: boolean; applied: boolean }

function advanceHandCards(dt: number, orders: ReadonlyMap<number, number>, hiddenSlots: ReadonlySet<number>,
  gap: number, replay: Combo | null) {
  const slots = layoutHand(G.hand.length, orders, hiddenSlots);
  const comboOrders = replay ? queueOrders(replay.slots) : null;
  const hidden = G.panel.k === 'question' && questionCard() ? G.panel.idx : -1;
  // 就算敌人这回合没出手，也先让弃牌碰到牌堆，再让抽牌飞出并发声。
  const holdDraw = FX.enemyBusy() || discardFx.some((f) => f.cue);
  const still = reduceMotion();
  const staged: QueuedCard[] = [];
  const fan: FanCard[] = [];
  const values = new Map<string, EffOut>();
  let rules: ReturnType<typeof rulesOf> | undefined;

  for (const s of slots) {
    const id = G.hand[s.i];
    if (!id) continue;
    const fx = handFx[s.i];
    if (!fx) continue;
    // 排队中的牌也要推进 age；先 continue 再推进，牌会永远停在队列里，一手牌不落位。
    const entering = fx.age < DRAW_DUR;
    if (!holdDraw && entering) fx.age = still ? DRAW_DUR : Math.min(DRAW_DUR, fx.age + dt);
    if (fx.age <= 0) continue; // 还在队列里，这张牌此刻不存在
    if (fx.cue && !holdDraw) {
      fx.cue = false;
      playBattleSound('draw');
    }
    // 手牌、待打队列都读当前战场；不预演排在前面的牌。已打出的牌保留结算快照。
    const order = orders.get(s.i) ?? -1;
    const comboOrder = comboOrders?.get(s.i) ?? -1;
    const applied = replay?.cards[comboOrder]?.applied;
    let out = applied ?? values.get(id);
    if (!out) {
      // 只复用同一帧的实时数值，结算快照不进缓存。
      out = planCardStrike(id, {}, G, rules ??= rulesOf()).out;
      values.set(id, out);
    }
    fx.out = out;

    const { pose, flying, face } = advanceDrawPose(fx, s, dt, entering, still);
    const offHand = !!fx.queueMove || order >= 0;
    const target = order >= 0 ? queuePose(order, orders.size, gap) : null;
    const last = fx.shown;
    fx.shown = moveViaQueue(fx, target, pose, dt);
    if (s.i === hidden) continue;
    if (offHand) staged.push({ idx: s.i, order, comboOrder, id, fx, moving: isQueueMoving(fx), out, applied: !!applied });
    else fan.push({ idx: s.i, id, fx, last, flying, out, face });
  }
  return { fan, staged };
}

function advanceDrawPose(fx: DrawFx, s: Slot, dt: number, entering: boolean, still: boolean) {
  const flying = fx.age < DRAW_DUR;
  let px: number;
  let py: number;
  let rot = s.rot;
  let scale = 1;
  let face = 1;

  if (entering) {
    const p = clamp01(fx.age / DRAW_DUR);
    const e = smooth(p);
    ({ x: px, y: py } = cardArc(DRAW_START, s, e, 52 + (s.i % 3) * 9));
    rot = lerp(DRAW_START.rot, s.rot, e) - 0.16 * 4 * e * (1 - e);
    scale = lerp(DRAW_START.scale, 1, smooth(clamp01(p / 0.9)));
    face = drawFace(p);
  } else {
    const k = still ? 1 : 1 - Math.exp(-dt * 18);
    px = fx.px + (s.x - fx.px) * k;
    py = fx.py + (s.y - fx.py) * k;
    // 收敛到实际落点，避免静止后窄牌边的热区仍在亚像素漂移。
    if (Math.abs(px - s.x) <= 1) px = s.x;
    if (Math.abs(py - s.y) <= 1) py = s.y;
  }
  // 存归位位置而不是含悬停抬升的位置，否则一直悬停会把基准点越推越高。
  fx.px = px;
  fx.py = py;
  return { pose: { x: px, y: py, scale, rot }, flying, face };
}

function drawFanCards(fan: FanCard[], canPick: boolean) {
  // 先按扇面覆盖顺序找露出的那张；移到抬起的牌上方仍可读整张牌。
  const topFirst = canPick ? fan.slice().reverse() : [];
  const lifted = topFirst.find(({ fx, flying }) => !flying && hoverCard(fx.shown))
    ?? topFirst.find(({ fx, last, flying }) => !flying && last.y < fx.shown.y - 30 && hoverCard(last));
  for (const s of fan) {
    if (s !== lifted) drawBattleCard(s.fx.shown, s.id, s.out, false, false, s.face);
    if (canPick && !s.flying) bindHandCard(s.fx.shown, s.id, s.idx, s.fx, false);
  }
  if (lifted) {
    const home = lifted.fx.shown;
    const pose = { ...home, y: Math.min(home.y - HAND.lift, VH - HAND.h / 2 - 20), rot: home.rot * 0.4 };
    lifted.fx.shown = pose;
    drawBattleCard(pose, lifted.id, lifted.out, true);
    bindHandCard(pose, lifted.id, lifted.idx, lifted.fx, false);
  }
}

function queueStamp(line: Combo | null, order: number) {
  if (!line || line.phase === 'answer' || line.phase === 'discard' || (line.phase === 'stamp' && order > line.at)) return;
  const result = line.cards[order]?.result;
  if (result === 'right' || result === 'wrong') return result;
}

function advanceQueueCue(line: Combo | null, dt: number) {
  const phase = line?.phase;
  if (!line || (phase !== 'stamp' && phase !== 'effect') || line.at < 0) {
    queueCue = undefined;
  } else if (queueCue?.line === line && queueCue.phase === phase && queueCue.at === line.at) {
    queueCue.age += dt;
  } else {
    queueCue = { line, phase, at: line.at, age: 0 };
    if (phase === 'stamp') {
      const result = queueStamp(line, line.at);
      if (result) playBattleSound(result === 'right' ? 'verdictRight' : 'verdictWrong');
    }
  }
}

function drawQueuedCards(staged: QueuedCard[], canPick: boolean, replay: Combo | null, count: number, gap: number) {
  // 自左向右覆盖；撤回的牌在叠牌下方飞，已落位的牌才接收点击。
  staged.sort((a, b) => a.order - b.order);
  const pointed = canPick ? [...staged].reverse().find(({ order, fx, moving }) => {
    if (order < 0 || moving) return false;
    return hoverCard(fx.shown);
  }) : undefined;
  const active = replay?.phase === 'effect' && replay.at >= 0
    ? staged.find((s) => s.comboOrder === replay.at && s.applied)
    : undefined;
  const age = queueCue?.age ?? 0;
  const still = reduceMotion();
  const draw = (s: QueuedCard, focused: boolean) => {
    const result = queueStamp(replay, s.comboOrder);
    const current = replay?.phase === 'stamp' && s.comboOrder === replay.at;
    const p = current && !still ? clamp01(age * 1000 / COMBO_STAMP_MS) : 1;
    const shake = result === 'wrong' && current ? Math.sin(p * Math.PI * 6) * (1 - p) * 8 : 0;
    const home = s.fx.shown;
    s.fx.focused = undefined;
    let pose = home;
    if (focused) {
      const enter = still ? 1 : easeOut(clamp01(age / QUEUE_FOCUS.time));
      pose = s.fx.focused = {
        ...home, y: home.y - QUEUE_FOCUS.lift * enter, scale: home.scale * (1 + QUEUE_FOCUS.grow * enter),
      };
      const { w, h } = boundsOf(pose);
      g.save();
      g.translate(pose.x, pose.y);
      g.rotate(pose.rot);
      roundRect(-w / 2 - 2, -h / 2 - 2, w + 4, h + 4, 4);
      g.strokeStyle = withAlpha(C.gold, 0.92);
      g.lineWidth = 1.5;
      g.stroke();
      g.restore();
    } else if (shake) {
      pose = { ...home, x: home.x + shake, rot: home.rot + shake * 0.005 };
    }
    const exposed = focused ? HAND.w * QUEUE.scale : s.order >= 0 && s.order < count - 1 ? gap : undefined;
    drawBattleCard(pose, s.id, s.out, focused || s === pointed || current, s.applied);
    if (result) {
      const { x, y, w, h } = boundsOf(pose);
      drawCardStamp(x, y, w, h, result, p, exposed ?? w);
    }
    if (canPick && s.order >= 0 && !s.moving) {
      bindHandCard(s.fx.shown, s.id, s.idx, s.fx, true);
    }
  };
  for (const s of staged) if (s !== active) draw(s, false);
  // 生效牌画在叠牌最上面，放大后整张牌面和实结数值都能看清。
  if (active) draw(active, true);
  if (pointed) {
    const card = defOf(pointed.id);
    const { x, y, h } = boundsOf(pointed.fx.shown);
    battleTooltip = {
      cx: x, y: y + h / 2 + 12, title: `${card.name}${isUpgraded(pointed.id) ? '+' : ''}`,
      detail: '点击撤回到手牌',
    };
  }

}

function drawHand(dt: number) {
  const line = G.combo;
  const replay = line && line.phase !== 'answer' && line.phase !== 'discard' ? line : null;
  advanceQueueCue(replay, dt);
  if (questionOrigin?.panel !== G.panel) questionOrigin = null;

  syncHandFx(G.hand, G.turn, line);
  const { slots: queue, hidden } = queueState(line);
  const gap = queueGap(queue.length);
  const { fan, staged } = advanceHandCards(dt, queueOrders(queue), hidden, gap, replay);
  const canPlan = G.panel.k === 'none' && !G.busy && !line && !G.pending && G.stamina > 0;
  const canPick = canPlan && !G.studyTurnBlocked;
  if (canPlan && G.studyTurnBlocked && G.hand.length) {
    text('本回合没有其他题，下回合继续', QUEUE.x, QUEUE.y, {
      align: 'center', size: BATTLE_UI.label, color: C.dim,
    });
  } else if (canPick && !queue.length && G.hand.some(canAsk)) drawQueueSlot();
  drawFanCards(fan, canPick);
  drawQueuedCards(staged, canPick, replay, queue.length, gap);
}

const isQueueMoving = (fx: DrawFx) => !reduceMotion() && !!fx.queueMove && fx.queueMove.age < QUEUE_TRAVEL;

function drawBattleCard(pose: CardPose, id: string, out: EffOut, highlighted: boolean, applied = false, face = 1) {
  g.save();
  g.translate(pose.x, pose.y);
  g.rotate(pose.rot);
  if (face !== 1) g.scale(Math.max(0.055, Math.abs(face)), 1);
  if (face < 0) {
    g.scale(pose.scale, pose.scale);
    panel(-HAND.w / 2, -HAND.h / 2, HAND.w, HAND.h, { fill: PRESS.card, stroke: C.goldDim });
    panel(-HAND.w / 2 + 10, -HAND.h / 2 + 10, HAND.w - 20, HAND.h - 20, {
      fill: PRESS.groove, stroke: withAlpha(C.gold, 0.26),
    });
    icon('cards', 0, 0, 45, C.goldDim);
  } else {
    drawHandFace(pose.scale, defOf(id), out, isUpgraded(id), highlighted, applied);
  }
  g.restore();
}

/** 队列、翻题和弃牌共用原手牌卡面，缩放时不重新排版或换皮。 */
function drawHandFace(scale: number, card: CardDef, out: EffOut, up: boolean, highlighted = false, applied?: boolean) {
  g.save();
  g.scale(scale, scale);
  drawCard(-HAND.w / 2, -HAND.h / 2, HAND.w, HAND.h, card, out, {
    up, highlighted, applied,
  });
  g.restore();
}

/** 前段快速砸落，落地稍微回弹；勾与叉都直接画路径，不依赖系统字形。 */
function drawCardStamp(x: number, y: number, w: number, h: number, result: 'right' | 'wrong', p: number, exposed: number) {
  drawStamp(x - w / 2 + exposed / 2, y + h * 0.23, result, p, Math.min(w * 0.38, exposed * 0.86));
}

function drawStamp(x: number, y: number, result: 'right' | 'wrong', p: number, size: number) {
  const col = result === 'right' ? C.green : C.red;
  const strike = Math.min(1, p / 0.47);
  const bounce = p > 0.47 ? Math.sin((p - 0.47) / 0.53 * Math.PI) * 0.14 : 0;
  g.save();
  g.translate(x, y - (1 - strike) * 24);
  g.rotate(result === 'right' ? -0.12 : 0.12);
  const s = size * (1 + (1 - strike * strike) * 0.78 - bounce);
  g.globalAlpha *= 0.45 + strike * 0.55;
  g.scale(s, s);
  g.beginPath();
  g.arc(0, 0, 0.45, 0, Math.PI * 2);
  g.fillStyle = PRESS.groove;
  g.fill();
  g.lineWidth = 0.045;
  g.strokeStyle = col;
  g.stroke();
  g.beginPath();
  if (result === 'right') {
    g.moveTo(-0.22, 0.01);
    g.lineTo(-0.07, 0.17);
    g.lineTo(0.24, -0.19);
  } else {
    g.moveTo(-0.18, -0.18);
    g.lineTo(0.18, 0.18);
    g.moveTo(0.18, -0.18);
    g.lineTo(-0.18, 0.18);
  }
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = 0.087;
  g.stroke();
  g.restore();
}

/** 计数、落堆音和堆边反馈在同一帧更新，不在牌还在路上时提前加计数。 */
function advanceDiscards(dt: number) {
  discardPulse = Math.max(0, discardPulse - dt * 5);

  for (let i = discardFx.length - 1; i >= 0; i--) {
    const f = discardFx[i];
    f.age += dt;
    if (f.age >= DISCARD_DUR) {
      discardFx.splice(i, 1);
      if (f.cue) playBattleSound('discard');
      discardPulse = 1;
    }
  }
}

function discardPose(f: DiscardFx) {
  const p = clamp01(f.age / DISCARD_DUR);
  const travel = p * p * (2.6 - 1.6 * p);
  // 手牌先轻抬再送走，高位的连招牌则沿较浅的弧线落下。
  const lift = lerp(44, 18, clamp01(Math.abs(f.y - DISCARD_TO.y) / 320));
  const tuck = smooth(clamp01((p - 0.24) / 0.76));
  return {
    ...cardArc(f, DISCARD_TO, travel, lift),
    rot: lerp(f.rot, 0.08, tuck) + 0.30 * 4 * travel * (1 - travel),
    scale: lerp(f.scale, 0.25, tuck),
    alpha: 1 - smooth(clamp01((p - 0.78) / 0.22)),
  };
}

function drawDiscardCard(f: DiscardFx) {
  const { x, y, rot, scale, alpha } = discardPose(f);
  const w = HAND.w * scale;
  const h = HAND.h * scale;
  g.save();
  g.globalAlpha *= alpha;
  g.translate(x, y);
  g.rotate(rot);
  const exposed = (f.stampExposure ?? HAND.w * f.scale) * scale / f.scale;
  drawHandFace(scale, f.card, f.out, f.up, false, f.applied);
  if (f.result) {
    drawCardStamp(0, 0, w, h, f.result, 1, exposed);
  }
  g.restore();
}

/** 调试/冒烟用：在飞的牌数量以及实际绘制姿态。 */
export function fxCount() {
  return {
    hand: handFx.length,
    discard: discardFx.length,
    discardCards: discardFx.map(discardPose),
    drawCards: handFx.flatMap((f, idx) => f.age > 0 && f.age < DRAW_DUR
      ? [{ ...f.shown, idx, back: drawFace(f.age / DRAW_DUR) < 0 }] : []),
  };
}

/**
 * 调试/冒烟用：所有牌飞完且离落点不到 1px。测试不能拿 sleep 当状态，
 * 慢机器会点到半空中的牌。
 */
export function handSettled() {
  const { slots: queue, hidden } = queueState();
  const slots = layoutHand(G.hand.length, queueOrders(queue), hidden);
  // 调试工具会原位换牌；旧牌的坐标即使已经对齐，也不能当作新牌的热区。
  if (G.turn !== prevTurn || G.hand.length !== handFx.length || !sameHand(G.hand)) return false;
  for (const s of slots) {
    const fx = handFx[s.i];
    if (!fx || fx.age < DRAW_DUR) return false;
    if (isQueueMoving(fx)) return false;
    if (Math.abs(fx.px - s.x) > 1 || Math.abs(fx.py - s.y) > 1) return false;
  }
  return true;
}

/** 开发浏览器回归用：记录实体牌的实际位置，而不是由热区反算（飞行中没有热区）。 */
export function battleLayout() {
  const { slots: queue, hidden } = queueState();
  const line = G.combo;
  return {
    creatureScale: CREATURE_SCALE, axis: QUEUE.x, heroX: HERO.x, enemyX: ENEMY.x,
    cards: handFx.map((fx, idx) => ({
      ...boundsOf(fx.focused ?? fx.shown), idx, order: queue.indexOf(idx), moving: isQueueMoving(fx), hits: fx.out?.hits,
      focused: !!fx.focused,
      stamp: queueStamp(line, line?.slots.indexOf(idx) ?? -1),
    })).filter((card) => !hidden.has(card.idx)),
    hud: {
      topbar: { ...TOPBAR },
      controls: { draw: DRAW_PILE, discard: DISCARD_PILE, deck: DECK, stamina: STAMINA, end: END_TURN, submit: SUBMIT },
      progress: battleProgress(),
      queue: { x: QUEUE.x, y: QUEUE.y },
      power: { x: RELIC_STRIP.x + RELIC_STRIP.size / 2, y: RELIC_STRIP.y + RELIC_STRIP.size / 2 },
      hpTop: hpTop(),
      hpY: hpTop() + STATUS.trackH / 2,
      status: { dx: -STATUS.w / 2 + EFFECT_SIZE / 2, y: effectTop() + EFFECT_SIZE / 2, step: EFFECT_STEP },
      tooltip: battleTooltip,
    },
  };
}

function resetHandFx() {
  prevHand = [];
  handFx = [];
  prevTurn = G.turn;
  // 换场时清掉被点走的那格；下标和 id 都是旧的。
  cardHandChange = false;
  sweptCombo = filteredCombo = null;
  queueCue = undefined;
  questionOrigin = null;
  discardFx.length = 0;
  discardPulse = 0;
}

export function resetBattleView() {
  lastEnemy = null;
  resetHandFx();
  FX.clearFx();
}
