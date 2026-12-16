import { g } from './canvas';
import { clamp01 } from './geom';
import type { HeroMove, RangedMove } from '../core/combat/hero-moves';
import { PRINT, withAlpha } from './theme';

export const rangedInk: Record<RangedMove, string> = {
  pulse: '#65d9ed', lightning: '#78d6c9', laser: '#f17b57', volley: '#efb34e', probe: '#94e6c9',
  heat: '#ff793c', reflect: '#96e5ff', data: '#79dfb4', matrix: '#9bc5f5',
};
export const isRanged = (move: HeroMove): move is RangedMove => move in rangedInk;
export const sustained = (move: HeroMove) => isRanged(move) && move !== 'volley' && move !== 'probe' && move !== 'pulse';

type Point = { x: number; y: number };
interface Flight {
  a: Point; b: Point; t: number; windup: number; release: number; fly: number;
  drones?: number;
  color: string;
  landed: boolean; seq: number; waveScale: number; absorbed: number; dmg: number;
  scan?: boolean;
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

function laser(len: number, p: number, weight: number, ink: string) {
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

export function drawPulseWave(x: number, p: number, ink: string, scan: boolean) {
  // 同一段只画一道波前，扫频沿纵轴打开。
  const h = (scan ? 92 : 47) * (.55 + .45 * p);
  g.translate(x, 0);
  for (const side of [-1, 1]) {
    const y = h * side;
    shard(withAlpha(ink, .38), 0, 0, -43, y, -122, y * .62, -182, 0);
    shard(ink, 0, 0, -14, y * .56, -48, y, -31, y * .44, -24, 0);
    shard(PRINT.parchment, 0, 0, -14, y * .56, -39, y * .89, -21, y * .47, -9, 0);
    shard(ink, -32, side * 3, -144, side * 3, -64, side * 10);
  }
}

function probe(x: number, ink: string) {
  g.translate(x, 0);
  shard('#233a39', 0, 0, -47, -9, -80, -5, -80, 5, -47, 9);
  shard(ink, 0, 0, -46, -6, -65, 0, -46, 6);
  shard(PRINT.parchment, 0, 0, -46, -6, -65, 0);
  g.fillStyle = ink;
  g.fillRect(-194, -1.5, 122, 3);
  for (const i of [0, 1, 2]) g.fillRect(-76 - i * 15, -7, 5, 14);
}

function heat(len: number, p: number, ink: string) {
  const h = 15 + p * 14;
  for (const side of [-1, 1]) {
    const y = side * h;
    shard(withAlpha(ink, .36), 0, 0, 25, y * 1.6, len, y * .36, len, 0);
    shard(ink, 0, 0, 12, y, len, y * .21, len, 0);
    shard('#fff0a1', 0, 0, 24, y * .52, len, 0);
    for (let i = 0; i < 6; i++) {
      const x = ((i + p * 2) / 6 % 1) * len;
      const dy = y * (1.3 + .6 * Math.sin(i * 7 + p * 5));
      shard('#ffb23f', x, dy, x - 54, dy + side * 6, x - 21, dy - side * 3);
    }
  }
}

// 先沿光束回到发射机，再由发射机送往随姿态移动的胸口核心。
export const SIPHON_TAIL = .36;
export function drawSiphon(s: Flight, core: Point) {
  const age = s.t - s.fly;
  if (age < 0 || age >= SIPHON_TAIL) return;
  const relay = .15;
  const arrival = .29;
  const collecting = age < relay;
  const from = collecting ? s.b : s.a;
  const to = collecting ? s.a : core;
  const p = collecting ? age / relay : clamp01((age - relay) / (arrival - relay));
  const dx = to.x - from.x, dy = to.y - from.y;
  const x = from.x + dx * p, y = from.y + dy * p;
  const tail = Math.min(Math.hypot(dx, dy) * p, collecting ? 130 : 65) * (1 - p ** 4);
  g.save();
  g.translate(x, y);
  g.rotate(Math.atan2(dy, dx));
  g.globalAlpha *= 1 - clamp01((age - arrival) / (SIPHON_TAIL - arrival));
  shard(withAlpha(s.color, .62), -tail, 0, -6, -9, 10, 0, -6, 9);
  shard('#edfff3', -tail * .55, 0, -3, -4, 7, 0, -3, 4);
  if (age >= arrival) flare(0, 0, 22, s.color, 0);
  g.restore();
}

export function drawRanged(s: Flight, move: RangedMove, still: boolean) {
  const age = s.t - s.fly;
  const stopped = s.absorbed > 0 && !s.dmg;
  const fade = move === 'laser' && !stopped
    ? 1 - clamp01((age - (s.drones ? .155 : .05)) / .1)
    : 1 - clamp01(age / (stopped ? .042 : move === 'volley' ? .05 : .095));
  if (!fade) return;
  const origin = s.a;
  const dx = s.b.x - origin.x, dy = s.b.y - origin.y;
  const len = Math.hypot(dx, dy);
  const p = clamp01((s.t - s.release) / (s.fly - s.release));
  const ink = s.color;
  const weight = Math.min(1.32, s.waveScale) * (s.drones && move === 'laser' ? .62 : 1);
  g.save();
  g.globalAlpha *= fade * (still ? .65 : 1);
  if (stopped) {
    g.beginPath();
    g.rect(origin.x - 320, s.b.y - 640, dx + 320, 1280);
    g.clip();
  }
  if (move === 'data' || move === 'matrix') {
    const progress = still ? .62 : clamp01(s.t / s.fly);
    g.beginPath();
    for (const side of [-1, 1]) {
      g.moveTo(origin.x, origin.y);
      g.lineTo(s.b.x - 24, s.b.y + side * 90 * (1 - progress));
    }
    g.lineWidth = 2;
    g.strokeStyle = withAlpha(ink, .56 * progress);
    g.stroke();
    flare(origin.x, origin.y, 18 * progress, ink, progress);
    g.translate(s.b.x, s.b.y);
    if (move === 'data') dataColumns(progress, s.seq, ink);
    else network(progress, ink);
    g.restore();
    return;
  }
  g.translate(origin.x, origin.y);
  g.rotate(Math.atan2(dy, dx));
  if (s.t < s.release) {
    const charge = move === 'laser' || move === 'pulse' || move === 'volley'
      ? clamp01((s.t - s.windup) / (s.release - s.windup)) : s.t / s.release;
    if (move === 'laser' && !s.drones && charge > 0 && !still) {
      g.lineWidth = 2.5;
      g.strokeStyle = withAlpha(ink, charge);
      g.beginPath();
      g.arc(0, 0, 36 - 24 * charge, 0, Math.PI * 2);
      g.stroke();
    }
    if ((move === 'laser' && !s.drones) || move === 'probe') {
      g.fillStyle = withAlpha(ink, .62 * charge);
      g.fillRect(0, -1, len, 2);
    }
    if (!still && move !== 'volley' && !(s.drones && move === 'laser') && charge > 0) {
      flare(0, 0, (move === 'heat' ? 40 : 26) * charge, ink, charge * .8);
    }
  } else {
    const phase = still ? 1 : p;
    switch (move) {
      case 'lightning': lightning(len, phase, s.seq, weight, still); break;
      case 'laser': case 'reflect': laser(len, phase, weight, ink); break;
      case 'volley': volley(len, phase, s.seq, weight, still); break;
      case 'heat': heat(len, phase, ink); break;
      case 'pulse': case 'probe':
        g.beginPath(); g.rect(0, -130, len, 260); g.clip();
        if (move === 'pulse') drawPulseWave(len * phase, phase, ink, !!s.scan);
        else probe(len * phase, ink);
        break;
    }
    if (s.landed && !stopped && !still) flare(len, 0, (move === 'volley' ? 30 : 49) * weight, ink, s.seq + .16);
  }
  g.restore();
}
