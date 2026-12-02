import { g, roundRect, VH, VW } from '../../gfx/canvas';
import { C, FONT_TITLE, withAlpha } from '../../gfx/theme';
import { bar, panel, text } from '../../gfx/ui';
import { drawArtIcon } from '../../gfx/art/icons';
import { consumeWheel, hover, onClick, onDrag } from '../../input';
import { clamp } from '../../core/infra';
import { drawExitControl, type ExitAction } from '../exit-control';
import { panelExit } from '../navigation';

/** Top-level menu panels share one frame so switching between them does not shift the UI. */
export const MENU_W = 1104;
export const MENU_H = 736;
export const MENU_X = (VW - MENU_W) / 2;
export const MENU_Y = (VH - MENU_H) / 2;
export const MENU_PAD = 40;
export const MENU_RADIUS = 10;
export const MENU_ROW_RADIUS = 10;
export const MENU_GAP = 10;
export const MENU_BUTTON_H = 44;

export function box(
  x: number, y: number, w: number, h: number,
  accent: string = C.goldDim, exit: ExitAction | null = panelExit(), radius = 3,
) {
  panel(x + 5, y + 7, w, h, { radius, stroke: 'none', fill: withAlpha(C.void, 0.84) });
  panel(x, y, w, h, { radius, stroke: C.lineHi, accent });

  drawExitControl(x, y, w, exit, radius);
}

export function heading(s: string, x: number, y: number, sub?: string, maxW?: number) {
  text(s, x, y, { size: 30, weight: 600, family: FONT_TITLE, color: C.ink, maxW });
  if (sub) text(sub, x, y + 32, { size: 14, color: C.dim, maxW });
}

interface MenuRow {
  name: string;
  detail?: string;
  status?: string;
  label: string;
  run?: () => void;
  progress?: number;
  current?: boolean;
  visited?: boolean;
  textWidth?: number;
}

export function menuRow(view: { x: number; y0: number; w: number; h: number }, y: number, h: number, row: MenuRow) {
  const { x, w } = view;
  const top = Math.max(y, view.y0);
  const bottom = Math.min(y + h, view.y0 + view.h);
  if (bottom <= top) return;
  const hv = !!row.run && hover(x, top, w, bottom - top);
  roundRect(x, y, w, h, MENU_ROW_RADIUS);
  g.fillStyle = hv ? C.panelHi : withAlpha(C.ink, row.visited ? 0.085 : 0.025);
  g.fill();
  const right = x + w;
  const cy = y + h / 2;
  const maxW = row.textWidth ?? w - 256;
  text(row.name, x + 16, cy - (row.detail ? 10 : 0), { size: 16, weight: 500, maxW });
  if (row.detail) text(row.detail, x + 16, cy + 12, { size: 13, color: C.dim, maxW });
  if (row.progress !== undefined) bar(right - 156, cy - 3, 64, 6, row.progress, C.gold);
  if (row.current) drawArtIcon('check', right - 56, cy, 20, C.gold);
  if (row.status) text(row.status, right - 44, cy, { size: 13, color: C.dim, align: 'right', maxW: 192 });
  drawArtIcon('forward', right - 20, cy, 20, hv ? C.gold : row.run ? C.dim : C.faint);
  if (row.run) onClick(x, top, w, bottom - top, row.run, row.label);
}

const scrolls = new Map<string, number>();
export const resetScroll = (key: string) => scrolls.delete(key);
export function scrollArea(
  x: number, y: number, w: number, h: number, contentH: number,
  key = '', wheel?: number, anchorDelta = 0,
) {
  const max = Math.max(0, contentH - h);
  const delta = wheel ?? consumeWheel();
  const cur = clamp((scrolls.get(key) ?? 0) + anchorDelta + (hover(x, y, w + 16, h) ? delta * 0.7 : 0), 0, max);
  scrolls.set(key, cur);
  g.save();
  roundRect(x, y, w, h, 10);
  g.clip();
  const scrollBy = (dy: number) => scrolls.set(key, clamp(cur + dy, 0, max));
  return { x, y: y - cur, restore: () => g.restore(), y0: y, w, h, max, cur, key, scrollBy };
}

export function overflowAffordance(a: ReturnType<typeof scrollArea>, x: number, w: number, interactive = true) {
  if (a.max <= 0) return;
  if (a.cur < a.max - 1) {
    const fadeH = 24;
    const fd = g.createLinearGradient(0, a.y0 + a.h - fadeH, 0, a.y0 + a.h);
    fd.addColorStop(0, withAlpha(C.panel, 0));
    fd.addColorStop(1, C.panel);
    g.fillStyle = fd;
    g.fillRect(x, a.y0 + a.h - fadeH, w, fadeH);
  }

  const tx = x + w + 6;
  const trackH = a.h - 12;
  if (trackH <= 1) return;
  roundRect(tx, a.y0 + 6, 4, trackH, 2);
  g.fillStyle = 'rgba(255,255,255,.06)';
  g.fill();
  const thumbH = Math.min(trackH - 1, Math.max(32, trackH * (a.h / (a.h + a.max))));
  const travel = trackH - thumbH;
  const ty = a.y0 + 6 + travel * (a.cur / a.max);
  const lit = interactive && hover(tx - 4, ty, 12, thumbH);
  roundRect(tx, ty, 4, thumbH, 2);
  g.fillStyle = lit ? C.gold : withAlpha(C.lineHi, 0.9);
  g.fill();
  if (interactive) onDrag(tx - 4, ty, 12, thumbH,
    (dy) => a.scrollBy(dy * a.max / travel), `scroll:${a.key}`);
}
