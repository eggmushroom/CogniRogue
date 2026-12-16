import { g, onViewportResize, toCanvasPixel, VH, viewport, VW } from '../gfx/canvas';
import { ARCHIVE, C, HP_BAR, font, FONT_NUM, FONT_TITLE, withAlpha } from '../gfx/theme';
import { cutOutline, paperFace, paperSurface } from '../gfx/foreground';
import { hudMark } from '../gfx/art/run-hud';
import { drawCard, drawHoverDetail, text, type HoverDetail } from '../gfx/ui';
import { BATTLE_UI, statusBadge, type StatusIcon } from '../gfx/battle-ui';
import { battlePile, DOCK, staminaDial, turnKey } from '../gfx/battle-dock';
import { playBattleSound } from '../gfx/battle-audio';
import { drawArtIcon } from '../gfx/art/icons';
import { onClick, hover, pointer, setInputLock } from '../input';
import { groundGlow } from '../gfx/aura';
import { BATTLE_FLOOR_Y } from '../gfx/stage-backdrop';
import { clamp01, easeOut } from '../gfx/geom';
import { advanceHover, battleArrival, CARD_TRANSFER_MS, questionEntry, reduceMotion } from '../gfx/motion';
import * as FX from '../gfx/fx';
import { drawEnemy as drawCreatureEnemy, drawHero as drawCreatureHero, enemyBody, enemyWardImpact, enemyWeapon, heroChest, heroWardImpact, heroWrist } from '../gfx/creatures';
import { ENEMY_MOVEMENT } from '../gfx/foes/motion';
import { BAL, mechAmt, mechNote } from '../core/model';
import type { EffOut } from '../core/model';
import { G, panelOf } from '../core/infra';
import { planCardStrike, planStrike } from '../core/combat/strike';
import { rulesOf } from '../core/cards/powers';
import { cardKind, defOf, isUpgraded } from '../core/cards';
import { studyCanPlayDirectly } from '../core/library';
import {
  canSubmitCombo, CARD_DRAW_MS, cardDrawGap, advanceAnswer, judgeAnswer, COMBO_STAMP_MS, COMBO_SWEEP_MS, comboSweepGap,
  endTurn, intentText, keepsComboCard, submitCombo, toggleCard,
} from '../core/combat';
import type { CardDef, Combo, Foe, Mech } from '../core/model';
import { resetAnswerTrails, sendAnswerToHud, RUN_EDGE_INSET, runDeck, runTopbar, runRelic, runHudProgress, runRelicDetail } from './run-hud';
import { retryStudyRefill, studyRefillNotice } from './study-refill';

const BATTLE_AXIS = VW / 2;
const ENEMY_SIZE = { fight: 300, elite: 385, boss: 480 };
// 立绘静止时底边相对原点的偏移，使用与 enemyRig 相同的 136 单位画幅。
const ENEMY_SOLE: Record<Foe['art'], number> = {
  shard: 57, examiner: 55, grub: 50, drift: 59, indexkite: 60,
  puncher: 45, inquisitor: 59, rereader: 59, bellwarden: 49, cataloguer: 64,
  bookmoth: 37, damp: 54, grubqueen: 56, stitchworm: 57, shelfspider: 52,
  moldcap: 50, wormking: 55, copyist: 54, shelfmantis: 52, devourer: 41,
  ghostprint: 63, typeblock: 49, compositor: 56, carbon: 67, inkroller: 56,
  typeswarm: 48, duplex: 57, stereotype: 59, rotary: 45, imprinter: 54,
  gluebeast: 52, stitchdoll: 62, leathercover: 58, gluepot: 49, waxcrab: 51,
  needlejack: 51, binder: 57, press: 58, seamcutter: 46, bound: 61,
  whisperer: 68, blankleaf: 60, ashencopy: 51, fgotten: 64, lockbox: 44,
  redactor: 55, silencer: 64, lethe: 57, sandkeeper: 62, oblivion: 64,
};
const HAND = { cx: BATTLE_AXIS, w: 178, h: 210, spread: 146, depth: 30, maxTilt: 0.17, zoom: 1.30 };
const QUEUE = { x: BATTLE_AXIS, scale: 0.56, spread: 76, span: 500, zoom: 1.5 };
const DOCK_GAP = 12;
const QUEUE_TRAVEL = { enter: CARD_TRANSFER_MS / 1000, back: 0.24, land: 0.8 };
const QUEUE_FOCUS = { grow: 0.34, lift: 16, time: 0.17 };
const CREATURE_SCALE = 0.55;
/** 双方血量读数同高对齐，不占用完整面板。 */
const STATUS = { w: 196, trackH: 20 };
const EFFECT_SIZE = 30;
const EFFECT_OFFSET = STATUS.trackH + 8;
function layoutBattle({ x, y, w, h }: typeof viewport) {
  const right = x + w, bottom = y + h;
  const side = Math.min(540, w / 4);
  // 手牌仅收起底部类型栏，读牌时给牌底和状态计数各留 10px。
  const focusY = bottom - 10 - HAND.h * HAND.zoom / 2;
  const statusLimit = focusY - HAND.h * HAND.zoom / 2 - 10 - (EFFECT_OFFSET + EFFECT_SIZE + 2);
  // 与背景的居中 cover 裁切保持一致，站在墙脚前方的地砖上。
  const cover = Math.max(w / VW, h / VH);
  const floor = y + h / 2 + (BATTLE_FLOOR_Y - VH / 2) * cover;
  const ground = Math.min(floor + 84 * cover, statusLimit - 22);
  // HERO_STANCE 的两脚分别在 54 和 61，取两者中点作为站位。
  const line = ground - 410 * (54 + 61) / (2 * 136);
  const enemy = { x: BATTLE_AXIS + side, y: line };
  const hero = { x: BATTLE_AXIS - side, y: line + 27 };
  const draw = { x: x + RUN_EDGE_INSET, y: bottom - RUN_EDGE_INSET - DOCK.pile.h, ...DOCK.pile };
  const discard = { ...draw, x: right - RUN_EDGE_INSET - draw.w };
  const staminaRadius = DOCK.radius;
  const endTurn = { x: right - RUN_EDGE_INSET - DOCK.command.w, y: draw.y - DOCK_GAP - DOCK.command.h, ...DOCK.command };
  return {
    enemy, hero,
    enemyGround: { x: enemy.x, y: ground }, heroGround: { x: hero.x, y: ground },
    statusTop: ground + 22,
    queueY: 208 + y * 0.7,
    handY: bottom - 82, focusY, handSpan: Math.min(1120, 872 + (w - VW) * 0.7),
    draw, discard,
    stamina: { x: draw.x + draw.w / 2, y: draw.y - DOCK_GAP - staminaRadius, r: staminaRadius },
    endTurn,
    drawStart: { x: draw.x + draw.w / 2, y: draw.y + draw.h / 2, rot: -0.26, scale: 0.30 },
    discardTarget: { x: discard.x + discard.w / 2, y: discard.y + discard.h / 2 },
  };
}

let arena = layoutBattle(viewport);
onViewportResize(view => { arena = layoutBattle(view); });
export const discardTarget = () => arena.discardTarget;
export const enemyGround = () => arena.enemyGround;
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

const heroPose = () => {
  const motion = FX.heroMotion();
  return { x: arena.hero.x, y: arena.enemy.y, size: 410, ...motion, t: battleT, flash: FX.heroFlash(), guard: FX.heroGuard(motion.lunge), ward: FX.wardMotion('hero'),
    idleStrength: reduceMotion() ? 0 : 1 - Math.max(motion.charge, motion.sweep, motion.recoil, motion.gain) };
};

const foePose = (e: Foe, lunge = FX.enemyLunge(), strikeIndex = FX.enemyStrikeIndex()) => {
  const size = ENEMY_SIZE[e.type];
  const y = arena.enemyGround.y - size * ENEMY_SOLE[e.art] / 136;
  const ward = FX.wardMotion('enemy');
  return {
    x: arena.enemy.x, y, t: battleT, size,
    art: e.art, type: e.type, lunge, strikeIndex, recoil: FX.enemyRecoil(),
    flash: FX.enemyFlash(), guard: FX.enemyGuard(), wardFlash: ward.flash, wardForm: ward.forming, still: reduceMotion(), action: FX.enemyPose(),
  };
};

// FX uses these anchors rather than tracking another copy of the rig's transforms.
export const heroHand = () => {
  const pose = heroPose();
  const source = pose.wardSource ? heroWardImpact(pose) : heroWrist(pose);
  return scaledCreaturePoint(source, arena.heroGround);
};
export const heroHitTarget = () => scaledCreaturePoint(heroChest(heroPose()), arena.heroGround);
export function heroWardTarget(guard?: number) {
  const pose = heroPose();
  const edge = heroWardImpact(guard === undefined ? pose : { ...pose, guard });
  return scaledCreaturePoint(edge, arena.heroGround);
}
export const enemyHand = (lunge?: number, strikeIndex?: number) => G.enemy
  ? scaledCreaturePoint(enemyWeapon(foePose(G.enemy, lunge, strikeIndex)), arena.enemyGround) : arena.enemy;
export const enemyAttackStyle = () => G.enemy ? ENEMY_MOVEMENT[G.enemy.art][0] : 'slash';
export const heroTarget = () => scaledCreaturePoint(arena.hero, arena.heroGround);
export function enemyTarget(ward = false) {
  if (!G.enemy) return scaledCreaturePoint(arena.enemy, arena.enemyGround);
  const pose = foePose(G.enemy);
  return scaledCreaturePoint(ward ? enemyWardImpact(pose) : enemyBody(pose), arena.enemyGround);
}

let lastEnemy: Foe | null = null;

const TURN_BANNERS = {
  start: { label: '战斗开始', color: C.gold, time: 0.62 },
  player: { label: '玩家回合', color: C.gold, time: 0.58 },
  enemy: { label: '敌方回合', color: C.red, time: 0.58 },
} as const;
const ENEMY_BANNER_LEAD = 0.34;
let bannerFoe: Foe | null = null;
let bannerTurn = 0;
let turnBanner: { kind: keyof typeof TURN_BANNERS; age: number } | null = null;
let enemyAction: (() => void) | null = null;
export const enemyTurnQueued = () => enemyAction !== null;

function queueEnemyTurn() {
  endTurn((act) => {
    enemyAction = act;
    setInputLock(true);
  });
}

export function advanceBattleBanner(dt: number) {
  const foe = G.screen === 'battle' ? G.enemy : null;
  if (foe !== bannerFoe) {
    bannerFoe = foe;
    bannerTurn = 0;
    turnBanner = null;
    enemyAction = null;
  }
  if (!foe || G.pending) return;
  if (enemyAction && turnBanner?.kind !== 'enemy' && !prevHand.length && !discardFx.length) {
    turnBanner = { kind: 'enemy', age: 0 };
  }
  if (turnBanner) {
    turnBanner.age += dt;
    // 弃牌落堆后亮出敌方回合；提示条开始淡出时敌人才起手。
    if (enemyAction && turnBanner.kind === 'enemy' && turnBanner.age >= ENEMY_BANNER_LEAD) {
      const act = enemyAction;
      enemyAction = null;
      act();
    }
    if (turnBanner.age < TURN_BANNERS[turnBanner.kind].time) return;
    const { kind } = turnBanner;
    turnBanner = null;
    if (kind === 'start') {
      bannerTurn = G.turn;
      turnBanner = { kind: 'player', age: 0 };
    }
  } else if (G.panel.k === 'none' && battleArrival() >= 0.92 && G.turn !== bannerTurn) {
    const kind = bannerTurn === 0 && G.turn === 1 ? 'start' : 'player';
    bannerTurn = G.turn;
    turnBanner = { kind, age: 0 };
  }
}

export function drawBattleBanner() {
  if (!turnBanner || G.panel.k !== 'none' || G.pending) return;
  const { kind, age } = turnBanner;
  const { label, time, color } = TURN_BANNERS[kind];
  const p = clamp01(age / time);
  const still = reduceMotion();
  const fade = still ? 1 : Math.min(easeOut(clamp01(p / 0.25)), easeOut(clamp01((1 - p) / 0.26)));
  const cx = VW / 2, cy = VH * 0.43;
  const { x, w } = viewport;
  const band = g.createLinearGradient(x, 0, x + w, 0);
  band.addColorStop(0, withAlpha(C.void, 0));
  band.addColorStop(0.35, withAlpha(C.void, 0.47));
  band.addColorStop(0.65, withAlpha(C.void, 0.47));
  band.addColorStop(1, withAlpha(C.void, 0));
  g.save();
  g.globalAlpha *= fade;
  g.fillStyle = band;
  g.fillRect(x, cy - 31, w, 62);
  g.translate(0, still ? 0 : 5 * (1 - easeOut(clamp01(p / 0.25))));
  if (kind === 'start') drawArtIcon('crossedBlades', cx, cy, 102, color, { alpha: 0.24 });
  text(label, cx, cy, {
    size: 35, weight: 700, family: FONT_TITLE, align: 'center', color,
  });
  g.restore();
}

/** 世界层：立绘、状态牌与手牌。 */
export function drawBattle(t: number, dt: number, defeat = 0) {
  if (G.enemy !== lastEnemy) {
    lastEnemy = G.enemy;
    resetHandFx();
    hpTrails.clear();
    FX.resetWards();
  }
  battleT = reduceMotion() ? 0 : t;
  battleTooltip = null;
  FX.updateWards(dt, G.block, G.enemy?.block ?? 0);
  const arrival = battleArrival();
  const distance = 560 * (1 - arrival);
  if (G.enemy && defeat < 1) drawEnemy(G.enemy, t, dt, defeat, distance);
  drawHero(t, -distance);
  if (arrival >= 0.56) drawHand(dt);
}

/** 操作栏、宝物和提示固定在画幅上，不跟随战场震动。 */
export function drawBattleForeground(dt: number) {
  advanceDiscards(dt);
  drawBattleDock();
  for (const f of discardFx) drawDiscardCard(f);
  drawRefillHint();
}

function drawRefillHint() {
  if (!G.practice?.study || !G.studyTurnBlocked || !G.hand.length || G.stamina <= 0 || !battleControlsReady()) return;
  const notice = studyRefillNotice(G.runBankId, G.topics);
  if (!notice) return;
  const w = 224, h = 28, x = QUEUE.x - w / 2, y = arena.queueY + 22;
  const lit = hover(x, y, w, h);
  paperSurface(x, y, w, h, lit ? BATTLE_UI.hover : BATTLE_UI.surface, true);
  const color = notice.failed ? C.red : lit ? C.ink : C.ink2;
  text(notice.label, QUEUE.x, y + h / 2, { size: BATTLE_UI.label, color, align: 'center', maxW: w - 12 });
  if (lit) battleTooltip = { cx: QUEUE.x, y: y + h + 6, title: notice.label, detail: notice.detail, color };
  const id = notice.retryId;
  if (id) onClick(x, y, w, h, () => void retryStudyRefill(id), 'retry-study-refill');
}


/* ── 悬停说明 ───────────────────────────────────── */

let battleTooltip: HoverDetail | null = null;

export function drawBattleTooltip() {
  if (G.panel.k === 'none' && battleTooltip) drawHoverDetail(battleTooltip);
}

/* ── 双方共用的战斗状态 ─────────────────────────────────── */

interface StatusEffect { icon: StatusIcon; layers: number; title: string; detail: string; color: string }
interface StatusOpts {
  /** 残影按身份分别记账：换敌人时不会把上一只的血量当成"刚掉的"。 */
  id: 'hero' | 'foe';
  cx: number;
  hp: number;
  maxHp: number;
  hpColor: string;
  block: number;
  effects: StatusEffect[];
}

const WARD_COLOR = C.ward;
const EFFECT_STEP = STATUS.w / 7;
const effectTop = () => arena.statusTop + EFFECT_OFFSET;

/** 掉血残影：按身份记账，从旧位置收拢到当前血量，约 0.4 秒收干。 */
const hpTrails = new Map<string, { pct: number; trail: number; max: number; t: number }>();

function hpTrail(id: string, pct: number, max: number) {
  const prev = hpTrails.get(id);
  const now = battleT;
  // 回血、血量上限变化、减少动态效果时直接跟上。血量没变时继续收拢残影。
  if (!prev || prev.max !== max || pct > prev.pct || reduceMotion()) {
    hpTrails.set(id, { pct, trail: pct, max, t: now });
    return pct;
  }
  const dt = Math.min(0.1, Math.max(0, now - prev.t));
  const trail = pct + (prev.trail - pct) * Math.exp(-dt * 7);
  const settled = trail - pct < 0.002 ? pct : trail;
  hpTrails.set(id, { pct, trail: settled, max, t: now });
  return settled;
}

// 平印色带，数字始终居中。护盾占外沿，不挤压可用生命长度。
function drawHpBar(o: StatusOpts, x: number, top: number, w: number, h: number) {
  const pct = clamp01(o.hp / o.maxHp);
  const trail = hpTrail(o.id, pct, o.maxHp);
  const fill = pct > 0 ? Math.max(2, w * pct) : 0;
  const rim = o.block > 0 ? WARD_COLOR : '#c59a62';
  g.save();
  g.lineJoin = 'bevel';
  g.beginPath();
  cutOutline(g, x - 2, top - 2, w + 4, h + 4);
  g.fillStyle = HP_BAR.groove;
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = '#231d19';
  g.stroke();
  g.lineWidth = o.block > 0 ? 2 : 1.4;
  g.strokeStyle = rim;
  g.stroke();

  g.save();
  g.beginPath();
  cutOutline(g, x, top, w, h);
  g.clip();
  g.fillStyle = '#322a26';
  g.fillRect(x, top, w, h);
  if (trail * w > fill) {
    g.fillStyle = withAlpha(HP_BAR.trail, .55);
    g.fillRect(x + fill, top, trail * w - fill, h);
  }
  g.fillStyle = o.hpColor;
  g.fillRect(x, top, fill, h);
  if (fill > 1 && fill < w) {
    g.fillStyle = HP_BAR.inkOnGroove;
    g.fillRect(x + fill - 1.5, top, 1.5, h);
  }
  g.restore();
  const label = `${Math.max(0, o.hp)} / ${o.maxHp}`;
  g.font = font(18, 700, FONT_NUM);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 4;
  g.strokeStyle = HP_BAR.plate;
  g.strokeText(label, o.cx, top + h / 2 + .5);
  g.fillStyle = '#fff0d2';
  g.fillText(label, o.cx, top + h / 2 + .5);
  g.restore();
}

function drawStatus(o: StatusOpts) {
  const { w, trackH } = STATUS;
  const top = arena.statusTop;
  const x = o.cx - w / 2;
  const shielded = o.block > 0;
  g.save();

  drawHpBar(o, x, top, w, trackH);

  const effects = shielded ? [{
    icon: 'shield' as const, layers: o.block, title: '护盾',
    detail: `当前有 ${o.block} 点格挡，可抵挡接下来的伤害。`, color: WARD_COLOR,
  }, ...o.effects] : o.effects;
  const step = Math.min(EFFECT_STEP, w / Math.max(1, effects.length));
  effects.forEach((effect, i) => drawStatusEffect(effect, x + i * step, effectTop(), step));
  g.restore();
}

function drawStatusEffect(effect: StatusEffect, x: number, y: number, w: number) {
  const hv = hover(x, y, w, EFFECT_SIZE);
  statusBadge(effect.icon, effect.color, String(effect.layers), x, y, w, EFFECT_SIZE);
  if (hv) {
    // 说明排在双方之间，留出立绘、血条和手牌的区域。
    const cx = x < BATTLE_AXIS ? arena.hero.x + STATUS.w / 2 + 176 : arena.enemy.x - STATUS.w / 2 - 176;
    battleTooltip = { cx, y: arena.statusTop - 10, above: true, ...effect };
  }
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
  if (b?.add) effects.push({
    icon: 'attack', layers: b.add, title: '伤害加成',
    detail: `下一张攻击牌每次打击 +${b.add} 点伤害。`, color: C.red,
  });
  if (b && b.mul !== 1) effects.push({
    icon: 'damageMultiplier', layers: b.mul, title: '伤害倍率',
    detail: `下一张攻击牌每次打击的伤害 ×${b.mul}，在固定伤害加成之后计算。`, color: C.gold,
  });
  if (b?.hits) effects.push({
    icon: 'extraHits', layers: b.hits, title: '追加打击',
    detail: `下一张攻击牌的打击次数 +${b.hits}。`, color: C.cyan,
  });
  const guardMul = b?.guardMul ?? 1;
  if (guardMul !== 1) effects.push({
    icon: 'guardMultiplier', layers: guardMul, title: '格挡倍率',
    detail: `下一张提供格挡的牌，格挡 ×${guardMul}。`, color: C.blue,
  });
  if (G.edge) effects.push({
    icon: 'edge', layers: G.edge, title: '锋芒',
    detail: `本回合之后每次打击 +${G.edge} 伤害，换回合清空。`, color: C.orange,
  });
  if (G.drawCut > 0) effects.push({
    icon: 'cards', layers: G.drawCut, title: '少抽牌',
    detail: `受迷雾影响，每回合少抽 ${G.drawCut} 张牌。`, color: C.purple,
  });
  return effects;
}

/* ── 敌人 ─────────────────────────────────────────────────── */

const FOE_INTENT_STYLE = {
  attack: { icon: 'foeAttack', color: C.red, title: '攻击' },
  shield: { icon: 'foeShield', color: C.blue, title: '格挡' },
  junk: { icon: 'foeJunk', color: C.orange, title: '干扰' },
  buff: { icon: 'foeBuff', color: C.purple, title: '强化' },
} as const;
const FOE_NAME_COLOR = { fight: C.ink, elite: C.gold, boss: C.hpBoss };
const INTENT_ENTRY = 0.19;
let shownIntent: { foe: Foe; value: ReturnType<typeof intentText>; age: number } | undefined;

function drawEnemyIntent(e: Foe, { x: cx, y: centerY, size }: ReturnType<typeof foePose>, offset: number, dt: number) {
  if (FX.enemyBusy() || battleArrival() < 0.66) {
    shownIntent = undefined;
    return;
  }
  const intent = intentText(e);
  if (shownIntent?.foe !== e || shownIntent.value.icon !== intent.icon || shownIntent.value.text !== intent.text) {
    shownIntent = { foe: e, value: intent, age: 0 };
  }
  shownIntent.age = Math.min(INTENT_ENTRY, shownIntent.age + dt);
  const p = reduceMotion() ? 1 : easeOut(shownIntent.age / INTENT_ENTRY);
  const { icon: mark, color, title } = FOE_INTENT_STYLE[intent.icon];
  const h = 34;
  const crown = e.art === 'devourer' ? 0.29 : e.art === 'imprinter' ? 0.43 : 0.51;
  // 外层画布已有入场位移，只有命中框和提示使用屏幕坐标。
  const y = Math.max(92, scaledCreaturePoint({ x: cx, y: centerY - size * crown }, arena.enemyGround).y - h - 6)
    + (1 - p) * 10;
  g.save();
  g.globalAlpha *= p;
  g.font = font(24, 700, FONT_NUM);
  const w = Math.ceil(g.measureText(intent.text).width) + 49;
  const x = cx - w / 2;
  const cy = y + h / 2;
  paperFace(x, y, w, h, ARCHIVE.inset, withAlpha(color, .58));
  drawArtIcon(mark, x + 18, cy, 23, color);
  text(intent.text, x + 35, cy + 1, { size: 24, weight: 700, family: FONT_NUM, color: C.ink });
  g.restore();
  if (p > 0.8 && hover(x + offset, y, w, h)) {
    const above = y > runTopbar().y + runTopbar().h + 146;
    battleTooltip = { cx: cx + offset, y: above ? y - 8 : y + h + 8, title, detail: intent.detail, color, above };
  }
}

function drawEnemyName(e: Foe) {
  g.save();
  g.shadowColor = C.void;
  g.shadowBlur = 4;
  g.shadowOffsetY = 1;
  text(e.name, arena.enemy.x, arena.statusTop - 12, {
    size: 18, family: FONT_TITLE, weight: 700, align: 'center', color: FOE_NAME_COLOR[e.type], maxW: STATUS.w,
  });
  g.restore();
}

function drawEnemy(e: Foe, t: number, dt: number, defeat: number, offset: number) {
  const pose = foePose(e);
  const { x } = enemyBody(pose);
  g.save();
  g.translate(offset, 0);
  g.globalAlpha *= 1 - smooth(defeat);
  g.save();
  scaleAtFoot(arena.enemyGround);
  groundGlow({
    x, y: arena.enemyGround.y, rx: pose.size * 0.39, ry: 27,
    color: C.hpFoe, t, power: 0.22, phase: 2.1, motes: 0,
    boost: pose.flash * 0.3,
  });
  let showName = false;
  if (defeat > 0) {
    const sink = defeat * defeat;
    g.save();
    g.translate(pose.x + 18 * sink, pose.y + 44 * sink);
    g.rotate(0.16 * sink);
    g.scale(1, 1 - 0.12 * sink);
    g.translate(-pose.x, -pose.y);
    drawCreatureEnemy(pose);
    g.restore();
  } else {
    const canHover = G.panel.k === 'none' && hover(viewport.x, viewport.y, viewport.w, viewport.h);
    showName = drawCreatureEnemy(pose, canHover ? toCanvasPixel(pointer.x, pointer.y) : undefined);
  }
  g.restore();

  if (e.hp > 0 && defeat === 0) drawEnemyIntent(e, pose, offset, dt);
  if (showName && e.hp > 0) drawEnemyName(e);
  if (defeat > 0) g.globalAlpha *= 1 - clamp01(defeat * 2);
  drawStatus({
    id: 'foe',
    cx: arena.enemy.x,
    hp: e.hp, maxHp: e.maxHp,
    hpColor: e.type === 'boss' ? C.hpBoss : C.hpFoe,
    block: e.block,
    effects: foeEffects(e),
  });
  g.restore();
}

/* ── 玩家 ─────────────────────────────────────────────────── */

function drawHero(t: number, offset: number) {
  const pose = heroPose();
  g.save();
  g.translate(offset, 0);
  g.save();
  scaleAtFoot(arena.heroGround);
  groundGlow({
    x: pose.x - 20, y: arena.heroGround.y, rx: 144, ry: 26,
    color: pose.flash > 0 ? C.red : C.gold, t, power: 0.22, phase: 0.6, motes: 0, boost: pose.flash * 0.3,
  });
  drawCreatureHero(pose);
  g.restore();

  const hpPct = G.hp / G.maxHp;
  drawStatus({
    id: 'hero',
    cx: arena.hero.x,
    hp: G.hp, maxHp: G.maxHp,
    hpColor: hpPct > 0.5 ? C.hpCalm : hpPct > 0.25 ? C.hpWarn : C.hpDanger,
    block: G.block,
    effects: heroEffects(),
  });
  g.restore();
}

/* ── 战场四角的操作与资源 ────────────────────────────────── */

const battleControlsReady = () => G.panel.k === 'none' && !G.busy && !G.combo && !G.pending && !enemyTurnQueued()
  && handFx.every(fx => fx.age >= DRAW_DUR);
type BattleRect = { x: number; y: number; w: number; h: number };
const dockPressed = (lit: boolean) => lit && pointer.down && pointer.dragDist < 8;

function drawPileControl({ x, y, w, h }: BattleRect, title: string, key: string, detail: string,
  style: Parameters<typeof battlePile>[4], ready: boolean, action: () => void) {
  const lit = ready && hover(x, y, w, h);
  g.save();
  if (!ready) g.globalAlpha *= 0.60;
  battlePile(x, y, w, h, { ...style, hover: lit, pressed: dockPressed(lit) });
  g.restore();
  if (lit) {
    const above = y > VH / 2;
    battleTooltip = { cx: x + w / 2, y: above ? y - 8 : y + h + 10, title, detail, above };
  }
  if (ready) onClick(x, y, w, h, action, key);
}

function drawStamina() {
  const { x, y, r } = arena.stamina;
  const w = arena.draw.w;
  const left = x - w / 2;
  const lit = G.panel.k === 'none' && hover(left, y - r, w, 2 * r);
  staminaDial(x, y, G.stamina, BAL.staminaPerTurn, lit);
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
  drawPileControl(arena.draw, '抽牌堆', 'draw-pile', '点击查看还没抽到的牌。', { marker: 'draw', count: G.draw.length }, ready,
    () => { G.panel = { k: 'pile', kind: 'draw' }; });
  drawPileControl(arena.discard, '弃牌堆', 'discard-pile', '点击查看弃置的牌。抽牌堆见底时会重新洗入。', {
    marker: 'discard', count: Math.max(0, G.discard.length + G.spentCards.length - incoming),
    landing: discardPulse,
  }, ready, () => { G.panel = { k: 'pile', kind: 'discard' }; });

  const canSubmit = canSubmitCombo();
  const direct = canSubmit && G.practice?.study && studyCanPlayDirectly();
  const { x, y, w, h } = arena.endTurn;
  const lit = ready && hover(x, y, w, h);
  const label = canSubmit ? (direct ? '确认出牌' : '答题出牌') : '结束回合';
  turnKey(x, y, w, h, label, canSubmit ? G.selected.length : 0, ready, lit, dockPressed(lit));
  if (lit) {
    const detail = canSubmit
      ? (direct ? '按选牌顺序结算。' : '答对的牌按顺序生效。')
      : '弃掉剩余手牌，让敌人行动。';
    battleTooltip = { cx: x + w / 2, y: y - 8, detail, above: true };
  }
  if (ready) onClick(x, y, w, h, canSubmit ? commitSelectedCards : queueEnemyTurn, canSubmit ? 'submit-combo' : 'endturn');
}

/* ── 手牌 ─────────────────────────────────────────────────── */

interface Slot { x: number; y: number; rot: number; i: number }
interface CardPose { x: number; y: number; scale: number; rot: number }
interface QueueMove {
  from: CardPose;
  /** null 表示撤回，终点跟随原手牌槽。 */
  targetX: number | null;
  offsetX: number;
  progress: number;
}

/**
 * 抽牌在逻辑层是瞬间的，画面上让每张牌错开起飞。
 * 飞行记录按 `G.hand` 下标存，不按 id：同名四张斩击共用一条记录，打掉一张就看不出来。
 */
interface DrawFx {
  age: number;
  cue?: boolean;
  px: number;
  py: number;
  rotation: number;
  pointed?: boolean;
  hoverProgress?: number;
  hoverShift?: number;
  /** 常规绘制姿态：下一段队列飞行和翻题从这里接续。 */
  shown: CardPose;
  /** 悬停展开与两侧让位不改变队列落点和出招强调。 */
  preview?: CardPose & { pointed: boolean };
  /** 出招时的叠层姿态，不改变这张牌在队列里的落点。 */
  focused?: CardPose;
  focusProgress?: number;
  queueMove?: QueueMove;
  /** 上一帧画出来的卡面数值：离手动画要沿用它，别在加成已兑现后重算成旧数字。 */
  out?: EffOut;
}

/** 飞行起点与终点跟随操作栏上的牌堆按钮。 */
const DRAW_DUR = CARD_DRAW_MS / 1000;
const DISCARD_DUR = COMBO_SWEEP_MS / 1000;
const smooth = (p: number) => p * p * (3 - 2 * p);
const lerp = (from: number, to: number, p: number) => from + (to - from) * p;

function cardArc(from: Point, to: Point, p: number, lift: number) {
  return { x: lerp(from.x, to.x, p), y: lerp(from.y, to.y, p) - lift * 4 * p * (1 - p) };
}

/** 出牌在逻辑层是瞬时的；不补这段飞行，牌就是凭空消失。 */
interface DiscardFx extends CardPose {
  card: CardDef;
  cue?: boolean;
  /** 离手瞬间的卡面数值快照。 */
  out: EffOut;
  applied?: boolean;
  up: boolean;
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
let queueCue: { line: Combo; at: number; age: number } | undefined;
let returning: { panel: typeof G.panel; age: number } | undefined;
interface CardBounds {
  x: number; y: number; w: number; h: number; rotation: number;
}
export interface QuizCard extends CardBounds {
  drawFront(): void;
}
let questionOrigin: (QuizCard & { panel: NonNullable<ReturnType<typeof panelOf<'question'>>> }) | null = null;
export function questionChoice() {
  const line = G.combo;
  if (G.panel.k === 'question' && line?.phase === 'answer') return line.cards[line.at]?.response?.choice;
}

export function questionCard() {
  return questionOrigin?.panel === G.panel && !reduceMotion() ? questionOrigin : null;
}

export function chooseOption(choice: number) {
  const result = judgeAnswer(choice);
  if (!result) return;
  // 答对立即开始收牌；答错留在题面，等玩家看完正解。
  if (result === 'right') returnQuestionCard();
  else setInputLock(true);
}

export function returnQuestionCard() {
  if (questionChoice() === undefined || returning?.panel === G.panel) return;
  returning = { panel: G.panel, age: 0 };
  setInputLock(true);
}

export function animateQuestion(age: number, dt: number) {
  if (returning?.panel !== G.panel) returning = undefined;
  if (returning) {
    returning.age += dt;
    if (questionCard()) {
      const motion = questionEntry(returning.age, true);
      if (motion.progress > 0) return motion;
    } else if (G.panel.k === 'question' && questionChoice() === G.panel.view.answer && returning.age < .10) {
      // 关闭转场时仍留一瞬显示勾选反馈。
      return { progress: 1, ready: false };
    }
    returning = undefined;
    advanceAnswer();
    age = 0;
  }
  prepareQuestionCard();
  return questionCard() ? questionEntry(age) : null;
}
let discardPulse = 0;

function layoutHand(size: number, queued: ReadonlyMap<number, number>, hidden: ReadonlySet<number>): Slot[] {
  const n = size - queued.size - hidden.size;
  // 已排队的槽位仍保留原索引，但不占据底部位置。
  const spread = n <= 1 ? 0 : Math.min(HAND.spread, arena.handSpan / (n - 1));
  const halfSpan = Math.max(0, (n - 1) * spread / 2);
  const radius = Math.max(190, halfSpan);
  const depth = HAND.depth * halfSpan / radius;
  let rank = 0;
  const slots: Slot[] = [];
  for (let i = 0; i < size; i++) {
    if (hidden.has(i)) continue;
    if (queued.has(i)) {
      slots.push({ x: HAND.cx, y: arena.handY, rot: 0, i });
      continue;
    }
    const dx = rank++ * spread - halfSpan;
    const x = HAND.cx + dx;
    const rot = dx / radius * HAND.maxTilt;
    const y = arena.handY - depth * (1 - (halfSpan ? (dx / halfSpan) ** 2 : 0));
    slots.push({ x, y, rot, i });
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
    if (!battleControlsReady() || G.hand[slot] !== id || handFx[slot] !== fx || G.selected.includes(slot) !== queued) return;
    if (junk) {
      FX.shake(4);
      return;
    }
    if (toggleCard(slot)) playBattleSound(queued ? 'returnCard' : 'select');
  }, junk ? 'junk' : 'card', slot, 'pointer', contains, fx);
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
  const x = Math.max(viewport.x, cx - rx), y = Math.max(viewport.y, cy - ry);
  return { x, y, w: Math.min(viewport.x + viewport.w, cx + rx) - x,
    h: Math.min(viewport.y + viewport.h, cy + ry) - y,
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
  if (!quiz || !line || reduceMotion() || questionOrigin?.panel === quiz) return;
  const id = G.hand[quiz.idx];
  const fx = handFx[quiz.idx];
  if (!id || !fx || prevHand[quiz.idx] !== id) return;
  const queue = queueState(line).slots;
  const order = queue.indexOf(quiz.idx);
  const pose = fx.preview ?? (order < 0 || isQueueMoving(fx) ? fx.shown : queuePose(order, queue.length, queueGap(queue.length)));
  const bounds = boundsOf(pose);
  const scale = pose.scale;
  questionOrigin = { panel: quiz, ...bounds,
    drawFront: () => drawHandFace(scale, defOf(id), planStrike(id), isUpgraded(id)),
  };
}

function commitSelectedCards() {
  if (!submitCombo()) return false;
  prepareQuestionCard();
  if (questionCard()) setInputLock(true);
  return true;
}

const queueGap = (count: number) => Math.min(QUEUE.spread, QUEUE.span / Math.max(1, count - 1));

function queuePose(order: number, count: number, gap: number): CardPose {
  return {
    x: QUEUE.x + (order - (count - 1) / 2) * gap,
    y: arena.queueY,
    rot: 0, scale: QUEUE.scale,
  };
}

function moveViaQueue(fx: DrawFx, to: CardPose | null, hand: CardPose, dt: number): CardPose {
  let move = fx.queueMove;
  if (!to && !move) return hand;
  if (!move || (move.targetX === null) !== (to === null)) {
    move = fx.queueMove = { from: fx.preview ?? fx.shown, targetX: to?.x ?? null, offsetX: 0, progress: 0 };
    fx.preview = undefined;
  }
  // 连选时只调整横向落点，不重启飞行。让位中的邻牌从屏幕上的实际位置收拢。
  const still = reduceMotion();
  if (to && move.targetX !== null && (move.targetX !== to.x || move.offsetX)) {
    const start = fx.preview?.x ?? move.targetX + move.offsetX;
    const dx = (start - to.x) * Math.exp(-dt * 32);
    move.offsetX = still || Math.abs(dx) < 0.5 ? 0 : dx;
    move.targetX = to.x;
  }
  const duration = to ? QUEUE_TRAVEL.enter : QUEUE_TRAVEL.back;
  const p = move.progress = still ? 1 : clamp01(move.progress + dt / duration);
  const end = to && move.offsetX ? { ...to, x: to.x + move.offsetX } : to ?? hand;
  if (p === 1) {
    if (!to) fx.queueMove = undefined;
    return end;
  }
  // 入队越过落点少许，再下沉落稳；撤回则直接展开回手牌。
  const { from } = move;
  const { land } = QUEUE_TRAVEL;
  const e = smooth(to ? clamp01(p / land) : p);
  const settle = to ? 6 * (1 - smooth(clamp01((p - land) / (1 - land)))) : 0;
  const arc = cardArc(from, end, e, Math.min(38, Math.abs(end.y - from.y) * 0.12));
  return {
    x: arc.x, y: arc.y - settle * e,
    scale: lerp(from.scale, end.scale, e), rot: lerp(from.rot, end.rot, e),
  };
}

const isQueueMoving = ({ queueMove: move }: DrawFx) =>
  !!move && !reduceMotion() && (move.progress < 1 || move.offsetX !== 0);

function flyDiscard(fx: DrawFx, id: string, cue: boolean, age: number, counted: boolean,
  played?: Combo['cards'][number]) {
  if (reduceMotion()) {
    if (cue) playBattleSound('discard');
    return;
  }
  discardFx.push({
    card: defOf(id), out: played?.applied ?? fx.out ?? planStrike(id, { noBoost: true }), up: isUpgraded(id),
    applied: !!played?.applied,
    ...(fx.focused ?? fx.preview ?? fx.shown),
    counted, cue, age,
  });
}

function flyComboDiscards(line: Combo, filtering: boolean) {
  const visible = line.cards.map((_, i) => i).filter((i) => filtering || keepsComboCard(line.cards[i]));
  const leavingCount = filtering ? line.cards.filter((card) => !keepsComboCard(card)).length : visible.length;
  const gap = comboSweepGap(leavingCount) / 1000;
  let lane = 0;
  visible.forEach(order => {
    const card = line.cards[order];
    if (filtering && keepsComboCard(card)) return;
    const fx = handFx[line.slots[order]];
    if (!fx) return;
    flyDiscard(fx, card.id, lane === 0, -lane * gap, !filtering, card);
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
  const drawGap = cardDrawGap(hand.length - kept.size) / 1000;
  // 抽牌堆在左边，先飞向最远的空位，后发的牌就不必越过先发的牌。只反转起飞次序。
  for (let j = hand.length - 1; j >= 0; j--) {
    if (nextFx[j]) continue;
    nextFx[j] = {
      age: -lane * drawGap,
      cue: !withCard && lane === 0,
      px: arena.drawStart.x, py: arena.drawStart.y, rotation: arena.drawStart.rot,
      shown: arena.drawStart,
    };
    lane += 1;
  }
  handFx = nextFx;
  prevHand = hand.slice();
  prevTurn = turn;
}

interface HandCard { idx: number; id: string; fx: DrawFx; out: EffOut }
interface FanCard extends HandCard { last: CardPose; flying: boolean }
interface QueuedCard extends HandCard { order: number; comboOrder: number; moving: boolean; applied: boolean }

function advanceHandCards(dt: number, orders: ReadonlyMap<number, number>, hiddenSlots: ReadonlySet<number>,
  gap: number, replay: Combo | null) {
  const slots = layoutHand(G.hand.length, orders, hiddenSlots);
  const comboOrders = replay ? queueOrders(replay.slots) : null;
  const hidden = G.panel.k === 'question' && questionCard() ? G.panel.idx : -1;
  // 就算敌人这回合没出手，也先让弃牌碰到牌堆，再让抽牌飞出并发声。
  const holdDraw = FX.enemyBusy() || discardFx.length > 0;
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

    const { pose, flying } = advanceDrawPose(fx, s, dt, entering, still);
    const offHand = !!fx.queueMove || order >= 0;
    const target = order >= 0 ? queuePose(order, orders.size, gap) : null;
    const last = fx.shown;
    fx.shown = moveViaQueue(fx, target, pose, dt);
    if (s.i === hidden) continue;
    if (offHand) staged.push({ idx: s.i, order, comboOrder, id, fx, moving: isQueueMoving(fx), out, applied: !!applied });
    else fan.push({ idx: s.i, id, fx, last, flying, out });
    if (offHand) {
      fx.pointed = false;
      fx.hoverProgress = fx.hoverShift = 0;
    }
  }
  return { fan, staged };
}

function advanceDrawPose(fx: DrawFx, s: Slot, dt: number, entering: boolean, still: boolean) {
  const flying = fx.age < DRAW_DUR;
  let px: number;
  let py: number;
  let rot = s.rot;
  let scale = 1;

  if (entering) {
    const p = clamp01(fx.age / DRAW_DUR);
    const e = smooth(p);
    const lift = Math.min(66, (s.x - arena.drawStart.x) * 0.1);
    ({ x: px, y: py } = cardArc(arena.drawStart, s, e, lift));
    rot = lerp(arena.drawStart.rot, s.rot, e) - 0.16 * 4 * e * (1 - e);
    scale = lerp(arena.drawStart.scale, 1, smooth(e));
  } else {
    const k = still ? 1 : 1 - Math.exp(-dt * 23);
    px = fx.px + (s.x - fx.px) * k;
    py = fx.py + (s.y - fx.py) * k;
    rot = Math.abs(fx.rotation - s.rot) <= .002 ? s.rot : lerp(fx.rotation, s.rot, k);
    // 收敛到实际落点，避免静止后窄牌边的热区仍在亚像素漂移。
    if (Math.abs(px - s.x) <= 1) px = s.x;
    if (Math.abs(py - s.y) <= 1) py = s.y;
  }
  // 存归位位置而不是含悬停抬升的位置，否则一直悬停会把基准点越推越高。
  fx.px = px;
  fx.py = py;
  fx.rotation = rot;
  return { pose: { x: px, y: py, scale, rot }, flying };
}

function drawFanCards(fan: FanCard[], canPick: boolean, dt: number) {
  // 放大的牌占据最上层。保留它露出的边缘，但允许密集手牌在相邻牌中心切换。
  const topFirst = canPick ? fan.slice().reverse() : [];
  const prev = topFirst.find(s => s.fx.pointed && !s.flying && hoverCard(s.last));
  const slot = topFirst.find(s => !s.flying && hoverCard(s.fx.shown));
  const lifted = prev && (!slot || Math.abs(pointer.x - slot.fx.shown.x) > HAND.w * .22)
    ? prev : slot ?? prev;
  const focusIndex = lifted ? fan.indexOf(lifted) : -1;
  const extraWidth = HAND.w * (HAND.zoom - 1) / 2;
  const follow = reduceMotion() ? 1 : 1 - Math.exp(-24 * dt);
  for (const [i, s] of fan.entries()) {
    const { fx } = s;
    const home = fx.shown;
    const focused = s === lifted;
    fx.pointed = focused;
    // 新牌迅速提到统一的阅读高度，上一张稍慢落回各自的扇形槽位。
    const p = advanceHover(fx.hoverProgress ?? 0, focused, dt * (focused ? 2.5 : 0.72));
    fx.hoverProgress = p;
    // 只让邻牌横向让出放大部分，越远让得越少。右端不侵入结束回合按钮。
    const spread = lifted && !focused ? extraWidth / (i - focusIndex) : 0;
    const target = Math.min(spread, Math.max(0, arena.endTurn.x - home.x - HAND.w * HAND.zoom / 2));
    const shift = lerp(fx.hoverShift ?? 0, target, follow);
    fx.hoverShift = Math.abs(shift - target) < 0.1 ? target : shift;
    if (!s.flying && (p || fx.hoverShift)) {
      fx.shown = {
        x: home.x + fx.hoverShift * (1 - p), y: lerp(home.y, arena.focusY, p),
        scale: lerp(home.scale, HAND.zoom, p), rot: home.rot * (1 - p),
      };
    }
    if (!focused) {
      drawBattleCard(fx.shown, s.id, s.out, false);
      if (canPick && !s.flying) bindHandCard(fx.shown, s.id, s.idx, fx, false);
    }
  }
  if (lifted) {
    const pose = lifted.fx.shown;
    drawBattleCard(pose, lifted.id, lifted.out, true);
    bindHandCard(pose, lifted.id, lifted.idx, lifted.fx, false);
  }
}

function queueStamp(line: Combo | null, order: number) {
  if (line?.phase !== 'stamp' || order > line.at) return;
  const result = line.cards[order]?.result;
  if (result === 'right' || result === 'wrong') return result;
}

function advanceQueueCue(line: Combo | null, dt: number) {
  if (line?.phase !== 'stamp') {
    queueCue = undefined;
  } else if (queueCue?.line === line && queueCue.at === line.at) {
    queueCue.age += dt;
  } else {
    queueCue = { line, at: line.at, age: 0 };
    const result = queueStamp(line, line.at);
    if (result) playBattleSound(result === 'right' ? 'verdictRight' : 'verdictWrong');
  }
}

function previewQueue(staged: QueuedCard[], canPick: boolean, dt: number) {
  const ready = canPick ? staged.filter(s => s.order >= 0 && !s.moving).reverse() : [];
  // 按上一帧实际层级命中，展开后伸出的部分也能保持悬停和撤回。
  const pointed = ready.find(({ fx }) => fx.preview?.pointed && hoverCard(fx.preview))
    ?? ready.find(({ fx }) => hoverCard(fx.preview ?? fx.shown));
  const extra = QUEUE.scale * (QUEUE.zoom - 1);
  for (const s of staged) {
    const { fx } = s;
    if (!canPick || s.moving || s.order < 0 || (!pointed && !fx.preview)) {
      fx.preview = undefined;
      continue;
    }
    const home = fx.shown, last = fx.preview ?? home;
    const focus = s === pointed;
    const side = pointed ? Math.sign(s.order - pointed.order) : 0;
    const follow = reduceMotion() ? 1 : 1 - Math.exp(-dt * (focus ? 34 : 23));
    const x = lerp(last.x, home.x + side * HAND.w * extra / 2, follow);
    const scale = lerp(last.scale, home.scale + (focus ? extra : 0), follow);
    // 上沿固定，向战场中央展开，避开顶栏。
    fx.preview = Math.abs(x - home.x) < 0.1 && Math.abs(scale - home.scale) < 0.001 ? undefined : {
      x, y: home.y + HAND.h * (scale - home.scale) / 2, scale, rot: home.rot, pointed: focus,
    };
  }
  return pointed;
}

function drawQueuedCards(staged: QueuedCard[], canPick: boolean, replay: Combo | null, count: number, gap: number, dt: number) {
  // 自左向右覆盖；撤回的牌在叠牌下方飞，已落位的牌才接收点击。
  staged.sort((a, b) => a.order - b.order);
  const pointed = previewQueue(staged, canPick, dt);
  const active = replay?.phase === 'effect' && replay.at >= 0
    ? staged.find((s) => s.comboOrder === replay.at)
    : undefined;
  const age = queueCue?.age ?? 0;
  const still = reduceMotion();
  const draw = (s: QueuedCard, focused: boolean) => {
    const result = queueStamp(replay, s.comboOrder);
    const current = replay?.phase === 'stamp' && s.comboOrder === replay.at;
    const p = current && !still ? clamp01(age * 1000 / COMBO_STAMP_MS) : 1;
    const shake = result === 'wrong' && current && !still ? Math.sin(p * Math.PI * 6) * (1 - p) * 8 : 0;
    const home = s.fx.preview ?? s.fx.shown;
    s.fx.focused = undefined;
    const focusProgress = still ? Number(focused) : clamp01((s.fx.focusProgress ?? 0)
      + (focused ? 1 : -1) * dt / QUEUE_FOCUS.time);
    s.fx.focusProgress = focusProgress;
    let pose = home;
    const enter = easeOut(focusProgress);
    if (focusProgress > 0) {
      pose = s.fx.focused = {
        ...home, y: home.y - QUEUE_FOCUS.lift * enter, scale: home.scale * (1 + QUEUE_FOCUS.grow * enter),
      };
    }
    if (focused) {
      const { w, h } = boundsOf(pose);
      g.save();
      g.translate(pose.x, pose.y);
      g.rotate(pose.rot);
      g.beginPath();
      cutOutline(g, -w / 2 - 2, -h / 2 - 2, w + 4, h + 4);
      g.strokeStyle = withAlpha(C.gold, 0.92);
      g.lineWidth = 1.5;
      g.stroke();
      g.restore();
    } else if (shake) {
      pose = { ...home, x: home.x + shake, rot: home.rot + shake * 0.005 };
    }
    drawBattleCard(pose, s.id, s.out, focused || s === pointed || current, s.applied);
    if (result) {
      const { x, y, w, h } = boundsOf(pose);
      const visibleW = s.order >= 0 && s.order < count - 1 ? gap : w;
      drawCardStamp(x, y, w, h, result, p, visibleW);
      if (current && age === 0 && dt > 0) sendAnswerToHud(x - (w - visibleW) / 2, y - h / 2 - 8, result);
    }
    if (canPick && s.order >= 0 && !s.moving) {
      bindHandCard(pose, s.id, s.idx, s.fx, true);
    }
  };
  const top = active ?? pointed;
  for (const s of staged) if (s !== top) draw(s, false);
  if (top) draw(top, top === active);
  if (pointed) battleTooltip = null;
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
  const canPlan = battleControlsReady();
  const canPick = canPlan && G.stamina > 0 && !G.studyTurnBlocked;
  if (canPlan && G.studyTurnBlocked && G.stamina > 0 && !queue.length && G.hand.length
    && !studyRefillNotice(G.runBankId, G.topics)) {
    text('本回合没有其他题，下回合继续', QUEUE.x, arena.queueY, {
      align: 'center', size: BATTLE_UI.label, color: C.dim,
    });
  }
  drawFanCards(fan, canPick, dt);
  drawQueuedCards(staged, canPlan, replay, queue.length, gap, dt);
}

function drawBattleCard(pose: CardPose, id: string, out: EffOut, highlighted: boolean, applied = false) {
  g.save();
  g.translate(pose.x, pose.y);
  g.rotate(pose.rot);
  drawHandFace(pose.scale, defOf(id), out, isUpgraded(id), highlighted, applied);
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
  const size = Math.min(w * .4, exposed * .78);
  const strike = Math.min(1, p / .47);
  const scale = size / 32 * (1 + (1 - strike * strike) * .55);
  g.save();
  g.globalAlpha *= .5 + strike * .5;
  hudMark(result, x - w / 2 + exposed - size * .52, y + h * .39 - (1 - strike) * 20, scale);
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
  const travel = smooth(p);
  // 手牌先轻抬再送走，高位的连招牌则沿较浅的弧线落下。
  const lift = lerp(44, 18, clamp01(Math.abs(f.y - arena.discardTarget.y) / 320));
  const tuck = smooth(clamp01((p - 0.24) / 0.76));
  return {
    ...cardArc(f, arena.discardTarget, travel, lift),
    rot: lerp(f.rot, 0.08, tuck) + 0.30 * 4 * travel * (1 - travel),
    scale: lerp(f.scale, 0.25, tuck),
    alpha: 1 - smooth(clamp01((p - 0.78) / 0.22)),
  };
}

function drawDiscardCard(f: DiscardFx) {
  const { x, y, rot, scale, alpha } = discardPose(f);
  g.save();
  g.globalAlpha *= alpha;
  g.translate(x, y);
  g.rotate(rot);
  drawHandFace(scale, f.card, f.out, f.up, false, f.applied);
  g.restore();
}

/** 调试/冒烟用：在飞的牌数量以及实际绘制姿态。 */
export function fxCount() {
  return {
    hand: handFx.length,
    discard: discardFx.length,
    discardCards: discardFx.map(discardPose),
    drawCards: handFx.flatMap((f, idx) => f.age > 0 && f.age < DRAW_DUR
      ? [{ ...f.shown, idx }] : []),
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
    if (Math.abs(fx.px - s.x) > 1 || Math.abs(fx.py - s.y) > 1 || Math.abs(fx.rotation - s.rot) > .002) return false;
  }
  return true;
}

/** 开发浏览器回归用：记录实体牌的实际位置，而不是由热区反算（飞行中没有热区）。 */
export function battleLayout() {
  const { slots: queue, hidden } = queueState();
  const line = G.combo;
  return {
    creatureScale: CREATURE_SCALE, axis: QUEUE.x, heroX: arena.hero.x, enemyX: arena.enemy.x,
    cards: handFx.map((fx, idx) => ({
      ...boundsOf(fx.focused ?? fx.preview ?? fx.shown), idx, order: queue.indexOf(idx), moving: isQueueMoving(fx), hits: fx.out?.hits,
      focused: !!fx.focused,
      stamp: queueStamp(line, line?.slots.indexOf(idx) ?? -1),
    })).filter((card) => !hidden.has(card.idx)),
    hud: {
      topbar: runTopbar(),
      controls: { draw: arena.draw, discard: arena.discard, deck: runDeck(), stamina: arena.stamina, end: arena.endTurn, submit: arena.endTurn },
      progress: runHudProgress(),
      power: runRelic(),
      queue: { x: QUEUE.x, y: arena.queueY },
      hpTop: arena.statusTop,
      hpY: arena.statusTop + STATUS.trackH / 2,
      status: { dx: -STATUS.w / 2 + EFFECT_STEP / 2, y: effectTop() + EFFECT_SIZE / 2, size: EFFECT_SIZE, step: EFFECT_STEP },
      tooltip: runRelicDetail() ?? battleTooltip,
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
  resetAnswerTrails();
  queueCue = undefined;
  returning = undefined;
  questionOrigin = null;
  discardFx.length = 0;
  discardPulse = 0;
}

export function resetBattleView() {
  lastEnemy = null;
  resetHandFx();
  FX.clearFx();
}
