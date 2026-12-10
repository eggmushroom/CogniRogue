import { g, roundRect, VH, VW } from '../../gfx/canvas';
import { ARCHIVE, C, font, UI_EDGE, withAlpha } from '../../gfx/theme';
import { bar, paperLabel, text } from '../../gfx/ui';
import { paperFace, paperSurface } from '../../gfx/foreground';
import { drawArtIcon, type ArtIconName } from '../../gfx/art/icons';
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
export const MENU_ROW_RADIUS = 5;
export const MENU_GAP = 10;
export const MENU_BUTTON_H = 44;

export function box(
  x: number, y: number, w: number, h: number,
  accent: string = C.lineHi, exit: ExitAction | null = panelExit(),
) {
  paperSurface(x, y, w, h);
  g.save();
  g.fillStyle = withAlpha(accent, 0.8);
  g.fillRect(x, y + 24, 2, 28);
  g.restore();
  drawExitControl(x, y, w, exit, false);
}

export function heading(s: string, x: number, y: number, sub?: string, maxW?: number) {
  paperLabel(s, x, y, 26, maxW ?? VW - x - 48);
  if (sub) text(sub, x, y + 32, { size: 17, color: C.ink2, maxW });
}

/** 题名和返回按钮共用一行，标题下的细线划开内容。 */
export function menuFrame(x: number, y: number, w: number, h: number, title: string,
  { sub, aside, exit = panelExit(), pad = MENU_PAD, compact = false }: {
    sub?: string; aside?: string; exit?: ExitAction | null; pad?: number; compact?: boolean;
  } = {},
) {
  paperSurface(x, y, w, h);
  const leftExit = exit?.kind === 'back' || exit?.side === 'left';
  const titleInset = leftExit ? Math.max(pad, 76) : pad;
  const titleW = w - titleInset - (exit && !leftExit ? Math.max(pad, 76) : pad);
  const titleX = x + titleInset;
  const asideGap = 16;
  g.save();
  g.font = font(16);
  const asideW = aside ? Math.min(titleW * .42, Math.ceil(g.measureText(aside).width) + 4) : 0;
  g.restore();
  const labelW = paperLabel(title, titleX, y + 44, compact ? 20 : 26, titleW - (asideW ? asideGap + asideW : 0));
  if (aside) text(aside, titleX + labelW + asideGap, y + 44, { size: 16, color: C.ink2, maxW: asideW });
  if (sub) text(sub, x + pad, y + (compact ? 68 : 77), {
    size: compact ? 13 : 16, color: C.ink2, maxW: w - pad * 2,
  });
  g.fillStyle = UI_EDGE.divider;
  g.fillRect(x + pad, y + (compact ? 84 : sub ? 99 : 78), w - pad * 2, 1);
  drawExitControl(x, y, w, exit);
}

export function menuFace(x: number, y: number, w: number, h: number, lit = false, selected = false) {
  paperFace(x, y, w, h, lit ? ARCHIVE.hover : selected ? ARCHIVE.row : ARCHIVE.inset,
    lit ? UI_EDGE.hover : selected ? ARCHIVE.edge : UI_EDGE.divider);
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
  icon?: ArtIconName;
  toggle?: boolean;
}

export function menuRow(view: { x: number; y0: number; w: number; h: number }, y: number, h: number, row: MenuRow) {
  const { x, w } = view;
  const top = Math.max(y, view.y0);
  const bottom = Math.min(y + h, view.y0 + view.h);
  if (bottom <= top) return;
  const hv = !!row.run && hover(x, top, w, bottom - top);
  menuFace(x, y, w, h, hv, row.visited || row.current);
  const right = x + w;
  const cy = y + h / 2;
  const rightInset = row.progress !== undefined ? 240 : row.status ? 256 : row.current ? 90 : 56;
  const inset = row.icon ? 50 : 16;
  const maxW = row.textWidth ?? w - inset - rightInset;
  if (row.icon) drawArtIcon(row.icon, x + 26, cy, 24, hv ? C.ink : C.ink2);
  text(row.name, x + inset, cy - (row.detail ? 11 : 0), { size: 19, weight: 600, maxW });
  if (row.detail) text(row.detail, x + inset, cy + 13, { size: 16, color: C.dim, maxW });
  if (row.progress !== undefined) bar(right - 216, cy - 3, 64, 6, row.progress, C.gold);
  if (row.current) drawArtIcon('check', right - 56, cy, 20, C.gold);
  if (row.status) text(row.status, right - 44, cy, {
    size: 16, color: C.ink2, align: 'right',
    maxW: row.progress !== undefined ? 96 : row.textWidth ? w - row.textWidth - 74 : 192,
  });
  if (row.toggle !== undefined) {
    const tx = right - 58;
    paperFace(tx, cy - 10, 40, 20, row.toggle ? C.goldDim : ARCHIVE.panel, hv ? UI_EDGE.hover : UI_EDGE.control);
    g.save();
    g.beginPath();
    g.arc(tx + (row.toggle ? 29 : 11), cy, 6, 0, Math.PI * 2);
    g.fillStyle = row.toggle ? C.ink : C.dim;
    g.fill();
    g.restore();
  } else if (row.run) {
    drawArtIcon('forward', right - 20, cy, 20, hv ? C.ink : C.dim);
  }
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

export function overflowAffordance(a: ReturnType<typeof scrollArea>, x: number, w: number,
  { interactive = true, fill = ARCHIVE.panel }: { interactive?: boolean; fill?: string } = {},
) {
  if (a.max <= 0) return;
  if (a.cur < a.max - 1) {
    const fadeH = 24;
    const fd = g.createLinearGradient(0, a.y0 + a.h - fadeH, 0, a.y0 + a.h);
    fd.addColorStop(0, withAlpha(fill, 0));
    fd.addColorStop(1, fill);
    g.fillStyle = fd;
    g.fillRect(x, a.y0 + a.h - fadeH, w, fadeH);
  }

  const tx = x + w + 6;
  const trackH = a.h - 12;
  if (trackH <= 1) return;
  roundRect(tx, a.y0 + 6, 4, trackH, 2);
  g.fillStyle = UI_EDGE.divider;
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
