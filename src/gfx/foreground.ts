import { g, withContext } from './canvas';
import { ARCHIVE, C, CARD_PAPER, tone, withAlpha } from './theme';
import { paperGrain } from './paper-grain';

const shadows = new Map<string, HTMLCanvasElement>();
const SHADOW_PAD = 28;
const MAX_SHADOW_PIXELS = 6_000_000;
let shadowPixels = 0;
const cardStocks = new Map<string, HTMLCanvasElement>();
const MAX_CARD_STOCKS = 12;

function surfaceShadow(w: number, h: number, large: boolean) {
  const key = `${w}:${h}:${large}`;
  const cached = shadows.get(key);
  if (cached) {
    shadows.delete(key);
    shadows.set(key, cached);
    return cached;
  }

  const canvas = document.createElement('canvas');
  canvas.width = w + SHADOW_PAD * 2;
  canvas.height = h + SHADOW_PAD * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.shadowColor = 'rgba(20, 13, 8, .76)';
  ctx.shadowOffsetX = large ? 4 : 2;
  ctx.shadowOffsetY = large ? 9 : 5;
  ctx.shadowBlur = large ? 19 : 9;
  ctx.beginPath();
  cutOutline(ctx, SHADOW_PAD, SHADOW_PAD, w, h + (large ? 4 : 2));
  ctx.fillStyle = C.void;
  ctx.fill();

  shadowPixels += canvas.width * canvas.height;
  for (const [oldKey, old] of shadows) {
    if (shadowPixels <= MAX_SHADOW_PIXELS) break;
    shadowPixels -= old.width * old.height;
    shadows.delete(oldKey);
  }
  shadows.set(key, canvas);
  return canvas;
}

// 斜切角按短边取尺寸，宽面板和小纸签的裁边有相同的方向。
export function cutOutline(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const pts = cutPolygon(x, y, w, h);
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

/** 与 cutOutline 同形的顶点；DOM 控件做 clip-path 时复用同一组几何，避免两套裁边各改各的。 */
export function cutPolygon(x: number, y: number, w: number, h: number): [number, number][] {
  const k = Math.min(12, w * 0.14, h * 0.22);
  return [
    [x + k * 0.38, y + 0.5],
    [x + w - k, y],
    [x + w, y + k],
    [x + w - 0.5, y + h - k * 0.48],
    [x + w - k * 0.6, y + h - 0.5],
    [x + k * 0.8, y + h],
    [x, y + h - k * 0.84],
    [x + 0.5, y + k * 0.4],
  ];
}

export function paperFace(x: number, y: number, w: number, h: number,
  fill: string, edge: string, backing = 0, textured = false, under: string = ARCHIVE.backing,
) {
  g.save();
  if (backing > 0) {
    g.beginPath();
    cutOutline(g, x + 1, y + backing, w, h);
    g.fillStyle = under;
    g.fill();
  }
  g.beginPath();
  cutOutline(g, x, y, w, h);
  g.fillStyle = fill;
  g.fill();
  if (textured) {
    g.fillStyle = paperGrain(g);
    g.fill();
  }
  g.strokeStyle = edge;
  g.lineWidth = 1;
  g.stroke();
  g.restore();
}

/**
 * 卡纸：投影 + 垫层 + 受光渐变 + 纤维 + 受光边 + 双层内框。
 * 比通用纸面多一层厚纸的质感：上沿受光、下沿背光，内框让卡面像印出来的而不是一块色板。
 */
export function cardStock(x: number, y: number, w: number, h: number,
  fill: string, edge: string, ink: string,
) {
  const shadow = surfaceShadow(Math.ceil(w), Math.ceil(h), false);
  g.drawImage(shadow, x - SHADOW_PAD, y - SHADOW_PAD, w + SHADOW_PAD * 2, h + SHADOW_PAD * 2);
  // Preserve the individual layers' blending when the caller is fading a card.
  if (g.globalAlpha !== 1) { paintCardStock(x, y, w, h, fill, edge, ink); return; }

  const key = [w, h, fill, edge, ink].join(':');
  const pad = 5;
  const density = 2;
  let canvas = cardStocks.get(key);
  if (canvas) cardStocks.delete(key);
  else {
    canvas = document.createElement('canvas');
    canvas.width = Math.ceil((w + pad * 2) * density);
    canvas.height = Math.ceil((h + pad * 2) * density);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(density, 0, 0, density, pad * density, pad * density);
    withContext(ctx, () => paintCardStock(0, 0, w, h, fill, edge, ink));
    if (cardStocks.size === MAX_CARD_STOCKS) cardStocks.delete(cardStocks.keys().next().value!);
  }
  cardStocks.set(key, canvas);
  g.drawImage(canvas, x - pad, y - pad, canvas.width / density, canvas.height / density);
}

function paintCardStock(x: number, y: number, w: number, h: number, fill: string, edge: string, ink: string) {
  g.save();
  g.beginPath();
  cutOutline(g, x + 1, y + 3, w, h);
  g.fillStyle = CARD_PAPER.under;
  g.fill();
  g.beginPath();
  cutOutline(g, x, y, w, h);
  const lit = g.createLinearGradient(0, y, 0, y + h);
  lit.addColorStop(0, tone(fill, 0.1));
  lit.addColorStop(0.42, fill);
  lit.addColorStop(1, tone(fill, -0.13));
  g.fillStyle = lit;
  g.fill();
  // 纤维只留一半：卡面是整屏最大的浅色面，颗粒一满就显脏。
  g.globalAlpha *= 0.5;
  g.fillStyle = paperGrain(g);
  g.fill();
  g.globalAlpha /= 0.5;
  g.strokeStyle = edge;
  g.lineWidth = 1;
  g.stroke();
  // 受光的两条边（上、左）提一线亮，纸才像有厚度。
  g.beginPath();
  const k = Math.min(12, w * 0.14, h * 0.22);
  g.moveTo(x + 1.5, y + h - k * 0.84);
  g.lineTo(x + 1.5, y + k * 0.4 + 1);
  g.lineTo(x + k * 0.38 + 1, y + 1.5);
  g.lineTo(x + w - k, y + 1.5);
  g.strokeStyle = withAlpha(CARD_PAPER.hi, 0.55);
  g.stroke();
  g.beginPath();
  cutOutline(g, x + 6, y + 6, w - 12, h - 12);
  g.strokeStyle = withAlpha(ink, 0.24);
  g.stroke();
  g.beginPath();
  cutOutline(g, x + 9, y + 9, w - 18, h - 18);
  g.strokeStyle = withAlpha(ink, 0.1);
  g.stroke();
  g.restore();
}

export function paperSurface(x: number, y: number, w: number, h: number,
  fill: string = ARCHIVE.panel, compact = false, edge: string = ARCHIVE.edge,
) {
  const shadow = surfaceShadow(Math.ceil(w), Math.ceil(h), !compact);
  g.drawImage(shadow, x - SHADOW_PAD, y - SHADOW_PAD, w + SHADOW_PAD * 2, h + SHADOW_PAD * 2);
  paperFace(x, y, w, h, fill, edge, compact ? 2 : 4);
  // 只在大面积衬纸上留浅纤维，卡纸自身的印刷和纹理保持独立。
  if (!compact && w >= 200 && h >= 120) {
    g.save();
    g.beginPath();
    cutOutline(g, x, y, w, h);
    g.globalAlpha *= .32;
    g.fillStyle = paperGrain(g);
    g.fill();
    g.restore();
  }
}
