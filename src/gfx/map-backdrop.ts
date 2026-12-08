import { g, VH, VW, withContext } from './canvas';
import type { ArtIconName } from './art/icons';
import { drawEnemy } from './creatures';
import { C, PRESS, withAlpha } from './theme';
import type { ArtKey, FoeTpl, NodeType } from '../core/model';

export const MAP_VIEW = { x: 260, y: 48, w: 1080, h: 852 };
export const ROUTE_ICONS: Record<NodeType, ArtIconName> = {
  fight: 'crossedBlades', elite: 'skull', rest: 'campfire', event: 'ask', shop: 'shop', boss: 'crown',
};

let surround: HTMLCanvasElement | undefined;
let surface: HTMLCanvasElement | undefined;
let viewport: CanvasRenderingContext2D | undefined;
let lastTop = Number.NaN;
const EDGE_FADE = 16;
const PAPER_LIGHT = '#fff7dc';
const PAPER_SHADE = '#72603e';
const bossStamps = new Map<ArtKey, HTMLCanvasElement>();

export function drawMapBoss(foe: FoeTpl, x: number, y: number) {
  let stamp = bossStamps.get(foe.art);
  if (!stamp) {
    stamp = document.createElement('canvas');
    stamp.width = 288;
    stamp.height = 224;
    const context = stamp.getContext('2d')!;
    context.scale(2, 2);
    withContext(context, () => drawEnemy({
      art: foe.art, type: foe.type, x: 72, y: 56, size: 116,
      t: 0, lunge: 0, recoil: 0, flash: 0, guard: 0, still: true,
    }));
    // 纸面上的首领沿用战场剪影，以单色印版保留内部明暗。
    const print = context.getImageData(0, 0, stamp.width, stamp.height);
    for (let i = 0; i < print.data.length; i += 4) {
      const pale = (print.data[i] + print.data[i + 1] + print.data[i + 2]) / 765;
      print.data[i] = 48 + pale * 83;
      print.data[i + 1] = 45 + pale * 78;
      print.data[i + 2] = 36 + pale * 68;
      print.data[i + 3] *= 1 - pale ** 3 * 0.37;
    }
    context.putImageData(print, 0, 0);
    bossStamps.set(foe.art, stamp);
  }
  g.drawImage(stamp, x - 72, y - 56, 144, 112);
}

function makePaper(w: number, h: number, top: string, bottom: string, sheet = false) {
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

    paperWrinkles(ctx, w, h);
  }

  const finish = ctx.getImageData(0, 0, w, h);
  const pixels = finish.data;
  let seed = 1802;
  const sample = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let i = 0; i < pixels.length; i += 4) {
    const tone = (sample() - 0.5) * (sheet ? 13 : 7);
    pixels[i] += tone;
    pixels[i + 1] += tone;
    pixels[i + 2] += tone;
  }
  ctx.putImageData(finish, 0, 0);
  for (const color of [withAlpha('#87734a', sheet ? 0.22 : 0.10), withAlpha(PAPER_LIGHT, sheet ? 0.42 : 0.05)]) {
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

  if (sheet) finishSheet(ctx, w, h);
  return canvas;
}

function paperWrinkles(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const profile = document.createElement('canvas');
  profile.width = 1;
  profile.height = 64;
  const brush = profile.getContext('2d')!;
  const shade = brush.createLinearGradient(0, 0, 0, profile.height);
  shade.addColorStop(0, 'transparent');
  shade.addColorStop(0.32, withAlpha(PAPER_LIGHT, 0.3));
  shade.addColorStop(0.43, withAlpha(PAPER_LIGHT, 0.68));
  shade.addColorStop(0.49, withAlpha(PAPER_SHADE, 0.26));
  shade.addColorStop(0.58, withAlpha(PAPER_SHADE, 0.18));
  shade.addColorStop(1, 'transparent');
  brush.fillStyle = shade;
  brush.fillRect(0, 0, 1, profile.height);

  // 局部褶皱的两端收窄、褪去，中心起伏随整张纸移动。
  for (const [start, end, y, slant, bow, depth] of [
    [-0.11, 0.54, 0.18, -42, 11, 24],
    [0.16, 1.13, 0.33, 37, -23, 34],
    [-0.10, 0.83, 0.52, -17, 24, 27],
    [0.08, 1.13, 0.72, -42, 18, 38],
    [-0.10, 0.38, 0.87, 45, 12, 22],
  ]) {
    const left = Math.round(start * w), right = Math.round(end * w);
    for (let x = Math.max(left, 0); x < Math.min(right, w); x++) {
      const t = (x - left) / (right - left);
      const taper = Math.sin(t * Math.PI);
      const height = depth * (0.35 + taper * 0.65);
      const center = y * h + slant * t + Math.sin(t * 1.7 * Math.PI) * bow;
      ctx.globalAlpha = taper ** 1.4;
      ctx.drawImage(profile, x, center - height / 2, 1, height);
    }
  }
  ctx.globalAlpha = 1;
}

type Tear = [position: number, opening: number, depth: number];

function traceTornEdge(path: Path2D, x: number, start: number, end: number, inward: number, tears: Tear[]) {
  const step = Math.sign(end - start);
  let previous = start;
  let lip = 0;
  for (const [position, size, depth] of tears) {
    const opening = Math.min(size, Math.abs(end - start) * 0.06);
    const entry = start + (end - start) * position - opening * step / 2;
    path.quadraticCurveTo(x - inward * 3, (previous + entry) / 2, x + inward * lip, entry);
    path.lineTo(x + inward * (lip + depth * 0.27), entry + opening * step * 0.13);
    path.lineTo(x + inward * (lip + depth * 0.2), entry + opening * step * 0.28);
    path.lineTo(x + inward * (lip + depth), entry + opening * step * 0.56);
    path.lineTo(x + inward * (lip + depth * 0.64), entry + opening * step * 0.60);
    path.lineTo(x + inward * (lip + depth * 0.51), entry + opening * step * 0.78);
    lip = lip ? 0 : 4;
    previous = entry + opening * step;
    path.lineTo(x + inward * lip, previous);
  }
  path.quadraticCurveTo(x + inward * lip, (previous + end) / 2, x, end);
}

function finishSheet(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const left = 18, right = w - 19, bottom = h - 14;
  const outline = new Path2D();
  outline.moveTo(left + 22, 11);
  outline.bezierCurveTo(w * 0.28, 18, w * 0.76, 5, right - 13, 14);
  outline.quadraticCurveTo(right + 6, 16, right, 43);
  traceTornEdge(outline, right, 43, bottom - 61, -1, [
    [0.074, 15, 15], [0.14, 46, 36], [0.32, 27, 20], [0.48, 15, 12],
    [0.62, 55, 31], [0.80, 36, 27], [0.91, 13, 14],
  ]);
  outline.bezierCurveTo(right - 9, bottom - 31, right - 44, bottom - 2, right - 92, bottom);
  outline.bezierCurveTo(w * 0.63, bottom + 3, w * 0.31, bottom - 7, left + 7, bottom - 1);
  outline.quadraticCurveTo(left - 1, bottom - 2, left, bottom - 12);
  traceTornEdge(outline, left, bottom - 12, 47, 1, [
    [0.06, 24, 12], [0.17, 51, 33], [0.29, 18, 15], [0.46, 38, 25],
    [0.61, 14, 16], [0.76, 61, 37], [0.92, 26, 20],
  ]);
  outline.bezierCurveTo(left - 12, 34, left - 2, 10, left + 22, 11);
  outline.closePath();

  ctx.save();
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

  drawPaperRoll(ctx, outline, w, left, right);

  // 纸角弯曲时先把阴影落在纸面上，再画翻起部分的背光和反光。
  const curl = new Path2D();
  curl.moveTo(right, bottom - 61);
  curl.bezierCurveTo(right - 16, bottom - 28, right - 40, bottom - 32, right - 57, bottom - 34);
  curl.bezierCurveTo(right - 56, bottom - 19, right - 70, bottom - 5, right - 92, bottom);
  curl.bezierCurveTo(right - 44, bottom - 2, right - 9, bottom - 31, right, bottom - 61);
  curl.closePath();
  const flapLight = ctx.createLinearGradient(right - 59, bottom - 41, right - 37, bottom - 12);
  flapLight.addColorStop(0, PAPER_LIGHT);
  flapLight.addColorStop(0.44, '#d6c7a0');
  flapLight.addColorStop(1, '#b3a17b');
  ctx.save();
  ctx.clip(outline);
  ctx.shadowOffsetX = -5;
  ctx.shadowOffsetY = -5;
  ctx.shadowBlur = 12;
  ctx.shadowColor = withAlpha(C.void, 0.48);
  ctx.fillStyle = flapLight;
  ctx.fill(curl);
  ctx.restore();

  ctx.lineWidth = 0.75;
  ctx.strokeStyle = withAlpha(PAPER_LIGHT, 0.54);
  ctx.stroke(outline);
}

function drawPaperRoll(ctx: CanvasRenderingContext2D, outline: Path2D, w: number, left: number, right: number) {
  const roll = new Path2D();
  roll.moveTo(left + 22, 11);
  roll.bezierCurveTo(w * 0.28, 18, w * 0.76, 5, right - 13, 14);
  roll.quadraticCurveTo(right + 6, 16, right, 43);
  roll.bezierCurveTo(w * 0.68, 37, w * 0.29, 57, left + 20, 52);
  roll.quadraticCurveTo(left + 2, 52, left, 45);
  roll.bezierCurveTo(left - 12, 34, left - 2, 10, left + 22, 11);
  roll.closePath();

  ctx.save();
  ctx.clip(outline);
  ctx.shadowColor = withAlpha(PAPER_SHADE, 0.58);
  ctx.shadowOffsetY = 8;
  ctx.shadowBlur = 11;
  const light = ctx.createLinearGradient(0, 10, 0.5, 54);
  light.addColorStop(0, '#ada188');
  light.addColorStop(0.28, '#dbd2b7');
  light.addColorStop(0.44, '#e6dec5');
  light.addColorStop(0.76, '#c9bda1');
  light.addColorStop(1, '#a49576');
  ctx.fillStyle = light;
  ctx.fill(roll);
  ctx.restore();

  // 左端露出内卷的纸层，另一端压扁在展开的纸面上。
  const coil = new Path2D(`M${left + 27} 12 C${left + 54} 15 ${left + 51} 50 ${left + 27} 51
    C${left + 5} 52 ${left + 1} 28 ${left + 17} 22 C${left + 31} 15 ${left + 44} 29 ${left + 35} 39
    C${left + 29} 46 ${left + 16} 38 ${left + 22} 31 Q${left + 25} 27 ${left + 29} 31`);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = withAlpha(PAPER_SHADE, 0.62);
  ctx.stroke(coil);
}

/** 地图纸随路线滚动，外围背景固定在视口。 */
export function mapBackdrop(surfaceHeight: number, surfaceY: number) {
  if (!viewport) {
    const canvas = document.createElement('canvas');
    canvas.width = VW;
    canvas.height = VH;
    viewport = canvas.getContext('2d')!;
  }
  const top = Math.round(surfaceY);
  if (surface?.height === surfaceHeight && top === lastTop) return viewport.canvas;
  surround ??= makePaper(VW, VH, PRESS.groove, '#080a09');
  if (surface?.height !== surfaceHeight) surface = makePaper(MAP_VIEW.w, surfaceHeight, '#dad4bf', '#c9bda2', true);
  lastTop = top;

  const { x, y, w, h } = MAP_VIEW;
  const bottom = y + h;
  viewport.clearRect(0, 0, VW, VH);
  const sourceY = Math.max(0, y - top);
  const destY = top + sourceY;
  const height = Math.min(surface.height - sourceY, bottom - destY);
  if (height > 0) viewport.drawImage(surface, 0, sourceY, w, height, x, destY, w, height);

  viewport.save();
  viewport.globalCompositeOperation = 'destination-out';
  for (const [edge, inner] of [[y, y + EDGE_FADE], [bottom, bottom - EDGE_FADE]]) {
    const gradient = viewport.createLinearGradient(0, edge, 0, inner);
    gradient.addColorStop(0, '#000');
    gradient.addColorStop(1, 'transparent');
    viewport.fillStyle = gradient;
    viewport.fillRect(x, Math.min(edge, inner), w, EDGE_FADE);
  }
  viewport.globalCompositeOperation = 'destination-over';
  viewport.drawImage(surround, 0, 0);
  viewport.restore();
  return viewport.canvas;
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
