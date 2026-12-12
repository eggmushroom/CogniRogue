import { baseIdOf } from '../core/cards/registry';
import type { CardId, Eff } from '../core/model/types';
import { g } from './canvas';
import { clamp01 } from './geom';
import { PRINT, withAlpha } from './theme';

export type RangedMove = 'lightning' | 'laser' | 'volley' | 'data' | 'matrix';
export type HeroMove = RangedMove | 'drive' | 'lift' | 'hammer' | 'draw';
export const rangedInk = { lightning: '#78d6c9', laser: '#f17b57', volley: '#efb34e', data: '#79dfb4', matrix: '#9bc5f5' };
export const isRanged = (move: HeroMove): move is RangedMove => move in rangedInk;

// 用基础 ID 识别攻击；同为连击的三缸活塞、双击护架仍然是近身动作。
const byCard: Partial<Record<CardId, HeroMove>> = {
  'base:heavy': 'lightning', c02: 'lightning', c16: 'lightning', c25: 'lightning', c28: 'lightning',
  c41: 'lightning', c57: 'lightning', c83: 'lightning', c89: 'lightning',
  c08: 'volley', c21: 'volley', c48: 'volley', c63: 'volley', c68: 'volley', c71: 'volley',
  c76: 'volley', c90: 'volley', c94: 'volley', c98: 'volley', c107: 'volley', c114: 'volley',
  c84: 'laser', c32: 'laser', c18: 'data', c50: 'data', c70: 'data', c109: 'data',
  c56: 'matrix', c102: 'matrix', c111: 'matrix', c113: 'matrix',
  c26: 'hammer', c36: 'hammer', c37: 'hammer', c86: 'hammer', c88: 'hammer',
  c06: 'lift', c10: 'lift', c47: 'lift', c80: 'lift',
};

// 不读取伤害、连击数或出牌顺序。精炼和追加段使用同一招式。
export function moveForCard(card: CardId | null | undefined, kind: Eff): HeroMove {
  const id = card ? baseIdOf(card) : '';
  return byCard[id] ?? (kind === 'pierce' ? 'laser' : kind === 'drain' ? 'draw' : 'drive');
}

type Point = { x: number; y: number };
interface Flight {
  a: Point; b: Point; t: number; release: number; fly: number;
  landed: boolean; seq: number; waveScale: number; absorbed: number; dmg: number;
}

function shard(color: string, ...xy: number[]) {
  g.beginPath();
  g.moveTo(xy[0], xy[1]);
  for (let i = 2; i < xy.length; i += 2) g.lineTo(xy[i], xy[i + 1]);
  g.closePath();
  g.fillStyle = color;
  g.fill();
}

function flare(x: number, y: number, radius: number, ink: string, turn: number) {
  g.save();
  g.translate(x, y);
  g.rotate(turn);
  for (let i = 0; i < 6; i++) {
    const r = i % 2 ? radius * .56 : radius;
    shard(ink, -r * .12, -r * .19, r, 0, -r * .1, r * .19);
    shard(PRINT.parchment, 0, -r * .11, r * .73, 0, 0, r * .1);
    g.rotate(Math.PI / 3);
  }
  g.restore();
}

// 每段使用固定折点，只在放电时变形一次，避免每帧随机闪烁。
function lightning(len: number, p: number, seq: number, weight: number, still: boolean) {
  const ink = rangedInk.lightning;
  const sign = seq % 2 ? -1 : 1;
  const phase = still ? 0 : clamp01((p - .42) * 3);
  const bends = [0, -11, 14, -31, 4, -9, 27, -18, 8, -12, 0];
  const path = new Path2D();
  const branches = new Path2D();
  path.moveTo(0, 0);
  for (let i = 1; i < bends.length; i++) {
    const x = len * i / (bends.length - 1);
    const wobble = i === bends.length - 1 ? 0 : 12 * Math.sin(i * 8 + seq * 3) * phase;
    const y = (bends[i] + wobble) * sign * (still ? .6 : 1);
    if (i === 3 || i === 6 || i === 8) {
      const h = (i === 3 ? -1 : 1) * sign;
      path.lineTo(x + 18, y - h * 9);
      branches.moveTo(x, y);
      branches.lineTo(x + 31, y + h * 24);
      branches.lineTo(x + 21, y + h * 27);
      branches.lineTo(x + 84, y + h * (43 + phase * 12));
    }
    path.lineTo(x, y);
  }
  g.lineJoin = 'bevel';
  g.strokeStyle = ink;
  g.lineWidth = 3.5;
  g.stroke(branches);
  g.lineWidth = (7 + 5 * p) * weight;
  g.stroke(path);
  g.strokeStyle = '#fffad6';
  g.lineWidth *= .39;
  g.stroke(path);
  flare(0, 0, 30 * weight, ink, sign * .25);
}

function laser(len: number, p: number, weight: number) {
  const ink = rangedInk.laser;
  const r = (3 + 9 * p) * weight;
  // 聚焦的扁环和细瞄线先出现，中心光束在命中时最宽。
  shard(withAlpha(ink, .24), 0, -r * 2.1, len, -r, len, r, 0, r * 2.1);
  shard(ink, 0, -r, len, -r * .62, len, r * .62, 0, r);
  shard('#fff6cc', 0, -r * .46, len, -r * .23, len, r * .23, 0, r * .46);
  for (const x of [12, 33]) {
    g.beginPath();
    g.ellipse(x, 0, 7, r + (x === 12 ? 21 : 11), 0, 0, Math.PI * 2);
    g.strokeStyle = x === 12 ? ink : PRINT.parchment;
    g.lineWidth = 3;
    g.stroke();
  }
  for (const side of [-1, 1]) {
    const x = p * (len - 154);
    shard(PRINT.parchment, x, side * (r + 4), x + 132, side * (r + 4), x + 94, side * (r + 7));
  }
}

function volley(len: number, p: number, seq: number, weight: number, still: boolean) {
  const ink = rangedInk.volley;
  const x = p * len;
  const tail = Math.min(x, 156 * weight);
  if (!still && p < .8) {
    flare(4, 0, (1 - p) * 46, ink, seq * .73);
    g.save();
    g.translate(-18 - 48 * p, 52 * p * p - 89 * p);
    g.rotate(seq + p * 5);
    shard(ink, -8, -4, 8, -5, 6, 5, -8, 4);
    shard(PRINT.parchment, -8, -4, 8, -5, 6, -1, -8, 0);
    g.restore();
  }
  if (x < 1) return;
  g.translate(x, 0);
  const h = 7 * weight;
  // 短铜色铆钉，实心剪影与后方断开的速度线分开。
  if (tail > 56) shard(ink, -tail, 1, -51, -3, -51, 3);
  shard('#48372f', -42, -h-3, -12, -h-3, 0, -4, 0, 4, -12, h+3, -42, h+3);
  shard(ink, -38, -h, -12, -h, -3, -2, -3, 2, -12, h, -38, h);
  shard('#fff6cc', -38, -h, -12, -h, -6, -2, -38, -2);
  g.fillStyle = '#905336';
  g.fillRect(-32, -h, 4, 2 * h);
  for (const side of [-1, 1]) {
    const y = side * (h + 6);
    shard(ink, -tail * .34, y, -tail, y + side * 4, -tail * .77, y);
  }
}

// 数列和节点在目标局部绘制，向中心汇聚；受盾拦截时不画盾后部分。
function dataColumns(p: number, seq: number, ink: string) {
  g.font = 'bold 18px monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const bits = '0110100110010110';
  for (let col = -2; col <= 2; col++) {
    const x = col * (36 - 29 * p);
    const y = -(1 - p) * (204 + ((col + 2) * 31 + seq * 13) % 73);
    for (let row = 0; row < 6; row++) {
      const top = y - row * 20;
      if (top < -288) break;
      g.fillStyle = withAlpha(row ? '#173d37' : ink, 1 - row * .115);
      g.fillRect(x - 8, top - 9, 16, 18);
      g.fillStyle = row ? withAlpha(ink, 1 - row * .08) : '#142e2c';
      g.fillText(bits[(seq * 5 + (col + 2) * 3 + row) % bits.length], x, top);
    }
  }
}

function network(p: number, ink: string) {
  const radius = 148 - 122 * p * p;
  g.rotate(.24 + p * .43);
  const node = (i: number) => ({ x: Math.cos(i * Math.PI / 3) * radius, y: Math.sin(i * Math.PI / 3) * radius });
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = node(i);
    for (const gap of [1, 2]) {
      const b = node(i + gap);
      g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
    }
    g.moveTo(a.x, a.y); g.lineTo(a.x * (1 - p), a.y * (1 - p));
  }
  g.strokeStyle = withAlpha(ink, .8); g.lineWidth = 2.5; g.stroke();
  for (let i = 0; i < 6; i++) {
    const a = node(i);
    g.save(); g.translate(a.x, a.y);
    shard('#273b52', -14, 0, 0, -14, 14, 0, 0, 14);
    shard(ink, -11, 0, 0, -11, 11, 0, 0, 11);
    shard(PRINT.parchment, -11, 0, 0, -11, 11, 0);
    g.restore();
  }
}

function projector(ink: string) {
  shard('#342e30', -26,-16, -6,-37, 9,-25, 9,25, -6,37, -26,16);
  shard('#b58954', -22,-13, -7,-31, 3,-22, 3,22, -7,31, -22,13);
  for (const side of [-1, 1]) {
    shard(PRINT.parchment, -20,side*15, -32,side*56, -10,side*40, -4,side*24);
    shard(ink, -16,side*19, -25,side*48, -14,side*40, -9,side*26);
  }
  g.fillStyle = '#342e30'; g.fillRect(-11,-19,17,38);
  g.fillStyle = ink; g.fillRect(-6,-13,10,26);
  g.fillStyle = PRINT.parchment; g.fillRect(0,-8,5,16);
}

export function drawRanged(s: Flight, move: RangedMove, still: boolean) {
  const age = s.t - s.fly;
  const stopped = s.absorbed > 0 && !s.dmg;
  const fade = 1 - clamp01(age / (stopped ? .042 : move === 'volley' ? .05 : .095));
  if (!fade) return;
  const origin = move === 'laser' ? { x: s.b.x - 276, y: s.b.y - 240 }
    : move === 'lightning' ? { x: s.b.x - 122, y: s.b.y - 282 } : s.a;
  const dx = s.b.x - origin.x, dy = s.b.y - origin.y;
  const len = Math.hypot(dx, dy);
  const p = clamp01((s.t - s.release) / (s.fly - s.release));
  const ink = rangedInk[move];
  const weight = Math.min(1.32, s.waveScale);
  g.save();
  g.globalAlpha *= fade * (still ? .65 : 1);
  if (move === 'data' || move === 'matrix') {
    g.translate(s.b.x, s.b.y);
    if (stopped) { g.beginPath(); g.rect(-320, -320, 320, 640); g.clip(); }
    const progress = still ? .62 : clamp01(s.t / s.fly);
    if (move === 'data') dataColumns(progress, s.seq, ink);
    else network(progress, ink);
    g.restore();
    return;
  }
  g.translate(origin.x, origin.y);
  g.rotate(Math.atan2(dy, dx));
  if (move === 'laser') projector(ink);
  if (s.t < s.release) {
    const charge = s.t / s.release;
    if (move === 'laser') {
      g.fillStyle = withAlpha(ink, .62 * charge);
      g.fillRect(0, -1, len, 2);
    }
    if (!still && move !== 'volley') flare(0, 0, 22 * charge, ink, charge * .8);
  } else {
    if (move === 'lightning') lightning(len, p, s.seq, weight, still);
    if (move === 'laser') laser(len, p, weight);
    if (move === 'volley') volley(len, p, s.seq, weight, still);
    if (s.landed && !stopped && !still) flare(len, 0, (move === 'volley' ? 30 : 49) * weight, ink, s.seq + .16);
  }
  g.restore();
}
