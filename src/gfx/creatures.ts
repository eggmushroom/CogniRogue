import type { ArtKey, FoeTpl } from '../core/model/types';
import { g } from './canvas';
import { cut, dot, drawPaperCutout, hatching, inkAccent, joint, layer, lens, line, rivet, vent } from './creature-paper';
import { binder, bookPress, bound, glueBeast, leatherCover, stitchDoll } from './foes/bindery';
import { cardLouse, chiefExaminer, drift, rereader } from './foes/catalogue';
import { ashenCopy, blankLeaf, eraser, forgottenReader, lethe, nightWatch, silencer, whisperer } from './foes/forbidden';
import { carbonRibbon, compositor, duplex, ghostPrint, stereotype } from './foes/periodicals';
import { ENEMY_MOVEMENT } from './foes/motion';
import { strikingPart, type EnemyDrawing, type EnemyMotion } from './foes/pose';
import { bookwormKing, damp, grubQueen, moldCopyist, threadworm } from './foes/stacks';
import { clamp01 } from './geom';
import { isRanged, rangedInk } from './hero-ranged';
import { drawToolHead, launchesTool } from './hero-projectile';
import type { HeroMove, enemyPose } from './fx';
import { PRINT as P, withAlpha } from './theme';

export interface CreaturePose {
  x: number;
  y: number;
  size: number;
  t: number;
  lunge: number;
  recoil: number;
  flash: number;
  guard: number;
}

interface HeroPose extends CreaturePose {
  move: HeroMove;
  wardSource: boolean;
  kick: number;
  load: number;
  plant: number;
  commanding: boolean;
  released: boolean;
  vent: number;
  gain: number;
  charge: number;
  sweep: number;
  stagger: number;
  idleStrength: number;
}

interface WardMotion { power: number; formation: number; hit: number; still: boolean }

/**
 * 立绘材质：影 / 固有 / 受光 / 高光 / 点睛，五档。
 *
 * 整套色阶是**套色版画的油墨**：只用平涂色块，没有渐变，明暗靠"亮面一块硬边色 +
 * 暗面排线"给出来。整体压得比背景亮一档 —— 场景是压暗的墨底，人物要用纸色和
 * 油墨色从里面跳出来，不能沉进去。
 */
const MAT = {
  jade: ['#28433d', '#4d7765', '#8bab91', '#d8d3ab', '#f0e8cd'],
  paper: ['#503c30', '#956f53', '#cda87a', '#ebd8ad', '#f7ebd1'],
  bronze: ['#4c3525', '#9f6f44', '#ca9858', '#e5c689', '#f2dfad'],
  sage: ['#334537', '#5c7c61', '#99ae84', '#d6d7aa', '#ede8c9'],
  plum: ['#49374a', '#825b75', '#b989a2', '#dcb7bf', '#f2dfd3'],
  steel: ['#303945', '#576e7c', '#99adb1', '#ced6c9', '#eee9d9'],
  navy: ['#28364a', '#465e78', '#8499b1', '#becada', '#edebdf'],
  sky: ['#3a5c6f', '#689ab2', '#9fbfc8', '#cce0dc', '#edf1e3'],
} as const;
type Material = typeof MAT.jade | typeof MAT.paper | typeof MAT.bronze | typeof MAT.sage | typeof MAT.plum | typeof MAT.steel | typeof MAT.navy | typeof MAT.sky;
type Point = { x: number; y: number };
type EnemyPose = CreaturePose & Pick<FoeTpl, 'art' | 'type'> & {
  still?: boolean; strikeIndex?: number; action?: ReturnType<typeof enemyPose>;
};
type Rig = ReturnType<typeof rig>;

type Limb = { root: Point; joint: Point; tip: Point };
type Cycle = (rate: number, phase?: number) => number;

// Solve the bend from the grip or planted foot so the two segments never stretch apart.
function bend(root: Point, target: Point, upper: number, lower: number, side: number): Limb {
  const dx = target.x - root.x, dy = target.y - root.y;
  const distance = Math.hypot(dx, dy);
  const length = Math.max(Math.abs(upper - lower) + 0.1, Math.min(distance, upper + lower - 0.1));
  const x = distance ? dx / distance : 1, y = distance ? dy / distance : 0;
  const along = (upper * upper - lower * lower + length * length) / (2 * length);
  const cross = Math.sqrt(Math.max(0, upper * upper - along * along)) * side;
  return {
    root,
    joint: { x: root.x + x * along - y * cross, y: root.y + y * along + x * cross },
    tip: { x: root.x + x * length, y: root.y + y * length },
  };
}

function seal(color: string) {
  cut('M0 -5 4.5 -2.6 4.5 2.6 0 5 -4.5 2.6 -4.5 -2.6Z', color);
  line('M-2 0 0 -2 2 0 0 2Z', P.parchment, 0.6);
}

/** Both combatants are drawn facing right, then the enemy rig is mirrored. */
function rig(o: CreaturePose, facing: number, step: number, hover: number) {
  const attack = clamp01(o.lunge);
  const wind = Math.max(0, -o.lunge);
  return {
    x: o.x + facing * (o.lunge * step - o.recoil * 24 - o.guard * 9),
    y: o.y + Math.sin(o.t * 2) * hover + o.guard * 11 + wind * 16 - attack * 6,
    angle: facing * (attack * 0.18 - wind * 0.44 - o.recoil * 0.11 - o.guard * 0.12),
    facing, scale: o.size / 136,
  };
}

function world(r: Rig, p: Point): Point {
  const x = p.x * r.facing * r.scale;
  const y = p.y * r.scale;
  const c = Math.cos(r.angle), s = Math.sin(r.angle);
  return { x: r.x + c * x - s * y, y: r.y + s * x + c * y };
}

function heroRig(o: CreaturePose): Rig {
  // 机身的升降由髋轴承担，地面坐标只随横向位移变化。
  return { ...rig(o, 1, 58, 0), y: o.y };
}

const HERO_BREATH_PERIOD = 2.75;
const HERO_INHALE_END = 1.08;
const HERO_EXHALE_END = 2.48;
const HERO_ENGINE_PERIOD = HERO_BREATH_PERIOD * 2;
const HERO_ENGINE_START = HERO_INHALE_END + 0.08;
const HERO_PISTON_BEAT = 0.34;
const HERO_EXHAUST = { x: -45, y: -43 };

function heroBreath(t: number) {
  const phase = Math.max(0, t) % HERO_BREATH_PERIOD;
  const inhale = clamp01(phase / HERO_INHALE_END);
  const exhale = clamp01((phase - HERO_INHALE_END) / (HERO_EXHALE_END - HERO_INHALE_END));
  return (Math.cos(exhale * Math.PI) - Math.cos(inhale * Math.PI)) * 0.5;
}

function heroPistonStroke(time: number) {
  if (time < 0 || time >= HERO_PISTON_BEAT * 3) return 0;
  const phase = clamp01((time % HERO_PISTON_BEAT) / 0.24);
  return Math.sin(phase * Math.PI) ** 2;
}

function heroJoints(o: HeroPose) {
  const { charge, sweep, stagger, gain, move } = o;
  const rest = clamp01(1 - Math.max(charge, sweep, stagger, gain, o.recoil, o.guard));
  // 腕、髋和头部由同一对蓄力/释放权重驱动，拖尾也取同一套逆解。
  const lift = move === 'lift' ? sweep : 0;
  const crouch = move === 'lift' ? charge : 0;
  const draw = move === 'draw' ? sweep : 0;
  const drive = move === 'drive' || move === 'drill' ? sweep : 0;
  const rush = move === 'ram' ? sweep : 0;
  const shield = o.wardSource ? sweep : 0;
  const aim = !o.wardSource && isRanged(move) ? charge : 0;
  const { kick, load, plant, commanding } = o;
  const wristRise = move === 'hammer' ? 11 : move === 'lift' ? -8 : move === 'volley' ? 4 : 1;
  // 近臂以肩为轴指向目标，远臂负责架盾、托举或展开阵列。
  let armX = 0, armY = 0, braceX = 0, braceY = 0, tilt = 0;
  if (commanding) {
    armX = 0; armY = -39; braceX = -3; braceY = -14; tilt = -.08;
  } else if (o.wardSource) {
    armX = -19; armY = -22; braceX = 27; braceY = -14; tilt = move === 'bash' ? .15 : -.06;
  } else switch (move) {
    case 'ram': armX = 1; armY = -32; braceX = 18; braceY = -14; tilt = .16; break;
    case 'drill': braceX = 16; braceY = -12; tilt = .03; break;
    case 'volley': armY = -36; braceX = 20; braceY = -18; tilt = -.09; break;
    case 'pulse': armX = 2; armY = -40; braceY = -12; tilt = -.06; break;
    case 'probe': armX = 5; armY = -36; braceX = -9; tilt = .1; break;
    case 'laser': armX = 2; armY = -37; braceX = 22; braceY = -19; tilt = -.12; break;
    case 'heat': armX = -1; armY = -29; braceX = 24; braceY = -21; tilt = -.17; break;
    case 'lightning': armY = -49; braceX = 18; braceY = -9; tilt = .03; break;
    case 'data': armX = -2; armY = -41; braceY = -8; tilt = .04; break;
    case 'matrix': armX = -1; armY = -29; braceX = 24; braceY = -31; tilt = -.06; break;
  }
  const overhead = move === 'hammer' ? charge : 0;
  const idleMotion = o.idleStrength * (1 - o.guard);
  const breath = heroBreath(o.t) * idleMotion;
  const armBreath = heroBreath(o.t - 0.15) * idleMotion;
  return {
    idleMotion, breath,
    rise: 1.2 * rest - breath * 5.1 + o.guard * 2.2 + charge * 5 + sweep * 2 + stagger * 6
      + crouch * 5 - lift * 3 - overhead * 7 - gain * 5 + rush * 8 + load * 4 + plant * 6,
    shift: -2.6 * rest + sweep * 8 - o.guard * 4 - charge * 6 - stagger * 4 - draw * 6 - load * 2 + plant * 3,
    lean: -0.09 - rest * 0.08 - breath * 0.05 + sweep * 0.15 - charge * 0.09 - stagger * 0.24
      + crouch * 0.32 - lift * 0.32 - gain * 0.11 - draw * 0.24 + drive * 0.11 + sweep * tilt - load * .09 + plant * .16,
    head: -0.04 + rest * 0.04 + breath * 0.05 + sweep * 0.03 - o.guard * 0.06 - stagger * 0.16 - gain * 0.19
      - drive * .17 - rush * .28 - shield * .12 + load * .16 - plant * .14,
    attackArm: bend({ x: -15, y: -30 }, {
      x: 20 - rest * 10 - armBreath * 3.4 + sweep * (14 + armX) - charge * 28 + aim * 31 - stagger * 32 - gain * 47 - overhead * 16 - kick * 10,
      y: 2 + rest * 9 + armBreath * 2.2 + sweep * 8 - charge * 10 - stagger * 4 + o.guard * 5
        - overhead * 54 + crouch * 24 - lift * 35 - drive * 44 - draw * 25 - gain * 64 + sweep * armY - aim * 12 - kick * wristRise,
    }, 28, 24, 1),
    guardArm: bend({ x: 9, y: -31 }, {
      x: 38 - rest * 7 - armBreath * 2.2 + o.guard * 3 + sweep * (braceX - 20) - charge * 9 - stagger * 19 + draw * 27 - gain * 11 - shield * kick * 8,
      y: -19 + rest * 8 + armBreath * 1.3 - o.guard * 8 + sweep * (10 + braceY) + stagger * 4 - gain * 42 - draw * 36 - overhead * 28 - shield * 4,
    }, 19, 18, 1),
  };
}

/** 机身绕髋轴摆动，脚保持接地。 */
const WAIST = -8;
const HERO_SOLE_DEPTH = 8;
const HERO_WARD = { rx: 34, ry: 59, sweep: 1.16 };
// 髋轴与肩轴同向投影。近腿在画面左下方支撑，远腿在右前方领步。
const HERO_STANCE = {
  far: { hip: { x: -5, y: 7 }, x: 7, soleY: 54, scale: 0.86, thigh: 20, shin: 27 },
  near: { hip: { x: -17, y: 11 }, x: -23, soleY: 61, scale: 1, thigh: 21, shin: 28 },
};

function heroWardShape(o: CreaturePose, motion: WardMotion) {
  const r = heroRig(o);
  const { power, still, hit } = motion;
  const drift = still ? 0 : Math.sin(o.t * 2.9);
  const size = 0.28 + power * 0.72;
  const bend = still ? 0 : hit;
  return {
    x: r.x + (62 + clamp01(o.lunge) * 5 + drift * 2.2 - bend * 4.5 - (1 - size) * 7) * r.scale,
    y: r.y + (-9 + drift * 2.5) * r.scale,
    scale: r.scale,
    rx: HERO_WARD.rx * (0.89 + size * 0.11 - bend * 0.10),
    ry: HERO_WARD.ry * (0.47 + size * 0.53 + drift * 0.022),
    sweep: HERO_WARD.sweep * size,
  };
}

function heroBodyPoint({ rise, shift, lean }: ReturnType<typeof heroJoints>, p: Point): Point {
  const hy = p.y - WAIST;
  const c = Math.cos(lean), s = Math.sin(lean);
  return {
    x: shift + c * p.x - s * hy,
    y: WAIST + rise + s * p.x + c * hy,
  };
}

function heroPoint(o: CreaturePose, j: ReturnType<typeof heroJoints>, p: Point): Point {
  return world(heroRig(o), heroBodyPoint(j, p));
}

// 腕轴独立于肘轴。绘制机械爪和计算弹道起点必须共用末端位置。
function heroTool(o: HeroPose, j: ReturnType<typeof heroJoints>) {
  const { joint, tip } = j.attackArm;
  const angle = Math.atan2(tip.y - joint.y, tip.x - joint.x);
  const ranged = !o.wardSource && !o.commanding && isRanged(o.move);
  const head = !o.wardSource && launchesTool(o.move) ? o.move : null;
  const deploy = ranged || head ? o.charge * .68 + o.sweep : 0;
  const align = deploy ? clamp01(deploy * 1.5) : 0;
  const axis = angle * (1 - align) - (heroRig(o).angle + j.lean) * align;
  const reach = 5 + deploy * ((head ? 38 : 21) - o.kick * 5);
  const ink = isRanged(o.move) ? rangedInk[o.move] : P.parchment;
  const scanner = o.move === 'matrix' || o.move === 'data';
  return { axis, reach, deploy, ink, head, scanner, released: o.released };
}

export function heroWrist(o: HeroPose): Point {
  const j = heroJoints(o);
  const { tip } = j.attackArm;
  const { axis, reach } = heroTool(o, j);
  return heroPoint(o, j, { x: tip.x + Math.cos(axis) * reach, y: tip.y + Math.sin(axis) * reach });
}

export function heroChest(o: HeroPose): Point {
  return heroPoint(o, heroJoints(o), { x: 4, y: -22 });
}

export function heroWardImpact(o: CreaturePose, motion: WardMotion) {
  const { x, y, scale, rx, ry, sweep } = heroWardShape(o, motion);
  return { x: x + rx * scale, y, rx: rx * scale, ry: ry * scale, sweep };
}

/**
 * 机械肢：细液压上臂 + 粗筒前臂 + 腕环，根部与关节各一颗外露关节球。
 * 替换了 `drawLimb()` 的锥形甲片 —— 敌人的肢体也改用直线 + 关节。
 */
function mechLimb({ root, joint: mid, tip }: Limb, m: Material, width: number, far = false) {
  const seg = (from: Point, to: Point, upper: boolean) => {
    const dx = to.x - from.x, dy = to.y - from.y;
    layer(from.x, from.y, Math.atan2(dy, dx), () => {
      if (upper) {
        cut('M-2 -4 L19 -4 L19 4 L-2 4Z', far ? m[0] : m[1], m[3], 1.1, 0.3);
        cut('M-1 -5.6 L18 -5 L18 -1.6 L-1 -2Z', far ? m[1] : m[3], m[4], 0.9, 0);
      } else {
        cut('M-3 -5 L14 -6.4 L20 -4.6 L20 4.6 L14 6.4 L-3 5Z', far ? m[1] : m[3], m[4], 1.2, 0.34);
        cut('M13.5 -6.4 L20 -4.6 L20 4.6 L13.5 6.4Z', far ? '#9a7444' : P.brass, P.parchment, 0.9, 0);
      }
    }, Math.hypot(dx, dy) / 20, width);
  };
  seg(root, mid, true);
  seg(mid, tip, false);
  joint(mid.x, mid.y, 4.6 * width, far);
  joint(root.x, root.y, 5.2 * width, far);
}

/** 钳口收入前臂后露出的腕座，拳头或钻头离手后仍留在腕轴上。 */
function drawWristSocket(fold: number, ink: string) {
  const { steel, bronze } = MAT;
  layer(0, 0, 0, () => {
    cut('M-6 -5 L-2 -8 H8 L12 -5 V5 L8 8 H-2 L-6 5Z', steel[1], steel[3], 1, .16);
    cut('M-3 -6 L0 -8 H3 V8 H0 L-3 6Z', bronze[2], bronze[4], .8, .12);
    line('M-5 -3 H-3 M-5 3 H-3', steel[3], .9);
    cut('M9 -7 Q16 0 9 7 Q2 0 9 -7Z', steel[0], bronze[4], 1.2, 0);
    inkAccent('M9 -4 Q12 0 9 4 Q6 0 9 -4Z', ink, .85);
  }, fold, fold);
}

function drawClawTool({ reach, deploy, head, ink, scanner, released }: ReturnType<typeof heroTool>) {
  const bronze = MAT.bronze, steel = MAT.steel;
  // 装载头与腕座相接，离手后不再绘制伸缩杆。
  if (head && released) return;
  const socketEnd = head ? 5 + 10 * deploy : reach;
  layer(4, 0, 0, () => {
    cut('M0 -4 H18 V4 H0Z', steel[1], steel[3], .8, .1);
    line('M0 -2 H18', P.parchment, 1.1);
  }, (socketEnd - 4) / 18, deploy);
  if (head) {
    layer(reach, 0, 0, () => drawToolHead(head), .36 * deploy, .36 * deploy);
    return;
  }
  layer(reach, 0, 0, () => {
    cut('M-13 -6 L-6 -9 H-2 L0 -6 V6 L-2 9 H-6 L-13 6Z', bronze[1], bronze[3], 1, .18);
    cut('M-9 -8 H-6 V8 H-9Z', steel[0], steel[3], .75, 0);
    cut('M-3 -7 Q2 0 -3 7 Q-7 0 -3 -7Z', ink, P.parchment, .85, 0);
    if (scanner) {
      for (const sign of [-1, 1]) layer(-8, 0, 0, () => {
        cut('M-3 -7 L-4 -20 L0 -25 L3 -9Z', steel[1], bronze[3], .9, .1);
        line('M0 -10 L-1 -20', ink, 1.7);
      }, 1, sign);
    }
  }, deploy, deploy);
}

function heroArm({ root, joint: elbow, tip }: Limb, far: boolean, power: number, fold: number, tool?: ReturnType<typeof heroTool>) {
  const steel = MAT.steel;
  const bronze = MAT.bronze;
  const metal = steel[far ? 1 : 2];
  const edge = steel[far ? 2 : 3];
  const upperAngle = Math.atan2(elbow.y - root.y, elbow.x - root.x);
  const upper = Math.hypot(elbow.x - root.x, elbow.y - root.y);
  layer(root.x, root.y, upperAngle, () => {
    cut('M-2 -4 L9 -5 L13 -3 L20 -2 L20 3 L10 4 L-2 4Z', steel[1], edge, 0.95, 0.15);
    line('M10 -1 L19 -1', edge, 1.8);
  }, upper / 20);
  joint(root.x, root.y, far ? 4.5 : 6.5, far);

  const angle = Math.atan2(tip.y - elbow.y, tip.x - elbow.x);
  const length = Math.hypot(tip.x - elbow.x, tip.y - elbow.y);
  layer(elbow.x, elbow.y, angle, () => {
    cut('M-4 -5 L1 -9 L11 -9 L19 -5 L20 4 L13 8 L1 8 L-4 4Z', metal, edge, 1.25, 0.27);
    cut('M-2 4 L12 3 L19 -1 L20 4 L13 8 L1 8Z', steel[0], P.ink, 0);
    line('M8 -6 L13 -6 M9 -3 L16 -3', steel[0], 1.15);
  }, length / 20, far ? 0.83 : 1);
  joint(elbow.x, elbow.y, far ? 3.6 : 5, far);

  layer(tip.x, tip.y, tool?.axis ?? angle, () => {
    const slit = 'M3 -1.6 L7 -1.6 L7 1.6 L3 1.6Z';
    cut('M-4 -4 L2 -5 L6 -2 L6 2 L2 5 L-4 4Z', steel[0], edge, 0.9, 0.16);
    if (fold < 1) {
      const open = Math.sin(fold * Math.PI) * .5;
      layer(-5 * fold, 0, 0, () => {
        layer(0, 0, -open, () => cut('M-2 -4 L1 -8 L8 -9 L14 -6 L12 -2 L9 -5 L3 -4 L1 -1Z',
          bronze[far ? 1 : 2], bronze[far ? 2 : 4], 0.9, 0.16));
        layer(0, 0, open, () => cut('M-1 3 L3 3 L8 6 L12 3 L14 6 L10 10 L4 10 L0 7Z', metal, edge, 0.9, 0.16));
      }, 1 - fold, 1 - .72 * fold);
    }
    if (fold > 0) {
      drawWristSocket(fold, tool?.ink ?? P.ward);
      if (tool?.deploy) drawClawTool(tool);
      return;
    }
    cut(slit, steel[0], P.ink, 0);
    inkAccent(slit, '#a7cfb7', power);
  }, far ? 0.82 : 1, far ? 0.82 : 1);
}

/** 以鞋底的接地点反求踝关节，再解反曲膝。 */
function heroLegPose(o: HeroPose, r: Rig, j: ReturnType<typeof heroJoints>, far: boolean) {
  const stance = far ? HERO_STANCE.far : HERO_STANCE.near;
  const hip = world(r, heroBodyPoint(j, stance.hip));
  // 机身可前倾和后坐，支撑脚留在己方站位。
  const step = -o.lunge * 58 / r.scale;
  const footX = stance.x + step + o.guard * 3 - (far ? 1 : 10) * o.stagger + (far ? 13 : -8) * o.plant;
  const lift = o.plant > 0 && far ? Math.sin(Math.PI * clamp01((o.charge + o.sweep) * 1.3)) * 4 : 0;
  const leg = bend(
    { x: (hip.x - r.x) / r.scale, y: (hip.y - r.y) / r.scale },
    { x: footX, y: stance.soleY - HERO_SOLE_DEPTH * stance.scale - lift },
    stance.thigh, stance.shin, 1,
  );
  return { leg, scale: stance.scale };
}

function drawHeroFootShadow({ leg, scale }: ReturnType<typeof heroLegPose>) {
  layer(leg.tip.x + 2 * scale, leg.tip.y + HERO_SOLE_DEPTH * scale, 0, () => {
    const radius = 17;
    const shade = g.createRadialGradient(0, 0, 1, 0, 0, radius);
    shade.addColorStop(0, 'rgba(4, 9, 14, 0.76)');
    shade.addColorStop(0.54, 'rgba(4, 9, 14, 0.55)');
    shade.addColorStop(1, 'rgba(4, 9, 14, 0)');
    g.fillStyle = shade;
    g.beginPath();
    g.arc(0, 0, radius, 0, Math.PI * 2);
    g.fill();
  }, scale, 0.26 * scale);
}

function drawHeroLeg({ leg: { root, joint: knee, tip: ankle }, scale }: ReturnType<typeof heroLegPose>, far: boolean) {
  const steel = MAT.steel;
  const bronze = MAT.bronze;
  const metal = steel[far ? 0 : 1];
  const bevel = steel[far ? 1 : 2];
  const shell = bronze[far ? 1 : 2];
  const rim = bronze[far ? 2 : 3];

  // 踝轴压在宽脚跟上，脚尖的斜面朝向敌方。
  layer(ankle.x, ankle.y, 0, () => {
    cut('M-13 2 L-8 -2 L-3 -4 L4 -4 L12 -1 L17 4 L15 8 L-9 8 L-13 6Z', metal, bevel, 1.1, 0.2);
    cut('M-6 0 L3 -3 L11 -1 L16 3.5 L5 4.5 L-6 3Z', bevel, steel[far ? 2 : 3], 0.8, 0.1);
    cut('M-13 5 L-8 5.5 L15 4.7 L17 4 L15 8 L-9 8 L-13 6Z', steel[0], P.ink, 0);
    line('M8 -1.5 L10 3.9 M12 0 L14 3.6', metal, 0.8);
  }, scale, scale);

  const thigh = Math.hypot(knee.x - root.x, knee.y - root.y);
  layer(root.x, root.y, Math.atan2(knee.y - root.y, knee.x - root.x), () => {
    cut('M-6 -5 L-1 -9 L8 -8 L17 -6 L21 -4 L22 3.5 L16 5.5 L7 7.5 L-2 8 L-6 5Z',
      metal, bevel, 1.15, 0.2);
    cut('M0 -5.5 L7 -6.5 L16 -4.5 L18 -1 L14 2 L7 4 L0 3.5Z', shell, rim, 0.9, 0.15);
  }, thigh / 20, scale);
  const shin = Math.hypot(ankle.x - knee.x, ankle.y - knee.y);
  layer(knee.x, knee.y, Math.atan2(ankle.y - knee.y, ankle.x - knee.x), () => {
    cut('M-3 -5.5 L4 -8 L10 -7.5 L15 -5 L19 -4.5 L22 -2.5 L22 3.5 L18 5.5 L13 5 L7 7 L0 6.5 L-3 4.5Z',
      metal, bevel, 1.1, 0.22);
    cut('M3 -5.5 L9 -5.5 L15 -3.5 L18 -2.8 L17 0.5 L11 1.5 L5 3 L2 0.5Z',
      bevel, steel[far ? 2 : 3], 0.75, 0.12);
    line('M8 4.5 L13 3 L18 2.5', steel[0], 1.15);
  }, shin / 20, scale);
  joint(root.x, root.y, 6.2 * scale, far);
  joint(knee.x, knee.y, 5.8 * scale, far);
  joint(ankle.x, ankle.y, 3.4 * scale, far);
}

export function drawHeroWard(o: HeroPose, motion: WardMotion) {
  const shape = heroWardShape(o, motion);
  drawWard(o, motion, shape, 1);
  // 护板用伸缩臂连接远侧钳口和盾缘，不改变实际格挡值。
  const glow = o.wardSource ? o.charge + o.sweep : 0;
  if (glow <= 0) return;
  const j = heroJoints(o);
  const wrist = heroPoint(o, j, j.guardArm.tip);
  const edge = shape.x + shape.rx * shape.scale;
  const dx = edge - wrist.x, dy = shape.y - wrist.y;
  layer(wrist.x, wrist.y, Math.atan2(dy, dx), () => {
    g.globalAlpha *= glow;
    cut('M0 -3 H24 V3 H0Z', MAT.steel[1], MAT.steel[3], 1, .12);
    line('M1 -1 H23', MAT.bronze[3], 1.4);
  }, Math.hypot(dx, dy) / 24, shape.scale);
  layer(edge, shape.y, 0, () => {
    g.globalAlpha *= glow;
    for (const side of [-1, 1]) layer(-6, 0, 0, () => {
      cut('M-7 1 L-13 -27 L-9 -34 L3 -20 L6 0Z', MAT.steel[1], MAT.bronze[3], 1.3, .18);
      cut('M-7 -25 L1 -18 L4 -6 L-3 -7Z', MAT.steel[2], MAT.steel[3], .8, .12);
      line('M-7 -28 L1 -19 L4 -9', '#a1f2ff', 1.8);
    }, 1, side * (.25 + .75 * glow));
    joint(-6, 0, 7);
    inkAccent(dot(-4, 0, 3.5), '#a1f2ff');
    if (o.move === 'bash' && !o.released) layer(0, 0, 0, () => drawToolHead('bash'), .36 * glow, .36 * glow);
  }, shape.scale, shape.scale);
}

export function drawEnemyWard(o: EnemyPose, motion: WardMotion) {
  if (!motion.power) return;
  const body = enemyBody(o);
  const scale = o.size / 136;
  const rx = 29;
  drawWard(o, motion, {
    x: body.x - o.size * 0.26 + rx * scale, y: body.y, scale, rx,
    ry: 56, sweep: HERO_WARD.sweep * (0.28 + 0.72 * motion.power),
  }, -1);
}

// 沿同一条受击弧面从中心向两端合拢，短暂亮起的棱面随后退回常驻的细边。
function drawWard(o: CreaturePose, motion: WardMotion, shape: ReturnType<typeof heroWardShape>, facing: number) {
  const { power, hit, formation, still } = motion;
  const energy = clamp01(power * (0.70 + o.guard * 0.19) + hit * 0.30);
  if (energy <= 0.02) return;
  const { x, y, scale, rx, ry, sweep } = shape;
  layer(x, y, 0, () => {
    const surface = g.createLinearGradient(rx * 0.48, 0, rx, 0);
    surface.addColorStop(0, withAlpha('#9bd6fa', 0));
    surface.addColorStop(1, withAlpha('#9bd6fa', (0.12 + hit * 0.12) * energy));
    g.beginPath();
    g.ellipse(0, 0, rx, ry, 0, -sweep, sweep);
    g.fillStyle = surface;
    g.fill();

    const edgeY = ry * Math.sin(sweep);
    const edge = g.createLinearGradient(0, -edgeY, 0, edgeY);
    edge.addColorStop(0, withAlpha('#b8e4ff', 0));
    edge.addColorStop(0.26, withAlpha('#cdeeff', 0.8 * energy));
    edge.addColorStop(0.56, withAlpha('#9bd6fa', 0.64 * energy));
    edge.addColorStop(1, withAlpha('#9bd6fa', 0));
    g.strokeStyle = edge;
    g.lineWidth = 1.45 + hit * 1.35;
    g.shadowColor = withAlpha('#82d2ff', 0.46 * energy);
    g.shadowBlur = 6 * scale;
    g.stroke();
    g.shadowBlur = 0;

    const sheenAt = -0.61 + (still ? 0 : Math.sin(o.t * 2.2) * 0.19);
    const sheenStart = Math.max(-sweep, sheenAt - 0.32);
    const sheenEnd = Math.min(sweep, sheenAt + 0.36);
    g.lineCap = 'round';
    if (sheenEnd > sheenStart) {
      const sheen = g.createLinearGradient(0, ry * Math.sin(sheenStart), 0, ry * Math.sin(sheenEnd));
      sheen.addColorStop(0, withAlpha('#edfaff', 0));
      sheen.addColorStop(0.45, withAlpha('#edfaff', 0.48 * energy));
      sheen.addColorStop(1, withAlpha('#edfaff', 0));
      g.strokeStyle = sheen;
      g.lineWidth = 0.9;
      g.beginPath();
      g.ellipse(0, 0, rx - 4, ry, 0, sheenStart, sheenEnd);
      g.stroke();
    }

    if (!still && formation < 1) {
      const reach = Math.min(sweep, HERO_WARD.sweep * clamp01(formation / 0.65));
      const light = clamp01(formation * 10) * clamp01((1 - formation) * 2.4);
      g.shadowColor = '#53c7ff';
      g.shadowBlur = 5 * scale;
      for (const sign of [-1, 1]) {
        g.save();
        g.scale(1, sign);
        for (let i = 0; i < 5; i++) {
          const a = i * HERO_WARD.sweep / 5;
          const b = Math.min(reach, a + HERO_WARD.sweep / 5 - 0.018);
          if (b <= a) break;
          const bright = light * (1 - 0.66 * (reach - b));
          g.beginPath();
          g.ellipse(0, 0, rx, ry, 0, a, b);
          g.ellipse(-5, 0, rx - 3, ry - 6, 0, b, a, true);
          g.closePath();
          g.fillStyle = withAlpha('#55caff', bright * 0.54);
          g.fill();
          g.lineWidth = 0.8;
          g.strokeStyle = withAlpha('#cefbff', bright * 0.82);
          g.stroke();
        }
        g.translate(rx * Math.cos(reach), ry * Math.sin(reach));
        g.fillStyle = withAlpha('#f6ffff', light);
        g.beginPath();
        g.moveTo(0, -6); g.lineTo(2, 0); g.lineTo(0, 6); g.lineTo(-2, 0);
        g.fill();
        g.restore();
      }
    }
  }, facing * scale, scale);
}

/** 缸体埋入背部机壳，只有活塞杆和端盖往复。 */
export function drawHeroPiston(extension: number) {
  const bronze = MAT.bronze;
  const steel = MAT.steel;
  layer(0, 0, 0, () => {
    cut('M-2 -10 L2 -10 L2 0 L-2 0Z', steel[2], steel[3], 0.75, 0.12);
    line('M-0.8 -9 L-0.8 -1', steel[3], 0.8);
  }, 1, extension / 10);
  layer(0, -extension, 0, () => {
    cut('M-4.4 -1 L-2.8 -3 L2.7 -3 L4.4 -1 L3.7 2 L-3.7 2Z',
      bronze[2], bronze[4], 0.85, 0.17);
    line('M-2 -0.5 L2 -0.5', bronze[0], 0.8);
  });
  cut('M-5 -2 L4.6 -2 L5 1 L3.6 6 L-3.6 6 L-5 2Z',
    bronze[1], bronze[3], 0.95, 0.19);
  cut('M-4 -2 L4 -2 L3 0 L-3 0Z', steel[0], bronze[3], 0.7, 0);
}

export function drawHeroExhaust() {
  const bronze = MAT.bronze;
  cut('M12 18 L6 18 Q0 17 -1 11 L-3 2 L3 0 L5 10 Q6 12 10 11 L13 11Z',
    bronze[1], bronze[3], 0.95, 0.16);
  layer(0, 0, -0.32, () => {
    cut('M-4.3 0 L4.3 0 L3.5 3 L-3.5 3Z', bronze[2], bronze[3], 0.8, 0.12);
    cut('M-4.3 0 Q0 -3 4.3 0 Q0 2.6 -4.3 0Z', MAT.steel[0], bronze[4], 0.7, 0);
  });
}

function drawHeroEngine(t: number, motion: number, charge: number, sweep: number) {
  const bronze = MAT.bronze;
  const steel = MAT.steel;
  const run = t % HERO_ENGINE_PERIOD - HERO_ENGINE_START;
  const cylinders = [
    { x: -34, y: -33, height: 9, delay: 0.24 },
    { x: -26, y: -38, height: 12, delay: 0.12 },
    { x: -17, y: -41, height: 10, delay: 0 },
  ];
  layer(HERO_EXHAUST.x, HERO_EXHAUST.y, 0, drawHeroExhaust);
  cut('M-39 -31 L-29 -40 L-16 -44 L-8 -39 L-12 -24 L-23 -11 L-32 -11 L-40 -20Z',
    steel[0], steel[2], 1.15, 0.24);
  cut('M-37 -30 L-25 -38 L-20 -36 L-21 -29 L-34 -20 L-37 -22Z',
    bronze[1], bronze[3], 0.9, 0.2);
  line('M-35 -28 L-29 -32 M-35 -24 L-30 -27', bronze[0], 0.95);
  for (const { x, y, height, delay } of cylinders) {
    const lift = heroBreath(t - delay);
    const pump = heroPistonStroke(run - delay);
    const extension = height + (3.4 * lift + 4.7 * pump) * motion + 8 * charge - 4 * sweep;
    layer(x, y, -0.24, () => drawHeroPiston(extension));
  }
}

/** 排汽从背部阀口向后冲出，随后上浮、扩散。 */
function drawHeroSteam(t: number, outlet: Point, scale: number, strength: number, vent: number) {
  if (vent >= 0) layer(outlet.x, outlet.y, 0, () => {
    for (let i = 0; i < 5; i++) {
      const p = clamp01(vent * 1.4 - i * .1);
      const radius = 3 + p * 8;
      layer(-p * (33 + i * 3), -p * (28 - i * 4), -.5, () => {
        g.globalAlpha *= .68 * Math.sin(p * Math.PI);
        inkAccent(dot(0, 0, 1), P.parchment);
      }, radius, radius * .7);
    }
  }, scale, scale);
  const run = t % HERO_ENGINE_PERIOD - HERO_ENGINE_START;
  const release = 0.28;
  const secondRelease = release + HERO_PISTON_BEAT * 1.3;
  const puffs = 7;
  const spacing = 0.047;
  const lifetime = 0.72;
  if (run <= release || run >= secondRelease + (puffs - 1) * spacing + lifetime || strength <= 0) return;
  layer(outlet.x, outlet.y, 0, () => {
    for (const start of [release, secondRelease]) {
      for (let i = 0; i < puffs; i++) {
        const age = (run - start - i * spacing) / lifetime;
        if (age <= 0 || age >= 1) continue;
        const jet = 1 - (1 - age) ** 3;
        const drift = Math.sin(age * 4.5 + i * 2.1) * Math.sqrt(age);
        const x = -1 - jet * 16 + drift * 5.5;
        const y = -1 - jet * 11 - age * 23 + drift * 4;
        const radius = 2.9 + age * (12 + (i % 2) * 3);
        const opacity = 0.68 * strength * clamp01(age * 30) * (1 - age) ** 1.35 * (1 - i * 0.065);
        layer(x, y, -0.36, () => {
          const mist = g.createRadialGradient(0, 0, 0, 0, 0, radius);
          mist.addColorStop(0, `rgba(245, 238, 218, ${opacity})`);
          mist.addColorStop(0.48, `rgba(220, 224, 218, ${opacity * 0.55})`);
          mist.addColorStop(1, 'rgba(187, 203, 205, 0)');
          g.fillStyle = mist;
          g.beginPath();
          g.arc(0, 0, radius, 0, Math.PI * 2);
          g.fill();
        }, 0.9 + age * 0.28, 1.3 - age * 0.25);
      }
    }
  }, scale, scale);
}

function heroBodyLayer(r: Rig, { rise, shift, lean }: ReturnType<typeof heroJoints>, draw: () => void) {
  layer(r.x, r.y, r.angle, () => {
    layer(shift, WAIST + rise, lean, () => {
      g.translate(0, -WAIST);
      draw();
    });
  }, r.scale, r.scale);
}

export function drawHero(o: HeroPose) {
  const r = heroRig(o);
  const j = heroJoints(o);
  const farLeg = heroLegPose(o, r, j, true);
  const nearLeg = heroLegPose(o, r, j, false);
  // 答错时发射器和目镜暂时变暗。
  const eye = 1 - o.flash * 0.65;
  const strike = clamp01(0.25 + o.charge * 0.72 + o.sweep * 0.44 + o.gain * 0.75) * eye;
  // 蓄力和出手交接时不重复伸钳，只有实际装载部件的手臂换装。
  const fold = clamp01((o.charge + o.sweep) * 1.6);
  const tool = heroTool(o, j);
  const bronze = MAT.bronze;
  const steel = MAT.steel;
  const ceramic = MAT.paper;

  layer(r.x, r.y, 0, () => {
    drawHeroFootShadow(farLeg);
    drawHeroFootShadow(nearLeg);
  }, r.scale, r.scale);
  drawHeroSteam(o.t, world(r, heroBodyPoint(j, HERO_EXHAUST)), r.scale, j.idleMotion, o.vent);

  drawPaperCutout(o, r, () => {
    layer(r.x, r.y, 0, () => drawHeroLeg(farLeg, true), r.scale, r.scale);
    heroBodyLayer(r, j, () => {
      heroArm(j.guardArm, true, 0.12 + o.guard * 0.55, o.wardSource ? fold : 0);

      drawHeroEngine(o.t, j.idleMotion, o.charge, o.sweep);

      // 驱动舱的后壳盖住发动机，底部两侧直接承接髋轴。
      cut('M-32 -28 Q-29 -36 -16 -41 L-2 -41 L12 -35 L18 -25 L15 -11 L13 3 L8 14 L-18 14 L-25 7 L-29 -8Z',
        steel[0], steel[2], 1.25, 0.27);
      cut('M-27 -24 L-20 -33 L-14 -30 L-14 -16 L-20 -6 L-21 5 L-25 4 L-28 -8Z',
        steel[1], steel[2], 0.85, 0.18);
      cut('M-28 -27 L-25 -36 L-15 -42 L-5 -42 L9 -36 L13 -31 L2 -26 L-9 -25 L-19 -19Z',
        bronze[2], bronze[3], 1.05, 0.26);
      line('M-23 -34 L-15 -39 L-7 -39', bronze[4], 1.35);
      cut('M-17 -24 L-7 -30 L8 -29 L15 -23 L11 -12 L4 -6 L-11 -10 L-18 -16Z',
        bronze[0], bronze[2], 0.9, 0.24);
      vent(-3, -15, 5, 2, 2.8, bronze[3]);
      cut(dot(4, -22, 5.6), steel[0], bronze[3], 0.9, 0);
      inkAccent(dot(4, -22, 2.8), '#8dbcb8', eye * (0.7 + j.breath * 0.16));
      if (o.flash > 0) inkAccent(dot(4, -22, 4.4), '#eab579', o.flash * 0.88);
      cut('M-22 0 L-14 -3 L4 -1 L11 4 L6 12 L-7 15 L-20 10Z',
        bronze[1], bronze[3], 0.95, 0.19);
      cut('M-22 0 L-14 -3 L4 -1 L11 4 L2 5 L-16 4Z', bronze[2], bronze[3], 0.7, 0.12);
      line('M-18 7 L-6 9 L5 7.5', bronze[0], 0.9);

      cut('M5 -34 L7 -44 L18 -53 L22 -47 L13 -38 L12 -31Z', steel[0], steel[2], 1, 0.2);
      joint(10, -42, 5);
      layer(16, -53 + o.guard * 2, j.head, () => {
        cut('M-11 0 L-12 -6 Q-11 -11 -5 -13 L8 -14 L18 -10 L23 -4 L22 3 L15 9 L4 12 L-6 7Z',
          bronze[1], bronze[3], 1.25, 0.28);
        cut('M-10 -4 L-8 -9 L-4 -12 L8 -13 L17 -9 L21 -5 L8 -7 L2 -4 L-2 2Z',
          ceramic[3], ceramic[4], 0.85, 0.25);
        cut('M-9 0 L-3 4 L4 11 L-4 8 L-10 4Z', steel[0], steel[2], 0.65, 0.15);
        joint(-6, -1, 2.9);
        lens(12, -1, 8, false, eye);
        inkAccent(dot(13, -2, 1.45), '#d9e4c8', eye);
      });
    });
    layer(r.x, r.y, 0, () => drawHeroLeg(nearLeg, false), r.scale, r.scale);
    heroBodyLayer(r, j, () => heroArm(j.attackArm, false, strike, tool.deploy ? fold : 0, tool));
  }, { pad: 0.95 });
}

/**
 * 记忆的碎片：一张从书上撕下来的残页。
 *
 * 原来画的是一块带棱角的石头，读不出"记忆"。现在正面是羊皮纸：文字行、朱砂边线、
 * 折痕和撕口，脸是一副贴在纸上的面具，碎纸片绕着它飘。
 */
/**
 * 记忆的碎片：一页被撕下来的钢板，钉在一只机械夹爪上。
 * 原版是折纸（圆角多边形 + 毛边），现在改成机器：钢板有厚度、有铆钉、有散热槽，
 * 脸从面具换成一只镜头眼；外缘的撕口保留成直线锯齿。
 */
function shardLens({ attack, guard, wind, wave: w }: EnemyMotion) {
  return strikingPart(20 - guard * 16 - wind * 4 + w(2.2, -0.7) * 2.6, -10 + attack * 5 + w(2.2, -1) * 3,
    (1 - guard) * (0.2 + attack * 0.35) + w(2.2, -1) * 0.16, 6, -5);
}

function shard(m: Material, motion: EnemyMotion) {
  const { attack, wind, lit, wave: w } = motion;
  layer(0, 6, -0.12 - attack * 0.2 + w(2.2) * 0.1, () => {
    // 背板比面板大一圈，露出来的那一圈就是钢板的厚度。
    cut('M-44 32 -36 -6 -20 -40 6 -54 34 -44 50 -12 40 26 12 50 -16 46Z', m[0], m[2]);
    cut('M-38 28 -31 -6 -16 -36 7 -48 30 -39 44 -10 35 22 10 44 -14 40Z', m[3], m[0]);
    // 左上受光的一块硬边亮面
    cut('M-36 26 -29 -5 -15 -33 5 -44 2 -34 -18 -18 -26 26Z', P.parchment, P.ink, 0);
    // 朱砂边线与刻线文字行：越往下越短，下角被撕掉了。
    line('M-20 -34 L-30 28', P.stamp, 1.2);
    line('M-14 -30 L24 -34 M-16 -22 L34 -27 M-18 -14 L38 -20 M-20 -6 L36 -12 M-21 2 L32 -4 M-22 10 L24 5 M-22 18 L14 14', m[1], 0.95);
    // 加强筋：钢板不会像纸那样折出折痕，它靠筋。
    line('M6 -48 L8 44 M-31 -6 L44 -10', m[2], 0.6);
    // 撕口的锯齿
    hatching('M-36 20 -30 26 M-33 12 -28 19 M-30 2 -26 10 M-27 -10 -23 -3 M-22 -22 -18 -14 M-14 -34 -10 -26 M-2 -44 2 -36 M14 -46 16 -38 M26 -42 28 -34', m[1], 0.7);
    // 四角铆钉：纸变成钢板的第一个信号。
    for (const [x, y] of [[-30, 24], [-11, -31], [29, -31], [34, 14]] as const) layer(x, y, 0, rivet);
    vent(-16, 30, 4, 2, 4, m[1]);
  });
  // 头：方盒 + 镜头眼，装在页面上。
  shardLens(motion).paint(() => {
    cut('M-20 -22 -6 -30 12 -30 26 -18 26 6 10 21 -16 17 -28 4Z', m[1], m[3]);
    cut('M-18 -19 -5 -27 11 -27 23 -17 16 -10 4 -9 -2 -2 -13 -4 -21 0Z', m[2]);
    cut('M-25 4 -15 5 -10 10 -3 9 5 15 16 15 10 20 -13 19 -25 4Z', m[0], P.ink, 0);
    lens(6, -5, 9, lit);
    vent(-12, 10, 6, 2, 3.6, m[0]);
    joint(-21, 4, 3.6);
  });
  // 两片飘着的碎钢片：各自带一道刻线，才看得出是从同一页上掉下来的。
  layer(-30 - 8 * wind, -30 + w(2.2, -1.6) * 5, w(2.2, -1.2) * 0.24 - wind * 0.18, () => {
    cut('M-9 13 -6 -6 8 -13 5 3Z', m[3], m[0]);
    line('M-5 4 3 -1 M-6 9 1 5', m[1], 0.7);
    layer(0, -4, 0, rivet);
  });
  layer(32, 34 + w(2.2, -2.3) * 5, w(2.2, -2) * 0.21, () => {
    cut('M-12 -3 13 -14 2 9 -10 14Z', m[3], m[0]);
    line('M-6 2 6 -4 M-7 8 0 4', m[1], 0.7);
    layer(5, -6, 0, rivet);
  });
}

function scribeStaff({ attack, guard, wind, wave: w }: EnemyMotion) {
  const rise = w(1.65) * 2.5;
  // Keep the staff on the outside of the mask as it pivots from upright to a thrust.
  const arm = bend({ x: 18, y: -22 + rise }, {
    x: 36 + attack * 10 - guard * 6 - wind * 8 + w(1.65, -0.7) * 2.6,
    y: -8 - attack * 11 - guard * 7 - wind * 8 + rise,
  }, 16, 16, 1);
  const angle = 0.18 + attack * 1.1 + guard * 0.18 - wind * 0.32 + w(1.65, -1.1) * 0.1;
  return { rise, arm, angle };
}

function scribeStaffOrigin(p: EnemyMotion): Point {
  const { arm, angle } = scribeStaff(p);
  // The inset of the staff head is centered at (2, -39) in the grip's frame.
  return {
    x: arm.tip.x + 2 * Math.cos(angle) + 39 * Math.sin(angle),
    y: arm.tip.y + 2 * Math.sin(angle) - 39 * Math.cos(angle),
  };
}

/** 复习官：兜帽、长袍与提灯。前探时以杖头照向对手。 */
function scribe(m: Material, motion: EnemyMotion) {
  const { attack, guard, lit, wave: w } = motion;
  const { rise, arm: staff, angle } = scribeStaff(motion);
  g.save();
  g.translate(0, 48);
  g.scale(1, 1 - rise / 70);
  g.translate(0, -48);
  // 袍身：一整块梯形钢板，下摆开三个尖角。
  cut('M-20 -30 -33 -22 -43 12 -55 49 -34 44 -26 53 -12 44 7 50 16 40 32 43 24 16 19 -28Z', m[0], m[2]);
  cut('M-28 -13 -36 3 -36 33 -49 45 -30 40 -21 31 -20 2 -10 -15Z M5 -16 21 -10 21 17 27 40 18 33 9 40 12 13Z', m[1], P.ink, 0);
  cut('M-19 -6 -27 8 -25 27 -33 39 -27 34 -23 22 -22 5 -14 -2Z M-13 41 -6 15 -5 4 -3 21 -8 44Z', m[2], P.ink, 0);
  // 下摆的散热槽：布变成钢板的第一个信号。
  vent(-40, 27, -25, 3, 4.6, m[3]);
  vent(-3, 30, 10, 3, 4.6, m[3]);
  // 黄铜下摆边
  line('M-53 47 -35 42 -26 50 -12 41 6 47 16 37 30 40', P.brass, 0.8);
  // 腰带 + 带扣 + 垂下的朱砂绦带
  cut('M-22 0 -4 5 21 2 20 9 -4 12 -21 7Z', P.black, P.brass);
  line('M-19 3 -10 5 -8 5 M-2 5 17 5', m[3], 0.64);
  cut('M-6 9 0 9 1 26 -2.5 29 -6 26Z', P.stamp, P.ink, 0.8);
  line('M-3 12 -3 24', P.cord, 0.7);
  // 肩甲：两片斜切钢板，铆钉钉在胸壳上。
  cut('M-20 -36 -35 -32 -43 -23 -36 -15 -24 -9 -7 -9 3 -12 29 -22 25 -28 17 -34Z', m[2], m[3]);
  line('M-40 -23 -32 -17 -23 -13 -6 -13 1 -16 24 -23', m[0], 0.85);
  for (const [x, y] of [[-36, -24], [-25, -15], [14, -22], [22, -26]] as const) layer(x, y, 0, rivet);
  g.restore();
  // 兜帽下面露出复习官的面罩。
  layer(5 - guard * 4, -27 + guard * 5 + rise, attack * 0.13 + w(1.15, -0.6) * 0.1, () => {
    cut('M-4 8 8 8 8 16 -4 16Z', P.black, P.brass, 0.9, 0);
    cut('M-24 -3 -24 -30 -14 -40 6 -41 22 -33 24 -8 14 10 1 15 -16 11Z', m[0], m[3]);
    cut('M-22 -5 -22 -29 -13 -38 3 -39 -9 -31 -18 -1Z', m[2], P.ink, 0);
    cut('M-10 -23 1 -29 7 -30 20 -23 23 -18 21 -12 17 -2 8 6 -1 1 -3 -8 -12 -14Z', m[3]);
    lens(9, -17, 6.5, lit);
    vent(-8, -3, 3, 2, 3.6, m[0]);
  });
  mechLimb(staff, m, 0.81);
  layer(staff.tip.x, staff.tip.y, angle, () => {
    cut('M-4 27 -3 -41 2 -42 5 27 1 34Z', P.brass);
    // 杖头是一盏探照灯：铜框、镜筒、一粒灯芯。中心仍在 (2, -39)，特效落点不变。
    cut('M-10 -38 -5 -50 8 -50 14 -41 11 -29 -1 -27 -10 -32Z', P.brass);
    cut('M-6 -38 -2 -46 6 -46 10 -40 8 -32 0 -30 -6 -33Z', m[2], P.ink, 0.9);
    cut('M-3 -37 0 -43 5 -43 7 -39 5 -33 1 -32 -3 -34Z', '#05080b', P.ink, 0);
    inkAccent('M-1.5 -37.5 0.5 -42 4.5 -42 5.5 -38.5 4 -34 1 -33.5 -1.5 -35.5Z', '#ead09c', lit ? 1 : 0.5);
    line('M-6 -38 10 -40 M0 -46 0 -30', P.ink, 0.55);
    line('M-2 -28 -1 -9 M1 8 2 26', m[3], 0.85);
    cut('M-7 -5 8 -6 10 1 3 7 -7 6 -10 2Z', m[1], m[3]);
    line('M-6 -2 5 -3 M-6 1 6 0 M-5 4 4 3', m[3], 0.65);
  });
}

/**
 * 饕餮书虫：铰接体节推着巨口前进，颌间叼着一本书。
 */
function devourerHead({ attack, wind, guard, wave: w }: EnemyMotion) {
  const pulse = w(2.8, 0.45);
  return strikingPart(38 + attack * 13 - wind * 12 - guard * 21 + pulse * 2.5,
    -5 - attack * 4 - wind * 7 + guard * 9 + pulse * 3.5, guard * 0.7 - wind * 0.17 + pulse * 0.1, 45, 3);
}

function bookDevourer(m: Material, motion: EnemyMotion) {
  const { attack, wind, guard, wave: w } = motion;
  for (let i = 4; i >= 0; i--) {
    const pulse = w(2.8, -i * 0.9);
    const step = w(3.5, -i * 1.4);
    layer(26 - i * (17 - 2.8 * wind) + attack * (5 - i) * 1.9 + pulse * 2,
      10 + i * i * 0.76 - attack * i * 2 - guard * i * 2 + pulse * 3.5,
      -0.1 - i * 0.15 + guard * 0.3 + pulse * 0.12, () => {
      for (const side of [-1, 1]) {
        const leg = bend({ x: side * 10, y: 11 }, { x: side * 12 + step * 4, y: 27 - pulse * 3 }, 10, 10, side);
        mechLimb(leg, m, 0.48, side < 0);
      }
      // 一节体节：八边形钢壳 + 顶部散热槽。
      cut('M-17 6 -22 -10 -14 -24 4 -30 20 -20 20 -3 14 14 2 22 -12 20Z', m[1], m[3]);
      cut('M-18 -10 -15 -22 3 -28 17 -20 12 -14 -3 -13 -12 -6Z', m[2]);
      cut('M-15 -14 -12 -22 2 -26 10 -21 -4 -21 -14 -12Z', m[3], P.ink, 0);
      cut('M-12 7 2 11 15 -4 13 12 2 18 -8 19Z', m[0], P.ink, 0);
      // 把背甲叠成翻卷的旧书页，下面露出钉成一排的装订孔。
      line('M-18 -10 L-15 -20 3 -26 17 -19 M-17 -8 L-13 -18 3 -23 15 -17 M-15 -6 L-12 -15 2 -20 12 -16', m[0], 1.1);
      inkAccent(dot(-7, 13, 1.35) + dot(-2, 14, 1.35) + dot(3, 13, 1.35), m[3]);
      vent(-8, -3, 8, 3, 4, m[2]);
      layer(-14, -18, 0, rivet);
    }, 1 - i * 0.095, 1 - i * 0.095);
  }
  // 口中叼着书，颌片会合拢。
  devourerHead(motion).paint(() => {
    cut('M-20 -10 -18 -24 -6 -28 16 -28 26 -16 30 2 24 14 12 22 -6 22 -18 12Z', m[2], m[3]);
    cut('M-18 -10 -16 -22 -5 -25 13 -25 21 -17 2 -23 -12 -10 -16 0Z', m[3], P.ink, 0);
    cut('M-8 16 2 10 4 1 13 12 24 12 18 22 3 21Z', m[1], P.ink, 0);
    cut('M3 -19 16 -25 32 -16 38 -5 40 9 31 20 8 20 0 8Z', m[0]);
    inkAccent(dot(12, -17, 3.2), m[3]);
    layer(28 - 7 * attack, 9, -0.4 - 0.18 * guard + 0.44 * attack, () => {
      cut('M-9 -8 L9 -10 14 -5 14 11 -7 14 -9 8Z', '#986843', P.parchment, 1, 0.2);
      inkAccent('M-5 -5 L10 -7 11 9 -5 12Z', '#ead7a4');
      line('M-4 0 L10 -2 M-4 4 L10 2 M-4 8 L10 6', m[1], 1.25);
    });
    for (const side of [-1, 1]) {
      layer(12, side * 4 + 1, side * (0.31 + wind * 0.33 - attack * 0.26 + w(3.5, 0.2) * 0.08), () => {
        cut('M-11 -4 L0 -11 13 -14 30 -10 40 -4 39 3 30 1 26 8 20 3 14 10 8 4 -4 9Z', m[2], m[3]);
        inkAccent('M4 7 L14 1 20 3 26 0 39 0 39 3 30 1 26 8 20 3 14 10 8 4 -4 9Z', '#efdbac');
        line('M0 -8 L13 -12 29 -8 M-7 4 L2 0', m[3], 1.35);
      }, 1, side);
    }
  });
}

/** 蠹蛾：折页般的双翅从胸节打开。 */
function mothChest({ attack, wind, wave: w }: EnemyMotion) {
  return strikingPart(10 + attack * 12, -10 + 4 * wind, -attack * 0.25 + w(3.4, -0.55) * 0.1, 18, 2);
}

function moth(m: Material, motion: EnemyMotion) {
  const { attack, wind, guard, wave: w } = motion;
  const wing = w(6.8) * 0.24 + guard * 0.72 + wind * 0.45 - attack * 0.45;
  for (const side of [-1, 1]) {
    layer(-6 + side * 4, -8, side * wing, () => {
      // 前翅：一片多边形钢叶。
      cut('M2 -5 -12 -38 -42 -66 -60 -58 -70 -48 -60 -40 -62 -26 -50 -19 -48 -7 -27 -4 -17 11Z', m[1], m[3]);
      cut('M-58 -53 -46 -56 -32 -46 -16 -31 -9 -13 -26 -24 -36 -24 -49 -26 -47 -34 -57 -41Z', m[2]);
      cut('M-58 -53 -46 -55 -30 -43 -44 -50 -53 -49 -51 -42 -58 -45Z', m[3], P.ink, 0);
      // 翅脉 → 加强筋
      line('M-56 -49 -28 -44 -12 -13 M-49 -38 -37 -37 -29 -31 M-45 -29 -37 -31 -31 -29 M-36 -43 -36 -37 -33 -35 M-28 -38 -26 -30 M-24 -31 -19 -23', m[0], 0.8);
      // 翅上的眼斑 → 一只散热孔
      layer(-36, -21, 0.4, () => {
        cut(dot(0, 0, 9.5), m[0], m[3], 0.9);
        vent(-5, -3, 5, 3, 3, m[3]);
      });
      // 后翅：跟着前翅动，但慢半拍。
      layer(-12, 1, w(6.8, -1.25) * 0.21 + guard * 0.14, () => {
        g.translate(12, -1);
        cut('M-17 2 -34 -17 -48 -14 -55 -12 -50 -4 -44 1 -53 7 -57 14 -47 19 -43 25 -34 23 -33 29 -29 31 -20 27 -12 19Z', m[2], m[3]);
        cut('M-47 -7 -32 -10 -18 9 -35 2 -49 8 -43 1 -47 -7Z M-48 16 -37 12 -28 18 -40 17 -42 22Z', m[3], P.ink, 0);
        line('M-50 9 -35 3 -20 10 M-43 16 -34 12 -24 15 M-35 17 -33 23 M-27 17 -28 26', m[0], 0.8);
        hatching('M-47 11 -50 15 M-43 10 -47 17 M-39 10 -43 16 M-34 9 -37 14 M-31 10 -33 14 M-30 21 -31 26 M-25 18 -26 25', P.ink, 0.77);
      });
      // 翅根的铰链
      joint(-8, -1, 4.2, side < 0);
    }, side * (0.88 + w(6.8, -0.35) * 0.12 - 0.36 * wind + 0.16 * attack), 1);
  }
  // 身体：分节的钢壳。
  cut('M-12 -9 -7 -19 3 -18 18 -12 19 6 14 22 3 35 -9 31 -16 12 -17 1Z', m[0], m[3]);
  cut('M-9 10 0 13 12 8 9 16 0 22 -9 19Z M-6 24 0 26 7 23 1 32Z', m[2]);
  line('M-13 6 15 2 M-14 15 14 12 M-10 24 9 21', m[3], 0.8);
  hatching('M-13 11 -9 14 M-13 14 -9 17 M-11 20 -6 22 M-9 23 -6 26 M-3 15 0 18 M2 15 4 17 M5 14 8 15', m[3], 0.73);
  // 胸节与触角。
  mothChest(motion).paint(() => {
    cut('M-14 -8 -12 -20 0 -21 16 -21 20 -9 21 2 12 7 5 11 -10 9Z', m[2], m[3]);
    line('M-5 -18 -11 -34 -18 -38 M7 -19 11 -31 20 -34', m[3], 1.1);
    cut(dot(-17.5, -37.5, 2), P.stamp, P.ink, 0.7, 0);
    cut(dot(19.5, -33.5, 2), P.stamp, P.ink, 0.7, 0);
    inkAccent('M-5 -12 L5 -14 11 -9 4 -5 -3 -6Z', m[0]);
  });
}

/** 编目者：档案柜的分类牌、抽屉和柜脚组成轮廓。 */
function catalogueDrawer({ attack, wind, guard, strikeIndex, wave: w }: EnemyMotion, side: number, row: number) {
  const lead = (strikeIndex + 2) % 4;
  const creep = Math.max(0, w(2.7, -row * 0.9 + side)) ** 2 * 5;
  const thrust = side > 0 ? attack * Math.max(1, 24 - 9 * Math.abs(lead - row)) - wind * (row === lead ? 8 : 0) : 0;
  return strikingPart(side * (25 - guard * 8 + creep) + thrust, -27 + row * 15, side * (0.02 + attack * 0.08), 16, 0);
}

function catalogue(m: Material, motion: EnemyMotion) {
  const { attack, guard } = motion;
  for (const side of [-1, 1]) {
    layer(side * (39 - attack * 7), 39, side * (0.05 - attack * 0.35 + guard * 0.1), () => {
      cut('M-12 -3 12 -4 16 9 11 17 17 22 -17 22 -20 17 -14 7Z', m[1], m[3]);
      line('M-15 16H10 M-11 8H11 M-6 1H9', m[3], 0.6);
      joint(0, 4, 4.4, side < 0);
    }, side, 1);
  }
  cut('M-52 -36 -47 -49 -34 -49 -34 -57 -15 -57 -15 -63 14 -63 14 -57 32 -57 32 -49 45 -49 52 -37 49 33 38 48 -41 48 -52 34Z', m[0], m[3]);
  cut('M-51 -34 -40 -40 -41 34 -52 32Z M40 -38 51 -33 49 33 40 36Z', m[1], m[3], 0.8);
  hatching('M-48 -28 -44 -32 M-49 -18 -43 -23 M-49 -8 -43 -13 M-49 2 -43 -3 M-49 12 -44 7 M-50 22 -44 17 M42 -25 48 -20 M43 -13 49 -8 M43 0 49 5 M42 13 48 18 M42 25 47 29', m[4], 0.65);
  cut('M-55 34 -38 32 38 32 54 34 56 46 42 50 -42 50 -56 46Z', m[1], m[3]);
  line('M-46 -36H46 M-40 -43H40 M-48 43H48 M-24 -54H24', m[4]);
  // 柜顶的散热格栅
  vent(-22, -60, 20, 2, 2.6, m[4]);
  for (const side of [-1, 1]) {
    layer(side * 37, 40, 0, () => {
      inkAccent('M-13 -5 H13 L10 7 H-10Z', m[0]);
      line('M-9 -2 H9 L7 4 H-7Z M-3 1 H3', m[3], 1.15);
      inkAccent(dot(-6, 1, 1.5) + dot(6, 1, 1.5), m[4]);
    });
  }
  // 锁孔：底座上唯一一处"能开"的暗示。
  cut('M-2.2 38 A2.2 2.2 0 1 0 2.2 38 A2.2 2.2 0 1 0 -2.2 38Z', P.black, P.brass, 0.7);
  cut('M-1 39 1 39 1.7 44 -1.7 44Z', P.black, P.ink, 0);
  for (const x of [-46, 46]) for (const y of [-32, 30]) layer(x, y, 0, rivet);
  for (const side of [-1, 1]) {
    for (let row = 0; row < 4; row++) {
      catalogueDrawer(motion, side, row).paint(() => {
        cut('M-18 -6 18 -6 18 6 15 8 -18 7Z', row % 2 ? m[1] : m[2], m[3], 0.85);
        // 面板上缘受光：抽屉才有厚度。
        cut('M-17 -5.4 17 -5.4 17 -3.6 -17 -3.6Z', m[3], P.ink, 0);
        // 标签框 + 卡片 + 拉手
        cut('M-9 -4 9 -4 9 3 -9 3Z', P.black, P.brass, 0.7);
        cut('M-7.4 -2.8 7.4 -2.8 7.4 1.8 -7.4 1.8Z', P.parchment, P.ink, 0);
        line('M-5 -1H3 M-3 0.8H5', P.stamp, 0.65);
        cut('M-4 4.2 4 4.2 4 6.2 -4 6.2Z', P.brass, P.ink, 0.6);
        // 面板两侧的散热槽
        vent(-16, -2, -11, 3, 2.6, m[3]);
        vent(11, -2, 16, 3, 2.6, m[3]);
      });
    }
  }
  // 顶部是档案柜的分类牌。
  layer(0, -42, attack * 0.16, () => {
    cut('M-18 6 L-18 -7 -13 -10 13 -10 18 -7 18 6Z', m[3]);
    line('M-10 -5 L10 -5 M-10 -1 L7 -1 M-10 3 L3 3', m[0], 1.35);
  });
}

/** 压印之主：压板沿导轨滑动，机箱和两足承重。 */
function pressHead({ attack, wind, guard, wave: w }: EnemyMotion) {
  return strikingPart(5, -15 + 32 * attack - 12 * wind - 7 * guard + Math.max(0, w(2.9)) ** 2 * 7, 0, 10, -4);
}

function press(m: Material, motion: EnemyMotion) {
  const { attack, guard, wave: w } = motion;
  cut('M-57 27 -45 -9 -32 -24 28 -24 45 -8 54 28 43 42 -43 42Z', m[0], m[3]);
  for (const side of [-1, 1]) {
    layer(side * (33 - guard * 4), 23, side * (-guard * 0.12 + w(2.9, side) * 0.025), () => {
      cut('M-11 -14 13 -15 19 -2 8 15 17 22 17 27 -14 28 -17 21 -10 10 -16 -2Z', m[1], m[3]);
      line('M-12 23H12 M-8 12 8 11 M-11 3 13 2', m[2]);
      joint(0, -4, 5, side < 0);
      layer(0, -2, 0, () => seal(m[3]));
    });
  }
  cut('M-44 8 -44 -35 -34 -43 33 -43 44 -34 44 8 35 17 -35 17Z', m[1], m[3]);
  cut('M-53 -43 -41 -51 42 -51 53 -43 42 -33 -41 -33Z', m[2], m[3]);
  line('M-37 -46H37', P.brass, 1.6);
  for (const side of [-1, 1]) {
    layer(side * 38, -12, 0, () => {
      inkAccent('M-4 -19 H4 L3 22 H-3Z', m[0]);
      line('M-2 -18 V17 M2 -18 V17', m[3], 1.25);
      line('M-2 -13 H2 M-2 -7 H2 M-2 -1 H2 M-2 5 H2 M-2 11 H2', P.brass, 1.05);
    });
  }
  cut('M-33 -26H32 V8 H-33Z', m[0], m[2], 0.8);
  line('M-29 -21H29 M-28 4H28 M-29 7H29', m[2], 1);
  for (const x of [-43, 43]) layer(x, -43, 0, rivet);
  hatching('M-35 -45 -30 -38 M-30 -45 -25 -38 M-25 -45 -20 -38 M-20 -45 -15 -38 M20 -45 25 -38 M25 -45 30 -38 M30 -45 35 -38 M-35 -12 -24 -19 M-35 -7 -24 -14 M-35 -2 -24 -9 M27 -5 35 -11 M27 0 34 -5 M26 5 34 0', m[3], 0.55);
  vent(-26, -14, 26, 4, 4.2, m[2]);
  pressHead(motion).paint(() => {
    cut('M-8 -43 6 -43 6 -18 19 -11 19 -3 -20 -3 -20 -11 -8 -18Z', m[3]);
    line('M-4 -41V-19 M-4 -36H2 M-4 -30H2 M-4 -24H2 M-15 -7H15 M-11 -11H10', m[0]);
    inkAccent('M-17 -7 L-12 -4 H12 L16 -7 H13 L10 -5 H-10 L-13 -7Z', P.brass);
  });
  layer(36 - guard * 6, 7 + guard * 4, attack * 0.065, () => {
    cut('M-11 -12 16 -10 23 -3 21 8 4 14 -13 6Z', m[0], m[3]);
    inkAccent('M-5 -4 L17 -4 13 1 -7 1Z', m[2]);
    line('M-6 6 4 9 14 6', m[2]);
    layer(-6, -6, 0, rivet);
  });
}

function ward(o: CreaturePose, r: Rig) {
  // Leave room for the forward silhouettes of jaws and blades, which vary by rig.
  const p = o.guard;
  if (p <= 0) return;
  layer(r.x, r.y, r.angle, () => {
    g.globalAlpha *= Math.min(1, p * 2);
    for (const i of [-1, 0, 1]) {
      layer(76 - p * 10 - Math.abs(i) * 8, i * (28 + (1 - p) * 13), i * (0.51 - p * 0.29), () => {
        cut('M-5 -14 1 -18 8 -10 8 10 1 18 -5 14 -8 0Z', P.wardDark, P.ward);
        line('M3 -13 5 -8V9 L2 14 M-5 -2H1', P.ward, 0.9);
      });
    }
  }, r.scale * r.facing, r.scale);
}

/**
 * 索引纸鸢：一架骨架外露的机械风筝。
 * 原版的翼面是纸三角，现在改成钢叶 + 外露的翼梁；机身是六边形钢壳，
 * 尾部是一串铰接的尾节，尾巴上的朱砂书签换成带关节的尾翼。
 */
function indexkite(m: Material, { attack: a, wind, guard: d, wave: w }: EnemyMotion) {
  layer(-24, 8, w(4) * 0.18 + wind * 0.28 - a * 0.28, () => {
    line('M4 0 -34 1 -22 25 -47 46', P.brass, 1.5);
    cut('M-19 16 -33 16 -27 26 -30 34 -16 32 -22 24Z M-37 34 -49 35 -45 41 -44 50 -33 47 -39 41Z', P.stamp);
    joint(-22, 25, 3.2);
    joint(-40, 41, 2.8);
  });
  for (const side of [-1, 1]) {
    layer(0, 0, side * (a * 0.13 - d * 0.81 + wind * 0.24 + w(3.2, side * 0.5) * 0.1), () => {
      cut('M-37 0 -11 -43 9 -43 9 -36 52 0 6 -6Z', m[3], P.brass);
      cut('M-36 -1 -10 -41 -6 -34 6 -6Z M-4 -37 9 -36 48 -2 16 -16 -4 -37Z', m[2], P.ink, 0);
      // 翼梁：两根加强筋从翼根撑到翼尖。
      line('M-32 -2 6 -6 -8 -34 44 -4 M-21 -14 -10 -16 M-18 -20 -12 -21 M5 -31 17 -21 M7 -24 24 -15', m[1], 1.1);
      hatching('M-19 -7 -8 -11 M-17 -4 -5 -9 M18 -13 24 -9 M23 -13 29 -8', P.ink, 0.62);
      layer(-9, -34, 0, rivet);
      layer(38, -4, 0, rivet);
      joint(-2, -6, 4, side < 0);
    }, 1, side * (1 + 0.15 * wind - 0.4 * a));
  }
  cut('M-40 0 3 -9 52 0 4 9Z', m[0], m[2]);
  vent(-24, -2, 26, 2, 4, m[2]);
  layer(16, 0, 0, () => seal(P.stamp));
}

/** 打孔兽：两枚冲头安装在上臂，合向底部的承纸板。 */
function puncherArm({ attack, wind, guard, wave: w }: EnemyMotion) {
  return strikingPart(-36, 20, -0.12 + attack * 0.14 - wind * 0.32 + guard * 0.16 + w(2.55) * 0.075, 71, 3);
}

function puncher(m: Material, motion: EnemyMotion) {
  cut('M-45 23 -15 11 42 14 50 23 40 37 -31 40 -47 34Z', m[0], m[2]);
  cut('M-42 24 -10 17 46 21 37 29 -32 32Z', m[2], m[3]);
  line('M-38 34 35 31 M-34 38V44 H-18 L-14 37 M27 35V43 H39 L43 31', m[3], 2);
  vent(-30, 22, 20, 2, 3.4, m[0]);
  puncherArm(motion).paint(() => {
    // 打孔臂：粗筒机身 + 顶上的散热槽 + 方头冲头。
    cut('M-6 3 -10 -18 -2 -40 16 -45 70 -31 90 -18 90 -8 72 -5 18 -13 10 2Z', m[1], m[2]);
    cut('M-2 -35 16 -40 68 -27 82 -19 73 -16 21 -26 7 -23Z', m[2], m[3]);
    cut('M20 -37 65 -27 72 -23 20 -32 5 -32Z', m[3], P.ink, 0);
    // 冲头：两枚铜方头，根部各一颗关节。
    cut('M47 -17 55 -15 55 0 49 5 46 1Z M68 -12 76 -11 76 4 69 8 66 4Z', P.brass);
    line('M21 -22 44 -17 M26 -19 43 -15 M77 -13 86 -16 M77 -9 86 -12', m[0], 0.95);
    vent(22, -30, 60, 2, 3.4, m[0]);
    joint(8, -30, 4.6);
    line('M10 -24 L19 -22 M9 -19 L17 -17', m[0], 1.35);
    hatching('M21 -21 26 -16 M28 -20 33 -15 M35 -19 40 -14 M42 -18 47 -13', P.parchment);
  });
  layer(-35, 20, 0, () => seal(P.brass));
}

/**
 * 铜铃门卫：一台顶着铜钟的守卫机。
 * 原版的钟是圆弧曲线，现在钟体改成折角的八边形钢钟（保留"钟"这个读法），
 * 钟口加散热槽，守卫的腿改成带关节的机械腿，钟顶挂一根天线。
 */
function bellSwing({ attack, wind, guard, wave: w }: EnemyMotion) {
  return strikingPart(0, -44, -attack * 0.55 + wind * 0.32 + guard * 0.15 + w(2.1) * 0.115,
    21, 64, 1 + guard * 0.1, 1 - guard * 0.12);
}

function bellwarden(m: Material, motion: EnemyMotion) {
  const { attack: a, wind, wave: w } = motion;
  cut('M-33 -2 -48 26 -50 43 -37 47 -30 29 -20 22 19 27 30 45 47 44 44 29 29 -3Z', m[0], m[2]);
  cut('M-30 4 -37 30 -32 37 -25 22Z M20 15 29 33 40 39 35 26Z', m[1], m[3]);
  joint(-38, 30, 4.4);
  joint(38, 30, 4.4);
  vent(-24, 8, 22, 3, 4, m[3]);
  bellSwing(motion).paint(() => {
    // 钟顶的吊耳 + 天线
    cut('M-7 8 -10 -3 -5 -10 5 -10 12 -3 8 8Z', m[2], m[3]);
    line('M0 -10 0 -24', m[3], 1.2);
    cut(dot(0, -25, 2.2), P.stamp, P.ink, 0.7, 0);
    layer(2, 55, a * 0.55 - wind * 0.4 + w(2.1, -1.1) * 0.48, () => {
      cut('M-6 1 4 0 10 12 3 19 -8 16 -13 9Z', m[2], m[3]);
    });
    // 钟体：对称的折角钢钟 —— 钟肩窄、钟口外扩，一眼能认出是口钟。
    cut('M-8 10 8 10 21 22 31 40 40 55 40 62 2 74 -35 62 -35 55 -29 40 -20 22Z', m[2], m[3]);
    cut('M-8 12 3 12 -9 22 -19 40 -26 54 -32 54 -27 40 -18 23Z', m[3], P.ink, 0);
    cut('M8 12 19 23 28 40 34 55 26 56 20 41 11 24Z', m[1], P.ink, 0);
    // 钟口的箍
    cut('M-35 54 2 62 40 54 40 62 2 74 -35 62Z', m[1], m[3]);
    // 钟口的散热槽
    vent(-26, 58, 30, 2, 3, m[3]);
    // 铸在钟腹上的环形饰纹。
    line('M-29 42 Q2 52 32 41 M-30 47 Q2 55 33 46', m[0], 1.45);
    line('M-30 58 2 66 36 57 M-11 17 -16 25 -14 33', m[3], 0.85);
    hatching('M12 16 18 13 M10 21 22 16 M16 22 25 19 M25 39 33 48 M21 42 28 49 M16 44 23 51 M-16 34 -12 28 M-17 39 -12 32 M-18 44 -13 37 M-20 48 -14 41 M-21 52 -16 47', P.ink, 0.75);
    layer(3, -1, 0, rivet);
  });
}

/** 架角蛛：书架形甲壳、张开的细足和前钳构成轮廓。 */
function spiderHead({ attack: a, wind, guard: d, wave: w }: EnemyMotion) {
  return strikingPart(13 + a * 14 - d * 10 - wind * 6, -5 * wind + 3 * a + w(3.75, 0.5) * 1.6,
    d * 0.15 + a * 0.07 - wind * 0.18, 37, -4);
}

function shelfspider(m: Material, motion: EnemyMotion) {
  const { attack: a, wind, guard: d, wave: w } = motion;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const lift = w(3.75, -i * 1.25 + side * 1.4);
      const fan = i - 1.5;
      const leg = bend({ x: -34 + i * 14, y: 2 + side * 6 }, {
        x: -28 + fan * (30 - d * 7 + wind * 5) + a * (i > 1 ? 14 : -6) + side * 5 + lift * 2.5,
        y: (side < 0 ? 34 : 49) - d * 7 - Math.max(0, lift) ** 2 * 6 - Math.abs(fan) * 3 - (i === 3 ? a * 12 : 0),
      }, 26, 33, fan < 0 ? 1 : -1);
      mechLimb(leg, m, side < 0 ? 0.46 : 0.58, side < 0);
    }
  }
  cut('M-52 -4 -42 -30 -13 -37 7 -21 9 8 -12 25 -42 19Z', m[1], m[3]);
  cut('M-47 -6 -38 -24 -15 -32 -5 -19 -22 -17 -36 12Z', m[2]);
  line('M-24 -25 -36 -1 -36 13 M-17 -28 -31 1 -31 14 M-4 -19 -17 6 -20 14', m[3], 0.8);
  vent(-34, -8, -14, 4, 4, m[3]);
  line('M-44 -11 -41 -20 -34 -23 M-45 -3 -42 -13 -36 -17 M-32 15 -23 21 -13 20 M-25 13 -17 16 -10 14', m[0], 1);
  hatching('M-38 -22 -35 -25 M-39 -19 -32 -25 M-39 -15 -31 -22 M-34 -7 -29 -11 M-33 -2 -27 -8 M-30 3 -24 -3 M-27 8 -22 2 M-24 12 -19 6', P.ink, 0.7);
  layer(-40, -28, 0, rivet);
  layer(-14, -33, 0, rivet);
  spiderHead(motion).paint(() => {
    cut('M-10 -14 13 -17 25 -6 23 10 11 18 -7 12Z', m[0], m[2]);
    inkAccent(dot(9, -6, 2.3) + dot(16, -6, 2), m[3]);
    cut('M20 2 38 -4 33 7 24 12Z M18 10 33 19 27 24 14 16Z', m[3]);
    vent(-4, 5, 8, 2, 3.4, m[2]);
  });
}

/** 霉帽：带菌褶的宽帽盖在短柱上。 */
function mushroomCap({ attack: a, wind, guard: d, wave: w }: EnemyMotion) {
  return strikingPart(0, -13 + d * 15 - a * 8 + wind * 8 + w(2.1) * 3.4,
    -a * 0.23 + w(1.32) * 0.08, 44, 4, 1 + d * 0.13 + a * 0.13 - wind * 0.08, 1 + wind * 0.10);
}

function moldcap(m: Material, motion: EnemyMotion) {
  cut('M-16 -14 19 -12 15 13 20 31 35 38 23 45 5 41 -8 47 -35 43 -39 35 -22 30 -12 7Z', m[1], m[3]);
  line('M-5 11 -10 28 -27 38 M2 18 -3 32 -6 43 M12 19 15 33 27 40', m[3], 1.1);
  joint(-10, 28, 4);
  joint(15, 32, 4);
  vent(-6, 2, 12, 3, 4, m[3]);
  mushroomCap(motion).paint(() => {
    // 帽盖：折角钢板
    cut('M-52 5 -46 -18 -30 -36 -10 -41 12 -46 34 -22 51 -2 48 7 -7 24Z', m[2], m[3]);
    cut('M-46 -4 -41 -18 -27 -33 -11 -39 10 -43 25 -31 -1 -39 -20 -25 -29 -19 -30 -11Z', m[3], P.ink, 0);
    cut('M-51 4 -13 -9 29 -5 49 -2 45 8 -10 27 -51 7Z', m[0], m[3]);
    // 帽沿的散热槽
    vent(-40, 3, 36, 3, 3.4, m[3]);
    line('M-44 6 -12 11 M-34 3 -9 12 M-22 1 -5 13 M-11 0 0 12 M4 -1 8 11 M16 0 14 10 M28 0 21 9 M42 2 27 7', m[3], 0.8);
    // 帽上的三块补丁改成三颗铆钉
    for (const [x, y] of [[-20, -22], [8, -30], [27, -13]] as const) layer(x, y, 0, rivet);
  });
}

function mantisArm(lunge: number, guard: number, w: Cycle, side: -1 | 1) {
  const a = clamp01(lunge), wind = Math.max(0, -lunge), near = side > 0;
  // The face stays above the elbow's highest point; guarding folds the blade inward below it.
  const root = { x: near ? 2 : 1, y: near ? -9 : -18 };
  const angle = (near ? -0.22 : -0.27) + a * 0.15 + wind * 0.95 + guard * 0.44 + w(2.35, side) * 0.075;
  const length = near ? 32 : 27;
  const elbow = { x: root.x + Math.cos(angle) * length, y: root.y + Math.sin(angle) * length };
  const blade = (near ? 1.68 : 1.2) - a * (near ? 1.73 : 0.66) + wind * 0.65 + guard * 0.41 + w(2.35, side - 0.9) * 0.10;
  const tip = { x: elbow.x + Math.cos(blade) * 31 + Math.sin(blade) * 2, y: elbow.y + Math.sin(blade) * 31 - Math.cos(blade) * 2 };
  return { root, angle, length, elbow, blade, tip };
}

function drawMantisArm(arm: ReturnType<typeof mantisArm>, m: Material, near: boolean) {
  const fill = near ? m[2] : m[1];
  // 上臂：细液压杆 + 外侧护板。
  layer(arm.root.x, arm.root.y, arm.angle, () => {
    cut('M-3 -5 11 -7 26 -4 30 -1 28 4 13 5 -4 3Z', fill, m[3]);
    line('M2 -4 14 -6 25 -2 M7 2 20 2', m[near ? 3 : 2], 0.8);
    joint(0, 0, 4.4, !near);
  }, arm.length / 28, 1);
  // 镰刀：直刃 + 锯齿，肘部一颗关节。
  layer(arm.elbow.x, arm.elbow.y, arm.blade, () => {
    cut('M-5 -3 4 -9 15 -8 27 -8 31 -2 25 1 23 6 20 3 17 7 14 4 11 7 8 3 5 5 -4 4Z', fill, m[3]);
    cut('M0 -3 13 -10 25 -4 14 -5 6 0Z', m[near ? 3 : 2], P.ink, 0);
    joint(0, 0, 3.8, !near);
  });
}

/** 书架螳：以前镰、触角和长腿辨认。 */
function shelfmantis(m: Material, lunge: number, d: number, w: Cycle) {
  const a = clamp01(lunge);
  const walk = (near: boolean) => {
    for (const rear of [true, false]) {
      const step = w(2.7, (rear ? 1.5 : -0.8) + (near ? 0.7 : -0.8));
      const root = { x: rear ? -23 : -9, y: near ? 9 : 4 };
      const foot = { x: (rear ? (near ? -45 : -58) : (near ? 24 : 8)) + step * 3 + a * 4,
        y: (near ? 48 : 38) - Math.max(0, step) * 3 - d * 2 };
      mechLimb(bend(root, foot, 22, 30, rear ? 1 : -1), m, near ? 0.47 : 0.37, !near);
    }
  };
  walk(false);
  drawMantisArm(mantisArm(lunge, d, w, -1), m, false);
  layer(-22, 8, 0.17 + w(1.9, -1) * 0.09 - a * 0.11, () => {
    // 腹：折角钢壳 + 散热槽。
    cut('M12 -10 -7 -17 -27 -7 -39 0 -42 17 -27 24 -4 17 9 13 15 2Z', m[1], m[3]);
    cut('M9 -10 -8 -15 -27 -6 -36 1 -38 12 -25 7 -9 8 4 6 12 0Z', m[2], P.ink, 0);
    line('M-33 6 -21 -2 1 -7 M-34 13 -22 12 -15 14', m[3], 0.9);
    vent(-28, 10, -6, 3, 4, m[3]);
    layer(-32, 0, 0, rivet);
  });
  walk(true);
  // 胸：折角的窄钢壳。
  cut('M-24 10 -18 -7 -12 -13 -3 -22 1 -38 11 -36 10 -24 5 -14 14 -4 3 10 -9 21Z', m[2], m[3]);
  cut('M-20 8 -10 -10 -4 -17 2 -25 4 -35 7 -34 6 -18 0 -9 -8 -7 -11 11Z', m[3], P.ink, 0);
  line('M-18 7 -10 5 -4 0 M-13 12 -6 10 M-4 -11 2 -14', m[0], 0.95);
  drawMantisArm(mantisArm(lunge, d, w, 1), m, true);

  layer(8, -42 + d * 1.8, w(1.6, -0.4) * 0.10 + a * 0.10, () => {
    line('M-4 -12 -4 -26 -13 -34 M8 -13 9 -27 10 -38', m[4], 1.4);
    cut(dot(-13, -35, 2), P.stamp, P.ink, 0.7, 0);
    cut(dot(10, -39, 2), P.stamp, P.ink, 0.7, 0);
    cut('M-13 -8 -9 -16 3 -15 12 -17 17 -8 18 -2 13 1 11 6 5 10 -1 7 -4 3 -13 1Z', m[2], m[3]);
    inkAccent('M5 -12 L12 -14 16 -7 10 -4 6 -7Z', m[0]);
  });
}

function wheel(m: Material, turn: number) {
  layer(0, 0, turn, () => {
    cut('M-6 -21 -3 -25 4 -25 8 -20 15 -18 21 -19 25 -12 22 -6 23 2 27 7 24 14 17 15 12 21 11 26 2 28 -3 23 -11 21 -17 23 -23 17 -21 10 -24 3 -28 0 -26 -8 -20 -11 -16 -17 -14 -22Z', m[1], m[3]);
    cut('M-16 0a16 16 0 1 0 32 0a16 16 0 1 0 -32 0Z', m[0], m[2]);
    line('M-19 0a19 19 0 0 1 27 -17 M19 1a19 19 0 0 1 -25 17 M-20 -13l4 -4 M16 15l-3 4 M21 -6l2 2 M-5 22h4', m[3], 0.9);
    line('M0 -15V15 M-13 -7 13 7 M-13 7 13 -7', m[2], 3.5);
    seal(P.brass);
  });
}

/** 滚墨兽：放低握柄，让宽滚筒向前滚动。 */
function inkDrum({ attack: a, guard: d, wave: w }: EnemyMotion) {
  return strikingPart(-2 + a * 10, 15 - d * 7, -a * 0.14 + w(2) * 0.06, 30, 21);
}

function inkroller(m: Material, motion: EnemyMotion) {
  const { attack: a, wind, guard: d, t, wave: w } = motion;
  inkDrum(motion).paint(() => {
    cut('M-46 -23 -6 -35 27 -25 40 -4 34 25 8 39 -39 34 -52 14 -54 -6Z', m[1], m[3]);
    cut('M-46 -23 -6 -35 14 -23 -43 -9 -54 -6Z M-51 16 -5 14 15 30 8 39 -39 34Z', m[0], m[2]);
    line('M-46 -14 -7 -27 M-49 -7 -4 -20 M-46 26 -7 27 M-40 31 -5 33', m[2], 1.1);
    cut('M-51 0 -24 0 2 -7 -1 3 -24 11 -53 9Z', m[2], P.ink, 0);
    hatching('M-49 8 -41 1 M-44 8 -35 1 M-39 8 -29 0 M-34 8 -23 0 M-29 6 -17 -1 M-24 6 -12 -2 M-19 5 -8 -3 M-14 5 -4 -4', P.ink, 0.8);
    vent(-40, 18, -8, 3, 4, m[2]);
    for (const [x, y] of [[-44, -18], [-8, -28], [30, -6], [8, 32]] as const) layer(x, y, 0, rivet);
    layer(20, 4, 0, () => wheel(m, t * 0.7 - a * 2.6));
  });
  layer(12 + a * 7, -19 + d * 13 + wind * 7, -d * 0.65 + wind * 0.2 - a * 0.42 + w(1.85) * 0.07, () => {
    cut('M-37 2 -13 -35 20 -37 38 -18 40 -4 23 1 8 -17 -8 -13 -18 6Z', m[1], m[3]);
    line('M15 -30 L28 -24 34 -15 M14 -26 L24 -21 30 -14', m[4], 1.1);
    line('M-21 -10 -8 -25 7 -28', m[4], 1.1);
    vent(-28, -8, -12, 2, 3.6, m[3]);
  });
}

/** 铅字块：带凸字铭牌的铅块。 */
function printingBlock({ attack: a, wind, guard: d, wave: w }: EnemyMotion) {
  return strikingPart(0, d * 7 + w(2.7) * 2 - wind * 14 + a * 4,
    w(2.7) * 0.055 - d * 0.14 + a * 0.32 - wind * 0.25, 39, 16);
}

function typeblock(m: Material, motion: EnemyMotion) {
  const { attack: a, wind, guard: d, lit, wave: w } = motion;
  for (const side of [-1, 1]) {
    layer(side * 25, 24, side * (d * 0.23 - a * 0.20 + wind * 0.15 + w(2.7) * 0.065), () => {
      cut('M-9 -8 7 -8 9 10 15 16 12 22 -16 22 -17 17 -10 11Z', m[0], m[2]);
      line('M-13 17 H11 M-7 7 H5 M-6 3 H4', m[3], 0.8);
      joint(-2, 6, 3.8, side < 0);
    });
  }
  printingBlock(motion).paint(() => {
    cut('M-49 -29 -25 -43 11 -52 40 -38 45 25 21 42 -42 34Z', m[0], m[2]);
    cut('M-49 -29 -25 -43 11 -52 40 -38 18 -24Z', m[2], m[3]);
    cut('M-49 -29 18 -24 21 42 -42 34Z', m[1], m[2]);
    cut('M18 -24 40 -38 45 25 21 42Z', m[2], m[3]);
    line('M-41 -25 13 -20 16 35 -38 28Z M23 -20 36 -29 M24 -15 37 -24 M35 29 41 25 M35 33 41 29', m[3], 0.75);
    const letter = 'M-29 18 -27 11 -20 11 -18 2 -26 0 -30 -9 -25 -17 -3 -15 3 -11 0 -5 -6 -7 -4 18 1 19 0 24 -17 22 -17 16 -11 17 -11 4 -15 4 -21 20Z M-22 -9 -21 -4 -12 -3 -13 -10Z';
    // The rig mirrors the entire portrait, so the type prints a reversed letter on screen.
    layer(-29, 0, 0, () => {
      layer(-1, 1.9, 0, () => cut(letter, P.ink, P.ink, 0));
      cut(letter, lit ? P.parchment : m[3], m[0], 0.9);
    }, -1, 1);
    cut('M24 -6 37 -15 39 -7 26 3Z', m[0]);
    line('M27 -4 L35 -10', m[3], 1.5);
    // 顶面的散热槽
    vent(-24, -40, 6, 2, 3, m[0]);
    for (const [x, y] of [[-42, -22], [12, -44], [38, 20]] as const) layer(x, y, 0, rivet);
  });
}

/** 游字群：几块分开的凸字印版在空中合散。 */
const TYPE_TILES = [
    [-34, 7, -0.26, 'M-6 5H7 M-5 4V-11H6 M-5 -3H3'],
    [-20, -31, 0.19, 'M-7 -11H7 M0 -11V6 M-4 6H5'],
    [-3, 27, 0.02, 'M-7 6 0 -11 7 6 M-4 1H4'],
    [12, -14, -0.12, 'M-6 6V-11H3L7 -7 4 -3H-6 M1 -3 7 6'],
    [41, 6, 0.32, 'M-5 6V-11H4L7 -6 3 -1H-5'],
] as const;

function leadingType(strikeIndex: number) {
  return [4, 3, 2, 1, 0][strikeIndex % TYPE_TILES.length];
}

function typeTile({ attack: a, wind, guard: d, strikeIndex, wave: w }: EnemyMotion, i: number) {
  const [x, y, tilt] = TYPE_TILES[i];
  const lead = i === leadingType(strikeIndex);
  return strikingPart(x * (1 - d * 0.16 - wind * 0.35) + a * (lead ? 30 + (41 - x) * 0.61 : 4),
    y * (1 - d * 0.12 - wind * 0.42 - (lead ? a * 0.38 : 0)) + w(2.4, i * 1.4) * 4,
    tilt * (1 - d) + a * (lead ? -0.22 : 0.12), 16, -4);
}

function typeswarm(m: Material, motion: EnemyMotion) {
  TYPE_TILES.forEach(([, , , glyph], i) => {
    typeTile(motion, i).paint(() => {
      cut('M-14 -14 11 -17 18 -11 17 13 9 18 -14 13 -18 6 -18 -9Z', m[0], m[2]);
      cut('M-13 -13 10 -16 14 -9 11 12 -12 11 -16 5Z', m[2], m[3]);
      cut('M-12 -10 9 -13 11 -9 9 9 -11 8 -13 4Z', m[1], m[0], 0.75);
      layer(-0.7, -1.1, 0, () => line(glyph, m[3], 2.1));
      line(glyph, motion.lit ? P.parchment : i === 3 ? m[4] : m[0], 2);
      line('M-9 9H7', m[1], 0.85);
      layer(-13, -11, 0, rivet);
      layer(-12, 9, 0, rivet);
    });
  });
}

/** 轮转机：并排滚筒靠侧面的驱动轮转动。 */
function rotaryRoller({ attack: a, wind, guard: d, wave: w }: EnemyMotion) {
  return strikingPart(10 + a * 18 - d * 9 - wind * 6 + w(2.4) * 1.8, 7, 0, 34, -3);
}

function rotary(m: Material, motion: EnemyMotion) {
  const { attack: a, wind, guard: d, t } = motion;
  cut('M-47 16 -29 6 35 12 48 24 44 38 -46 41 -56 31Z', m[0], m[2]);
  line('M-49 30 40 28 M-43 37V44 H-29 L-27 38 M22 38V44 H35 L39 37', m[3], 1.8);
  vent(-40, 18, 30, 2, 4, m[3]);
  layer(-26, 4, -t * 0.55 - a * 1.8, () => wheel(m, 0), 1.15, 1.15);
  cut('M-23 25 -21 -26 -12 -38 26 -40 43 -24 45 24 28 33Z', m[1], m[3]);
  cut('M-18 -23 -8 -33 24 -35 34 -26 32 -16 -18 -12Z', m[2], m[3]);
  cut('M-13 -23 -6 -29 23 -31 30 -25 28 -19 -12 -17Z', m[0], m[3], 0.8);
  line('M-9 -22 L24 -26', m[4], 1.5);
  vent(-16, -6, 34, 4, 4.4, m[3]);
  layer(-18, 23, 0, rivet);
  rotaryRoller(motion).paint(() => {
    cut('M-28 -17 27 -21 36 -15 35 14 26 20 -28 18 -36 11 -36 -10Z', m[0], m[3]);
    cut('M-32 -10 28 -14 32 -7 -33 -3Z M-33 5 31 3 31 11 -31 14Z', m[2], m[1]);
    line('M-27 -8 20 -11 M-28 10 18 7', m[3], 1.15);
    hatching('M-26 -6 -17 -10 M-22 -6 -13 -10 M-18 -6 -9 -10 M-14 -6 -5 -10 M-10 -6 -1 -10 M-6 -7 3 -11 M-2 -7 7 -11 M2 -7 11 -11 M6 -7 15 -11 M-26 12 -18 8 M-22 12 -14 8 M-18 12 -10 8 M-14 11 -6 7 M-10 11 -2 7 M-6 11 2 7 M-2 11 6 7 M2 10 10 6', P.ink, 0.86);
    for (const [x, y] of [[-30, -14], [30, -16], [-30, 14], [28, 16]] as const) layer(x, y, 0, rivet);
    layer(30, -1, t * 0.8 + a * 2.1 - wind * 0.6, () => wheel(m, 0), 0.51, 0.72);
  });
  // 出纸槽：一条带铜边的直槽。
  layer(10, -9 + d * 14, 0, () => {
    cut('M-28 -8 32 -11 35 -5 29 2 -29 6 -35 1Z', m[1], m[3]);
    line('M-24 -2 26 -5', P.brass, 1.2);
  });
}

/** 封蜡蟹：背甲带封印，前钳负责开合。 */
function waxClaw({ attack, wind, guard, strikeIndex, wave: w }: EnemyMotion, side: number) {
  const leading = strikeIndex % 2 ? -1 : 1;
  const strength = side === leading ? attack : attack * 0.4;
  const pulse = w(2.25, side * 0.9);
  const arm = bend({ x: 19 - (side + 1) * 2, y: side * 10 },
    { x: 31 + strength * 13 - guard * 16 - (side + 1) * 4 - wind * 4,
      y: side * (24 + pulse * 3 + wind * 8 - strength * 8) }, 15, 15, -side);
  const tip = strikingPart(arm.tip.x, arm.tip.y, side * (0.36 - strength * 0.56 + guard * 0.95 + wind * 0.35 + pulse * 0.1), 32, -6);
  return { arm, tip, strength, pulse };
}

function waxcrab(m: Material, motion: EnemyMotion) {
  const { attack: a, wind, guard: d, lit, wave: w } = motion;
  for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
    const step = w(3.15, i * 0.95 + side);
    const leg = bend({ x: side * (8 + i * 6), y: 12 },
      { x: side * (19 + i * 8 - d * 7 + step * 3 + wind * 3) + a * (side > 0 ? 7 : -3),
        y: 42 - i * 4 - Math.max(0, step) * 5 - (side > 0 ? 2 * a : 0) }, 17, 18, -side);
    mechLimb(leg, m, 0.56, side < 0);
  }
  // 甲壳：折角钢壳。
  cut('M-39 9 -41 -5 -26 -11 -21 -21 -16 -31 1 -31 10 -27 27 -34 38 -15 35 -2 42 12 39 21 27 24 15 20 6 30 -2 28 -19 22 -30 29 -35 20Z', m[2], m[3]);
  cut('M-24 -9 -23 -20 -12 -22 2 -24 10 -21 25 -28 29 -10 27 5 19 12 7 17 -2 19 -20 12Z', m[1], m[3]);
  cut('M-35 8 -36 -1 -27 -6 -29 4 -28 9 -30 13Z M-18 -23 -17 -27 -7 -28 -1 -31 4 -28 -1 -25 -7 -26Z M18 -24 28 -28 34 -18 30 -14 27 -20Z M25 18 29 10 36 9 37 15 30 19Z', m[3], P.ink, 0);
  layer(-1, -4, -0.15, () => { seal(P.stamp); }, 2.1, 2.1);
  vent(-26, 6, 14, 3, 4, m[3]);
  line('M-27 -14 -22 -18 M-30 12 7 3 M12 20 8 -3 M33 7 31 15', m[3], 1.05);
  for (const side of [-1, 1]) {
    const { arm, tip, strength, pulse } = waxClaw(motion, side);
    const fill = side < 0 ? m[1] : m[2];
    mechLimb(arm, m, 0.78, side < 0);
    tip.paint(() => {
      // 钳：两片直刃，根部一颗关节。
      cut('M-17 3 -8 -16 5 -17 27 -20 34 -6 25 -6 15 -8 10 1 8 16 1 14 -11 13Z', fill, m[3]);
      cut('M-11 1 -4 -14 13 -15 4 -10 2 -5 -3 0 -11 1Z', m[3], P.ink, 0);
      line('M-7 6 0 9 4 11 M4 -11 14 -15 23 -11', lit ? P.parchment : m[3], 0.9);
      joint(-10, 6, 3.8, side < 0);
      layer(6, 8, pulse * 0.22 - strength * 0.39 - d * 0.12 + wind * 0.43, () => {
        cut('M-7 -3 1 -9 6 -6 15 -2 20 -3 25 -6 27 6 7 12 0 10 -5 6Z', fill, m[3]);
        line('M1 5 15 9 22 1', m[3], 0.9);
        rivet();
      });
    });
  }
}

/** 熔胶炉：炉火透出观察窗，壶嘴负责出胶。 */
function glueFurnace({ attack: a, wind, wave: w }: EnemyMotion) {
  return strikingPart(0, 10, -a * 0.19 + wind * 0.1 + w(2.3) * 0.04, 0, 0);
}

function glueSpout({ attack: a, guard: d, wind, wave: w }: EnemyMotion) {
  return strikingPart(28, -21, -a * 0.31 + wind * 0.32 + d * 0.12 + w(2.3, -0.9) * 0.10, 30, -12);
}

function gluepot(m: Material, motion: EnemyMotion) {
  const { attack: a, wind, guard: d, lit, wave: w } = motion;
  for (const side of [-1, 1]) {
    layer(side * 26, 26, side * (a * 0.16 + d * 0.13 + w(2.3) * 0.045), () => {
      cut('M-11 -8 9 -8 8 8 14 15 13 20 -15 20 -16 15 -10 8Z', m[0], m[2]);
      line('M-12 16 H10 M-7 4 H5', m[3], 0.8);
      joint(-1, 4, 3.8, side < 0);
    });
  }
  glueFurnace(motion).paint(() => {
    // 烟囱：方筒 + 铜口。
    cut('M-38 -29 -42 -40 -35 -49 -38 -63 -23 -66 -19 -49 -9 -46 -8 -33 -10 -18 -36 -12Z', m[0], m[3]);
    cut('M-41 -63 -21 -67 -18 -62 -39 -58Z', m[2], P.brass);
    vent(-34, -56, -22, 2, 3.4, m[2]);
    line('M-34 -56 -31 -45 -35 -39 -32 -31 M-29 -55 -26 -45', m[2], 1.2);
    // 炉体：折角的八边形炉壳。
    cut('M-43 -24 -42 -45 -7 -46 25 -49 38 -26 43 -8 48 13 31 25 2 36 -32 23 -46 17 -45 -4Z', m[1], m[3]);
    cut('M-41 -22 -37 -43 -9 -43 9 -44 23 -38 -15 -39 -24 -21 -28 -11 -28 9 -42 4Z', m[2], P.ink, 0);
    // 炉门：铜框观察窗，里面是烧着的胶。
    cut('M-32 8 -31 -14 -14 -18 7 -22 17 1 16 15 -2 25 -31 16Z', m[0], P.brass);
    cut('M-26 9 -24 -11 -12 -13 3 -16 12 1 11 11 -6 20 -25 14Z', P.stamp);
    cut('M-23 11 -19 -4 -15 -7 -16 2 -11 2 -5 -9 3 -5 3 1 10 4 8 10 -7 17 -22 13Z', lit ? P.parchment : P.cord, P.ink, 0);
    inkAccent('M-18 10 L-12 3 -10 9 -3 -3 4 5 8 9 -6 16Z', P.brass,
      0.35 + 0.19 * w(4.75) + 0.44 * wind + 0.2 * a);
    line('M-17 -12 -17 15 M-7 -14 -7 16 M3 -10 3 14 M-35 20 -1 33 32 20 M-40 -27 -19 -36 8 -34', P.ink, 1.25);
    vent(-38, -32, -14, 3, 4, m[3]);
    layer(-33, 19, 0, rivet);
    layer(25, 19, 0, rivet);
    // 出胶嘴：一只带关节的机械嘴。
    glueSpout(motion).paint(() => {
      cut('M-5 -9 14 -7 19 -7 23 -16 31 -16 31 -9 28 8 15 10 -5 11Z', m[2], m[3]);
      cut('M20 -14 30 -17 33 -13 24 -9Z', m[0], P.brass, 0.85);
      line('M7 6 23 7 28 -7 M-3 -5 3 -5', m[3], 0.9);
      joint(-2, 1, 3.6);
    });
  });
}

/** 针线人偶：吊线牵动四肢，抬针刺向对手。 */
function puppetNeedle({ attack: a, wind, guard: d, wave: w }: EnemyMotion) {
  return strikingPart(19 + a * 19 - wind * 11 - d * 14, -6 - 12 * wind + w(2.6, -0.3) * 2.6,
    -0.46 + a * 0.46 - wind * 0.32 - d * 0.86 + w(2.6, -1) * 0.15, 42, -3);
}

function needlejack(m: Material, motion: EnemyMotion) {
  const { attack: a, wind, guard: d, lit, wave: w } = motion;
  const needle = puppetNeedle(motion);
  const bar = strikingPart(0, -4 * wind, wind * 0.12 - a * 0.15 + w(2.1) * 0.055, 0, 0);
  const left = bar.point(-42, -44);
  const right = bar.point(30, -54);
  const wrist = needle.point(-9, 6);
  g.beginPath();
  g.moveTo(left.x, left.y);
  g.lineTo(-31, 23);
  g.moveTo(right.x, right.y);
  g.lineTo(wrist.x, wrist.y);
  g.strokeStyle = P.brass;
  g.lineWidth = 1.1;
  g.stroke();
  bar.paint(() => cut('M-47 -43 -42 -48 30 -58 38 -55 31 -51 -44 -38Z', m[2], m[3]));
  cut('M-24 14 -10 15 -14 35 -8 43 -13 48 -35 48 -26 36Z M3 14 15 13 18 35 30 40 31 46 9 47 2 38Z', m[0], m[2]);
  joint(-18, 28, 3.6);
  joint(13, 28, 3.6);
  cut('M-20 -16 16 -17 23 5 14 30 -6 31 -24 20 -30 0Z', m[1], m[3]);
  cut('M-26 -1 -18 -12 13 -13 15 -5 -14 0 -14 24 -22 19Z', m[2], P.ink, 0);
  line('M-16 -2 -12 23 M-20 4 8 4 M-19 10 9 10 M-18 16 9 16 M6 7 13 8 M5 15 14 16 M4 22 11 23', m[3], 1.05);
  vent(-10, 6, 10, 3, 4, m[3]);
  layer(-1 - d * 6, -28 + d * 12 + w(2.6) * 3, -a * 0.26 + w(2.6, -0.75) * 0.12, () => {
    cut('M-18 -3 -15 -15 -5 -20 12 -19 23 -8 20 5 12 12 -2 9 -12 10Z', m[2], m[3]);
    lens(6, -6, 6, lit);
    vent(-12, 3, 4, 2, 3.4, m[0]);
    layer(-10, -14, 0, rivet);
  });
  needle.paint(() => {
    line('M-17 5 -11 26 15 23 11 -1', P.cord, 1.2);
    cut('M-13 4 8 -1 43 -3 12 5 2 10 -10 10Z', P.brass, m[3]);
    line('M-8 6 1 4 M9 1 37 -2', m[0], 0.9);
    line('M-12 8 -8 9 -4 7', P.parchment, 0.7);
    joint(-9, 6, 3.4);
  });
}

/** 裁书剪：直刃与剪柄绕枢轴开合。 */
function cutterBlade({ attack: a, wind, guard: d, wave: w }: EnemyMotion, side: number) {
  const angle = side * (0.65 - a * 0.59 - d * 0.56 + wind * 0.32 - Math.max(0, w(3.1)) ** 2 * 0.24);
  return strikingPart(-4 + a * 10 - d * 7, -6, angle, 65, 1);
}

function seamcutter(m: Material, motion: EnemyMotion) {
  const { attack: a, guard: d, lit } = motion;
  cut('M-20 7 -32 20 -50 41 -42 44 -21 27 -11 12Z M-10 10 2 25 32 41 42 40 42 34 14 12 6 4Z', m[1], m[3]);
  joint(-27, 26, 3.8);
  joint(28, 36, 3.8);
  for (const side of [-1, 1]) {
    cutterBlade(motion, side).paint(() => {
      // 刀柄：折角的直柄。
      cut('M-3 -7 -22 -12 -34 -25 -48 -24 -60 -15 -60 1 -48 10 -35 6 -21 1 -1 6Z M-50 -14 -42 -21 -35 -13 -37 0 -49 5 -54 -3Z', m[2], m[3]);
      // 刀刃：直刃 + 一道受光边。
      cut('M-5 -6 17 -7 51 -3 67 1 43 6 11 9 -6 5Z', m[3], m[1]);
      cut('M1 5 30 1 64 1 43 6 11 9Z', m[2], P.ink, 0);
      line('M5 3 42 1 59 1 M-55 -14 -45 -20 M-53 3 -44 5', lit ? P.parchment : P.brass, 0.9);
      hatching('M-19 -9 -14 -5 M-15 -8 -11 -4 M-11 -8 -7 -4 M7 -2 12 -5 M11 -1 16 -5 M15 -2 20 -5 M19 -2 24 -4', m[0], 0.8);
      vent(20, -3, 40, 2, 3, m[0]);
      layer(-46, -8, 0, rivet);
    });
  }
  layer(-4 + a * 10 - d * 7, -6, d * 0.7, () => {
    cut(dot(0, 0, 8.5), P.brass, P.parchment, 1, 0);
    inkAccent(dot(0, 0, 5.5), m[1]);
    line('M-3 1 L3 -1', m[3], 1.2);
  }, 2.2, 2.2);
}

/** 锁链书匣：匣盖翻开时牵动外层铁链。 */
function boxLid({ attack: a, wind, guard: d, wave: w }: EnemyMotion) {
  return strikingPart(-39, -15, a * 0.08 - wind * 0.72 + d * 0.17 - Math.max(0, w(2.2)) ** 2 * 0.13, 82, -7);
}

function lockbox(m: Material, motion: EnemyMotion) {
  const { attack: a, wind, guard: d, wave: w } = motion;
  cut('M-46 -13 -36 -24 30 -22 43 -10 40 31 22 42 -39 38 -48 22Z', m[1], m[3]);
  cut('M-37 -11 36 -10 30 27 24 32 -34 30Z', m[0], m[2]);
  cut('M-30 -10 34 -10 29 9 22 16 -29 13Z', P.ink);
  cut('M-25 -8 -18 0 -12 -8 M7 -8 15 0 21 -8 M-13 13 -7 6 -1 14 M17 13 23 5 26 10', m[3]);
  vent(-30, 18, 24, 3, 4, m[3]);
  for (const [x, y] of [[-42, -8], [36, -6], [-40, 26], [34, 28]] as const) layer(x, y, 0, rivet);
  boxLid(motion).paint(() => {
    cut('M-8 8 -8 -12 3 -30 62 -34 80 -24 87 -6 75 6 4 13Z', m[1], m[3]);
    cut('M-2 -14 8 -24 60 -28 72 -20 76 -8 66 -3 -3 4Z', m[2], m[3]);
    line('M6 -15 63 -21 70 -12 62 -9 4 -4Z', m[1], 1.3);
    vent(10, -20, 58, 2, 3, m[3]);
    line('M3 -22 10 -28 17 -28 M-2 -2 6 0 18 -2 M59 -28 67 -29 75 -24 M68 1 78 -3 81 -10', P.brass, 0.85);
    for (const [x, y] of [[0, -16], [12, 4], [70, 0], [74, -18]]) layer(x, y, 0, rivet);
  });
  for (let i = 0; i < 7; i++) {
    const slack = w(2.2, -i * 0.42);
    layer(-41 + i * 12, 24 - i * (5 + wind * 3) - d * 8 + a * 5 + slack * 2.7, -0.6 + (i % 2) * 0.6 + slack * 0.13, () => {
      cut('M-8 -4 H5 L8 -1 V3 L5 5 H-5 L-8 2Z M-4 -1 H4 V2 H-4Z', P.brass);
      joint(6, 0, 2.4);
    });
  }
  layer(2, 17 - d * 8 + a * 5 - wind * 10 + w(2.2, -1.5) * 2.7, w(2.2, -1.5) * 0.13 - wind * 0.26, () => {
    cut('M-9 -1 -9 -11 0 -23 9 -11 9 -1 M-11 0 10 0 13 6 10 16 -9 16 -13 8Z', m[1], P.brass);
    line('M-8 3H8 L10 7 8 13H-8 M-6 -2V-9L0 -17 6 -9V-2', P.brass, 0.85);
    cut('M0 4 4 4 2 8 3 11H-3L-2 8 -4 4Z', P.ink, P.brass, 0.8);
    vent(-6, 12, 6, 2, 2.6, P.brass);
  });
}

/** 遮字抄本：涂黑的字行随书页从书脊翻出。 */
function redactorPage({ attack: a, guard: d, wind, wave: w }: EnemyMotion) {
  return strikingPart(-6, -3, 0.13 + a * 0.38 - wind * 0.28 - d * 0.15 + w(2.75, -0.8) * 0.11,
    48, 12, 1 + a * 0.17 - d * 0.54 - wind * 0.3);
}

function redactor(m: Material, motion: EnemyMotion) {
  const { attack: a, guard: d, wave: w } = motion;
  layer(-2, 25, w(2.75, -1.2) * 0.2 - a * 0.28, () => {
    cut('M-4 -2 3 -1 0 14 7 25 -1 22 -6 28 -13 12Z', P.stamp);
    line('M-3 4 -5 14 -2 19', P.cord, 0.8);
    joint(-4, 0, 3.2);
  });
  layer(-7, -3, -0.13 - d * 0.07 + w(2.75) * 0.07, () => {
    cut('M0 -29 -22 -50 -52 -41 -57 28 -28 24 -7 40 3 36Z', m[0], m[2]);
    cut('M-2 -24 -26 -42 -50 -37 -52 23 -21 21 -3 34Z', m[2], m[3]);
    cut('M-2 -26 -26 -43 -49 -39 -50 17 -24 15 -3 31Z', m[3], m[2], 0.9);
    line('M-47 20 -21 18 -6 31 M-49 23 -23 21 -7 34 M-43 -30 -25 -33 -10 -22 M-44 10 -23 7 -11 16 M-36 16 -25 14 -12 21', m[0], 0.85);
    cut('M-45 -24 -25 -27 -10 -15 -10 -4 -28 -14 -46 -11Z', P.ink);
    cut('M-46 -5 -30 -7 -16 0 -16 6 -31 0 -46 2Z', P.ink, P.ink, 0);
    vent(-44, 12, -16, 3, 4, m[0]);
    layer(-48, -36, 0, rivet);
  });
  redactorPage(motion).paint(() => {
    cut('M-3 -28 22 -48 52 -38 58 26 27 25 1 39 -4 33Z', m[0], m[2]);
    cut('M-1 -25 23 -44 49 -36 54 20 24 20 0 34Z', m[2], m[3]);
    cut('M0 -27 24 -46 48 -38 52 14 24 14 0 31Z', m[3], m[2], 0.9);
    line('M5 -23 22 -34 40 -33 M7 -17 19 -25 32 -27 M8 11 25 1 43 3 M8 18 21 10 37 9 M5 31 26 20 49 18 M5 34 26 23 51 21', m[0], 0.85);
    cut('M5 -9 27 -22 45 -20 45 -12 23 -13 5 0Z M15 1 27 -6 46 -6 47 1 28 1 15 7Z', P.ink, P.ink, 0);
    layer(46, -34, 0, rivet);
  });
  // 书脊：一根带关节的液压柱。
  cut('M-12 -29 -7 -32 -2 -29 -1 30 -4 37 -12 34Z', m[1], m[2], 0.85);
  line('M-8 -25 -7 30 M-12 -18 -4 -18 M-11 19 -5 19', m[3], 0.8);
  joint(-7, -22, 3.4);
  joint(-6, 26, 3.4);
}

type EnemyArt = {
  prepare: (motion: EnemyMotion) => EnemyDrawing;
};

function classic(material: Material, paint: (material: Material, motion: EnemyMotion) => void,
  contact: (motion: EnemyMotion) => Point) {
  return (motion: EnemyMotion): EnemyDrawing => ({
    origin: contact(motion),
    paint: () => paint(material, motion),
  });
}

const ENEMY_ART: Record<ArtKey, EnemyArt> = {
  // 目录厅
  shard: { prepare: classic(MAT.paper, shard, p => shardLens(p).origin) },
  examiner: { prepare: classic(MAT.sage, scribe, scribeStaffOrigin) },
  grub: { prepare: cardLouse },
  drift: { prepare: drift },
  indexkite: { prepare: classic(MAT.paper, indexkite, () => ({ x: 50, y: 0 })) },
  puncher: { prepare: classic(MAT.jade, puncher, p => puncherArm(p).origin) },
  inquisitor: { prepare: chiefExaminer },
  rereader: { prepare: rereader },
  bellwarden: { prepare: classic(MAT.bronze, bellwarden, p => bellSwing(p).origin) },
  cataloguer: { prepare: classic(MAT.bronze, catalogue, p => catalogueDrawer(p, 1, (p.strikeIndex + 2) % 4).origin) },

  // 虫蛀的借阅区
  bookmoth: { prepare: classic(MAT.sage, moth, p => mothChest(p).origin) },
  damp: { prepare: damp },
  grubqueen: { prepare: grubQueen },
  stitchworm: { prepare: threadworm },
  shelfspider: { prepare: classic(MAT.sage, shelfspider, p => spiderHead(p).origin) },
  moldcap: { prepare: classic(MAT.sage, moldcap, p => mushroomCap(p).origin) },
  wormking: { prepare: bookwormKing },
  copyist: { prepare: moldCopyist },
  shelfmantis: { prepare: classic(MAT.jade, (m, p) => shelfmantis(m, p.attack - p.wind, p.guard, p.wave), p => mantisArm(p.attack - p.wind, p.guard, p.wave, 1).tip) },
  devourer: { prepare: classic(MAT.sage, bookDevourer, p => devourerHead(p).origin) },

  // 报刊与副本
  ghostprint: { prepare: ghostPrint },
  typeblock: { prepare: classic(MAT.steel, typeblock, p => printingBlock(p).origin) },
  compositor: { prepare: compositor },
  carbon: { prepare: carbonRibbon },
  inkroller: { prepare: classic(MAT.steel, inkroller, p => inkDrum(p).origin) },
  typeswarm: { prepare: classic(MAT.steel, typeswarm, p => typeTile(p, leadingType(p.strikeIndex)).origin) },
  duplex: { prepare: duplex },
  stereotype: { prepare: stereotype },
  rotary: { prepare: classic(MAT.steel, rotary, p => rotaryRoller(p).origin) },
  imprinter: { prepare: classic(MAT.steel, press, p => pressHead(p).origin) },

  // 修复室
  gluebeast: { prepare: glueBeast },
  stitchdoll: { prepare: stitchDoll },
  leathercover: { prepare: leatherCover },
  gluepot: { prepare: classic(MAT.bronze, gluepot, p => {
    const outlet = glueSpout(p).origin;
    return glueFurnace(p).point(outlet.x, outlet.y);
  }) },
  waxcrab: { prepare: classic(MAT.plum, waxcrab, p => waxClaw(p, p.strikeIndex % 2 ? -1 : 1).tip.origin) },
  needlejack: { prepare: classic(MAT.bronze, needlejack, p => puppetNeedle(p).origin) },
  binder: { prepare: binder },
  press: { prepare: bookPress },
  seamcutter: { prepare: classic(MAT.bronze, seamcutter, p => cutterBlade(p, -1).origin) },
  bound: { prepare: bound },

  // 禁书区
  whisperer: { prepare: whisperer },
  blankleaf: { prepare: blankLeaf },
  ashencopy: { prepare: ashenCopy },
  fgotten: { prepare: forgottenReader },
  lockbox: { prepare: classic(MAT.plum, lockbox, p => boxLid(p).origin) },
  redactor: { prepare: classic(MAT.plum, redactor, p => redactorPage(p).origin) },
  silencer: { prepare: silencer },
  lethe: { prepare: lethe },
  sandkeeper: { prepare: nightWatch },
  oblivion: { prepare: eraser },
};

function enemyRig(o: EnemyPose): Rig {
  const [style, advance, lift, lean, bob, cadence] = ENEMY_MOVEMENT[o.art];
  const attack = clamp01(o.lunge);
  const wind = clamp01(-o.lunge / 0.3);
  const scale = o.size / 136;
  const motionScale = o.still ? 0.15 : 1;
  const breathe = o.still ? 0 : Math.sin(o.t * cadence) * (1 - Math.max(attack, wind));
  const act = o.action;
  const beat = act && !o.still ? Math.sin(Math.PI * act.p) ** 2 : 0;
  const buff = act?.k === 'buff' ? beat : 0;
  const scan = act?.k === 'calm' ? beat : 0;
  const toss = act?.k === 'jam' ? beat * Math.cos(Math.PI * act.p) * 2 : 0;
  const reverse = (o.strikeIndex ?? 0) % 2 === 1;
  const twist = reverse ? attack * 0.135 - wind * 0.09 : 0;
  const angle = (wind * lean * 0.5 - attack * lean + twist + o.recoil * 0.075 + breathe * bob * 0.007
    + buff * 0.16 + toss * 0.21 - scan * 0.14 + o.guard * 0.09) * motionScale;
  // 足钉在地上的怪物从脚下转动，浮空纸片从自身中心转动。
  const pivot = bob === 0 ? 42 : 0;
  const load = style === 'slam' ? -7 * wind : lift > 0 ? 4 * wind : -lift * wind;
  const float = bob ? -buff * 10 + scan * 4 + toss * 6 + (reverse ? attack * 9 : 0) : 0;
  return {
    x: o.x + scale * (Math.sin(angle) * pivot + (advance * (0.26 * wind - attack) + 8 * o.recoil) * motionScale),
    y: o.y + scale * ((1 - Math.cos(angle)) * pivot + (bob * breathe + load - lift * attack + float) * motionScale),
    angle, scale, facing: -1,
  };
}

function enemyDrawing(o: EnemyPose, a: EnemyArt) {
  const act = o.action;
  // 塞牌借用各怪物自己的施力部件，强化时收拢，观察时探出。
  const beat = act && !o.still ? Math.sin(Math.PI * act.p) : 0;
  const attack = clamp01(o.lunge + (act?.k === 'jam' ? beat * act.p : act?.k === 'calm' ? beat * 0.3 : 0));
  const wind = clamp01(-o.lunge / 0.3 + (act?.k === 'buff' ? beat * 0.84 : act?.k === 'jam' ? beat * (1 - act.p) : 0));
  const idleAmount = o.still ? 0 : (1 - Math.max(attack, wind)) * (1 - o.recoil) * (1 - o.guard * 0.75);
  return a.prepare({
    t: o.t, attack, wind, recoil: o.recoil, strikeIndex: o.strikeIndex ?? 0,
    guard: o.guard, lit: o.flash > 0.38, wave: (rate, phase = 0) => Math.sin(o.t * rate + phase) * idleAmount,
  });
}

export function enemyWeapon(o: EnemyPose): Point {
  return world(enemyRig(o), enemyDrawing(o, ENEMY_ART[o.art]).origin);
}

export function enemyBody(o: EnemyPose): Point {
  const { x, y } = enemyRig(o);
  return { x, y };
}

const ENEMY_HATCHING = {
  fight: { gap: 5.4, minSpan: 27, ink: 0.55, accents: 0.65 },
  elite: { gap: 3.55, minSpan: 15, ink: 0.8, accents: 0.85 },
  boss: { gap: 2.45, minSpan: 9, ink: 1, accents: 1 },
};

export function drawEnemy(o: EnemyPose, hitAt?: Point) {
  const a = ENEMY_ART[o.art];
  const r = enemyRig(o);
  const drawing = enemyDrawing(o, a);
  // The ward plates sit behind the jaws or blades.
  ward(o, r);
  const paint = () => layer(r.x, r.y, r.angle, drawing.paint, r.scale * r.facing, r.scale);
  return drawPaperCutout(o, r, paint, { hatching: ENEMY_HATCHING[o.type], hitAt });
}
