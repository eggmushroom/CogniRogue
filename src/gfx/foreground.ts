import { g } from './canvas';
import { ARCHIVE, C } from './theme';
import { paperGrain } from './paper-grain';

const shadows = new Map<string, HTMLCanvasElement>();
const SHADOW_PAD = 28;
const MAX_SHADOW_PIXELS = 6_000_000;
let shadowPixels = 0;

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
  ctx.shadowColor = 'rgba(7, 8, 6, .76)';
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
  const k = Math.min(12, w * 0.14, h * 0.22);
  ctx.moveTo(x + k * 0.38, y + 0.5);
  ctx.lineTo(x + w - k, y);
  ctx.lineTo(x + w, y + k);
  ctx.lineTo(x + w - 0.5, y + h - k * 0.48);
  ctx.lineTo(x + w - k * 0.6, y + h - 0.5);
  ctx.lineTo(x + k * 0.8, y + h);
  ctx.lineTo(x, y + h - k * 0.84);
  ctx.lineTo(x + 0.5, y + k * 0.4);
  ctx.closePath();
}

export function paperFace(x: number, y: number, w: number, h: number,
  fill: string, edge: string, backing = 0, textured = false,
) {
  g.save();
  if (backing > 0) {
    g.beginPath();
    cutOutline(g, x + 1, y + backing, w, h);
    g.fillStyle = ARCHIVE.backing;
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

export function paperSurface(x: number, y: number, w: number, h: number,
  fill: string = ARCHIVE.panel, compact = false, edge: string = ARCHIVE.edge,
) {
  const shadow = surfaceShadow(Math.ceil(w), Math.ceil(h), !compact);
  g.drawImage(shadow, x - SHADOW_PAD, y - SHADOW_PAD, w + SHADOW_PAD * 2, h + SHADOW_PAD * 2);
  paperFace(x, y, w, h, fill, edge, compact ? 2 : 4);
}
