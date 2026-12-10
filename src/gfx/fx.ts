import { fillViewport, g } from './canvas';
import { C, CARD_PAPER, font, FONT_NUM, PRINT, withAlpha } from './theme';
import { paperFace } from './foreground';
import { roll } from '../core/infra/util';
import { drawArtIcon } from './art/icons';
import { clamp01, easeOut } from './geom';
import { reduceMotion } from './motion';
import { playBattleSound } from './battle-audio';
import { ENEMY_ATTACK, type EnemyAttackStyle } from './foes/motion';
import { FOE_IMPACT_MS, FOE_JAM_GAP_MS, FOE_RECOVERY_MS, foeActionTime } from '../core/combat/foe-timing';
import { heroStrikeTiming } from '../core/combat/hero-timing';

/**
 * 表现层的"后果"。逻辑层只发事件，怎么演由这里决定：
 * 命中要震、数字要弹、答错要红一下。
 */

interface Particle {
  x: number; y: number; vx: number; vy: number;
  life: number; max: number; size: number;
  color: string; grav: number; drag: number; shape: 'chip' | 'spark' | 'ring' | 'shield';
  /** 细线环：默认环是 3–8px 的粗圈，护盾类演出用 1px 才不抢画面。 */
  thin?: boolean;
}

interface FloatText {
  x: number; y: number; life: number; max: number;
  text: string; color: string; size: number; weight: number;
  vx: number; vy: number;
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
  x: number, y: number, text: string, color: string, size = 46, opts: { vy?: number; vx?: number; weight?: number; life?: number } = {},
) {
  texts.push({
    x, y, text, color, size,
    weight: opts.weight ?? 800,
    vx: opts.vx ?? 0,
    vy: opts.vy ?? -60,
    life: opts.life ?? 1.1,
    max: opts.life ?? 1.1,
  });
}

export function damageText(x: number, y: number, n: number, color = '#ff9a92') {
  if (n > 0) floatText(x, y, `-${n}`, color, DAMAGE_TEXT, { vy: -62 });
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
    const a = base + (Math.random() - 0.5) * spread;
    const s = speed * (0.35 + Math.random() * 0.9);
    particles.push({
      x, y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life: (opts.life ?? 0.55) * (0.6 + Math.random() * 0.7),
      max: opts.life ?? 0.55,
      size: (opts.size ?? 5) * (0.6 + Math.random() * 0.9),
      color,
      grav: opts.grav ?? 420,
      drag: 0.92,
      shape: roll() <= 30 ? 'spark' : 'chip',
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

function shieldPrint(x: number, y: number, size: number) {
  if (particles.length >= MAX_P) return;
  particles.push({ x, y, vx: 0, vy: 0, life: 0.44, max: 0.44, size,
    color: PRINT.ward, grav: 0, drag: 1, shape: 'shield' });
}

/* ── 打击 ── */
/* 蓄力 → 冲出 → 光弧 → 命中 → 击退。战斗内的命中由结算事件同步。 */

export type StrikeKind = 'strike' | 'pierce' | 'guard' | 'drain' | 'chain' | 'focus';

interface Vec { x: number; y: number }
interface WardEdge extends Vec { rx: number; ry: number; sweep: number }
interface WardHit { edge: () => WardEdge; breaks: boolean }

interface Strike {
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
let heroAttackTimeScale = 1;
let heroAttackFrom = { charge: 0, sweep: 0 };
let heroHurtT = 9;
let heroHurtFrom = 0.32;
let heroBraceT = 9;
let eLungeT = 9;
let eLungeFrom = 0;
let eStrikeStyle: EnemyAttackStyle = 'slash';
let eStrikeIndex = 0;
let eStrikePreviousIndex = 0;
const ENEMY_CHAIN_SETTLE = 0.036;
const ENEMY_RELEASE_HOLD = 0.04;
let eKnock = 0;
let eFlash = 0;
let hFlash = 0;
let heroGuardT = 9;
let enemyGuardT = 9;
const ward = { hero: 0, enemy: 0 };
const WARD_TARGETS = ['hero', 'enemy'] as const;
const WARD_BREAK_TIME = 0.38;
let heroWardOpening = false;
let heroWardHitT = 9;
let heroWardCracked = false;
let heroWardBreak: { edge: WardEdge; age: number } | null = null;

export function resetWards() {
  ward.hero = ward.enemy = 0;
  heroWardOpening = heroWardCracked = false;
  heroWardHitT = 9;
  heroWardBreak = null;
}

export function updateWards(dt: number, hero: boolean, enemy: boolean) {
  const instant = reduceMotion();
  for (const target of WARD_TARGETS) {
    // Rules can clear block before the projectile lands. Keep the ward through the last absorbing hit.
    const holding = (target === 'hero' ? hero : enemy)
      || ((target === 'hero' || !instant) && strikes.some((s) => s.target === target && s.absorbed > 0 && !s.landed));
    if (target === 'hero') {
      if (holding && heroWardCracked) {
        ward.hero = 0;
        heroWardCracked = false;
      }
      heroWardOpening = holding && !instant;
    }
    if (instant) ward[target] = Number(holding);
    else if (holding) ward[target] = Math.min(1, ward[target] + dt / (target === 'hero' ? 0.24 : 0.14));
    else ward[target] = Math.max(0, ward[target] - dt / 0.32);
  }
}

export function wardPower(target: keyof typeof ward) {
  const k = ward[target];
  return k * k * (3 - 2 * k);
}

export function heroWardMotion() {
  return {
    power: heroWardCracked ? 0 : wardPower('hero'),
    opening: heroWardOpening,
    hit: 1 - smoothProgress(heroWardHitT / 0.24),
    still: reduceMotion(),
  };
}
const HERO_WINDUP = 0.065;
const HERO_RELEASE = 0.108;
const HERO_FOLLOW_THROUGH = 0.144;
const HERO_RECOVERY = 0.295;

function smoothProgress(progress: number): number {
  const k = clamp01(progress);
  return k * k * (3 - 2 * k);
}

function heroAttackPose() {
  const t = heroAttackT;
  if (t < HERO_WINDUP) {
    // 连击从上一挥的姿势收臂蓄力。
    const k = smoothProgress(t / HERO_WINDUP);
    return { charge: heroAttackFrom.charge * (1 - k) + k, sweep: heroAttackFrom.sweep * (1 - k) };
  }
  if (t < HERO_RELEASE) {
    const k = smoothProgress((t - HERO_WINDUP) / (HERO_RELEASE - HERO_WINDUP));
    return { charge: 1 - k, sweep: k };
  }
  return { charge: 0, sweep: 1 - smoothProgress((t - HERO_FOLLOW_THROUGH) / (HERO_RECOVERY - HERO_FOLLOW_THROUGH)) };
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
  return { charge, sweep, lunge: sweep - charge * 0.26, stagger, recoil: Math.max(stagger, brace) };
}

export function enemyLunge(): number {
  const t = eLungeT;
  const timing = ENEMY_ATTACK[eStrikeStyle];
  const { windup, release } = timing;
  const start = enemyChainSettle();
  if (t < start) return eLungeFrom * (1 - smoothProgress(t / start));
  const from = start > 0 ? 0 : eLungeFrom;
  if (t < windup) return from + (-0.3 - from) * smoothProgress((t - start) / (windup - start));
  if (t < release) return -0.3 + 1.3 * smoothProgress((t - windup) / (release - windup));
  const recoveryStart = release + ENEMY_RELEASE_HOLD;
  return 1 - smoothProgress((t - recoveryStart) / (timing.recovery - recoveryStart));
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
  const rest = power * 0.32 * (1 - Math.max(0, lunge));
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

export function heroBlock(at: Vec, n: number, showFx: boolean) {
  heroGuardT = 0;
  if (showFx) gainBlock(at.x, at.y, n);
}

/**
 * 一次打击。光弧按原始段值绘制，命中时按实际扣血与格挡显示反馈。
 */
export function attack(o: {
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
  /** 被格挡全挡下：只画盾环和「全挡下」，不画受伤 */
  blocked?: boolean;
  enemyStyle?: EnemyAttackStyle;
  synced?: boolean;
}) {
  const target = o.target ?? 'enemy';
  const kind = o.kind ?? 'strike';
  const player = target === 'enemy';
  const enemyStyle = o.enemyStyle ?? 'slash';
  const enemyAttack = ENEMY_ATTACK[enemyStyle];
  const timing = heroStrikeTiming(kind, o.hits ?? 1);
  const windup = HERO_WINDUP * timing.timeScale;
  const release = player ? HERO_RELEASE * timing.timeScale : enemyAttack.release;
  const fly = (player ? timing.impact : FOE_IMPACT_MS) / 1000;
  const raw = o.raw ?? (o.dmg ?? 0) + (o.absorbed ?? 0);
  strikes.push({
    t: 0, windup, release, fly,
    // 大伤害继续增大光弧，极高加成时逐渐趋缓，避免光弧盖过战场。
    waveScale: 2 - 1.28 / (1 + raw / 12),
    landed: false,
    synced: o.synced ?? false,
    a: { ...o.from },
    follow: o.follow ?? null,
    wristTrail: player && o.follow && !reduceMotion() ? [] : null,
    b: { ...o.to },
    followTarget: o.followTarget ?? null,
    ward: o.ward ?? null,
    color: o.color ?? C.gold,
    dmg: o.dmg ?? 0,
    absorbed: o.absorbed ?? 0,
    target,
    kind, enemyStyle,
    // 每条弧线抬的高度不一样，两段伤害才不会叠成一条
    arc: player ? 36 + (o.seq ?? 0) % 3 * 23 : enemyAttack.arc,
    seq: o.seq ?? 0,
    blocked: o.blocked ?? false,
  });
  if (player) {
    heroAttackFrom = heroAttackPose();
    heroAttackT = 0;
    heroAttackTimeScale = timing.timeScale;
  } else {
    eLungeFrom = enemyLunge();
    eStrikePreviousIndex = enemyStrikeIndex();
    eStrikeStyle = enemyStyle;
    eStrikeIndex = o.seq ?? 0;
    eLungeT = 0;
  }
}

function bezPath(s: Strike, u: number): Vec {
  const cx = (s.a.x + s.b.x) / 2;
  const cy = Math.min(s.a.y, s.b.y) - (s.kind === 'pierce' ? 24 : s.arc);
  const iu = 1 - u;
  return {
    x: iu * iu * s.a.x + 2 * iu * u * cx + u * u * s.b.x,
    y: iu * iu * s.a.y + 2 * iu * u * cy + u * u * s.b.y,
  };
}

function land(s: Strike) {
  const { x, y } = s.b;
  if (s.ward) {
    const edge = s.ward.edge();
    if (s.ward.breaks) {
      heroWardCracked = true;
      heroWardHitT = 9;
      heroWardBreak = { edge, age: 0 };
      if (!reduceMotion()) burst(edge.x, edge.y, '#b5eaff', 10, { speed: 170, size: 2.8, grav: 210, life: 0.28 });
    } else {
      heroWardHitT = 0;
      ring(edge.x, edge.y, '#a9f7ff', 39, 0.22, true);
      burst(edge.x, edge.y, '#76e7ff', 9, { speed: 170, size: 2.6, life: 0.28 });
    }
  }
  const stopped = s.target === 'hero' ? s.blocked : s.absorbed > 0 && s.dmg === 0;
  // Sound follows the player: enemy attacks are silent until they actually
  // hurt the hero or hit the hero's shield. Hits on the enemy are visual only.
  if (s.target === 'hero' && (stopped || s.dmg > 0)) {
    playBattleSound(stopped ? 'block' : 'hurt', stopped ? s.absorbed : s.dmg, s.seq);
  }
  if (s.target === 'enemy') {
    if (s.absorbed > 0) {
      enemyGuardT = 0.07;
      shieldPrint(x, y, 132);
    }
    eKnock = stopped ? 0.28 : 1;
    eFlash = stopped ? 0 : 1;
    slash(x, y, s.seq % 2 ? Math.PI / 3 : -Math.PI / 3, stopped ? PRINT.ward : '#c6fff3',
      (stopped ? 105 : 165) * s.waveScale);
    burst(x, y, stopped ? PRINT.ward : s.color, 15, { speed: 295, size: 4.5, grav: 280 });
    if (!stopped) burst(x, y, PRINT.parchment, 6, { speed: 210, size: 3, grav: 240 });
    shake(stopped ? 3 : 7);
    if (s.dmg > 0) {
      floatText(x + 44 + (s.seq % 3) * 22, y - 26 - (s.seq % 2) * 24,
        String(s.dmg), '#fff0c2', DAMAGE_TEXT, { vy: -64 });
    }
    if (s.absorbed > 0) floatText(x - 62, y + 24, `吸收 ${s.absorbed}`, C.blue, BLOCK_TEXT, { vy: -42, weight: 700 });
  } else if (s.blocked) {
    // 敌人确实出手了，但被格挡全接住。这里必须演"撞在盾上"而不是"挨了一下"：
    // 否则玩家叠了半天挡，画面上却什么都不发生，会以为这次格挡白叠了。
    heroBraceT = 0;
    heroGuardT = 0.09;
    if (!s.ward) ring(x, y, '#a9f7ff', 39, 0.22, true);
    shake(5);
    floatText(x, y - 30, `全挡下 · ${s.absorbed}`, C.blue, BLOCK_TEXT, { vy: -42, weight: 700 });
  } else if (s.dmg > 0) {
    if (s.absorbed > 0) {
      heroGuardT = 0.07;
      floatText(x + 66, y + 18, `吸收 ${s.absorbed}`, C.blue, BLOCK_TEXT, { vy: -42, weight: 700 });
    }
    heroHurtFrom = Math.max(0.32, heroStagger());
    heroHurtT = 0;
    hFlash = 1;
    const angle = Math.atan2(y - s.a.y, x - s.a.x);
    burst(x, y, '#ffc07a', 19, { angle, spread: 1.85, speed: 290, size: 3.8, grav: 570, life: 0.43 });
    burst(x, y, '#fff2d2', 7, { angle, spread: 1.25, speed: 205, size: 2.8, grav: 435, life: 0.22 });
    ring(x, y, '#ffe2ad', 32, 0.15, true);
    shake(7);
    damageText(x - 18, y - 30, s.dmg);
  }
}

/* ── 语义化特效 ───────────────────────────────────────────── */

function gainBlock(x: number, y: number, n: number) {
  burst(x, y, '#76e7ff', 7, { speed: 85, size: 3, grav: 105, life: 0.38 });
  floatText(x, y - 36, `+${n}`, PRINT.ward, BLOCK_TEXT, { vy: -44, weight: 700 });
}

export function heal(x: number, y: number, n: number) {
  burst(x, y, C.green, 18, { speed: 160, size: 4, grav: -120 });
  floatText(x, y - 40, `+${n}`, C.green, 26, { vy: -54, weight: 700 });
}

/* ── 敌人动作 ── */
/* 五种意图各一小段演出；坐标由调用方注入，这一层不认识场景常量。 */

export type EnemyActKind = 'atk' | 'def' | 'jam' | 'buff' | 'calm';

interface Debris {
  t: number;
  delay: number;
  fly: number;
  a: Vec;
  b: Vec;
  arc: number;
  rot: number;
  landed: boolean;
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
  hitTo: () => Vec; guardedTo: () => WardEdge;
}): number {
  poseKind = 'atk';
  poseAt = { ...o.from };
  poseT = 0;
  poseDuration = (FOE_IMPACT_MS + FOE_RECOVERY_MS) / 1000;
  // 扣血为 0 但确实有格挡吸收，才是"全挡下"；伤害本来就 0 的情况不算。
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
  return poseDuration;
}

export function resolveStrike(target: Strike['target'], seq: number, hit?: { n: number; absorbed: number }) {
  const strike = strikes.find(s => s.target === target && s.synced && s.seq === seq && !s.landed);
  if (!strike) return;
  if (hit) {
    strike.dmg = hit.n;
    strike.absorbed = hit.absorbed;
  }
  strike.t = strike.fly;
  strike.b = strike.followTarget?.() ?? strike.b;
  strike.landed = true;
  land(strike);
}

/** 编排一次敌人非攻击动作，返回演完要多久 —— 调用方拿这个数锁输入。 */
export function enemyAct(o: EnemyActSpec): number {
  poseKind = o.k;
  poseAt = { ...o.from };
  poseT = 0;
  const { from } = o;
  poseDuration = foeActionTime(o.k, o.n) / 1000;

  if (o.k === 'def') {
    enemyGuardT = 0;
    gainBlock(from.x - 128, from.y - 14, o.n);
    return poseDuration;
  }

  if (o.k === 'jam') {
    const n = Math.max(1, Math.round(o.n));
    for (let i = 0; i < n; i++) {
      debris.push({
        t: 0, delay: i * FOE_JAM_GAP_MS / 1000, fly: 0.28,
        a: { x: from.x - 60, y: from.y - 20 },
        b: { x: o.discard.x, y: o.discard.y },
        arc: 190 + Math.random() * 90,
        rot: (Math.random() - 0.5) * 1.2,
        landed: false,
      });
    }
    shake(4);
    return poseDuration;
  }

  if (o.k === 'buff') {
    ring(from.x, from.y, withAlpha(C.red, 0.55), 180, 0.44);
    ring(from.x, from.y, withAlpha(C.orange, 0.4), 240, 0.57);
    burst(from.x, from.y + 100, C.orange, 28, { speed: 150, size: 5, grav: -240, life: 0.54 });
    floatText(from.x, from.y - 70, `攻击 +${o.n}`, C.orange, 36, { vy: -55, weight: 700 });
    shake(5);
    return poseDuration;
  }

  ring(from.x, from.y, withAlpha(C.cyan, 0.32), 165, poseDuration);
  return poseDuration;
}

/* ── 更新与绘制 ───────────────────────────────────────────── */

export function update(dt: number) {
  heroAttackT = Math.min(9, heroAttackT + dt / heroAttackTimeScale);
  heroHurtT = Math.min(9, heroHurtT + dt);
  heroBraceT = Math.min(9, heroBraceT + dt);
  heroWardHitT = Math.min(9, heroWardHitT + dt);
  if (heroWardBreak) {
    heroWardBreak.age += dt;
    if (heroWardBreak.age >= WARD_BREAK_TIME) heroWardBreak = null;
  }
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
    if (!s.landed) {
      if (s.follow) {
        if (s.wristTrail && before < s.windup && s.t >= s.windup) s.wristTrail.push(s.a);
        s.a = s.follow();
        if (s.wristTrail && s.t >= s.windup) s.wristTrail.push(s.a);
      }
      if (s.followTarget) s.b = s.followTarget();
    }
    if (release) {
      s.follow = null;
      if (s.target === 'enemy' && (s.dmg > 0 || s.absorbed > 0)) playBattleSound('thrust', s.dmg + s.absorbed, s.seq);
    }
    if (!s.synced && !s.landed && s.t >= s.fly) { s.landed = true; land(s); }
    if (s.t > s.fly + 0.26) strikes.splice(i, 1);
  }
  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i];
    d.t += dt;
    if (!d.landed && d.t >= d.delay + d.fly) {
      d.landed = true;
      burst(d.b.x, d.b.y, C.purple, 9, { speed: 130, size: 4, grav: 280, life: 0.35 });
    }
    if (d.t > d.delay + d.fly + 0.18) debris.splice(i, 1);
  }
  poseT = Math.min(9, poseT + dt);
  eKnock = Math.max(0, eKnock - dt * 4.2);
  eFlash = Math.max(0, eFlash - dt * 3.4);
  for (let i = texts.length - 1; i >= 0; i--) {
    const t = texts[i];
    t.life -= dt;
    if (t.life <= 0) { texts.splice(i, 1); continue; }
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
  return { x: (Math.random() - 0.5) * a * 2, y: (Math.random() - 0.5) * a * 2 };
}

export function drawFlash() {
  if (flashA <= 0 || reduceMotion()) return;
  g.save();
  g.globalAlpha = flashA;
  g.fillStyle = flashColor;
  fillViewport();
  g.restore();
}

/** 光弧以弯月形离手，扫过的方向留下一道短拖影。 */
function drawHeroArc(s: Strike) {
  const trailFade = 1 - clamp01((s.t - s.release) / 0.075);
  if (s.wristTrail && s.wristTrail.length > 1 && trailFade > 0) {
    const first = s.wristTrail[0];
    const last = s.wristTrail[s.wristTrail.length - 1];
    const tint = g.createLinearGradient(first.x, first.y, last.x, last.y);
    tint.addColorStop(0, withAlpha('#69decb', 0));
    tint.addColorStop(1, withAlpha('#bdfff2', trailFade * 0.82));
    g.save();
    g.beginPath();
    g.moveTo(first.x, first.y);
    for (const point of s.wristTrail.slice(1)) g.lineTo(point.x, point.y);
    g.strokeStyle = tint;
    g.lineWidth = 3.5;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.shadowColor = '#52ebdc';
    g.shadowBlur = 9;
    g.stroke();
    g.restore();
  }
  if (s.t < s.release) return;
  const fade = 1 - clamp01((s.t - s.fly) / 0.14);
  if (fade <= 0) return;
  const p = clamp01((s.t - s.release) / (s.fly - s.release));
  const progress = p * (1.25 - 0.25 * p);
  const at = bezPath(s, progress);
  const tangent = bezPath(s, progress + 0.015);
  const angle = Math.atan2(tangent.y - at.y, tangent.x - at.x);
  const reach = 50 * s.waveScale * (0.62 + 0.38 * easeOut(p));
  const sweep = reach * 0.57;
  const thickness = reach * (s.kind === 'pierce' ? 0.23 : 0.37);

  g.save();
  g.translate(at.x, at.y);
  g.rotate(angle);
  const color = g.createLinearGradient(-sweep - thickness, 0, 1, 0);
  color.addColorStop(0, withAlpha(s.color, 0));
  color.addColorStop(0.7, withAlpha(s.color, 0.60 * fade));
  color.addColorStop(1, withAlpha('#75e9da', 0.9 * fade));
  g.beginPath();
  g.moveTo(-sweep * 1.38, -reach);
  g.quadraticCurveTo(sweep, 0, -sweep, reach);
  g.quadraticCurveTo(sweep - thickness * 2, 0, -sweep * 1.38, -reach);
  g.fillStyle = color;
  g.fill();

  g.beginPath();
  g.moveTo(-sweep * 1.38, -reach);
  g.quadraticCurveTo(sweep, 0, -sweep, reach);
  g.strokeStyle = withAlpha('#dcfff6', 0.94 * fade);
  g.lineWidth = (s.kind === 'pierce' ? 1.8 : 2.4) * s.waveScale;
  g.lineCap = 'round';
  g.shadowColor = '#52ebdc';
  g.shadowBlur = 8;
  g.stroke();
  g.restore();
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

  const narrow = s.kind === 'pierce' || s.enemyStyle === 'thrust';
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
  const heading = Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x);
  for (let i = 0; i < 5; i++) {
    const u = progress - i * 0.093;
    if (u <= 0) break;
    const point = bezPath(s, u);
    g.save();
    g.translate(point.x, point.y);
    g.rotate(heading);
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
      g.strokeRect(-7, -height, 14, height * 2);
      g.fillRect(1, -height + 4, 4, height * 2 - 8);
    } else {
      const offset = (i % 2 ? -1 : 1) * i * (3 + u * 4);
      g.beginPath();
      g.ellipse(0, offset, 9 - i, 5 - i * 0.55, 0.12 * (i - 2), 0, Math.PI * 2);
      g.fill();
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
    const u = (d.t - d.delay) / d.fly;
    if (u < 0 || u > 1) continue;
    const e = u * u;
    const cx = (d.a.x + d.b.x) / 2;
    const cy = Math.min(d.a.y, d.b.y) - d.arc;
    const iu = 1 - e;
    const px = iu * iu * d.a.x + 2 * iu * e * cx + e * e * d.b.x;
    const py = iu * iu * d.a.y + 2 * iu * e * cy + e * e * d.b.y;
    g.save();
    g.translate(px, py);
    g.rotate(d.rot + u * 3.4);
    g.globalAlpha = u > 0.85 ? Math.max(0, (1 - u) / 0.15) : 1;
    paperFace(-20, -28, 40, 56, CARD_PAPER.junk, CARD_PAPER.edge, 2, true);
    drawArtIcon('junk', 0, 0, 28, CARD_PAPER.muted);
    g.restore();
  }
}

function drawWardBreak({ edge, age }: NonNullable<typeof heroWardBreak>) {
  const p = clamp01(age / WARD_BREAK_TIME);
  const fade = (1 - p) ** 1.35;
  const still = reduceMotion();
  const travel = still ? 0 : easeOut(p);
  const { x, y, rx, ry, sweep } = edge;
  const scatter = [0.4, 1, 0.6, 1.05, 0.55, 0.82, 1.14, 0.47];
  const pieces = scatter.length;
  g.save();
  g.lineCap = 'round';
  g.shadowColor = '#8bddff';
  g.shadowBlur = 5;
  for (let i = 0; i < pieces; i++) {
    const offset = (i + 0.5) * (2 / pieces) - 1;
    const a = offset * sweep;
    const half = sweep / pieces * (0.75 + scatter[i] * 0.17) * (still ? 1 : 1 - 0.61 * p);
    const spread = scatter[i];
    g.strokeStyle = withAlpha(i % 2 ? '#def7ff' : '#88cfff', fade * (1 - Math.abs(offset) * 0.37));
    g.lineWidth = (i % 2 ? 1.65 : 2.35) * (1 - 0.48 * p);
    g.save();
    g.translate(x - rx + rx * Math.cos(a) + (4 + rx * spread) * travel,
      y + ry * Math.sin(a) + ry * offset * spread * travel + 13 * p * travel);
    g.rotate((i % 2 ? -1 : 1) * (0.33 + spread * 0.76) * travel);
    g.beginPath();
    g.ellipse(-rx * Math.cos(a), -ry * Math.sin(a), rx, ry, 0, a - half, a + half);
    g.stroke();
    g.restore();
  }
  g.restore();
}

export function draw() {
  g.save();

  for (const s of strikes) {
    if (s.target === 'enemy') drawHeroArc(s);
    else drawEnemyStrike(s);
  }
  if (heroWardBreak) drawWardBreak(heroWardBreak);
  drawEnemyMotion();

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
    if (p.shape === 'shield') {
      const scale = reduceMotion() ? 1 : 1.18 - k * 0.35;
      drawArtIcon('guard', p.x, p.y, p.size * scale, p.color, { alpha: 0.68 });
      drawArtIcon('guard', p.x, p.y, p.size * (scale + 0.22), p.color, { alpha: 0.24 });
    } else if (p.shape === 'ring') {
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

  for (const t of texts) {
    const k = t.life / t.max;
    const pop = k > 0.82 ? 1 + (k - 0.82) * 1.2 : 1;
    g.save();
    g.globalAlpha = Math.min(1, k * 2.2);
    g.translate(t.x, t.y);
    g.scale(pop, pop);
    g.font = font(t.size, t.weight, FONT_NUM);
    g.textAlign = 'center';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(2, t.size * 0.12);
    g.strokeStyle = 'rgba(0,0,0,.72)';
    g.strokeText(t.text, 0, 0);
    g.fillStyle = t.color;
    g.fillText(t.text, 0, 0);
    g.restore();
  }
  g.globalAlpha = 1;
  g.textAlign = 'left';
  g.restore();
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
  heroAttackTimeScale = 1;
  heroAttackFrom = { charge: 0, sweep: 0 };
  heroHurtT = 9;
  heroHurtFrom = 0.32;
  heroBraceT = 9;
  eLungeT = 9;
  eLungeFrom = eStrikeIndex = eStrikePreviousIndex = 0;
  eStrikeStyle = 'slash';
  heroGuardT = 9;
  enemyGuardT = 9;
  resetWards();
  eKnock = 0;
  eFlash = 0;
  hFlash = 0;
}
