import { captureFrame, fillViewport, g, renderLayer, VH, viewport, VW } from './canvas';
import { clamp01, easeOut } from './geom';
import { C } from './theme';
import { inputScope } from '../input';

const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
export const reduceMotion = () => preference.matches;

/** 悬停中途换目标时，从当前幅度直接折返。位移、旋转和缩放共用同一个进度。 */
export function advanceHover(value: number, active: boolean, dt: number) {
  const target = Number(active);
  if (reduceMotion() || value === target) return target;
  const remaining = (value - target) * Math.exp(-dt * (active ? 24 : 30));
  return Math.abs(remaining) < 0.005 ? target : target + remaining;
}
// 局部界面用同一节拍，卡片跨区域移动和整幕切换留出更长时间。
const PANEL_MS = 220;
export const CARD_TRANSFER_MS = 280;
const SCENE_MS = 320;
const WIPE = { down: 280, hold: 120, up: 360 };
// 战斗收幕时已在准备战场，盖住地图后直接揭幕，角色随即入场。
const BATTLE_WIPE = { ...WIPE, hold: 0 };
const REWARD_RETURN = { down: 190, hold: 0, up: 240 };
const SHOP_WIPE = { down: 300, hold: 140, up: 400 };
const ARRIVAL_MS = 480;
const STOP_ARRIVAL = {
  rest: { delay: 140, time: 300, lift: 16 },
  event: { delay: 170, time: 290, lift: 18 },
  shop: { delay: 220, time: 280, lift: 14 },
};
const SHEET_OUT_MS = 65;
const SHEET_IN_MS = PANEL_MS - SHEET_OUT_MS;
const SHEET_LIFT = 12;
const PANEL_TIME = PANEL_MS / 1000;
export interface QuestionMotion {
  progress: number;
  ready: boolean;
}

export function questionEntry(age: number, returning = false): QuestionMotion {
  // 翻题独立于手牌飞行时间；退场更短，下一题仍完整展开。
  const p = clamp01(age / (returning ? .16 : .23));
  const eased = p * p * (3 - 2 * p);
  return { progress: returning ? 1 - eased : eased, ready: p >= 1 && !returning };
}

type Route = { screen: string; sheet: string };
type TransitionKind = 'scene' | 'sheet' | 'return' | 'run-wipe';
const RUN_SCENES = new Set(['map', 'battle', 'rest', 'shop', 'event']);
let previous: Route | undefined;
let previousScreen: string | undefined;
let transition: { kind: TransitionKind; started: number; wipe?: typeof WIPE } | undefined;
let elapsed = 0;
let snapshot: CanvasRenderingContext2D | null = null;
let sheetBuffer: CanvasRenderingContext2D | null = null;
let previousViewport = viewport;

function layerBuffer() {
  const canvas = document.createElement('canvas');
  canvas.width = VW;
  canvas.height = VH;
  return canvas.getContext('2d');
}

/** 必须在清屏前调用；快速切换时直接从当前可见画面续接。 */
export function beginTransition(screen: string, sheet: string, now: number, enabled: boolean): boolean {
  const from = previousScreen;
  previousScreen = screen;
  const resized = viewport !== previousViewport;
  previousViewport = viewport;
  if (reduceMotion() || resized) {
    previous = transition = undefined;
    return true;
  }
  if (from && from !== screen && RUN_SCENES.has(from) && RUN_SCENES.has(screen)) {
    snapshot ??= layerBuffer();
    if (snapshot) {
      captureFrame(snapshot);
      const rewardReturn = from === 'battle' && screen === 'map'
        && ['reward', 'powerdrop', 'cardget'].includes(previous?.sheet ?? '');
      const wipe = rewardReturn ? REWARD_RETURN
        : screen === 'battle' ? BATTLE_WIPE : screen === 'shop' ? SHOP_WIPE : WIPE;
      transition = { kind: 'run-wipe', started: now, wipe };
    }
  }
  if (transition?.kind === 'run-wipe' && RUN_SCENES.has(screen)) {
    elapsed = now - transition.started;
    previous = { screen, sheet };
    const wipe = runWipeTiming();
    const stop = screen in STOP_ARRIVAL ? STOP_ARRIVAL[screen as keyof typeof STOP_ARRIVAL] : undefined;
    const reveal = stop ? stop.delay + stop.time : screen === 'battle' ? ARRIVAL_MS : wipe.up;
    const duration = wipe.down + wipe.hold + Math.max(wipe.up, reveal);
    if (elapsed < duration) return false;
    transition = undefined;
    return true;
  }
  if (!enabled || transition?.kind === 'run-wipe') {
    previous = transition = undefined;
    return true;
  }
  if (previous && (screen !== previous.screen || sheet !== previous.sheet)) {
    snapshot ??= layerBuffer();
    if (snapshot) {
      captureFrame(snapshot);
      transition = { kind: screen !== previous.screen ? 'scene' : sheet ? 'sheet' : 'return', started: now };
    }
  }
  previous = { screen, sheet };
  if (!transition) return true;
  elapsed = now - transition.started;
  const { kind } = transition;
  const duration = kind === 'scene' ? SCENE_MS : PANEL_MS;
  if (elapsed >= duration) transition = undefined;
  // 新页面占主导后才交还输入，不等尾部缓动结束。
  return elapsed >= (kind === 'scene' ? SCENE_MS / 2 + 30
    : kind === 'sheet' ? SHEET_OUT_MS + SHEET_IN_MS * 0.42 : PANEL_MS * 0.42);
}

const runWipeActive = () => transition?.kind === 'run-wipe';
const runWipeTiming = () => transition?.wipe ?? WIPE;
export const runWipeClosing = () => runWipeActive() && elapsed < runWipeTiming().down;

export function battleArrival() {
  if (!runWipeActive()) return 1;
  const wipe = runWipeTiming();
  return easeOut(clamp01((elapsed - wipe.down - wipe.hold - 30) / (ARRIVAL_MS - 30)));
}

/** 先露出地点，再让可以操作的内容落位。 */
export function drawStopArrival(scene: keyof typeof STOP_ARRIVAL, draw: () => void) {
  if (!runWipeActive()) { draw(); return; }
  const wipe = runWipeTiming();
  const { delay, time, lift } = STOP_ARRIVAL[scene];
  const p = clamp01((elapsed - wipe.down - wipe.hold - delay) / time);
  if (p === 0) return;
  const y = lift * (1 - easeOut(p));
  g.save();
  g.globalAlpha *= clamp01(p * 2.5);
  g.translate(0, y);
  inputScope(0, y, false, draw);
  g.restore();
}

/** 下扫遮住上一帧，按目的地决定是否停留，再向上收起。HUD 由调用方在幕布之上绘制。 */
export function drawRunWipe(hudHeight: number) {
  if (!runWipeActive()) return;
  const wipe = runWipeTiming();
  const closing = runWipeClosing();
  const q = clamp01(closing ? elapsed / wipe.down : (elapsed - wipe.down - wipe.hold) / wipe.up);
  const p = closing ? q * q * (3 - 2 * q) : (1 - q) ** 2;
  if (!closing && p <= 0) return;
  const { x, y, w, h } = viewport;
  const top = y + hudHeight;
  const height = h - hudHeight;
  g.save();
  g.beginPath();
  g.rect(x, top, w, height);
  g.clip();
  if (closing) drawSnapshot(1);
  const feather = Math.min(134, height * .16);
  const edge = top + (height + feather) * p;
  g.fillStyle = '#080706';
  g.fillRect(x, top, w, Math.max(0, edge - feather - top));
  const fade = g.createLinearGradient(0, edge - feather, 0, edge);
  fade.addColorStop(0, '#080706');
  fade.addColorStop(1, 'rgba(8,7,6,0)');
  g.fillStyle = fade;
  g.fillRect(x, edge - feather, w, feather);
  g.restore();
}

function drawSnapshot(alpha: number) {
  if (!snapshot || alpha <= 0) return;
  g.save();
  g.globalAlpha = alpha;
  g.drawImage(snapshot.canvas, viewport.x, viewport.y, viewport.w, viewport.h);
  g.restore();
}

export function drawTransition(draw: () => void) {
  if (transition?.kind === 'sheet') {
    // 同一个书架背景上先收掉旧字，再带入新面板，避免两屏文字重影。
    if (elapsed < SHEET_OUT_MS) {
      drawSnapshot(1 - easeOut(elapsed / SHEET_OUT_MS));
      return;
    }
    sheetBuffer ??= layerBuffer();
    if (!sheetBuffer) { draw(); return; }
    const alpha = easeOut(clamp01((elapsed - SHEET_OUT_MS) / SHEET_IN_MS));
    const y = SHEET_LIFT * (1 - alpha);
    renderLayer(sheetBuffer, () => inputScope(0, y, true, draw));
    g.save();
    g.globalAlpha = alpha;
    g.drawImage(sheetBuffer.canvas, viewport.x, viewport.y + y, viewport.w, viewport.h);
    g.restore();
    return;
  }

  draw();
  if (transition?.kind === 'scene') {
    // 通过墨色换景，地图节点不和战场人物直接叠在一起。
    const half = SCENE_MS / 2;
    const phase = elapsed / half;
    g.fillStyle = C.void;
    if (phase < 1) {
      fillViewport();
      drawSnapshot(1 - easeOut(phase));
    } else {
      g.save();
      g.globalAlpha = 1 - easeOut(phase - 1);
      fillViewport();
      g.restore();
    }
  } else if (transition?.kind === 'return') {
    drawSnapshot(1 - easeOut(elapsed / PANEL_MS));
  }
}

/** 旧行和新行同时过渡；反向点击从当前高度续接。 */
export class AccordionMotion {
  private rows = new Map<string, { from: number; to: number; started: number }>();

  update(open: string | undefined, t: number) {
    if (reduceMotion()) {
      this.rows.clear();
      if (open !== undefined) this.rows.set(open, { from: 1, to: 1, started: t });
      return new Map(open === undefined ? [] : [[open, 1]]);
    }
    if (open !== undefined && !this.rows.has(open)) this.rows.set(open, { from: 0, to: 1, started: t });
    const progress = new Map<string, number>();
    for (const [key, row] of this.rows) {
      const target = Number(open === key);
      const p = row.from + (row.to - row.from) * easeOut(clamp01((t - row.started) / PANEL_TIME));
      if (p === 0 && target === 0) this.rows.delete(key);
      else {
        if (row.to !== target) this.rows.set(key, { from: p, to: target, started: t });
        progress.set(key, p);
      }
    }
    return progress;
  }
}

/** 两侧抽屉共用同一条进退曲线，反向操作从当前位置开始。 */
export class DrawerMotion {
  private progress = 0;
  private from = 0;
  private target = 0;
  private elapsed = PANEL_TIME;

  visible(open: boolean) { return open || (!reduceMotion() && this.progress > 0); }

  reset() {
    this.progress = this.from = this.target = 0;
    this.elapsed = PANEL_TIME;
  }

  draw(open: boolean, dt: number, direction: number, draw: () => void) {
    if (this.target !== Number(open)) {
      this.from = this.progress;
      this.target = Number(open);
      this.elapsed = 0;
    }
    this.elapsed = Math.min(PANEL_TIME, this.elapsed + dt);
    this.progress = preference.matches ? this.target
      : this.from + (this.target - this.from) * easeOut(this.elapsed / PANEL_TIME);
    if (this.progress <= 0) return;
    const alpha = this.progress;
    const x = direction * 20 * (1 - alpha);
    g.save();
    g.translate(x, 0);
    g.globalAlpha *= alpha;
    inputScope(x, 0, open, draw);
    g.restore();
  }
}
