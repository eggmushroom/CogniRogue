import { fillViewport, g, VH, VW } from './canvas';
import { C, font, FONT_NUM, PRINT, withAlpha } from './theme';
import { defOf, JUNK_ID } from '../core/cards/registry';
import { planStrike } from '../core/combat/strike';
import { drawCard } from './ui';
import { drawRanged, drawSiphon, isRanged, rangedInk, SIPHON_TAIL, sustained } from './hero-ranged';
import { drawDrones, droneEmitter, type Formation } from './hero-drones';
import { drawFlyingTool } from './hero-projectile';
import { attackForCard, type HeroAttack, type HeroMove } from '../core/combat/hero-moves';
import type { CardId } from '../core/model/types';
import { clamp01, easeOut } from './geom';
import { reduceMotion } from './motion';
import { playBattleSound, playRelease } from './battle-audio';
import { ENEMY_ATTACK, enemyAttackTiming, type EnemyAttackStyle } from './foes/motion';
import { FOE_JAM_GAP_MS, JAM, foeActionTime } from '../core/combat/foe-timing';
import { heroStrikeTiming } from '../core/combat/hero-timing';
import type { CardCommit } from '../core/infra/events';

/**
 * 表现层的"后果"。逻辑层只发事件，怎么演由这里决定：
 * 命中要震、数字要弹、答错要红一下。
 */

interface Particle {
  x: number; y: number; vx: number; vy: number;
  life: number; max: number; size: number;
  color: string; grav: number; drag: number; shape: 'chip' | 'spark' | 'ring';
  /** 细线环：默认环是 3–8px 的粗圈，护盾类演出用 1px 才不抢画面。 */
  thin?: boolean;
}

interface FloatText {
  x: number; y: number; life: number; max: number;
  text: string; color: string; size: number; weight: number;
  vx: number; vy: number;
  impact?: number;
}

interface Slash {
  x: number; y: number; angle: number; life: number; max: number;
  len: number; color: string; width: number;
}

const particles: Particle[] = [];
const texts: FloatText[] = [];
const slashes: Slash[] = [];

let shakeAmp = 0;
let shakeT = 0;
let flashColor = '';
let flashA = 0;

const MAX_P = 420;
const DAMAGE_TEXT = 32;
const BLOCK_TEXT = 22;

export function shake(power: number) {
  shakeAmp = Math.max(shakeAmp, power);
  shakeT = 0;
}

export function flash(color: string, a: number) {
  flashColor = color;
  flashA = Math.max(flashA, a);
}

export function floatText(
  x: number, y: number, text: string, color: string, size = 46,
  opts: { vy?: number; vx?: number; weight?: number; life?: number; impact?: number } = {},
) {
  texts.push({
    x, y, text, color, size,
    weight: opts.weight ?? 800,
    impact: opts.impact,
    vx: opts.vx ?? 0,
    vy: opts.vy ?? -60,
    life: opts.life ?? 1.1,
    max: opts.life ?? 1.1,
  });
}

function damageImpact(n: number) {
  return 1.78 + 0.58 * clamp01(n / 24);
}

export function damageText(x: number, y: number, n: number, color = '#ff9a92', seq = 0, enemy = false) {
  if (n <= 0) return;
  const lane = [0, -1, 1][seq % 3];
  const still = reduceMotion();
  floatText(x + lane * 52, y - (seq % 2) * 16, enemy ? String(n) : `-${n}`, color, DAMAGE_TEXT, {
    vx: still ? 0 : lane * 18, vy: still ? 0 : -132, life: 0.88, weight: 900,
    impact: damageImpact(n),
  });
}

export function burst(
  x: number, y: number, color: string, n = 16,
  opts: { speed?: number; size?: number; grav?: number; life?: number; spread?: number; angle?: number } = {},
) {
  const speed = opts.speed ?? 260;
  const spread = opts.spread ?? Math.PI * 2;
  const base = opts.angle ?? 0;
  for (let i = 0; i < n; i++) {
    if (particles.length > MAX_P) break;
    const a = base + ((i * .618034 + .19) % 1 - .5) * spread;
    const s = speed * (.35 + ((i * 7 + 3) % 11) * .09);
    particles.push({
      x, y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life: (opts.life ?? 0.55) * (.6 + (i * 5 % 9) * .05),
      max: opts.life ?? 0.55,
      size: (opts.size ?? 5) * (.6 + (i * 3 % 7) * .15),
      color,
      grav: opts.grav ?? 420,
      drag: 0.92,
      shape: i % 3 === 0 ? 'spark' : 'chip',
    });
  }
}

export function ring(
  x: number, y: number, color: string, radius = 90, life = 0.4, thin = false,
) {
  particles.push({
    x, y, vx: 0, vy: 0, life, max: life, size: radius,
    color, grav: 0, drag: 1, shape: 'ring', thin,
  });
}

export function slash(x: number, y: number, angle: number, color = '#fff6e0', len = 260) {
  slashes.push({ x, y, angle, life: 0.26, max: 0.26, len, color, width: 10 });
}

/* ── 打击 ── */
/* 蓄力 → 冲出 → 光弧 → 命中 → 击退。战斗内的命中由结算事件同步。 */

export type StrikeKind = 'strike' | 'pierce' | 'guard' | 'drain' | 'chain' | 'focus';

interface Vec { x: number; y: number }
interface WardHit { edge: () => Vec; breaks: boolean }

interface Strike extends Omit<HeroAttack, 'ward'> {
  rapid?: 'first' | 'middle' | 'last';
  t: number;
  windup: number;
  release: number;
  fly: number;
  waveScale: number;
  /** 光刃是否已经落地（落地只演一次） */
  landed: boolean;
  synced: boolean;
  /** 攻击离开出招部位后固定起点。 */
  a: Vec;
  follow: (() => Vec) | null;
  wristTrail: Vec[] | null;
  b: Vec;
  followTarget: (() => Vec) | null;
  siphonTo?: () => Vec;
  ward: WardHit | null;
  color: string;
  dmg: number;
  absorbed: number;
  target: 'enemy' | 'hero';
  kind: StrikeKind;
  enemyStyle: EnemyAttackStyle;
  arc: number;
  /** 同一手里的第几段。多段伤害的飘字要错开，否则 "4" "4" 会念成 "44" */
  seq: number;
  /** 这一下被玩家全挡住了：落地不能爆红，得是撞在盾上的蓝 */
  blocked: boolean;
}

const strikes: Strike[] = [];

let heroAttackT = 9;
export type { HeroMove } from '../core/combat/hero-moves';
let heroAttack: HeroAttack = { move: 'drive' };
let formationFlight: Formation | null = null;
let gainAge = 9;
type Aura = 'attack' | 'guard' | 'chain' | 'heal' | 'edge';
const auras: { at: Vec; kind: Aura; age: number }[] = [];
const auraColors = { attack: '#ffb13c', guard: '#6bbfff', chain: '#65f9ef', heal: '#80ffac', edge: '#ff7950' };

function startAura(at: Vec, kind: Aura) {
  auras.push({ at, kind, age: 0 });
  if (!reduceMotion()) burst(at.x, at.y + 60, auraColors[kind], 13, { size: 4, grav: -370, speed: 132, life: .52 });
}

export function heroGain(at: Vec, { grant: b, edge }: NonNullable<CardCommit['gain']>) {
  const attack = b && (b.add || b.mul !== 1);
  const guard = b && b.guardMul !== 1;
  if (!attack && !guard && !b?.hits && !edge) return;
  gainAge = 0;
  if (attack) startAura(at, 'attack');
  if (guard) startAura(at, 'guard');
  if (b?.hits) startAura(at, 'chain');
  if (edge) startAura(at, 'edge');
}

function drawGain() {
  const still = reduceMotion();
  for (const { at, kind, age } of auras) {
    const u = clamp01(age / .68);
    const k = still ? .54 : easeOut(u);
    const color = auraColors[kind];
    g.save();
    g.translate(at.x, at.y);
    g.globalAlpha *= still ? .66 : Math.sin(Math.PI * Math.sqrt(u));
    g.globalCompositeOperation = 'lighter';
    const radius = 79 + k * 65;
    for (const side of [-1,1]) {
      g.save();
      g.scale(side,1);
      g.strokeStyle = color;
      g.lineWidth = 3;
      g.beginPath();
      g.ellipse(0, 79 - k*15, radius, 22, 0, -.56, 1.26);
      g.stroke();
      for (let i=0;i<3;i++) {
        const h = 94 - k * 188 + i * 35;
        const x = 98 + i*12;
        const glow = g.createRadialGradient(x,h,0,x,h,48);
        glow.addColorStop(0,withAlpha(color,.48));glow.addColorStop(1,withAlpha(color,0));
        g.fillStyle = glow;g.fillRect(x-48,h-48,96,96);
        g.save();
        g.translate(x,h);
        if (kind === 'heal') {
          g.fillStyle = color;
          g.fillRect(-11,-3,22,6);g.fillRect(-3,-11,6,22);
        } else if (kind === 'guard') {
          paperShape(color,-14,-9,0,-14,14,-9,11,5,0,17,-11,5);
          paperShape('#245778',-9,-6,0,-9,9,-6,0,10);
        } else if (kind === 'chain') {
          paperShape(color,0,-21,-14,3,-3,2,-9,21,14,-5,2,-3,9,-21);
        } else if (kind === 'edge') {
          paperShape(color,17,-36,7,6,-13,22,-6,-5);
        } else {
          paperShape(color,0,-18,21,4,18,13,0,-4,-18,13,-21,4);
          paperShape(PRINT.parchment,0,-18,0,-5,-18,12,-21,4);
        }
        g.restore();
      }
      g.restore();
    }
    g.restore();
  }
}
let heroBeat = heroStrikeTiming('drive', 1, 0);
// 发射反冲和受伤硬直分开。后坐沿腕、肩、膝传递，连续攻击不叠加位移。
const reaction: Record<HeroMove, number> = {
  drive: .68, lift: .58, hammer: .96, ram: 1, bash: .88, drill: .46, draw: 0,
  volley: .72, pulse: .84, probe: .34, laser: .18, heat: .55, reflect: .42,
  lightning: .25, data: 0, matrix: 0,
};
let impulseAge = 1;
let impulseForce = 0;

function startImpulse(move: HeroMove) {
  impulseForce = reaction[move];
  impulseAge = 0;
}

function impulseAt(peak: number, end: number) {
  if (impulseAge >= end) return 0;
  return impulseForce * (impulseAge < peak ? easeOut(impulseAge / peak)
    : 1 - smoothProgress((impulseAge - peak) / (end - peak)));
}
let finalStrike = true;
let heroReload = 0;
let heroAttackFrom = { charge: 0, sweep: 0 };
let heroHurtT = 9;
let heroHurtFrom = 0.32;
let heroBraceT = 9;
let eLungeT = 9;
let eLungeFrom = 0;
let enemyBeat = enemyAttackTiming('slash', 0);
let eStrikeIndex = 0;
let eStrikePreviousIndex = 0;
const ENEMY_CHAIN_SETTLE = 0.036;
const ENEMY_RELEASE_HOLD = 0.04;
let eKnock = 0;
let impactHold = 0;
let eFlash = 0;
let hFlash = 0;
let heroGuardT = 9;
let enemyGuardT = 9;
const ward = { hero: 0, enemy: 0 };
const lastBlock = { hero: 0, enemy: 0 };
const formation = { hero: 1, enemy: 1 };
const WARD_TARGETS = ['hero', 'enemy'] as const;
const WARD_FORM_TIME = 0.54;
const WARD_CONTACT_TIME = 0.065;
const wardHitT = { hero: 9, enemy: 9 };
let heroWardCracked = false;

export function resetWards() {
  ward.hero = ward.enemy = 0;
  lastBlock.hero = lastBlock.enemy = 0;
  formation.hero = formation.enemy = 1;
  heroWardCracked = false;
  wardHitT.hero = wardHitT.enemy = 9;
}

export function updateWards(dt: number, hero: number, enemy: number) {
  const instant = reduceMotion();
  for (const target of WARD_TARGETS) {
    const block = target === 'hero' ? hero : enemy;
    // 叠盾只重播亮纹，已有的盾面和命中点不收回。
    if (block > lastBlock[target]) formation[target] = 0;
    lastBlock[target] = block;
    formation[target] = instant || block <= 0 ? 1 : Math.min(1, formation[target] + dt / WARD_FORM_TIME);
    // Rules can clear block before the projectile lands. Keep the ward through the last absorbing hit.
    const holding = block > 0
      || ((target === 'hero' || !instant) && strikes.some((s) => s.target === target && s.absorbed > 0 && !s.landed));
    if (target === 'hero' && holding && heroWardCracked) {
      ward.hero = 0;
      heroWardCracked = false;
    }
    if (instant) ward[target] = Number(holding);
    else if (holding) ward[target] = Math.min(1, ward[target] + dt / 0.24);
    else if (ward[target] > 0) {
      // 命中帧保留盾面亮度；普通回合清盾不需要停顿，也不重新展开已碎的盾。
      const contact = strikes.some(s => s.target === target && s.absorbed > 0 && s.landed && s.t - s.fly < WARD_CONTACT_TIME);
      if (!contact) ward[target] = Math.max(0, ward[target] - dt / 0.32);
    }
  }
}

export function wardPower(target: keyof typeof ward) {
  const k = ward[target];
  return k * k * (3 - 2 * k);
}

export function wardMotion(target: keyof typeof ward) {
  const still = reduceMotion();
  const hit = still ? 0 : 1 - smoothProgress(wardHitT[target] / 0.24);
  return {
    power: target === 'hero' && heroWardCracked ? 0 : wardPower(target),
    forming: still ? 1 : formation[target],
    hit, flash: still ? 0 : Math.max(hit, 1 - formation[target]),
  };
}

function smoothProgress(progress: number): number {
  const k = clamp01(progress);
  return k * k * (3 - 2 * k);
}

function heroAttackPose() {
  const t = heroAttackT * 1000;
  const { windup, release, hold, recovery } = heroBeat;
  // 架稳后才允许发射。连发时保持姿势，腕、肩的反冲由各段独立驱动。
  const { move, drones } = heroAttack;
  if (drones || move === 'volley' || move === 'pulse' || move === 'laser') {
    const ready = smoothProgress(t / windup);
    const lower = finalStrike ? smoothProgress((t - hold) / (recovery - hold)) : 0;
    return { charge: heroAttackFrom.charge * (1 - ready),
      sweep: (heroAttackFrom.sweep * (1 - ready) + ready) * (1 - lower) };
  }
  if (t < windup) {
    const k = smoothProgress(t / windup);
    return { charge: heroAttackFrom.charge * (1 - k) + (1 - heroReload) * k,
      sweep: heroAttackFrom.sweep * (1 - k) + heroReload * k };
  }
  if (t < release) {
    const progress = smoothProgress((t - windup) / (release - windup));
    const charge = (1 - heroReload) * (1 - progress);
    return { charge, sweep: 1 - charge };
  }
  return { charge: 0, sweep: finalStrike ? 1 - smoothProgress((t - hold) / (recovery - hold)) : 1 };
}

function heroStagger() {
  const impact = easeOut(clamp01(heroHurtT / 0.065));
  return (heroHurtFrom + (1 - heroHurtFrom) * impact) * (1 - smoothProgress((heroHurtT - 0.075) / 0.30));
}

export function heroMotion() {
  const pose = heroAttackPose();
  const motion = reduceMotion() ? 0 : 1;
  const stagger = heroStagger() * motion;
  const brace = 0.24 * (1 - easeOut(clamp01(heroBraceT / 0.2))) * motion;
  const charge = pose.charge * (1 - stagger) * motion;
  const sweep = pose.sweep * (1 - stagger) * motion;
  const gain = gainAge >= 0.52 ? 0 : Math.sin(Math.PI * gainAge / 0.52) * motion * (1 - Math.max(stagger, charge, sweep));
  const { move } = heroAttack;
  const fired = heroAttackT - heroBeat.release / 1000;
  const commanding = !!heroAttack.drones;
  const wardSource = !commanding && !!heroAttack.ward;
  const strength = commanding ? 0 : motion * (1 - stagger);
  const kick = strength * impulseAt(.028, .114);
  const load = strength * impulseAt(.056, move === 'volley' ? .138 : .18);
  const vent = !commanding && motion && fired >= 0 && fired < .18 ? fired / .18 : -1;
  const plant = commanding ? 0 : reaction[move] * clamp01((charge + sweep) * 1.3);
  return { charge, sweep, move, wardSource, commanding, plant, kick, load, vent, gain, released: fired >= 0,
    lunge: commanding ? 0 : sweep * .08 - charge * (.26 - plant * .21) - load * .19,
    stagger, recoil: Math.max(stagger, brace) };
}

export function enemyLunge(): number {
  const t = eLungeT;
  const { windup, swing, release, recovery } = enemyBeat;
  const start = enemyChainSettle();
  if (t < start) return eLungeFrom * (1 - smoothProgress(t / start));
  const from = start > 0 ? 0 : eLungeFrom;
  if (t < windup) return from + (-0.3 - from) * smoothProgress((t - start) / (windup - start));
  if (t < swing) return -0.3;
  if (t < release) {
    // 由蓄力经过中位再前送，避免负向幅度较小时在一帧内弹回待机。
    const p = (t - swing) / (release - swing);
    return p < .38 ? -.3 * (1 - (p / .38) ** 2) : 1 - ((1 - p) / .62) ** 2;
  }
  const recoveryStart = release + ENEMY_RELEASE_HOLD;
  return 1 - smoothProgress((t - recoveryStart) / (recovery - recoveryStart));
}

// 交替出手时，上一侧先收回，再驱动下一侧的部件。
const enemyChainSettle = () => eStrikePreviousIndex !== eStrikeIndex && eLungeFrom !== 0 ? ENEMY_CHAIN_SETTLE : 0;
export const enemyStrikeIndex = () => eLungeT < enemyChainSettle() ? eStrikePreviousIndex : eStrikeIndex;

/** 被击退的余量，0..1 */
export const enemyRecoil = () => eKnock;
/** 光弧拖尾和命中高光消退后，才让敌人退场。 */
export const playerStrikeActive = () => eFlash > 0 || strikes.some((s) => s.target === 'enemy');
/** 命中瞬间的高光，卡面/立绘用来闪一下 */
export const enemyFlash = () => eFlash;
export const heroFlash = () => hFlash;

const GUARD_DUR = 0.41;

function guardPose(t: number, power: number, lunge: number, duration = GUARD_DUR) {
  const rest = power * 0.32 * (1 - clamp01(lunge));
  if (t >= duration) return rest;
  const raise = Math.min(1, t / 0.09);
  const lower = Math.min(1, (duration - t) / 0.23);
  return rest + (1 - rest) * raise * lower;
}

export function heroGuard(lunge = heroMotion().lunge) {
  let pose = guardPose(heroGuardT, heroWardCracked ? 0 : wardPower('hero'), lunge);
  for (const strike of strikes) {
    if (strike.target === 'hero' && strike.blocked && !strike.landed) {
      pose = Math.max(pose, Math.min(1, strike.t / 0.12));
    }
  }
  return pose;
}
export const enemyGuard = () => guardPose(enemyGuardT, wardPower('enemy'), enemyLunge(), foeActionTime('def', 0) / 1000);

export function heroBlock() {
  heroGuardT = 0;
}

/**
 * 一次打击。光弧按原始段值绘制，命中时按实际扣血与格挡显示反馈。
 */
export function attack(o: {
  card?: CardId | null;
  formationCenter?: Vec;
  core?: () => Vec;
  from: Vec;
  to: Vec;
  color?: string;
  dmg?: number;
  absorbed?: number;
  raw?: number;
  hits?: number;
  target?: 'enemy' | 'hero';
  kind?: StrikeKind;
  /** 同一手第几段，用来错开飘字 */
  seq?: number;
  /** 离手前跟踪攻击部位。 */
  follow?: () => Vec;
  /** 跟踪格挡盾缘或受击部位。 */
  followTarget?: () => Vec;
  ward?: WardHit;
  /** 全挡时只画盾环与吸收量，不画受伤。 */
  blocked?: boolean;
  enemyStyle?: EnemyAttackStyle;
  synced?: boolean;
}) {
  const target = o.target ?? 'enemy';
  const kind = o.kind ?? 'strike';
  const player = target === 'enemy';
  const enemyStyle = o.enemyStyle ?? 'slash';
  const enemyAttack = ENEMY_ATTACK[enemyStyle];
  const style = attackForCard(o.card, kind, o.hits);
  const { move, scan, sample, drones, siphon } = style;
  const ink = siphon ? '#65efab' : isRanged(move) ? rangedInk[move] : C.gold;
  const seq = o.seq ?? 0;
  const timing = heroStrikeTiming(move, o.hits ?? 1, seq);
  if (player) {
    heroAttackFrom = heroAttackPose();
    heroAttack = style;
    heroAttackT = 0;
    heroBeat = timing;
    finalStrike = seq + 1 >= (o.hits ?? 1);
    heroReload = seq > 0 && isRanged(move) ? .6 : 0;
    if (!drones) formationFlight = null;
    else if (seq === 0 || !formationFlight) {
      formationFlight = { home: { ...o.from }, center: o.formationCenter ?? o.from, targets: Array(drones).fill(o.to), count: drones, age: 0,
        deploy: timing.windup / 1000, release: timing.release / 1000, laser: move === 'laser',
        recall: Infinity, ink, firedAt: Array(drones).fill(-1) };
    }
    if (formationFlight && finalStrike) formationFlight.recall = formationFlight.age + timing.impact / 1000 + (move === 'laser' ? .44 : .31);
  }
  const team = player && drones ? formationFlight : null;
  if (team) team.targets[seq % team.count] = o.to;
  const follow = team ? () => droneEmitter(team, seq, reduceMotion()) : o.follow;
  if (!player) {
    eLungeFrom = enemyLunge();
    eStrikePreviousIndex = enemyStrikeIndex();
    enemyBeat = enemyAttackTiming(enemyStyle, seq);
    eStrikeIndex = seq;
    eLungeT = 0;
  }
  const windup = player ? timing.windup / 1000 : enemyBeat.windup;
  const release = player ? timing.release / 1000 : enemyBeat.release;
  const fly = player ? timing.impact / 1000 : enemyBeat.fly;
  const raw = o.raw ?? (o.dmg ?? 0) + (o.absorbed ?? 0);
  strikes.push({
    t: 0, windup, release, fly,
    waveScale: player ? 1.12 : 2 - 1.28 / (1 + raw / 12),
    landed: false,
    synced: o.synced ?? false,
    a: player && follow ? follow() : { ...o.from },
    follow: follow ?? null,
    wristTrail: player && !isRanged(move) && o.follow && !reduceMotion() ? [] : null,
    b: { ...o.to },
    followTarget: o.followTarget ?? null,
    siphonTo: siphon ? o.core : undefined,
    ward: o.ward ?? null,
    color: player && isRanged(move) ? ink : player && move === 'bash' ? PRINT.ward : o.color ?? C.gold,
    dmg: o.dmg ?? 0,
    absorbed: o.absorbed ?? 0,
    target,
    kind, enemyStyle, move, scan, sample, drones,
    rapid: player && drones && (o.hits ?? 1) > 2
      ? seq === 0 ? 'first' : finalStrike ? 'last' : 'middle'
      : undefined,
    arc: player ? isRanged(move) ? 0 : { drive: 0, lift: -108, hammer: 140, draw: 68, ram: 0, bash: 0, drill: 0 }[move]
      : (o.seq ?? 0) % 2 ? -enemyAttack.arc * 1.6 : enemyAttack.arc,
    seq: o.seq ?? 0,
    blocked: o.blocked ?? false,
  });
}

function bezPath(s: Strike, u: number): Vec {
  const cx = (s.a.x + s.b.x) / 2;
  const cy = (s.a.y + s.b.y) / 2 - s.arc;
  const iu = 1 - u;
  return {
    x: iu * iu * s.a.x + 2 * iu * u * cx + u * u * s.b.x,
    y: iu * iu * s.a.y + 2 * iu * u * cy + u * u * s.b.y,
  };
}

// 曲线在当前点的切线，同时决定纸片朝向和落点碎屑的方向。
function headingAt(s: Strike, u: number) {
  return Math.atan2(s.b.y - s.a.y + 2 * s.arc * (2 * u - 1), s.b.x - s.a.x);
}

function contactPrint(s: Strike) {
  const { x, y } = s.b;
  const style = s.target === 'enemy' ? s.move : s.enemyStyle;
  const direction = headingAt(s, 1);
  const size = Math.min(s.waveScale, 1.45);
  switch (style) {
    case 'volley': case 'probe': case 'laser': case 'reflect': case 'drill':
      slash(x, y, direction, s.color, style === 'volley' ? 74 : style === 'probe' ? 135 : 195);
      ring(x, y, PRINT.parchment, style === 'drill' ? 51 : 24, .13, true);
      break;
    case 'lightning':
      for (const offset of [-1, .3, 1.3]) slash(x, y, direction + offset, s.color, 102);
      break;
    case 'heat':
      burst(x, y, '#ffbb5e', 15, { angle: -1.5, spread: 1.7, speed: 360, size: 5, grav: -150, life: .32 });
      ring(x, y, s.color, 63, .2);
      break;
    case 'data':
      burst(x, y, s.color, 12, { angle: Math.PI / 2, spread: .8, speed: 295, size: 5, life: .22 });
      break;
    case 'matrix':
      for (let i = 0; i < 6; i++) {
        burst(x, y, s.color, 2, { angle: i * Math.PI / 3, spread: .05, speed: 295, size: 5, life: .22 });
      }
      break;
    case 'ram': case 'bash':
      ring(x, y, s.color, 93, .21, true);
      slash(x, y, direction + Math.PI / 2, PRINT.parchment, 155);
      burst(x, y, s.color, 12, { angle: direction, spread: .8, speed: 520, size: 7, life: .24 });
      break;
    case 'drive': case 'thrust':
      slash(x, y, direction, PRINT.parchment, 160 * size);
      ring(x, y, s.color, 36 * size, 0.14, true);
      break;
    case 'lift': case 'slash':
      slash(x, y, style === 'lift' ? -1.02 : (s.seq % 2 ? -0.8 : 0.8), PRINT.parchment, 188 * size);
      break;
    case 'hammer': case 'slam':
      slash(x, y, 1.28, PRINT.parchment, 128 * size);
      for (const sign of [-1, 1]) {
        burst(x, y + 12, s.color, 8, { angle: -Math.PI / 2 + sign * 1.25, spread: .52,
          speed: 465, grav: 900, size: 6, life: .26 });
      }
      break;
    case 'draw': case 'pulse':
      ring(x, y, s.color, 62 * size, .22);
      ring(x, y, PRINT.parchment, 35 * size, .16, true);
      break;
    case 'spray':
      for (const offset of [-.66, 0, .66]) {
        burst(x, y, s.color, 5, { angle: direction + offset, spread: .3, speed: 380, size: 6, life: .3 });
      }
  }
}

function land(s: Strike, breaksWard = false) {
  const { x, y } = s.b;
  if (s.absorbed > 0) {
    wardHitT[s.target] = 0;
    const enemy = s.target === 'enemy';
    const dx = enemy ? -62 : s.blocked ? 0 : 66;
    const dy = enemy ? 24 : s.blocked ? -30 : 18;
    floatText(x + dx, y + dy, String(s.absorbed), C.ward, BLOCK_TEXT, { vy: -42, weight: 700 });
  }
  if (s.ward) {
    const edge = s.ward.edge();
    if (s.ward.breaks) {
      heroWardCracked = true;
      wardHitT.hero = 9;
      if (!reduceMotion()) {
        burst(edge.x, edge.y, PRINT.ward, 8, { speed: 175, size: 3, life: .32 });
        burst(edge.x, edge.y, '#dbffff', 5, { speed: 115, size: 3, life: .24 });
      }
    } else {
      ring(edge.x, edge.y, '#a9f7ff', 39, 0.22, true);
      burst(edge.x, edge.y, '#76e7ff', 9, { speed: 170, size: 2.6, life: 0.28 });
    }
  }
  const stopped = s.target === 'hero' ? s.blocked : s.absorbed > 0 && s.dmg === 0;
  // 挥击声在离手时触发，接触声与伤害数字同帧。
  const broken = s.ward?.breaks || breaksWard;
  if (broken && !reduceMotion()) {
    const edge = s.ward?.edge() ?? s.b;
    ring(edge.x, edge.y, PRINT.ward, 68, .24, true);
    if (!s.ward) burst(edge.x, edge.y, PRINT.ward, 10, { speed: 210, size: 3, life: .32 });
  }
  if (broken) playBattleSound('shatter', s.absorbed + s.dmg, s.seq);
  else if (stopped) playBattleSound('block', s.absorbed, s.seq);
  else if (s.dmg > 0) playBattleSound('hurt', s.dmg, s.seq);
  if (s.dmg > 0 && !stopped && !reduceMotion()) contactPrint(s);
  if (s.target === 'enemy') {
    if (s.absorbed > 0) {
      enemyGuardT = 0.07;
    }
    const weight = clamp01(s.dmg / 22);
    const moving = !reduceMotion();
    // 齐射中段保留命中闪光与伤害，不重复冻结和重启击退。
    const middle = s.rapid === 'middle' && !broken;
    if (!middle) {
      eKnock = !moving ? 0 : stopped ? .24 : .72 + weight * .65;
      impactHold = moving && s.dmg > 0 ? .024 + .036 * weight : 0;
    }
    eFlash = stopped ? 0 : 1;
    if (stopped) ring(x, y, PRINT.ward, 44, .19, true);
    if (moving && !middle && s.dmg > 0) {
      const angle = s.move === 'lift' ? -1.12 : s.move === 'hammer' ? 1.18
        : s.move === 'data' ? Math.PI / 2 : headingAt(s, 1);
      burst(x, y, PRINT.parchment, 6 + Math.round(weight * 8), {
        angle, spread: 1.2, speed: 420 + 260 * weight, size: 3.4, life: 0.19, grav: 320,
      });
    }
    if (moving) burst(x, y, stopped ? PRINT.ward : s.color, 8, { speed: 245, size: 4.5, grav: 280, life: .24 });
    if (moving && !middle) shake(stopped ? 2 : s.rapid === 'first' ? 3 : 4 + weight * 7);
    if (s.dmg > 0) {
      const row = s.rapid ? Math.floor(s.seq / 3) % 2 : 0;
      // 伤害数字落在敌人胸腹高度，不和头顶的攻击意图、意图数值撞在一起。
      damageText(x + 42, y + 8 + row * 54, s.dmg, '#fff0c2', s.seq, true);
    }
  } else if (s.blocked) {
    // 敌人确实出手了，但被格挡全接住。这里必须演"撞在盾上"而不是"挨了一下"：
    // 否则玩家叠了半天挡，画面上却什么都不发生，会以为这次格挡白叠了。
    heroBraceT = 0;
    heroGuardT = 0.09;
    if (!s.ward) ring(x, y, '#a9f7ff', 39, 0.22, true);
    shake(5);
  } else if (s.dmg > 0) {
    if (s.absorbed > 0) heroGuardT = 0.07;
    heroHurtFrom = Math.max(0.32, heroStagger());
    heroHurtT = 0;
    hFlash = 1;
    if (!reduceMotion()) {
      const angle = headingAt(s, 1);
      burst(x, y, s.color, 9, { angle, spread: 1.85, speed: 290, size: 3.8, grav: 570, life: 0.32 });
      burst(x, y, PRINT.parchment, 6, { angle, spread: 1.25, speed: 205, size: 2.8, grav: 435, life: 0.22 });
    }
    shake(7);
    // 受击数字从胸口弹出，头部仍留给受击闪光和盾层反馈。
    damageText(x - 18, y + 8, s.dmg, '#ff9a92', s.seq);
  }
}

/* ── 语义化特效 ───────────────────────────────────────────── */

export function heal(x: number, y: number, n: number) {
  if (n > 0) startAura({ x, y }, 'heal');
}

/* ── 敌人动作 ── */
/* 五种意图各一小段演出；坐标由调用方注入，这一层不认识场景常量。 */

export type EnemyActKind = 'atk' | 'def' | 'jam' | 'buff' | 'calm';

interface Debris {
  t: number;
  delay: number;
  center: Vec;
  a: Vec;
  b: Vec;
}

const debris: Debris[] = [];
let poseKind: EnemyActKind = 'atk';
let poseAt: Vec = { x: 0, y: 0 };
let poseT = 9;
let poseDuration = 0.62;

/** 敌人当前动作的进度 0..1；没在演时返回 null。battle.ts 拿它做身体倾斜、缩放。 */
export function enemyPose(): { k: EnemyActKind; p: number } | null {
  return poseT >= poseDuration ? null : { k: poseKind, p: poseT / poseDuration };
}

/**
 * 敌人还在出手。core 的 endTurn 是同步的，不压住抽牌动画两拨飞行物会叠成一团。
 */
export const enemyBusy = () => poseT < poseDuration;

/** 还在演的敌人动作单元数：冒烟测试靠它确认"敌人真的动了"，而不是只看数值变了。 */
export const enemyActCount = () => debris.length + (enemyBusy() ? 1 : 0)
  + strikes.filter((s) => s.target === 'hero').length;

export interface EnemyActSpec {
  /** 攻击段由 `enemyStrike` 一段一事件地演，不再在这里成组编排。 */
  k: Exclude<EnemyActKind, 'atk'>;
  n: number;
  /** 敌人 / 玩家 / 弃牌堆的位置 */
  from: Vec;
  to: Vec;
  discard: Vec;
}

/** 蓄力和飞行从 windup 开始，实际回合的命中反馈随扣血事件触发。 */
export function enemyStrike(o: {
  n: number; absorbed: number; seq: number; synced?: boolean; breaksWard?: boolean; style: EnemyAttackStyle;
  from: Vec; follow: (lunge: number, strikeIndex: number) => Vec;
  hitTo: () => Vec; guardedTo: () => Vec;
}): number {
  poseKind = 'atk';
  poseAt = { ...o.from };
  poseT = 0;
  // 伤害原本为零不算全挡。
  const blocked = o.n === 0 && o.absorbed > 0;
  const followTarget = blocked ? o.guardedTo : o.hitTo;
  const launchPoint = () => o.follow(1, o.seq);
  attack({
    from: launchPoint(),
    follow: launchPoint,
    to: followTarget(),
    followTarget,
    ward: o.absorbed > 0 ? { edge: o.guardedTo, breaks: o.breaksWard ?? false } : undefined,
    color: blocked ? PRINT.ward : ENEMY_ATTACK[o.style].color,
    kind: 'strike',
    dmg: o.n,
    absorbed: o.absorbed,
    target: 'hero',
    seq: o.seq,
    blocked,
    enemyStyle: o.style,
    synced: o.synced,
  });
  poseDuration = enemyBeat.recovery;
  return poseDuration;
}

function releaseSound(s: Strike) {
  if (s.target === 'enemy' && (s.dmg || s.absorbed)) {
    if (s.drones && formationFlight) formationFlight.firedAt[s.seq % s.drones] = formationFlight.age;
    else startImpulse(s.move);
  }
  if (s.dmg > 0 || s.absorbed > 0) playRelease(s.target === 'enemy', s.move, s.enemyStyle, s.dmg + s.absorbed, s.seq);
}

export function resolveStrike(target: Strike['target'], seq: number, hit?: { n: number; absorbed: number; breaksWard: boolean }) {
  const strike = strikes.find(s => s.target === target && s.synced && s.seq === seq && !s.landed);
  if (!strike) return;
  if (hit) {
    strike.dmg = hit.n;
    strike.absorbed = hit.absorbed;
  }
  // 卡顿跳过发射帧时，结算仍按先出手、后接触的顺序播放。
  if (strike.t < strike.release) releaseSound(strike);
  strike.t = strike.fly;
  strike.b = strike.followTarget?.() ?? strike.b;
  strike.landed = true;
  land(strike, hit?.breaksWard);
}

/** 编排一次敌人非攻击动作，返回演完要多久 —— 调用方拿这个数锁输入。 */
export function enemyAct(o: EnemyActSpec): number {
  poseKind = o.k;
  poseAt = { ...o.from };
  poseT = 0;
  const { from } = o;
  poseDuration = foeActionTime(o.k, o.n) / 1000;
  if (o.k !== 'def') playBattleSound(o.k === 'buff' ? 'grow' : o.k === 'calm' ? 'watch' : 'jam');

  if (o.k === 'def') {
    enemyGuardT = 0;
    if (o.n > 0) playBattleSound('guard', o.n);
    return poseDuration;
  }

  if (o.k === 'jam') {
    const n = Math.max(1, Math.round(o.n));
    for (let i = 0; i < n; i++) {
      debris.push({
        t: 0, delay: i * FOE_JAM_GAP_MS / 1000,
        a: { x: from.x - 60, y: from.y - 20 },
        center: { x: VW / 2 + (i - (n - 1) / 2) * 270, y: VH / 2 },
        b: { ...o.discard },
      });
    }
    shake(4);
    return poseDuration;
  }

  if (o.k === 'buff') {
    ring(from.x, from.y, withAlpha(C.red, 0.55), 180, 0.44);
    ring(from.x, from.y, withAlpha(C.orange, 0.4), 240, 0.57);
    burst(from.x, from.y + 100, C.orange, 28, { speed: 150, size: 5, grav: -240, life: 0.54 });
    shake(5);
    return poseDuration;
  }

  ring(from.x, from.y, withAlpha(C.cyan, 0.32), 165, poseDuration);
  return poseDuration;
}

/* ── 更新与绘制 ───────────────────────────────────────────── */

export function update(dt: number) {
  if (formationFlight) {
    formationFlight.age += dt;
    if (formationFlight.age >= formationFlight.recall) formationFlight = null;
  }
  impulseAge = Math.min(1, impulseAge + dt);
  gainAge = Math.min(9, gainAge + dt);
  for (let i = auras.length - 1; i >= 0; i--) {
    if ((auras[i].age += dt) >= .68) auras.splice(i, 1);
  }
  heroAttackT = Math.min(9, heroAttackT + dt);
  heroHurtT = Math.min(9, heroHurtT + dt);
  heroBraceT = Math.min(9, heroBraceT + dt);
  for (const target of WARD_TARGETS) wardHitT[target] = Math.min(9, wardHitT[target] + dt);
  eLungeT = Math.min(9, eLungeT + dt);
  heroGuardT = Math.min(9, heroGuardT + dt);
  enemyGuardT = Math.min(9, enemyGuardT + dt);
  hFlash = Math.max(0, hFlash - dt * 5.5);
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += p.grav * dt;
    p.vx *= Math.pow(p.drag, dt * 60);
    p.vy *= Math.pow(p.drag, dt * 60);
  }
  for (let i = strikes.length - 1; i >= 0; i--) {
    const s = strikes[i];
    const before = s.t;
    s.t += dt;
    if (s.synced && !s.landed) s.t = Math.min(s.t, s.fly);
    const release = before < s.release && s.t >= s.release;
    if (s.landed && s.move === 'laser' && s.follow) s.a = s.follow();
    if (!s.landed) {
      if (s.followTarget) s.b = s.followTarget();
      if (s.follow) {
        if (s.wristTrail && before < s.windup && s.t >= s.windup) s.wristTrail.push(s.a);
        s.a = s.follow();
        if (s.wristTrail && s.t >= s.windup) {
          s.wristTrail.push(s.a);
          if (s.wristTrail.length > 5) s.wristTrail.shift();
        }
      }
    }
    if (release) {
      if (s.target !== 'enemy' || !sustained(s.move)) s.follow = null;
      releaseSound(s);
    }
    if (!s.synced && !s.landed && s.t >= s.fly) { s.landed = true; land(s); }
    if (s.t > s.fly + (s.siphonTo ? SIPHON_TAIL : .26)) strikes.splice(i, 1);
  }
  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i];
    d.t += dt;
    if (d.t >= d.delay + foeActionTime('jam', 1) / 1000) {
      burst(d.b.x, d.b.y, C.purple, 9, { speed: 130, size: 4, grav: 280, life: 0.35 });
      debris.splice(i, 1);
    }
  }
  poseT = Math.min(9, poseT + dt);
  // 只停住受击姿态，连击与结算继续走原时钟。
  const recovery = Math.max(0, dt - impactHold);
  impactHold = Math.max(0, impactHold - dt);
  eKnock = Math.max(0, eKnock - recovery * 6.5);
  eFlash = Math.max(0, eFlash - recovery * 7.5);
  for (let i = texts.length - 1; i >= 0; i--) {
    const t = texts[i];
    t.life -= dt;
    if (t.life <= 0) { texts.splice(i, 1); continue; }
    if (t.impact && reduceMotion()) continue;
    t.x += t.vx * dt;
    t.y += t.vy * dt;
    t.vy += 90 * dt;
  }
  for (let i = slashes.length - 1; i >= 0; i--) {
    slashes[i].life -= dt;
    if (slashes[i].life <= 0) slashes.splice(i, 1);
  }
  if (shakeAmp > 0) {
    shakeT += dt;
    shakeAmp *= Math.pow(0.0025, dt);
    if (shakeAmp < 0.4) shakeAmp = 0;
  }
  if (flashA > 0) flashA = Math.max(0, flashA - dt * 0.55);
}

export function shakeOffset() {
  if (shakeAmp <= 0 || reduceMotion()) return { x: 0, y: 0 };
  const a = shakeAmp;
  return { x: Math.cos(shakeT * 92) * a, y: Math.sin(shakeT * 71) * a * 0.48 };
}

export function drawFlash() {
  if (flashA <= 0 || reduceMotion()) return;
  g.save();
  g.globalAlpha = flashA;
  g.fillStyle = flashColor;
  fillViewport();
  g.restore();
}

// 坐标原点是纸锋最前端，沿局部 +x 前进。双色折面沿用卡牌的油墨色。
function paperShape(ink: string, ...points: number[]) {
  g.beginPath();
  g.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) g.lineTo(points[i], points[i + 1]);
  g.closePath();
  g.fillStyle = ink;
  g.fill();
}

function drawFold(move: HeroMove, ink: string, p: number) {
  const paper = PRINT.parchment;
  switch (move) {
    case 'ram': case 'bash': case 'drill': case 'drive': case 'lift': case 'hammer':
      drawFlyingTool(move, p, reduceMotion());
      break;
    case 'draw':
      g.translate(-24, 0);
      g.rotate(p * Math.PI);
      for (let i = 0; i < 2; i++) {
        g.rotate(Math.PI);
        g.beginPath();
        g.moveTo(-45, 3);
        g.bezierCurveTo(-40, -52, 25, -53, 39, -6);
        g.bezierCurveTo(9, -31, -17, -34, -45, 3);
        g.fillStyle = ink;
        g.fill();
        paperShape(paper, -20, -22, 7, -32, 27, -20);
      }
      paperShape(paper, 0, -17, 10, 0, 0, 17, -10, 0);
      break;
  }
}

// 汲取和探针采样沿下弧回流；全挡时不会穿盾。
function drawReturn(s: Strike) {
  const age = s.t - s.fly;
  for (let i = 0; i < 3; i++) {
    const u = (age - .028 * i) / .19;
    if (u <= 0 || u >= 1) continue;
    const point = bezPath(s, 1 - u);
    const curve = Math.sin(u * Math.PI);
    g.save();
    g.translate(point.x, point.y + curve * (84 + 13 * i));
    g.rotate(headingAt(s, 1 - u));
    g.globalAlpha *= curve;
    paperShape(s.color, -19, 0, 0, -9, 26, 0, 0, 9);
    paperShape(PRINT.parchment, -19, 0, 0, -9, 12, 0);
    g.restore();
  }
}

function drawHeroArc(s: Strike) {
  if (s.landed && s.dmg > 0 && !reduceMotion()) {
    if (s.siphonTo) drawSiphon(s, s.siphonTo());
    else if (s.kind === 'drain' || s.sample) drawReturn(s);
  }
  if (isRanged(s.move)) return drawRanged(s, s.move, reduceMotion());
  const trailFade = 1 - clamp01((s.t - s.release) / .075);
  if (s.wristTrail && s.wristTrail.length > 1 && trailFade > 0) {
    const first = s.wristTrail[0];
    const last = s.wristTrail[s.wristTrail.length - 1];
    const tint = g.createLinearGradient(first.x, first.y, last.x, last.y);
    tint.addColorStop(0, withAlpha(s.color, 0));
    tint.addColorStop(1, withAlpha(s.color, trailFade * 0.92));
    g.save();
    g.beginPath();
    g.moveTo(first.x, first.y);
    for (const point of s.wristTrail.slice(1)) g.lineTo(point.x, point.y);
    g.strokeStyle = tint;
    g.lineWidth = s.move === 'hammer' ? 10 : s.move === 'lift' ? 7 : 4;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.stroke();
    g.restore();
  }
  if (s.t < s.release) return;
  const fade = 1 - clamp01((s.t - s.fly) / (s.absorbed && !s.dmg ? .035 : .085));
  if (fade <= 0) return;
  const p = clamp01((s.t - s.release) / (s.fly - s.release));
  const progress = p * (1.25 - 0.25 * p);
  for (let i = !reduceMotion() && s.move === 'draw' ? 2 : 0; i >= 0; i--) {
    const u = progress - i * .115;
    if (u < 0) continue;
    const at = bezPath(s, u);
    const size = Math.min(1.25, s.waveScale) * (.55 + .45 * easeOut(u)) * (1 - .21 * i);
    g.save();
    g.translate(at.x, at.y);
    g.rotate(headingAt(s, u));
    g.scale(size, size);
    g.globalAlpha *= fade * (i === 0 ? 1 : .33 / i);
    drawFold(s.move, s.color, u);
    g.restore();
  }
}

function drawEnemyStrike(s: Strike) {
  const head = clamp01((s.t - s.release) / (s.fly - s.release));
  const after = s.t - s.fly;
  const fade = 1 - clamp01(after / 0.105);
  if (fade <= 0 || head <= 0) return;
  if (s.enemyStyle === 'pulse' || s.enemyStyle === 'slam' || s.enemyStyle === 'spray') {
    drawEnemyMarks(s, head, fade);
    return;
  }

  const narrow = s.enemyStyle === 'thrust';
  const tailLen = narrow ? 0.48 : 0.62;
  const tail = Math.max(0, head - tailLen * fade);
  const N = 26;
  const pts: Vec[] = [];
  for (let i = 0; i <= N; i++) pts.push(bezPath(s, tail + (head - tail) * (i / N)));

  const wmax = narrow ? 8 : 26;
  const left: Vec[] = [];
  const right: Vec[] = [];
  for (let i = 0; i <= N; i++) {
    const q = pts[i];
    const qa = pts[Math.max(0, i - 1)];
    const qb = pts[Math.min(N, i + 1)];
    let dx = qb.x - qa.x;
    let dy = qb.y - qa.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    // Taper both ends so the motion reads as a cut, not a moving bar.
    const u = i / N;
    const w = wmax * Math.pow(Math.sin(u * Math.PI), 0.85) * (0.24 + u * 0.76);
    left.push({ x: q.x - dy * w, y: q.y + dx * w });
    right.push({ x: q.x + dy * w, y: q.y - dx * w });
  }

  const a0 = pts[0];
  const a1 = pts[N];
  const grd = g.createLinearGradient(a0.x, a0.y, a1.x, a1.y);
  grd.addColorStop(0, withAlpha(s.color, 0));
  grd.addColorStop(0.5, withAlpha(s.color, 0.34 * fade));
  grd.addColorStop(1, withAlpha(s.color, 0.92 * fade));

  g.save();
  g.beginPath();
  g.moveTo(left[0].x, left[0].y);
  for (const q of left) g.lineTo(q.x, q.y);
  for (let i = right.length - 1; i >= 0; i--) g.lineTo(right[i].x, right[i].y);
  g.closePath();
  g.fillStyle = grd;
  if (narrow) {
    g.strokeStyle = grd;
    g.lineWidth = 2;
    g.stroke();
  }
  g.fill();

  g.beginPath();
  g.moveTo(left[12].x, left[12].y);
  for (let i = 13; i <= N; i++) g.lineTo(left[i].x, left[i].y);
  g.strokeStyle = withAlpha(PRINT.parchment, 0.87 * fade);
  g.lineWidth = narrow ? 1.5 : 2.5;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.stroke();

  g.restore();
}

// A press leaves square impressions, a bell sends pressure rings, and droplets scatter.
function drawEnemyMarks(s: Strike, progress: number, fade: number) {
  for (let i = 0; i < 5; i++) {
    const u = progress - i * 0.093;
    if (u <= 0) break;
    const point = bezPath(s, u);
    g.save();
    g.translate(point.x, point.y);
    g.rotate(headingAt(s, u));
    g.globalAlpha *= fade * (1 - i * 0.15);
    g.strokeStyle = s.color;
    g.fillStyle = s.color;
    g.lineWidth = 2.5;
    if (s.enemyStyle === 'pulse') {
      g.beginPath();
      g.ellipse(0, 0, 5 + u * 7, 12 + u * 22, 0, 0, Math.PI * 2);
      g.stroke();
    } else if (s.enemyStyle === 'slam') {
      const height = 12 + u * 18;
      paperShape(s.color, 0, -height, 0, height, -21, height - 6, -33, -height + 4);
      paperShape(PRINT.parchment, 0, -height, 0, height, -6, height - 2, -6, -height + 1);
    } else {
      const offset = (i % 2 ? -1 : 1) * i * (3 + u * 4);
      g.translate(0, offset);
      g.rotate(.14 * (i - 2));
      paperShape(s.color, 0, 0, -11, -8, -32, 3, -13, 7);
      paperShape(PRINT.parchment, 0, 0, -11, -8, -22, 0);
    }
    g.restore();
  }
}

/** 敌人动作的专属图层：护盾环 / 蓄力光 / 观察环，以及飞向弃牌堆的杂念牌。 */
function drawEnemyMotion() {
  const pose = enemyPose();
  if (pose && (pose.k === 'buff' || pose.k === 'calm')) {
    const pulse = Math.sin(Math.PI * pose.p);
    g.save();
    g.translate(poseAt.x, poseAt.y);
    if (pose.k === 'buff') {
      g.strokeStyle = withAlpha(C.orange, 0.5 * pulse);
      g.lineWidth = 2 + 7 * pulse;
      g.beginPath();
      g.arc(0, 0, 120 + 130 * pose.p, 0, Math.PI * 2);
      g.stroke();
    } else {
      // 观察期：一圈慢慢转的虚线：它在盯着你，但还不动
      g.setLineDash([10, 12]);
      g.rotate(pose.p * 0.8);
      g.strokeStyle = withAlpha(C.cyan, 0.45 * pulse);
      g.lineWidth = 2;
      g.beginPath();
      g.arc(0, 0, 175, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }
    g.restore();
  }

  for (const d of debris) {
    const ms = (d.t - d.delay) * 1000;
    if (ms < 0) continue;
    const enter = clamp01(ms / JAM.reveal);
    const exit = clamp01((ms - JAM.reveal - JAM.hold) / JAM.collect);
    const still = reduceMotion();
    const from = still ? 0 : (1 - enter) ** 3;
    const to = still ? 0 : exit ** 2;
    const scale = 1.14 - .94 * (from + to);
    g.save();
    g.globalAlpha *= still ? enter * (1 - exit) : clamp01((1 - exit) * 6);
    g.translate(
      d.center.x + (d.a.x - d.center.x) * from + (d.b.x - d.center.x) * to,
      d.center.y + (d.a.y - d.center.y) * from + (d.b.y - d.center.y) * to - 280 * to * (1 - to),
    );
    g.rotate(-.42 * from + .55 * to);
    g.scale(scale, scale);
    drawCard(-110, -130, 220, 260, defOf(JUNK_ID), planStrike(JUNK_ID, { noBoost: true }));
    g.restore();
  }
}

export function draw() {
  g.save();
  if (formationFlight) drawDrones(formationFlight, reduceMotion());

  for (const s of strikes) {
    if (s.target === 'enemy') drawHeroArc(s);
    else drawEnemyStrike(s);
  }
  drawEnemyMotion();
  drawGain();

  for (const s of slashes) {
    const t = 1 - s.life / s.max;
    g.save();
    g.translate(s.x, s.y);
    g.rotate(s.angle);
    g.globalAlpha = Math.pow(1 - t, 1.6);
    const len = s.len * (reduceMotion() ? 1 : 0.4 + t * 0.8);
    g.fillStyle = s.color;
    // 分开的刀痕在衰减时仍读成利刃，不会糊成一根光管。
    for (let i = 0; i < 3; i++) {
      const half = len * (0.5 - i * 0.09);
      const lift = -i * 8;
      g.beginPath();
      g.moveTo(-half, lift + 5);
      g.lineTo(half * 0.34, lift - s.width * (1 - t * 0.7));
      g.lineTo(half, lift);
      g.lineTo(-half * 0.18, lift + 3);
      g.closePath();
      g.fill();
    }
    g.restore();
  }

  for (const p of particles) {
    const k = p.life / p.max;
    g.globalAlpha = Math.max(0, Math.min(1, k));
    if (p.shape === 'ring') {
      g.strokeStyle = p.color;
      g.lineWidth = p.thin ? 1.2 : 3 + 5 * k;
      g.beginPath();
      g.arc(p.x, p.y, p.size * (1.35 - k * 0.75), 0, Math.PI * 2);
      g.stroke();
    } else if (p.shape === 'spark') {
      g.strokeStyle = p.color;
      g.lineWidth = Math.max(1, p.size * 0.5);
      g.beginPath();
      g.moveTo(p.x, p.y);
      g.lineTo(p.x - p.vx * 0.02, p.y - p.vy * 0.02);
      g.stroke();
    } else {
      const size = p.size * (0.4 + k * 0.8);
      g.save();
      g.translate(p.x, p.y);
      g.rotate(Math.atan2(p.vy, p.vx));
      g.fillStyle = p.color;
      g.beginPath();
      g.moveTo(-size, -size / 3);
      g.lineTo(size, 0);
      g.lineTo(-size / 3, size / 2);
      g.closePath();
      g.fill();
      g.restore();
    }
  }
  g.globalAlpha = 1;

  for (const t of texts) paintFloat(t);
  g.globalAlpha = 1;
  g.textAlign = 'left';
  g.restore();
}

function paintFloat(t: Omit<typeof texts[number], 'vx' | 'vy'>) {
  const k = t.life / t.max;
  const age = t.max - t.life;
  // 首帧就是峰值，短暂停留后快速收字，留出后续连击的阅读空间。
  const pop = reduceMotion() ? 1 : t.impact
    ? 0.83 + 0.22 * k + (t.impact - 1.05) * (1 - easeOut(clamp01((age - 0.045) / 0.32)))
    : 1 + Math.max(0, k - 0.82) * 1.2;
  g.save();
  g.globalAlpha *= Math.min(1, k * (t.impact ? 3.1 : 2.2));
  g.translate(t.x, t.y);
  g.scale(pop, pop);
  g.font = font(t.size, t.weight, FONT_NUM);
  if (t.impact) g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(2, t.size * 0.12);
  g.strokeStyle = t.impact ? '#2b1716' : 'rgba(0,0,0,.72)';
  g.strokeText(t.text, 0, 0);
  g.fillStyle = t.color;
  g.fillText(t.text, 0, 0);
  g.restore();
}

/** 顶栏在场景切换后仍可见，沿用受击数字的缩放、描边和淡出，独立于战场特效队列。 */
export function drawLifePop(x: number, y: number, delta: number, age: number) {
  const max = .88;
  if (age >= max) return;
  const t = reduceMotion() ? 0 : age / max;
  const loss = delta < 0;
  paintFloat({
    x: x + 36 * t, y: y - 110 * t + 160 * t * t,
    text: loss ? String(delta) : `+${delta}`, color: loss ? '#ff9a92' : '#9ae1ad',
    size: DAMAGE_TEXT, weight: 900, life: max - age, max,
    impact: loss ? damageImpact(-delta) : 1.45,
  });
}

export function clearFx() {
  particles.length = 0;
  texts.length = 0;
  slashes.length = 0;
  strikes.length = 0;
  debris.length = 0;
  shakeAmp = 0;
  flashA = 0;
  poseT = 9;
  heroAttackT = 9;
  gainAge = 9;
  auras.length = 0;
  heroAttack = { move: 'drive' };
  formationFlight = null;
  impulseAge = 1;
  impulseForce = 0;
  finalStrike = true;
  heroReload = 0;
  heroAttackFrom = { charge: 0, sweep: 0 };
  heroHurtT = 9;
  heroHurtFrom = 0.32;
  heroBraceT = 9;
  eLungeT = 9;
  eLungeFrom = eStrikeIndex = eStrikePreviousIndex = 0;
  enemyBeat = enemyAttackTiming('slash', 0);
  heroGuardT = 9;
  enemyGuardT = 9;
  resetWards();
  eKnock = 0;
  impactHold = 0;
  eFlash = 0;
  hFlash = 0;
}
