import { g, roundRect, VH, VW } from '../../gfx/canvas';
import { ARCHIVE, C, CONTROL, CONTROL_FOCUS, FONT_NUM, PRINT, UI_EDGE, withAlpha } from '../../gfx/theme';
import { bar, BTN_H, text } from '../../gfx/ui';
import { paperFace } from '../../gfx/foreground';
import { holding } from '../../gfx/controls';
import { drawArtIcon, type ArtIconName } from '../../gfx/art/icons';
import { consumeWheel, hover, onClick, onDrag } from '../../input';
import { clamp } from '../../core/infra';
import type { ExitAction } from '../exit-control';
import { workbench } from './workbench';

/** Top-level menu panels share one frame so switching between them does not shift the UI. */
export const DRAWER_WIDTH = 504;
export const MENU_W = 1104;
export const MENU_H = 736;
export const MENU_X = (VW - MENU_W) / 2;
export const MENU_Y = (VH - MENU_H) / 2;
export const MENU_PAD = 40;
export const MENU_ROW_RADIUS = 5;
export const MENU_GAP = 10;
export const MENU_BUTTON_H = BTN_H;

/**
 * 面板宽度只留几档，同层级面板之间切换时外框不再跳。
 * dialog = 确认框，narrow = 表单，menu = 菜单面板，stage = 战斗周边大面板，wide = 卡牌网格。
 * 事件面板按左右分栏定宽，拿卡面板按卡数定宽，这两处不进档位。
 */
export const PANEL_W = { dialog: 510, narrow: 720, menu: 1104, stage: 1200, wide: 1280 } as const;

export function menuFrame(x: number, y: number, w: number, h: number, title: string,
  { icon = 'book', ...options }: { icon?: ArtIconName; sub?: string; exit?: ExitAction | null; pad?: number; compact?: boolean } = {},
) {
  workbench(x, y, w, h, title, icon, options);
}

export function confirmFrame(x: number, y: number, w: number, h: number, title: string, icon: ArtIconName, note: string) {
  workbench(x, y, w, h, title, icon, { pad: 34 });
  text(note, x + 34, y + 115, { size: 17, color: C.ink2, maxW: w - 68 });
}

/**
 * 面板里的状态提示行，全站一套：15px，成功带绿色对勾，失败用红字。
 * 之前有 13px 绿/红、16px 永远红、16px 带对勾三种，成功态还有的用灰色。
 */
export function hint(s: string, x: number, y: number, ok = false, maxW?: number) {
  if (ok) {
    drawArtIcon('check', x + 9, y, 18, C.green);
    text(s, x + 28, y, { size: 15, color: C.ink2, maxW: maxW === undefined ? undefined : maxW - 28 });
    return;
  }
  text(s, x, y, { size: 15, color: C.red, maxW });
}

export function menuFace(x: number, y: number, w: number, h: number, lit = false, selected = false) {
  const pressed = holding(lit);
  const stock = selected ? lit ? CONTROL.selected.hover : CONTROL.selected.fill : lit ? ARCHIVE.hover : ARCHIVE.inset;
  paperFace(x, y, w, h, pressed ? CONTROL.ghost.down : stock,
    lit ? CONTROL_FOCUS : selected ? CONTROL.selected.edge : UI_EDGE.divider);
  if (selected) {
    const half = Math.min(18, (h - 16) / 2);
    g.save();
    g.translate(x + 7, y + h / 2);
    g.fillStyle = C.cyan;
    g.beginPath();
    g.moveTo(0, -half);
    g.lineTo(3, 3 - half);
    g.lineTo(3, half - 3);
    g.lineTo(0, half);
    g.fill();
    g.restore();
  }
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
  const inset = 24;
  const rightInset = row.progress !== undefined ? 350 : row.current ? 122 : 62;
  text(row.name, x + inset, cy - (row.detail ? 12 : 0), {
    size: 19, weight: 600, maxW: w - inset - rightInset, color: hv ? PRINT.parchment : C.ink,
  });
  if (row.detail) text(row.detail, x + inset, cy + 14, { size: 15, color: C.ink2, maxW: w - inset - rightInset });
  if (row.progress !== undefined) {
    bar(right - 324, cy - 6, 182, 12, row.progress, row.progress === 1 ? C.gold : C.cyan);
  }
  if (row.current) {
    text('使用中', right - 102, cy, { size: 16, color: C.cyan, weight: 600 });
  }
  if (row.status) text(row.status, right - 52, cy, {
    size: 17, color: C.ink2, align: 'right', maxW: 94, family: FONT_NUM,
  });
  if (row.run) drawArtIcon('forward', right - 24, cy, 22, hv ? C.numRule : C.dim);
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
  paperFace(tx, a.y0 + 6, 7, trackH, '#161b1a', '#544837');
  const thumbH = Math.min(trackH - 1, Math.max(32, trackH * (a.h / (a.h + a.max))));
  const travel = trackH - thumbH;
  const ty = a.y0 + 6 + travel * (a.cur / a.max);
  const lit = interactive && hover(tx - 6, ty, 19, thumbH);
  paperFace(tx - 2, ty, 11, thumbH, holding(lit) ? '#a46a40' : lit ? '#50837a' : '#355651',
    lit ? PRINT.parchment : '#ac9361', 1, false, PRINT.ink);
  if (thumbH > 20) {
    g.save();
    g.fillStyle = lit ? PRINT.parchment : '#ddb578';
    for (const dy of [4, thumbH - 6]) g.fillRect(tx, ty + dy, 7, 2);
    g.translate(tx + 3.5, ty + thumbH / 2);
    g.rotate(Math.PI / 4);
    g.fillRect(-2.5, -2.5, 5, 5);
    g.restore();
  }
  if (interactive) onDrag(tx - 6, ty, 19, thumbH,
    (dy) => a.scrollBy(dy * a.max / travel), `scroll:${a.key}`);
}
