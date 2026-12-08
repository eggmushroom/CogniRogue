/**
 * 逻辑分辨率固定 1600×900，按窗口等比 contain 缩放。
 * 所有场景代码里写死坐标，不用管真实像素：这是让"布局稳定"最省事的办法。
 */
export const VW = 1600;
export const VH = 900;

type Ctx = CanvasRenderingContext2D;

export let g: Ctx;
let el: HTMLCanvasElement;
let scale = 1;
let ox = 0;
let oy = 0;
let dpr = 1;
let frameBackdrop: HTMLCanvasElement | undefined;

export function initCanvas(canvas: HTMLCanvasElement) {
  el = canvas;
  const c = canvas.getContext('2d');
  if (!c) throw new Error('浏览器不支持 canvas 2d');
  g = c;
  resize();
  window.addEventListener('resize', resize);
}

export function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  el.width = Math.max(1, Math.floor(w * dpr));
  el.height = Math.max(1, Math.floor(h * dpr));
  el.style.width = w + 'px';
  el.style.height = h + 'px';
  scale = Math.min(w / VW, h / VH);
  ox = (w - VW * scale) / 2;
  oy = (h - VH * scale) / 2;
  positionBackdrop();
}

function positionBackdrop() {
  if (!frameBackdrop) return;
  Object.assign(frameBackdrop.style, {
    left: ox + 'px', top: oy + 'px', width: VW * scale + 'px', height: VH * scale + 'px',
  });
}

/** 静态版画由浏览器合成，不随战场动效反复写进高 DPI 的前景画布。 */
export function beginFrame(backdrop?: HTMLCanvasElement) {
  if (backdrop !== frameBackdrop) {
    frameBackdrop?.remove();
    frameBackdrop = backdrop;
    if (backdrop) {
      backdrop.className = 'game-backdrop';
      backdrop.setAttribute('aria-hidden', 'true');
      positionBackdrop();
      el.after(backdrop);
    }
  }
  g.resetTransform();
  if (backdrop) g.clearRect(0, 0, el.width, el.height);
  else {
    g.fillStyle = '#04050a';
    g.fillRect(0, 0, el.width, el.height);
  }
  g.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
  g.textBaseline = 'middle';
}

/** 只保留逻辑画幅，过渡缓存不会随屏幕分辨率或 DPR 增长。 */
export function captureFrame(target: CanvasRenderingContext2D) {
  target.clearRect(0, 0, VW, VH);
  // beginTransition 在 beginFrame 之前调用，这里合成的是上一帧实际使用的背景。
  if (frameBackdrop) target.drawImage(frameBackdrop, 0, 0);
  target.drawImage(el, ox * dpr, oy * dpr, VW * scale * dpr, VH * scale * dpr, 0, 0, VW, VH);
}

/** 合成整张面板时，只对成品做淡入，避免文字和边框分别叠色。 */
export function renderLayer(target: Ctx, draw: () => void) {
  const previous = g;
  target.clearRect(0, 0, VW, VH);
  target.save();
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
  return { x: dpr * (ox + x * scale), y: dpr * (oy + y * scale) };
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
