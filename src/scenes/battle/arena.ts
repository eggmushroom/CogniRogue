import { g, onViewportResize, renderLayer, toCanvasPixel, VH, viewport, VW } from '../../gfx/canvas';
import { ARCHIVE, C, HP_BAR, font, FONT_NUM, FONT_TITLE, withAlpha } from '../../gfx/theme';
import { cutOutline, paperFace } from '../../gfx/foreground';
import { drawHoverDetail, text, type HoverDetail } from '../../gfx/ui';
import { statusBadge, type StatusIcon } from '../../gfx/battle-ui';
import { DOCK } from '../../gfx/battle-dock';
import { drawArtIcon } from '../../gfx/art/icons';
import { hover, pointer } from '../../input';
import { groundGlow } from '../../gfx/aura';
import { BATTLE_FLOOR_Y } from '../../gfx/stage-backdrop';
import { clamp01, easeOut, smooth } from '../../gfx/geom';
import { battleArrival, reduceMotion } from '../../gfx/motion';
import * as FX from '../../gfx/fx';
import {
  drawEnemy as drawCreatureEnemy, drawHero as drawCreatureHero, enemyBody, enemyWardImpact,
  enemyWeapon, heroChest, heroWardImpact, heroWrist,
} from '../../gfx/creatures';
import { ENEMY_MOVEMENT } from '../../gfx/foes/motion';
import { mechAmt, mechNote } from '../../core/model';
import { G } from '../../core/infra';
import { intentText } from '../../core/combat';
import type { Foe, Mech } from '../../core/model';
import { RUN_EDGE_INSET, runTopbar } from '../run-hud';

const BATTLE_AXIS = VW / 2;
const HERO_SIZE = 410;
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
export const HAND = { cx: BATTLE_AXIS, w: 178, h: 210, spread: 146, depth: 30, maxTilt: 0.17, zoom: 1.30 };
export const QUEUE = { x: BATTLE_AXIS, scale: 0.56, spread: 76, span: 500, zoom: 1.5 };
const DOCK_GAP = 12;
export const CREATURE_SCALE = 0.55;
/** 双方血量读数同高对齐，不占用完整面板。 */
export const STATUS = { w: 196, trackH: 20 };
export const EFFECT_SIZE = 30;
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
  const line = ground - HERO_SIZE * (54 + 61) / (2 * 136);
  const enemy = { x: BATTLE_AXIS + side, y: line };
  const hero = { x: BATTLE_AXIS - side, y: line };
  const heroGround = { x: hero.x, y: ground };
  const draw = { x: x + RUN_EDGE_INSET, y: bottom - RUN_EDGE_INSET - DOCK.pile.h, ...DOCK.pile };
  const discard = { ...draw, x: right - RUN_EDGE_INSET - draw.w };
  const staminaRadius = DOCK.radius;
  const endTurn = { x: right - RUN_EDGE_INSET - DOCK.command.w, y: draw.y - DOCK_GAP - DOCK.command.h, ...DOCK.command };
  return {
    enemy, hero, heroGround, enemyGround: { x: enemy.x, y: ground },
    heroTarget: scaledCreaturePoint({ x: hero.x, y: hero.y + 27 }, heroGround),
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

export let arena = layoutBattle(viewport);
onViewportResize(view => { arena = layoutBattle(view); });
let battleT = 0;

export type Point = { x: number; y: number };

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
  return { ...arena.hero, size: HERO_SIZE, ...motion, t: battleT, flash: FX.heroFlash(), guard: FX.heroGuard(motion.lunge), ward: FX.wardMotion('hero'),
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
export function enemyTarget(ward = false) {
  if (!G.enemy) return scaledCreaturePoint(arena.enemy, arena.enemyGround);
  const pose = foePose(G.enemy);
  return scaledCreaturePoint(ward ? enemyWardImpact(pose) : enemyBody(pose), arena.enemyGround);
}

/* ── 悬停说明 ───────────────────────────────────── */

export let battleTooltip: HoverDetail | null = null;

export function setBattleTooltip(detail: HoverDetail | null) {
  battleTooltip = detail;
}

export function drawBattleTooltip() {
  if (G.panel.k === 'none' && battleTooltip) drawHoverDetail(battleTooltip);
}
/* ── 双方共用的战斗状态 ─────────────────────────────────── */

interface StatusEffect { icon: StatusIcon; layers: number; title: string; detail: string; color: string }
interface StatusOpts {
  /** 残影按身份分别记账：换敌人时不会把上一只的血量当成"刚掉的"。 */
  id: 'hero' | 'enemy';
  actor: Pick<Foe, 'hp' | 'maxHp' | 'block'>;
  hpColor: string;
  effects: StatusEffect[];
}

export const EFFECT_STEP = STATUS.w / 7;
export const effectTop = () => arena.statusTop + EFFECT_OFFSET;

/** 掉血残影：按身份记账，从旧位置收拢到当前血量，约 0.4 秒收干。 */
const hpTrails = new Map<StatusOpts['id'], { pct: number; trail: number; max: number; t: number }>();

function hpTrail(id: StatusOpts['id'], pct: number, max: number) {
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
function drawHpBar({ id, actor: o, hpColor }: StatusOpts, x: number, top: number, w: number, h: number) {
  const pct = clamp01(o.hp / o.maxHp);
  const trail = hpTrail(id, pct, o.maxHp);
  const fill = pct > 0 ? Math.max(2, w * pct) : 0;
  const rim = o.block > 0 ? C.ward : '#c59a62';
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
  g.fillStyle = hpColor;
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
  g.strokeText(label, x + w / 2, top + h / 2 + .5);
  g.fillStyle = '#fff0d2';
  g.fillText(label, x + w / 2, top + h / 2 + .5);
  g.restore();
}

function drawStatus(o: StatusOpts) {
  const { w, trackH } = STATUS;
  const top = arena.statusTop;
  const x = arena[o.id].x - w / 2;
  const { block } = o.actor;
  g.save();

  drawHpBar(o, x, top, w, trackH);

  const effects = block > 0 ? [{
    icon: 'shield' as const, layers: block, title: '护盾',
    detail: `当前有 ${block} 点格挡，可抵挡接下来的伤害。`, color: C.ward,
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
    const topbar = runTopbar();
    const above = y > topbar.y + topbar.h + 146;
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
    id: 'enemy', actor: e,
    hpColor: e.type === 'boss' ? C.hpBoss : C.hpFoe,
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
    id: 'hero', actor: G,
    hpColor: hpPct > 0.5 ? C.hpCalm : hpPct > 0.25 ? C.hpWarn : C.hpDanger,
    effects: heroEffects(),
  });
  g.restore();
}

// 题面静止时，遮罩后的战场只保留低频待机动画。手牌、特效、题面和输入仍逐帧处理。
const QUESTION_ARENA_FPS = 12;
let questionLayer: CanvasRenderingContext2D | undefined;
let lastQuestionFrame: number | undefined;

export function resetArena() {
  questionLayer = undefined;
  lastQuestionFrame = undefined;
  hpTrails.clear();
  shownIntent = undefined;
  FX.resetWards();
}

export function drawArena(t: number, dt: number, defeat: number, arrival: number, readingQuestion: boolean) {
  battleT = reduceMotion() ? 0 : t;
  battleTooltip = null;
  FX.updateWards(dt, G.block, G.enemy?.block ?? 0);
  // 揭幕先露出底部操作栏，角色起步前不必同时创建两张立绘。
  if (arrival === 0) return;
  if (!readingQuestion || arrival < 1 || defeat > 0) {
    lastQuestionFrame = undefined;
    drawActors(t, dt, defeat, arrival);
    return;
  }

  const { width, height } = g.canvas;
  const layer = questionLayer ??= document.createElement('canvas').getContext('2d')!;
  if (layer.canvas.width !== width || layer.canvas.height !== height) {
    layer.canvas.width = width;
    layer.canvas.height = height;
    lastQuestionFrame = undefined;
  }
  const elapsed = lastQuestionFrame === undefined ? dt : t - lastQuestionFrame;
  if (lastQuestionFrame === undefined || elapsed >= 1 / QUESTION_ARENA_FPS) {
    renderLayer(layer, () => drawActors(t, elapsed, defeat, arrival));
    lastQuestionFrame = t;
  }
  g.drawImage(layer.canvas, viewport.x, viewport.y, viewport.w, viewport.h);
}

function drawActors(t: number, dt: number, defeat: number, arrival: number) {
  const distance = 560 * (1 - arrival);
  if (G.enemy && defeat < 1) drawEnemy(G.enemy, t, dt, defeat, distance);
  drawHero(t, -distance);
}
