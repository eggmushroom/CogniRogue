import { g, withContext } from './canvas';
import { PRINT as P } from './theme';
import { paperGrain } from './paper-grain';

const plates = new Map<string, HTMLCanvasElement>();

/** 只缓存固定尺寸的版画底片，居中落在当前原点；文字和动作逐帧画。 */
export function printPlate(id: string, w: number, h: number, paint: () => void) {
  const key = `${id}:${w}:${h}`;
  let canvas = plates.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = (w + 12) * 2;
    canvas.height = (h + 12) * 2;
    const ctx = canvas.getContext('2d')!;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.scale(2, 2);
    ctx.lineJoin = ctx.lineCap = 'round';
    withContext(ctx, paint);
    ctx.globalCompositeOperation = 'source-atop';
    ctx.globalAlpha = .68;
    ctx.fillStyle = paperGrain(ctx);
    ctx.fillRect(-w / 2, -h / 2, w, h);
    plates.set(key, canvas);
  }
  g.drawImage(canvas, -w / 2 - 6, -h / 2 - 6, w + 12, h + 12);
}

const paths = new Map<string, Path2D>();
function path(d: string) {
  let p = paths.get(d);
  if (!p) { p = new Path2D(d); paths.set(d, p); }
  return p;
}

/* ── 光与色 ───────────────────────────────────────────────── */

/**
 * 印色和排线使用纸片自身的坐标，随关节一起移动。
 */
const PRINT_DIR = { x: -0.6, y: -0.8 };
const PAPER = '#f1e2bf';
const PAPER_EDGE = '#f4eddd';
const PAPER_MARGIN = 1.5;
const HATCH_WEIGHT = 0.72;
const HATCH_INK = 'rgba(34,28,24,0.38)';
type PaperHatching = { gap: number; minSpan: number; ink: number; accents: number };
const DEFAULT_HATCHING: PaperHatching = { gap: 2.85, minSpan: 9, ink: 1, accents: 1 };
type Point = { x: number; y: number };
type PaperPass = { stock: CanvasRenderingContext2D; hatching: PaperHatching; probe?: Point; hit: boolean };
let paperPass: PaperPass | null = null;

type Box = { x0: number; y0: number; x1: number; y1: number };
const boxes = new Map<string, Box>();
const hatchPaths = new Map<string, { shade: Path2D; lines: Path2D }>();
/**
 * 用路径的包围盒确定排线覆盖范围。控制点也计入，以免漏掉曲线的边角。
 */
function boxOf(d: string): Box {
  let b = boxes.get(d);
  if (b) return b;
  b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const add = (x: number, y: number, rx = 0, ry = rx) => {
    b!.x0 = Math.min(b!.x0, x - rx); b!.y0 = Math.min(b!.y0, y - ry);
    b!.x1 = Math.max(b!.x1, x + rx); b!.y1 = Math.max(b!.y1, y + ry);
  };
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  let i = 0, cmd = '', x = 0, y = 0;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) { cmd = tokens[i++]; continue; }
    if (cmd === 'M' || cmd === 'L' || cmd === 'T') { x = num(); y = num(); add(x, y); }
    else if (cmd === 'H') { x = num(); add(x, y); }
    else if (cmd === 'V') { y = num(); add(x, y); }
    else if (cmd === 'Q' || cmd === 'S') { num(); num(); x = num(); y = num(); add(x, y); }
    else if (cmd === 'C') { num(); num(); num(); num(); x = num(); y = num(); add(x, y); }
    else if (cmd === 'A') { const rx = num(), ry = num(); num(); num(); num(); x = num(); y = num(); add(x, y, rx, ry); }
    else i++;
  }
  if (!Number.isFinite(b.x0)) b = { x0: -1, y0: -1, x1: 1, y1: 1 };
  boxes.set(d, b);
  return b;
}

function hatchPath(d: string, box: Box, span: number, shade: number, gap: number) {
  const key = d + ":" + shade + ":" + gap;
  let cached = hatchPaths.get(key);
  if (cached) return cached;
  const { x: lx, y: ly } = PRINT_DIR;
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
  const reach = span * 1.2, px = -ly, py = lx;
  const off = (0.5 - shade) * span;
  const bx = cx - lx * off, by = cy - ly * off;
  const shadeArea = new Path2D();
  shadeArea.moveTo(bx + px * reach, by + py * reach);
  shadeArea.lineTo(bx - px * reach, by - py * reach);
  shadeArea.lineTo(bx - px * reach - lx * reach, by - py * reach - ly * reach);
  shadeArea.lineTo(bx + px * reach - lx * reach, by + py * reach - ly * reach);
  shadeArea.closePath();
  const lines = new Path2D();
  for (let t = -reach; t <= reach; t += gap) {
    const x = cx + px * t, y = cy + py * t;
    lines.moveTo(x - lx * reach, y - ly * reach);
    lines.lineTo(x + lx * reach, y + ly * reach);
  }
  cached = { shade: shadeArea, lines };
  hatchPaths.set(key, cached);
  return cached;
}

/**
 * 一个体块，版画做法。
 *
 * 版画没有渐变：一个形体只做四件事，明暗全靠"色块 + 线"：
 *   1. 平涂 —— 整块一个油墨色，不做任何过渡；
 *   2. 背光侧排线 —— 裁在形体内、只铺背光那半边，线的方向垂直于光向，
 *      整张立绘的排线因此是同一组斜线，读起来才是一块版上刻出来的；
 *   3. 留白 —— 沿版画的受光侧留一道纸白；
 *   4. 墨线勾边 —— 固定在纸上的轮廓线。
 * `edge` 传了非墨色就用作留白边色（金属、皮革的受光色），否则用纸色。
 * `weight` 是墨线粗细；0 表示贴在别的形体上的细节，只平涂不压线。
 * `shade` 是排线铺多大一片：0.5 = 背光那半边，0.3 = 只铺最深的三成。大块面用小值，
 * 否则整件披风都是斜线，读不出明暗。
 */
export function cut(d: string, fill: string, edge: string = P.ink, weight = 1.4, shade = 0.5, hatch = true) {
  const shape = path(d);
  const b = boxOf(d);
  const span = Math.max(b.x1 - b.x0, b.y1 - b.y0) || 1;
  const { x: lx, y: ly } = PRINT_DIR;
  const pass = paperPass;
  const print = pass?.hatching ?? DEFAULT_HATCHING;

  if (pass && weight > 0) {
    const paperCtx = pass.stock;
    paperCtx.setTransform(g.getTransform());
    // 纸边沿原始裁切路径留白，转折随部件移动。
    paperCtx.lineWidth = weight + PAPER_MARGIN * 2;
    if (pass.probe && !pass.hit) {
      const { x, y } = pass.probe;
      pass.hit = paperCtx.isPointInPath(shape, x, y) || paperCtx.isPointInStroke(shape, x, y);
    }
    paperCtx.fill(shape);
    paperCtx.stroke(shape);
  }

  g.fillStyle = fill;
  g.fill(shape);
  if (pass && span > 9) {
    g.fillStyle = paperGrain(g);
    g.fill(shape);
  }
  if (weight <= 0) return;

  g.save();
  g.clip(shape);
  if (hatch && span > print.minSpan) {
    const pattern = hatchPath(d, b, span, shade, print.gap);
    g.save();
    g.clip(pattern.shade);
    g.strokeStyle = HATCH_INK;
    g.lineWidth = HATCH_WEIGHT;
    g.globalAlpha *= print.ink;
    g.stroke(pattern.lines);
    g.restore();
  }

  // 受光侧留白：整条边往背光方向挪，裁在形体内，露出来的就是纸色。
  g.lineWidth = weight * 1.5;
  g.translate(-lx * weight * 0.75, -ly * weight * 0.75);
  g.strokeStyle = edge === P.ink ? PAPER : edge;
  g.stroke(shape);
  g.restore();

  // 墨线固定在纸片上，转动关节时轮廓的粗细不会变化。
  g.strokeStyle = P.ink;
  g.lineWidth = weight;
  g.stroke(shape);
}

export function line(d: string, color: string, weight = 1) {
  g.strokeStyle = color;
  g.lineWidth = weight;
  g.stroke(path(d));
}

export function layer(x: number, y: number, angle: number, draw: () => void, sx = 1, sy = 1) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.scale(sx, sy);
  draw();
  g.restore();
}

/**
 * 造型自带的排线（布纹、木纹、撕口毛边），随立绘的印墨轻重调整。
 */
export function hatching(d: string, color: string, alpha = 0.6) {
  g.save();
  g.globalAlpha *= alpha * (paperPass?.hatching.accents ?? 1);
  line(d, color, 0.55);
  g.restore();
}

export function rivet() {
  cut('M-1.8 0 A1.8 1.8 0 1 0 1.8 0 A1.8 1.8 0 1 0 -1.8 0Z', P.brass, P.ink, 0.7);
  line('M-0.8 -0.5 0.6 0.6', P.ink, 0.55);
}

/* ── 剪纸合成 ─────────────────────────────────────────────── */

const LAYER_CAP = 2048;
// 战场同时画主角和敌人。按实际采样尺寸各留一对，避免大幅静态立绘撑大后续每一帧。
const cutoutLayers = new Map<number, { ink: CanvasRenderingContext2D; stock: CanvasRenderingContext2D }>();

function paperLayer(pixels: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = pixels;
  const ctx = canvas.getContext('2d')!;
  ctx.lineJoin = 'round';
  return ctx;
}

function paperLayers(pixels: number) {
  const cached = cutoutLayers.get(pixels);
  if (cached) {
    cached.ink.resetTransform();
    cached.ink.clearRect(0, 0, pixels, pixels);
    cached.stock.clearRect(0, 0, pixels, pixels);
    return cached;
  }
  if (cutoutLayers.size === 2) cutoutLayers.delete(cutoutLayers.keys().next().value!);
  const pair = { ink: paperLayer(pixels), stock: paperLayer(pixels) };
  cutoutLayers.set(pixels, pair);
  return pair;
}

/** 把灯芯、镜片和宝石画成有颜色的印墨，亮色留在轮廓里面。 */
export function inkAccent(d: string, color: string, strength = 1) {
  g.save();
  g.globalAlpha *= strength;
  g.fillStyle = color;
  g.fill(path(d));
  g.restore();
}

/** 底纸和印墨以相同的精度绘制，最后整张剪纸连同投影一起贴进战场。 */
export function drawPaperCutout(o: { size: number }, r: { x: number; y: number }, draw: () => void,
  { pad = 0.8, hatching = DEFAULT_HATCHING, hitAt }: { pad?: number; hatching?: PaperHatching; hitAt?: Point } = {}) {
  const half = o.size * pad;
  const x = r.x - half, y = r.y - half;
  const target = g.getTransform();
  const density = Math.hypot(target.a, target.b) || 1;
  const scale = Math.min(density * 1.5, LAYER_CAP / (half * 2));
  const pixels = Math.max(8, Math.ceil(half * 2 * scale));

  const { ink, stock } = paperLayers(pixels);
  ink.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
  stock.fillStyle = stock.strokeStyle = PAPER_EDGE;
  const pass: PaperPass = { stock, hatching, hit: false };
  if (hitAt) {
    // 将前景画布上的光标逆变换到离屏纸层，和当前各部件的绘制路径比较。
    const local = target.inverse().transformPoint(hitAt);
    const px = (local.x - x) * scale, py = (local.y - y) * scale;
    if (px >= 0 && px < pixels && py >= 0 && py < pixels) pass.probe = { x: px, y: py };
  }
  paperPass = pass;
  try {
    withContext(ink, () => {
      g.save();
      try { draw(); }
      finally { g.restore(); }
    });
  } finally {
    paperPass = null;
    stock.resetTransform();
  }

  stock.drawImage(ink.canvas, 0, 0);
  g.save();
  g.shadowColor = 'rgba(18,12,10,0.62)';
  g.shadowOffsetX = density * 3.5;
  g.shadowOffsetY = density * 5;
  g.shadowBlur = density * 3.5;
  g.drawImage(stock.canvas, 0, 0, pixels, pixels, x, y, pixels / scale, pixels / scale);
  g.restore();
  return pass.hit;
}

export const dot = (x: number, y: number, r: number) =>
  `M${x - r} ${y}A${r} ${r} 0 1 0 ${x + r} ${y}A${r} ${r} 0 1 0 ${x - r} ${y}Z`;

/* ── 机械部件（主角与敌人共用） ──────────────────────────────
 * 机器人的形体语法：直线、几何体块、关节露在外面。敌人和主角共用这一套，
 * 整场战斗的美术语言才统一 —— 之前的敌人是圆润的生物形体，和主角站在一起是两套语言。
 */

/** 关节球：铜环 + 暗芯。轮廓靠这几颗球撑起来 —— 人靠布料遮关节，机器靠关节撑轮廓。 */
export function joint(x: number, y: number, r: number, far = false) {
  layer(x, y, 0, () => {
    cut(dot(0, 0, r), far ? '#9a7444' : P.brass, P.parchment, 1, 0);
    cut(dot(0, 0, r * 0.42), P.black, P.ink, 0.7, 0);
  });
}

/** 镜头眼：铜环 + 黑镜筒 + 发光镜片。整张立绘只该有一两处。 */
export function lens(x: number, y: number, r: number, lit: boolean, idleGlow = 0.45) {
  layer(x, y, 0, () => {
    cut(dot(0, 0, r), P.brass, P.parchment, 1, 0);
    cut(dot(0, 0, r * 0.68), '#05080b', P.ink, 0.8, 0);
    inkAccent(dot(0, 0, r * 0.49), '#9bc6ad', lit ? 1 : idleGlow);
  });
}

/** 散热槽：一排平行刻线。钢板"是机器"的第一个信号。 */
export function vent(x0: number, y0: number, x1: number, rows: number, gap: number, color: string) {
  for (let i = 0; i < rows; i++) line(`M${x0} ${y0 + i * gap} L${x1} ${y0 + i * gap}`, color, 0.9);
}
