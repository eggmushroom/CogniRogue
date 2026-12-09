import { g, VH, VW, type SceneLayer, withContext } from './canvas';
import type { ArtIconName } from './art/icons';
import { drawEnemy } from './creatures';
import { C, MAP, withAlpha } from './theme';
import type { ArtKey, FoeTpl, NodeType } from '../core/model';

export const MAP_PAPER_WIDTH = 1340;
export const ROUTE_ICONS: Record<NodeType, ArtIconName> = {
  fight: 'crossedBlades', elite: 'skull', rest: 'campfire', event: 'ask', shop: 'shop', boss: 'crown',
};

let surround: HTMLCanvasElement | undefined;
let surface: HTMLCanvasElement | undefined;
let sheetContext: CanvasRenderingContext2D | undefined;
let sheetLayer: SceneLayer | undefined;
let lastTop = Number.NaN;
const EDGE_FADE = 16;
const PAPER_LIGHT = '#ece3c9';
const PAPER_SHADE = '#6e5f42';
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

function makePaper(w: number, h: number, top: string, bottom: string, sheet = false, fiber = sheet ? 0.22 : 0.1) {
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

    paperCurl(ctx, w, h);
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

  if (sheet) finishSheet(ctx, w, h);
  return canvas;
}

/**
 * 卷开的纸面：地图是绕横轴卷起来的，从上往下摊开，所以纸上只该有横向的卷痕——
 * 纸面一道道鼓起来又伏下去，鼓起的上坡迎光、下坡背光，全是软过渡，没有棱线。
 * 越靠近顶部那卷越密，往下渐渐摊平；折痕不该出现在这里：纸是卷开的，不是折开的。
 */
function paperCurl(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const strip = document.createElement('canvas');
  strip.width = 1;
  strip.height = 128;
  const brush = strip.getContext('2d')!;
  const tone = brush.createLinearGradient(0, 0, 0, strip.height);
  // 一道波：上坡亮 → 脊线回到纸色 → 下坡暗 → 谷底回到纸色。脊线处过渡要宽，不然读成一条边。
  tone.addColorStop(0, 'transparent');
  tone.addColorStop(0.1, withAlpha(PAPER_LIGHT, 0.08));
  tone.addColorStop(0.26, withAlpha(PAPER_LIGHT, 0.38));
  tone.addColorStop(0.37, withAlpha(PAPER_LIGHT, 0.5));
  tone.addColorStop(0.45, withAlpha(PAPER_LIGHT, 0.15));
  tone.addColorStop(0.5, 'transparent');
  tone.addColorStop(0.56, withAlpha(PAPER_SHADE, 0.08));
  tone.addColorStop(0.66, withAlpha(PAPER_SHADE, 0.27));
  tone.addColorStop(0.79, withAlpha(PAPER_SHADE, 0.14));
  tone.addColorStop(0.91, withAlpha(PAPER_SHADE, 0.04));
  tone.addColorStop(1, 'transparent');
  brush.fillStyle = tone;
  brush.fillRect(0, 0, 1, strip.height);

  // 卷痕在可用纸面里的位置：顶上密、往下疏——纸是从上面那卷里一点点放出来的。
  const top = 112, bottom = h - 120;
  const rows = [0, 0.085, 0.18, 0.29, 0.41, 0.54, 0.68, 0.82, 0.93];
  // 每道卷痕只占纸宽的一段，纸不是整幅一起鼓起来的。
  const spans: [number, number][] = [
    [-0.02, 0.72], [0.22, 1.02], [-0.03, 0.86], [0.12, 1.03], [-0.02, 0.66],
    [0.3, 1.02], [-0.03, 0.9], [0.08, 1.02], [-0.02, 0.78],
  ];
  rows.forEach((row, i) => {
    const [from, to] = spans[i];
    const y = top + (bottom - top) * row;
    const width = 78 + 54 * row;
    const strength = 1 - 0.34 * row;
    const slant = (i % 2 ? -1 : 1) * (4 + 2 * i);
    const wobble = 3 + i * 0.8;
    const phase = 1.3 + i * 2.1;
    const x0 = Math.max(0, Math.round(from * w)), x1 = Math.min(w, Math.round(to * w));
    for (let x = x0; x < x1; x++) {
      const t = (x - from * w) / ((to - from) * w);
      // 两头收淡，中途还会再鼓起、再伏下：卷痕不是一条等宽的带子。
      const envelope = Math.sin(t * Math.PI) ** 1.1 * (0.68 + 0.32 * Math.sin(t * 4.7 + phase));
      if (envelope < 0.03) continue;
      const local = width * (0.8 + 0.2 * Math.sin(t * 3.1 + phase * 1.7));
      const center = y + slant * t + wobble * Math.sin(t * 7.9 + phase) + wobble * 0.4 * Math.sin(t * 17.3 + phase * 2.3);
      ctx.globalAlpha = Math.min(1, strength * envelope);
      ctx.drawImage(strip, x, center - local / 2, 1, local);
    }
  });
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

/** 右下角折角的大小：折线在两条边上各截这么长。 */
const FOLD = 96;

function finishSheet(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const left = 18, right = w - 19, bottom = h - 14;
  const outline = new Path2D();
  outline.moveTo(left + 22, 11);
  outline.bezierCurveTo(w * 0.28, 18, w * 0.76, 5, right - 13, 14);
  outline.quadraticCurveTo(right + 6, 16, right, 43);
  traceTornEdge(outline, right, 43, bottom - FOLD, -1, [
    [0.074, 15, 15], [0.14, 46, 36], [0.32, 27, 20], [0.48, 15, 12],
    [0.62, 55, 31], [0.80, 36, 27], [0.91, 13, 14],
  ]);
  // 右下角沿折线翻到纸面上：轮廓在这里被切掉一个直角三角形，缺的那一角由 drawDogEar 补在纸里。
  outline.lineTo(right - FOLD, bottom);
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
  drawDogEar(ctx, outline, right, bottom);

  ctx.lineWidth = 0.75;
  ctx.strokeStyle = withAlpha(PAPER_LIGHT, 0.54);
  ctx.stroke(outline);
}

/**
 * 右下角折角：缺的那一角沿折线翻到纸面上，露出纸背。
 * 旧版把翻起的部分画在轮廓凹进去的缺口里，形状是一弯月牙——纸角既没"折"也没"翻"，逻辑上不成立。
 * 折角的几何只有一种：折线是直的，翻过来的三角形与缺角关于折线对称。
 */
function drawDogEar(ctx: CanvasRenderingContext2D, outline: Path2D, right: number, bottom: number) {
  const flap = new Path2D();
  flap.moveTo(right - FOLD, bottom);
  flap.lineTo(right, bottom - FOLD);
  flap.lineTo(right - FOLD, bottom - FOLD);
  flap.closePath();

  ctx.save();
  ctx.clip(outline);
  // 纸背比正面干净：折线处受光，尖端背光。
  const back = ctx.createLinearGradient(right, bottom, right - FOLD, bottom - FOLD);
  back.addColorStop(0, '#e7dbba');
  back.addColorStop(0.5, '#d5c8a3');
  back.addColorStop(1, '#bcae88');
  // 翻起来的一角压在纸面上，四周有一圈很淡的接触影；光从上方来，影子偏向右下。
  ctx.shadowColor = withAlpha(C.void, 0.42);
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 3;
  ctx.shadowBlur = 9;
  ctx.fillStyle = back;
  ctx.fill(flap);
  ctx.restore();

  // 折线本身是一道受光的棱：折过去的那条边最亮。
  ctx.save();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = withAlpha(PAPER_LIGHT, 0.78);
  ctx.beginPath();
  ctx.moveTo(right - FOLD, bottom);
  ctx.lineTo(right, bottom - FOLD);
  ctx.stroke();
  // 纸背的两条自由边：纸有厚度，边上压一道暗线。
  ctx.lineWidth = 1;
  ctx.strokeStyle = withAlpha(PAPER_SHADE, 0.5);
  ctx.beginPath();
  ctx.moveTo(right - FOLD, bottom);
  ctx.lineTo(right - FOLD, bottom - FOLD);
  ctx.lineTo(right, bottom - FOLD);
  ctx.stroke();
  ctx.restore();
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
  light.addColorStop(0, '#9f9480');
  light.addColorStop(0.28, '#cbc3a8');
  light.addColorStop(0.44, '#d5cdb4');
  light.addColorStop(0.76, '#b9ae93');
  light.addColorStop(1, '#978a6d');
  ctx.fillStyle = light;
  ctx.fill(roll);
  ctx.restore();

  ctx.save();
  ctx.clip(outline);
  // 卷边压在纸面上的接触线：没有这一道，卷和纸就像两张贴在一起的图。
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = withAlpha(PAPER_SHADE, 0.42);
  const contact = new Path2D();
  contact.moveTo(right, 43);
  contact.bezierCurveTo(w * 0.68, 37, w * 0.29, 57, left + 20, 52);
  ctx.stroke(contact);

  // 左端露出纸卷的端面：横截面里的纸是一圈套一圈的。
  // 旧版在卷面上画了一个大螺旋，像贴在卷上的蜗牛壳——端面是"看过去的截面"，不是卷面的一部分。
  const cx = left + 13, cy = 31, rx = 9, ry = 19;
  const cap = ctx.createLinearGradient(cx - rx, 0, cx + rx, 0);
  cap.addColorStop(0, '#8f8469');
  cap.addColorStop(1, '#b9ad90');
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = cap;
  ctx.fill();
  for (const [k, color, alpha] of [[0.82, PAPER_LIGHT, 0.6], [0.56, PAPER_SHADE, 0.55], [0.3, PAPER_LIGHT, 0.5]] as const) {
    ctx.beginPath();
    ctx.ellipse(cx + (1 - k) * 1.6, cy, rx * k, ry * k, 0, 0, Math.PI * 2);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = withAlpha(color, alpha);
    ctx.stroke();
  }
  ctx.restore();
}

export function mapDesk() {
  return surround ??= makePaper(VW, VH, MAP.deskLight, MAP.deskDark, false, 0.06);
}

/** 地图纸随路线滚动，由独立图层与固定的桌面合成。 */
export function mapBackdrop(rect: SceneLayer['rect'], surfaceHeight: number, surfaceY: number) {
  const ctx = sheetContext ??= document.createElement('canvas').getContext('2d')!;
  const { canvas } = ctx;
  const { y, w, h } = rect;
  const top = Math.round(surfaceY - y);
  const sameSurface = surface?.height === surfaceHeight;
  if (sheetLayer?.rect === rect && sameSurface && top === lastTop) return sheetLayer;
  if (!sameSurface) surface = makePaper(MAP_PAPER_WIDTH, surfaceHeight, MAP.sheetTop, MAP.sheetBottom, true);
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
  if (surface && height > 0) ctx.drawImage(surface, 0, sourceY, MAP_PAPER_WIDTH, height, 0, destY, w, height);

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
