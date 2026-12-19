import { g, VH, VW, stagedCanvas, type SceneLayer, withContext } from './canvas';
import { drawEnemy } from './creatures';
import { C, CARD_PAPER, MAP, withAlpha } from './theme';
import type { ArtKey, FoeTpl } from '../core/model';

export const MAP_PAPER_WIDTH = 1100;
// 纸背悬在版心之外，不参与路线和图例的排版。
export const MAP_CURL_BLEED = 80;

const desk = stagedCanvas(makePaper(VW, VH, MAP.deskLight, MAP.deskDark, false, 0.06));
let surface: ReturnType<typeof mapSheet> | undefined;
let sheetContext: CanvasRenderingContext2D | undefined;
let sheetLayer: SceneLayer | undefined;
let lastTop = Number.NaN;
const EDGE_FADE = 16;
const PAPER_LIGHT = CARD_PAPER.backInk;
const PAPER_SHADE = CARD_PAPER.edge;
const bossStamps = new Map<ArtKey, HTMLCanvasElement>();
const bossPortraits = new Map<ArtKey, HTMLCanvasElement>();

export const BOSS_RADIUS = 134;

// 干笔印圈：保留断墨和笔锋，让首领立绘仍是图案的主体。
export function drawBossSeal(color: string) {
  g.save();
  g.scale(BOSS_RADIUS / 100, BOSS_RADIUS / 100);
  g.fillStyle = color;
  const stroke = new Path2D('M-15 -99 Q39 -108 76 -64 L62 -70 Q89 -49 97 -16 Q76 -57 53 -60 L63 -50 Q30 -87 -17 -86 L-2 -91 Q-37 -88 -60 -69 Q-44 -89 -15 -99Z');
  const tip = new Path2D('M0 -126 Q-2 -108 -10 -101 L0 -91 L10 -101 Q3 -107 0 -126Z M0 -112 L4 -102 L0 -98 L-4 -102Z');
  const line = new Path2D('M-78 -57 Q-56 -92 -17 -98 M-53 -61 Q-20 -93 26 -80 M23 -103 Q63 -94 83 -63');
  g.lineWidth = 1.4;
  g.strokeStyle = color;
  for (let i = 0; i < 4; i++) {
    g.fill(stroke);
    g.stroke(line);
    g.save();
    g.scale(1, i % 2 ? 0.92 : 1);
    g.fill(tip, 'evenodd');
    g.restore();
    g.rotate(Math.PI / 2);
  }
  g.restore();
}

export function drawMapBoss(foe: FoeTpl, x: number, y: number, revealed: boolean) {
  const cache = revealed ? bossPortraits : bossStamps;
  let stamp = cache.get(foe.art);
  if (!stamp) {
    stamp = document.createElement('canvas');
    stamp.width = stamp.height = 1024;
    const context = stamp.getContext('2d')!;
    context.scale(4, 4);
    withContext(context, () => drawEnemy({
      art: foe.art, type: foe.type, x: 128, y: 128, size: 116,
      t: 0, lunge: 0, recoil: 0, flash: 0, guard: 0, still: true,
    }));
    // 未到达时印成褐色，解锁后保留战斗原画的印色和纸边。
    const print = context.getImageData(0, 0, stamp.width, stamp.height);
    // 按墨迹取景，避免偏心的战斗立绘被印章截断。
    let left = print.width, right = -1, top = print.height, bottom = -1;
    for (let i = 0; i < print.data.length; i += 4) {
      if (!print.data[i + 3]) continue;
      const px = (i / 4) % print.width, py = Math.floor(i / 4 / print.width);
      left = Math.min(left, px);
      right = Math.max(right, px);
      top = Math.min(top, py);
      bottom = Math.max(bottom, py);
      if (revealed) continue;
      const pale = (print.data[i] + print.data[i + 1] + print.data[i + 2]) / 765;
      print.data[i] = 34 + pale * 147;
      print.data[i + 1] = 27 + pale * 131;
      print.data[i + 2] = 22 + pale * 99;
      print.data[i + 3] *= 1 - pale ** 3 * 0.37;
    }
    if (right < left) return;
    stamp.width = right - left + 1;
    stamp.height = bottom - top + 1;
    context.putImageData(print, -left, -top);
    cache.set(foe.art, stamp);
  }
  const fit = Math.min(204 / stamp.width, 182 / stamp.height);
  const w = stamp.width * fit, h = stamp.height * fit;
  g.drawImage(stamp, x - w / 2, y - h / 2, w, h);
}

export function legendPaper(w: number, h: number) {
  return stagedCanvas(makePaper(w, h, CARD_PAPER.backInk, MAP.sheetTop, false, 0.28)).finish();
}

function* makePaper(w: number, h: number, top: string, bottom: string, sheet = false, fiber = sheet ? 0.22 : 0.1) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const light = ctx.createLinearGradient(w * 0.12, 0, w * 0.45, h);
  light.addColorStop(0, top);
  light.addColorStop(1, bottom);
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, w, h);

  if (sheet) {
    const shading = ctx.createLinearGradient(0, 0, w, 0);
    shading.addColorStop(0, withAlpha(PAPER_SHADE, 0.16));
    shading.addColorStop(0.28, withAlpha(PAPER_LIGHT, 0.23));
    shading.addColorStop(0.67, 'transparent');
    shading.addColorStop(1, withAlpha(PAPER_SHADE, 0.12));
    ctx.fillStyle = shading;
    ctx.fillRect(0, 0, w, h);

    // 在底纸上分层铺淡墨，保留大块不均匀的纸浆纹理。
    let grain = 7421;
    for (const size of [160, 54, 17]) {
      const pulp = document.createElement('canvas');
      pulp.width = Math.ceil(w / size);
      pulp.height = Math.ceil(h / size);
      const brush = pulp.getContext('2d')!;
      for (let i = 0; i < pulp.width * pulp.height; i++) {
        grain = (Math.imul(grain, 1664525) + 1013904223) >>> 0;
        brush.fillStyle = grain > 0x7fffffff ? PAPER_LIGHT : MAP.ink;
        brush.globalAlpha = 0.032 * Math.abs(grain / 2147483648 - 1);
        brush.fillRect(i % pulp.width, Math.floor(i / pulp.width), 1, 1);
      }
      ctx.drawImage(pulp, 0, 0, w, h);
    }
  }

  yield;
  const finish = ctx.getImageData(0, 0, w, h);
  const pixels = finish.data;
  let seed = 1802;
  const sample = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  // 分段调色但不重置种子，纤维和纸纹与一次性生成时一致。
  const amount = sheet ? 13 : 7;
  const stride = 4 * w * 160;
  for (let start = 0; start < pixels.length; start += stride) {
    yield;
    const end = Math.min(start + stride, pixels.length);
    for (let i = start; i < end; i += 4) {
      const tone = (sample() - 0.5) * amount;
      pixels[i] += tone;
      pixels[i + 1] += tone;
      pixels[i + 2] += tone;
    }
  }
  ctx.putImageData(finish, 0, 0);
  yield;
  for (const color of [withAlpha('#87734a', fiber), withAlpha(PAPER_LIGHT, sheet ? 0.42 : 0.05)]) {
    ctx.beginPath();
    for (let i = 0; i < w * h / 850; i++) {
      const x = sample() * w, y = sample() * h;
      const dx = 1 + sample() ** 2 * 12;
      const dy = (sample() - 0.53) * (dx + 4);
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + dx * 0.35, y + dy * 0.8, x + dx, y + dy);
    }
    ctx.lineWidth = 0.7;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  if (sheet) {
    yield;
    finishSheet(ctx, w, h);
  }
  return canvas;
}

type Tear = [position: number, opening: number, depth: number];

function traceTornEdge(path: Path2D, x: number, start: number, end: number, inward: number, tears: Tear[]) {
  const step = Math.sign(end - start);
  let previous = start;
  let lip = 0;
  for (const [position, size, fullDepth] of tears) {
    const depth = fullDepth * (0.39 + 0.14 * Math.cos(position * 31));
    const opening = Math.min(size * 0.37, Math.abs(end - start) * 0.04);
    const entry = start + (end - start) * position - opening * step / 2;
    const span = entry - previous;
    const drift = 9 * inward * Math.sin(position * 22);
    // 长边有缓慢的弯曲，短纤维只改变轮廓一两个像素。按纸面坐标取样，滚动时不闪烁。
    const steps = Math.max(2, Math.ceil(Math.abs(span) / 11));
    const nextLip = 5 * Math.sin(position * 39);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, y = previous + span * t;
      const grain = 1.35 * Math.sin(y * 0.075) + 0.85 * Math.sin(y * 0.31 + inward);
      const offset = lip + (nextLip - lip) * t + Math.sin(t * Math.PI) * (drift + grain);
      path.lineTo(x + inward * offset, y);
    }
    lip = nextLip;
    path.lineTo(x + inward * (lip + depth * 0.27), entry + opening * step * 0.13);
    path.lineTo(x + inward * (lip + depth * 0.2), entry + opening * step * 0.28);
    path.lineTo(x + inward * (lip + depth), entry + opening * step * 0.56);
    path.lineTo(x + inward * (lip + depth * 0.64), entry + opening * step * 0.60);
    path.lineTo(x + inward * (lip + depth * 0.51), entry + opening * step * 0.78);
    lip *= 0.65;
    previous = entry + opening * step;
    path.lineTo(x + inward * lip, previous);
  }
  path.quadraticCurveTo(x + inward * lip, (previous + end) / 2, x, end);
}

export function scrollHead(w: number) {
  return `M1 42 Q-5 1 24 2 Q${w / 2} 5 ${w + 8} 1 C${w - 6} 12 ${w + 2} 74 ${w - 1} 149`;
}

export function drawScrollTurn(ctx: CanvasRenderingContext2D, w: number) {
  const turn = ctx.createLinearGradient(w - 7, 0, w + 31, 0);
  turn.addColorStop(0, CARD_PAPER.edge);
  turn.addColorStop(1, MAP.sheetTop);
  ctx.fillStyle = turn;
  ctx.fill(new Path2D(`M${w - 11} 2 C${w + 30} -6 ${w + 16} 46 ${w + 34} 41 Q${w + 27} 49 ${w - 10} 46Z`));
}

// 纸背和裂口内层从正面轮廓后露出。暗面沿折弯方向走，不横贯整张图。
function paintMapFolds(ctx: CanvasRenderingContext2D, split: number) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-over';
  const back = new Path2D(`M100 12 C64 14 26 21 28 52 C30 94 43 213 23 239
    Q16 247 4 241 C7 261 18 262 48 261 Q57 261 62 247 L63 262 L99 264 Z`);
  const shade = ctx.createLinearGradient(23, 30, 56, 264);
  shade.addColorStop(0, CARD_PAPER.lit);
  shade.addColorStop(0.32, CARD_PAPER.face);
  shade.addColorStop(0.82, CARD_PAPER.edge);
  shade.addColorStop(1, CARD_PAPER.face);
  ctx.save();
  ctx.clip(back);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = withAlpha(PAPER_LIGHT, 0.19);
  for (let i = 0; i < 8; i++) {
    const x = 30 + i * 3.4;
    ctx.beginPath();
    ctx.moveTo(x, 42 + (i % 3) * 10);
    ctx.bezierCurveTo(x + 4, 93, x + 17, 240 - i, x - 16, 250 + 2 * i);
    ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = shade;
  ctx.fill(back);
  ctx.translate(split, 0);
  const recess = ctx.createLinearGradient(0, 0, 32, -4);
  recess.addColorStop(0, CARD_PAPER.under);
  recess.addColorStop(0.52, CARD_PAPER.edge);
  recess.addColorStop(1, CARD_PAPER.lit);
  ctx.fillStyle = recess;
  ctx.fill(new Path2D('M4 64 Q12 10 28 13 L58 120 L14 122 Z'));
  ctx.restore();
}

// 档案馆页边插画：用同色的轻印、复线和局部排线，图案在纸外自然截断。
const marginArt = {
  arch: `M-12 8 L11 8 15 17 38 20 46 27 43 34 34 36 31 48 25 50 24 119 36 126 37 134 46 138 48 145 -10 146
    M-5 26 L41 29 M-4 35 L38 36 M-1 42 L31 43 M-4 50 L25 50 M20 54 L19 116 M12 52 L10 117 M-3 124 L34 126 M-4 133 L35 134 M-8 138 L42 139
    M-3 57 Q16 73 7 110 L3 116 M2 65 L1 109 M32 38 Q43 55 39 69 Q35 74 31 69 Q29 64 35 64 L36 67
    M7 135 l-4 4 m10 -4 l-4 4 m10 -4 l-4 4 m10 -4 l-4 4 m10 -4 l-4 4 M27 21 l-3 6 m9 -5 l-2 5`,
  folios: `M-6 32 L39 18 Q48 24 48 38 L-4 52 M40 23 L-1 36 M42 30 L4 42 M3 52 L55 52 Q49 62 56 71 L-4 73
    M53 56 L-4 57 M50 67 L24 67 M6 73 L36 74 38 91 0 92 M26 75 L27 90 M30 76 L31 90 M-5 92 L66 92 60 100 -7 100 M39 101 Q4 111 5 143 L-4 141 M24 102 Q7 110 2 122
    M14 57 L14 83 20 79 24 85 23 58 M4 106 l5 -5 M4 113 l11 -11 M4 119 l16 -17`,
  lamp: `M-6 13 Q5 4 20 13 Q34 28 53 23 Q49 35 38 32 Q33 29 38 26 M-4 21 Q7 11 19 21 Q30 33 44 35
    M31 34 L32 55 M28 40 L35 40 M29 49 L35 49 M32 53 q-10 8 0 12 q10 -5 0 -12 M31 65 L12 82 52 82 33 65 M17 77 L46 77
    M15 84 L19 113 47 113 50 84 M21 84 L25 112 M43 84 L40 112 M16 114 L50 114 45 120 21 120 Z M29 121 L33 130 37 121
    M33 91 Q21 106 33 108 Q42 105 33 91 M25 74 l5 -5 m1 6 l5 -5 M59 90 l6 -3 M59 99 l8 2 M8 96 l-6 -2`,
  dial: `M-3 3 L3 24 M10 17 L6 26 M-4 25 A44 44 0 1 1 -3 113 M0 30 A39 39 0 0 1 1 108 M0 36 A33 33 0 0 1 0 102
    M0 67 L24 44 12 65 57 69 12 74 23 93 2 79 -2 101 M1 70 L53 69 M7 34 L6 40 M20 40 L17 45 M31 51 L26 54 M31 86 L27 84 M18 99 L15 94
    M0 117 L5 128 9 116 M27 28 L31 21 M42 44 L48 41 M44 92 L50 96 M25 109 L30 116`,
  letter: `M-5 26 L50 15 60 50 -2 62 Z M-2 27 L29 39 50 16 M-1 61 L18 36 M59 50 L36 33 M24 37 q2 -7 9 -4 q8 6 -2 12 q-8 0 -7 -8 M28 38 l2 3 3 -5 M5 21 l24 -5 M6 17 l13 -3`,
};

function marginSketch(ctx: CanvasRenderingContext2D, motif: keyof typeof marginArt, x: number, y: number, scale: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const ink = new Path2D(marginArt[motif]);
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.strokeStyle = withAlpha(MAP.ink, 0.28);
  ctx.lineWidth = 2.1;
  ctx.stroke(ink);
  ctx.translate(1.6, -1.1);
  ctx.rotate(0.013);
  ctx.lineWidth = 1;
  ctx.strokeStyle = withAlpha(MAP.ink, 0.16);
  ctx.stroke(ink);
  ctx.restore();
}

function mendPaper(ctx: CanvasRenderingContext2D, y: number) {
  ctx.save();
  ctx.translate(32, y);
  ctx.strokeStyle = withAlpha(MAP.ink, 0.4);
  ctx.lineWidth = 1.7;
  ctx.stroke(new Path2D('M-36 2 L-19 -3 -9 -2 6 -8 17 -7 32 -18'));
  const strip = new Path2D('M-42 -13 L42 -14 40 -9 44 -6 41 -3 43 1 40 4 43 9 42 13 -43 14 -40 8 -43 5 -41 1 -43 -2 -40 -7 Z');
  for (const angle of [1.04, -0.54]) {
    ctx.save();
    ctx.rotate(angle);
    ctx.fillStyle = withAlpha('#f3e3bb', 0.58);
    ctx.fill(strip);
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = withAlpha(CARD_PAPER.edge, 0.25);
    ctx.stroke(strip);
    ctx.strokeStyle = withAlpha(PAPER_LIGHT, 0.6);
    ctx.stroke(new Path2D('M-38 -9 L22 -10 M11 8 L39 7 M-32 12 L-22 10'));
    ctx.restore();
  }
  ctx.restore();
}

function finishSheet(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const left = MAP_CURL_BLEED + 18, right = w - 19, bottom = h - 14;
  const split = right - 260;
  const outline = new Path2D(`M35 31 Q67 9 106 13 C165 19 194 7 258 11
    C446 10 580 15 682 12 Q798 15 ${split - 10} 13
    C${split + 5} 10 ${split + 16} 55 ${split + 19} 95 Q${split + 21} 112 ${split + 27} 120
    C${split + 13} 93 ${split + 49} 84 ${split + 24} 13
    C${split + 74} 12 ${right - 68} 23 ${right - 43} 26 Q${right - 9} 28 ${right - 5} 60
    Q${right + 2} 96 ${right} 224`);
  traceTornEdge(outline, right, 224, bottom - 9, -1, [
    [0.074, 15, 15], [0.14, 46, 36], [0.32, 27, 20], [0.48, 15, 12],
    [0.62, 55, 31], [0.80, 36, 27], [0.91, 13, 14],
  ]);
  outline.lineTo(right - 5, bottom + 2);
  outline.quadraticCurveTo(w * 0.9, bottom - 3, w * 0.82, bottom);
  outline.lineTo(w * 0.82 - 7, bottom - 21);
  outline.lineTo(w * 0.82 - 9, bottom - 1);
  outline.bezierCurveTo(w * 0.61, bottom + 7, w * 0.4, bottom - 6, left + 150, bottom);
  outline.lineTo(left + 146, bottom - 15);
  outline.lineTo(left + 134, bottom - 37);
  outline.lineTo(left + 140, bottom - 12);
  outline.lineTo(left + 139, bottom);
  outline.quadraticCurveTo(left + 58, bottom + 5, left + 7, bottom - 1);
  outline.quadraticCurveTo(left - 1, bottom - 2, left, bottom - 12);
  traceTornEdge(outline, left, bottom - 12, 341, 1, [
    [0.06, 24, 12], [0.17, 51, 33], [0.29, 18, 15], [0.46, 38, 25],
    [0.61, 14, 16], [0.76, 61, 37], [0.92, 26, 20],
  ]);
  outline.bezierCurveTo(94, 308, 94, 298, 91, 291);
  outline.lineTo(111, 306);
  outline.lineTo(83, 273);
  outline.bezierCurveTo(69, 226, 73, 20, 35, 31);
  outline.closePath();

  ctx.save();
  ctx.save();
  ctx.clip(outline);
  for (const [x, y, radius] of [[56, 40, 114], [split + 31, 31, 53], [right - 42, 46, 91]]) {
    const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, withAlpha(PAPER_LIGHT, 0.78));
    light.addColorStop(1, withAlpha(PAPER_LIGHT, 0));
    ctx.fillStyle = light;
    ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
  }
  ctx.lineWidth = 2;
  ctx.strokeStyle = withAlpha(PAPER_LIGHT, 0.78);
  ctx.stroke(new Path2D(`M40 32 C74 47 68 178 84 265 M${split + 28} 14 Q${split + 52} 57 ${split + 27} 100`));
  ctx.strokeStyle = withAlpha(MAP.ink, 0.21);
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 14; i++) {
    const x = right - 82 + 4 * i;
    const y = 59 + 6 * Math.sin(i * 2.7);
    ctx.beginPath();
    ctx.moveTo(x - 12, 17);
    ctx.quadraticCurveTo(x + 2, 35, x + 8, y);
    ctx.moveTo(65 + 3 * i, 89 - i * 0.73);
    ctx.lineTo(69 + 3 * i, 110 - i * 0.72 + Math.sin(i * 3) * 3);
    ctx.stroke();
  }
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = withAlpha(MAP.ink, 0.29);
  ctx.stroke(new Path2D(`M${right} 68 l-54 4 1 11 54 -3 M${right - 50} 83 l1 53 53 1 M${right - 45} 137 l13 12 32 -1
    M91 10 Q107 22 109 40 L97 63 86 57 73 29 M102 54 Q114 58 116 80 L107 87 66 96 61 82
    M64 111 L115 101 Q124 103 128 138 L116 150 94 154 M121 87 L133 132 M78 207 L84 260 93 266 86 270 92 289`));
  // 版心外的页边装饰只印一次，长短图按可用高度取舍。
  const span = bottom - 341;
  for (const side of [1, -1]) {
    ctx.save();
    ctx.translate(side === 1 ? left : right, 0);
    ctx.scale(side, 1);
    const edge = ctx.createLinearGradient(-14, 0, 73, 0);
    edge.addColorStop(0, withAlpha(MAP.ink, 0.28));
    edge.addColorStop(0.36, withAlpha(MAP.ink, 0.1));
    edge.addColorStop(1, 'transparent');
    ctx.fillStyle = edge;
    // 卷肩在版心左侧伸出，到撕口下方才与直边相接。渐变随纸边倾斜，外沿由轮廓裁切。
    const shoulder = side === 1 ? 341 : 0;
    ctx.fillRect(-18, shoulder, 92, h - shoulder);
    if (shoulder) {
      ctx.save();
      ctx.transform(1, 0, 46 / shoulder, 1, -46, 0);
      ctx.fillRect(-24, 0, 98, shoulder);
      ctx.restore();
    }
    if (side === 1) {
      marginSketch(ctx, 'arch', -8, 342, 1.07);
      if (span > 900) marginSketch(ctx, 'folios', -7, 341 + span * 0.22, 0.88);
      if (span > 700) marginSketch(ctx, 'lamp', -4, 341 + span * 0.43, 1.14);
      if (span > 1100) marginSketch(ctx, 'arch', -2, 341 + span * 0.68, 1.18);
      marginSketch(ctx, 'folios', -10, bottom - 130, 1.05);
      mendPaper(ctx, bottom - 12 - span * 0.17);
    } else {
      marginSketch(ctx, 'dial', 1, 242, 1.04);
      if (span > 790) marginSketch(ctx, 'lamp', -10, 341 + span * 0.19, 0.93);
      if (span > 1000) marginSketch(ctx, 'folios', -11, 341 + span * 0.38, 1.08);
      if (span > 620) marginSketch(ctx, 'arch', -9, 341 + span * 0.62, 1.05);
      marginSketch(ctx, 'dial', -6, bottom - 118, 0.93);
    }
    ctx.strokeStyle = withAlpha(MAP.ink, 0.16);
    ctx.lineWidth = 1.3;
    for (let y = 367 + side * 27; y < bottom - 95; y += 61 + 54 * Math.abs(Math.sin(y))) {
      const x = 9 + 7 * Math.sin(y);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 4, y + 16, x + 1, y + 27 + x);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.save();
  ctx.translate(right - 330, bottom - 49);
  ctx.rotate(0.13);
  marginSketch(ctx, 'letter', 0, 0, 1);
  ctx.restore();
  ctx.restore();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = '#fff';
  ctx.fill(outline);
  ctx.globalCompositeOperation = 'destination-over';
  ctx.shadowOffsetY = 5;
  ctx.shadowBlur = 13;
  ctx.shadowColor = withAlpha('#080a09', 0.9);
  ctx.fillStyle = C.void;
  ctx.fill(outline);
  ctx.restore();

  paintMapFolds(ctx, split);
  ctx.lineWidth = 0.75;
  ctx.strokeStyle = withAlpha(PAPER_LIGHT, 0.54);
  ctx.stroke(outline);
}

function mapSheet(height: number) {
  const paper = makePaper(MAP_PAPER_WIDTH + MAP_CURL_BLEED, height, MAP.sheetTop, MAP.sheetBottom, true);
  return { height, ...stagedCanvas(paper) };
}

export function prepareMapPaper(height: number) {
  if (!desk.advance()) return false;
  surface ??= mapSheet(height);
  return surface.advance();
}

export const mapDesk = desk.finish;

/** 地图纸随路线滚动，由独立图层与固定的桌面合成。 */
export function mapBackdrop(rect: SceneLayer['rect'], surfaceHeight: number, surfaceY: number) {
  const ctx = sheetContext ??= document.createElement('canvas').getContext('2d')!;
  const { canvas } = ctx;
  const { y, w, h } = rect;
  const top = Math.round(surfaceY - y);
  if (surface?.height !== surfaceHeight) surface = mapSheet(surfaceHeight);
  else if (sheetLayer?.rect === rect && top === lastTop) return sheetLayer;
  const paper = surface.finish();
  sheetLayer = { canvas, rect };
  lastTop = top;

  const pixelsHigh = Math.ceil(h);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
  ctx.setTransform(1, 0, 0, pixelsHigh / h, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const sourceY = Math.max(0, -top);
  const destY = top + sourceY;
  const height = Math.min(surfaceHeight - sourceY, h - destY);
  if (height > 0) ctx.drawImage(paper, 0, sourceY, paper.width, height, 0, destY, w, height);

  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  for (const [edge, inner] of [[0, EDGE_FADE], [h, h - EDGE_FADE]]) {
    const gradient = ctx.createLinearGradient(0, edge, 0, inner);
    gradient.addColorStop(0, '#000');
    gradient.addColorStop(1, 'transparent');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, Math.min(edge, inner), w, EDGE_FADE);
  }
  ctx.restore();
  return sheetLayer;
}

export function inkRing(x: number, y: number, rx: number, ry: number, color: string, weight = 2.5) {
  g.save();
  g.translate(x, y);
  g.scale(rx, ry);
  g.beginPath();
  g.moveTo(0.54, -0.83);
  g.bezierCurveTo(-0.04, -1.18, -0.95, -0.81, -1.02, -0.13);
  g.bezierCurveTo(-1.12, 0.54, -0.56, 1.06, 0.05, 1);
  g.bezierCurveTo(0.77, 1.04, 1.12, 0.46, 0.97, -0.26);
  g.bezierCurveTo(0.88, -0.66, 0.63, -0.86, 0.16, -0.95);
  g.strokeStyle = color;
  g.lineWidth = weight / rx;
  g.lineCap = 'round';
  g.stroke();
  g.restore();
}
