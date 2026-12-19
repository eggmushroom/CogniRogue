import { readStore, writeStore } from '../core/infra/storage';

/** 固定排版的内容以 1600×900 为参考，场景控件按实际视口排布。 */
export const VW = 1600;
export const VH = 900;
const MIN_LAYOUT_WIDTH = 1440;
export let viewport = { x: 0, y: 0, w: VW, h: VH };
type Viewport = typeof viewport;
const resizeListeners: ((view: Viewport) => void)[] = [];

export function onViewportResize(update: (view: Viewport) => void) {
  resizeListeners.push(update);
}

export const RENDER_RESOLUTIONS = [
  { width: 1280, height: 720 },
  { width: 1600, height: 900 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
] as const;
type RenderResolution = typeof RENDER_RESOLUTIONS[number];
const RESOLUTION_KEY = 'cognirogue.renderWidth';
const savedWidth = Number(readStore(RESOLUTION_KEY));
let resolution = RENDER_RESOLUTIONS.find(({ width }) => width === savedWidth) ?? RENDER_RESOLUTIONS[1];

export const renderResolution = () => resolution;
export const resolutionSize = ({ height }: RenderResolution) => ({
  width: Math.max(1, Math.round(height * aspectRatio)), height,
});

export function setRenderResolution(next: RenderResolution) {
  if (next === resolution) return;
  resolution = next;
  resize();
  writeStore(RESOLUTION_KEY, String(next.width));
}

/** 纸片层四周留的余量：落版时影子要能画到画幅外，不能在边缘被切掉。 */
export const BACKDROP_PAD = 16;

/** 静态背景按参考画幅落版，显示时再适配视口。 */
export function createBackdropContext() {
  const canvas = document.createElement('canvas');
  canvas.width = VW;
  canvas.height = VH;
  return canvas.getContext('2d', { alpha: false });
}

/** 空闲帧每次推进一步；提前切入场景时沿用同一份进度，只交付完整画布。 */
export function stagedCanvas<T extends HTMLCanvasElement | undefined>(steps: Generator<void, T>) {
  let result: IteratorResult<void, T> | undefined;
  return {
    advance() {
      if (!result?.done) result = steps.next();
      return result.done;
    },
    finish() {
      while (!result?.done) result = steps.next();
      return result.value;
    },
  };
}

type Ctx = CanvasRenderingContext2D;

export let g: Ctx;
let el: HTMLCanvasElement;
let scale = 1;
let ox = 0;
let oy = 0;
let pixelRatioX = 1;
let pixelRatioY = 1;
let aspectRatio = VW / VH;
let frameBackdrop: HTMLCanvasElement | undefined;
export interface SceneLayer { canvas: HTMLCanvasElement; rect: Viewport }
let frameScene: SceneLayer | undefined;

export function initCanvas(canvas: HTMLCanvasElement) {
  el = canvas;
  const c = canvas.getContext('2d');
  if (!c) throw new Error('浏览器不支持 canvas 2d');
  g = c;
  resize();
  window.addEventListener('resize', resize);
  document.addEventListener('fullscreenchange', resize);
}

function resize() {
  const w = Math.max(1, el.clientWidth);
  const h = Math.max(1, el.clientHeight);
  aspectRatio = w / h;
  const pixels = resolutionSize(resolution);
  if (el.width !== pixels.width) el.width = pixels.width;
  if (el.height !== pixels.height) el.height = pixels.height;
  pixelRatioX = el.width / w;
  pixelRatioY = el.height / h;
  scale = Math.min(w / MIN_LAYOUT_WIDTH, h / VH);
  ox = (w - VW * scale) / 2;
  oy = (h - VH * scale) / 2;
  if (Math.abs(viewport.w - w / scale) > 1e-6 || Math.abs(viewport.h - h / scale) > 1e-6) {
    viewport = { x: -ox / scale, y: -oy / scale, w: w / scale, h: h / scale };
    for (const update of resizeListeners) update(viewport);
  }
  positionScene();
}

function positionScene() {
  if (!frameScene) return;
  const { canvas, rect } = frameScene;
  Object.assign(canvas.style, {
    left: ox + rect.x * scale + 'px', top: oy + rect.y * scale + 'px',
    width: rect.w * scale + 'px', height: rect.h * scale + 'px',
  });
}

/** 布景铺满视口，地图纸贴合逻辑坐标。两者由浏览器合成。 */
export function beginFrame(backdrop?: HTMLCanvasElement, scene?: SceneLayer) {
  if (backdrop !== frameBackdrop || scene?.canvas !== frameScene?.canvas) {
    frameBackdrop?.remove();
    frameScene?.canvas.remove();
    if (backdrop) {
      backdrop.classList.add('game-backdrop');
      backdrop.setAttribute('aria-hidden', 'true');
      el.after(backdrop);
    }
    if (scene) {
      scene.canvas.classList.add('game-scene-layer');
      scene.canvas.setAttribute('aria-hidden', 'true');
      (backdrop ?? el).after(scene.canvas);
    }
  }
  const moved = scene?.rect !== frameScene?.rect;
  frameBackdrop = backdrop;
  frameScene = scene;
  if (moved) positionScene();
  g.resetTransform();
  if (backdrop) g.clearRect(0, 0, el.width, el.height);
  else {
    g.fillStyle = '#0b0d0e';
    g.fillRect(0, 0, el.width, el.height);
  }
  g.setTransform(pixelRatioX * scale, 0, 0, pixelRatioY * scale, pixelRatioX * ox, pixelRatioY * oy);
  g.textBaseline = 'middle';
}

export function fillViewport() {
  g.fillRect(viewport.x, viewport.y, viewport.w, viewport.h);
}

/** 按视口中的实际位置合成背景、地图纸和前景。 */
export function captureFrame(target: CanvasRenderingContext2D) {
  const { width, height } = target.canvas;
  target.clearRect(0, 0, width, height);
  const { x, y, w, h } = viewport;
  if (frameBackdrop) {
    // 对应 .game-backdrop 的 object-fit: cover。
    const fit = Math.min(frameBackdrop.width / w, frameBackdrop.height / h);
    const sw = w * fit, sh = h * fit;
    target.drawImage(frameBackdrop, (frameBackdrop.width - sw) / 2, (frameBackdrop.height - sh) / 2,
      sw, sh, 0, 0, width, height);
  }
  if (frameScene) {
    const { canvas, rect } = frameScene;
    target.drawImage(canvas, (rect.x - x) * width / w, (rect.y - y) * height / h,
      rect.w * width / w, rect.h * height / h);
  }
  target.drawImage(el, 0, 0, width, height);
}

/** 合成整张面板时，只对成品做淡入，避免文字和边框分别叠色。 */
export function renderLayer(target: Ctx, draw: () => void) {
  const previous = g;
  const { width, height } = target.canvas;
  target.save();
  target.clearRect(0, 0, width, height);
  const sx = width / viewport.w, sy = height / viewport.h;
  target.setTransform(sx, 0, 0, sy, -viewport.x * sx, -viewport.y * sy);
  target.textBaseline = 'middle';
  g = target;
  try { draw(); }
  finally {
    g = previous;
    target.restore();
  }
}

/**
 * 把绘制目标临时换成另一张画布，变换与状态由调用方自己设好。
 * 立绘要先画进离屏画布才能统一打光，而所有造型代码都从模块级的 `g` 取目标。
 */
export function withContext(target: Ctx, draw: () => void) {
  const previous = g;
  g = target;
  try { draw(); }
  finally { g = previous; }
}

/** 屏幕像素 → 逻辑坐标。 */
export function toLogic(clientX: number, clientY: number) {
  const r = el.getBoundingClientRect();
  return { x: (clientX - r.left - ox) / scale, y: (clientY - r.top - oy) / scale };
}

/** 逻辑坐标 → 前景画布像素，供绘制路径的命中测试使用。 */
export function toCanvasPixel(x: number, y: number) {
  return { x: pixelRatioX * (ox + x * scale), y: pixelRatioY * (oy + y * scale) };
}

/** 逻辑坐标 → 屏幕像素（toLogic 的逆运算）。 */
export function toScreen(lx: number, ly: number) {
  const r = el.getBoundingClientRect();
  return { x: r.left + ox + lx * scale, y: r.top + oy + ly * scale };
}

/* ── 绘制原语 ─────────────────────────────────────────────── */

export function roundRect(x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

/** 不允许出现在行首的标点：让它们悬挂在上一行末尾，避免出现孤零零一个「？」。 */
const HANG = /^[，。、；：！？）」』】…—～%]$/;

/**
 * 数字和紧跟的量词是一个词，不许在中间换行。
 * 「答对退 1 / 点，每回合……」里的「1 点」被拆开之后，上一行读起来像
 * 「答对退 1」，下一行从「点」起头 —— 三张模式卡并排时最刺眼的就是这种断法。
 * 量词表只收项目里真的会写到的那些，不猜。
 */
const TOKEN = new RegExp(
  '(?:[+−×-]\\d+|\\d+×\\d+)(?:\\s*(?:点|张|次|倍|%))?'
  + '|\\d+(?:\\.\\d+)?\\s*(?:点|张|次|层|个|道|秒|下|格|条|名|只|倍|回合|步|幕|章|%)'
  + '|[A-Za-z0-9@#%&+\\-*/=<>_.\'"()]+'
  + '|\\s+'
  + '|[\\s\\S]',
  'gu',
);

/** 中文按字断行、英文按词断行；够用，且没有依赖。 */
export function wrapText(text: string, maxW: number, measure = (s: string) => g.measureText(s).width): string[] {
  const tokens = text.match(TOKEN) ?? [];
  const lines: string[] = [];
  let line = '';
  for (const tk of tokens) {
    const test = line + tk;
    if (measure(test) > maxW && line.trim()) {
      if (HANG.test(tk)) {
        line = test; // 标点跟着上一行走，超一点点比孤字成行好看
        continue;
      }
      lines.push(line.trimEnd());
      line = tk.trimStart();
    } else {
      line = test;
    }
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}
