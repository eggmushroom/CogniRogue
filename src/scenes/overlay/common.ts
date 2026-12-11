import { g, roundRect, VH, VW } from '../../gfx/canvas';
import { ARCHIVE, C, UI_EDGE, withAlpha } from '../../gfx/theme';
import { bar, BTN_H, paperLabel, text } from '../../gfx/ui';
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
export const MENU_BUTTON_H = BTN_H;

/**
 * 面板宽度只留几档，同层级面板之间切换时外框不再跳。
 * dialog = 确认框，narrow = 表单，menu = 菜单面板，stage = 战斗周边大面板，wide = 卡牌网格。
 * 事件面板按左右分栏定宽，拿卡面板按卡数定宽，这两处不进档位。
 */
export const PANEL_W = { dialog: 510, narrow: 720, menu: 1104, stage: 1200, wide: 1280 } as const;

export function box(
  x: number, y: number, w: number, h: number,
  accent: string | null = null, exit: ExitAction | null = panelExit(),
) {
  paperSurface(x, y, w, h);
  // 左侧色条只在传了强调色时画（宝物掉落用它标身份）；中性面板上它只是一条残留竖线。
  if (accent) {
    g.save();
    g.fillStyle = withAlpha(accent, 0.8);
    g.fillRect(x, y + 24, 2, 28);
    g.restore();
  }
  drawExitControl(x, y, w, exit);
}

/**
 * `box()` 面板的标题。左侧有返回按钮时，纸签和副标题一起让到 76px 之外，
 * 规则与 `menuFrame()` 的 titleInset 相同；否则纸签会压住 [x+16, x+56] 的按钮。
 * `x` 是面板左边缘，`inset` 是没有左侧按钮时纸签的缩进。
 */
export function heading(s: string, x: number, y: number, sub?: string, maxW?: number,
  { inset = 44, exit = panelExit() }: { inset?: number; exit?: ExitAction | null } = {},
) {
  const leftExit = exit?.kind === 'back' || exit?.side === 'left';
  const tx = x + (leftExit ? Math.max(inset, 76) : inset);
  paperLabel(s, tx, y, 26, (maxW ?? VW - x - 48) - (tx - x));
  if (sub) text(sub, tx, y + 32, { size: 17, color: C.ink2, maxW });
}

/** 题名和返回按钮共用一行，标题下的细线划开内容。副标题一律在纸签下方，不横排在右侧。 */
export function menuFrame(x: number, y: number, w: number, h: number, title: string,
  { sub, exit = panelExit(), pad = MENU_PAD, compact = false }: {
    sub?: string; exit?: ExitAction | null; pad?: number; compact?: boolean;
  } = {},
) {
  paperSurface(x, y, w, h);
  const leftExit = exit?.kind === 'back' || exit?.side === 'left';
  const titleInset = leftExit ? Math.max(pad, 76) : pad;
  const titleW = w - titleInset - (exit && !leftExit ? Math.max(pad, 76) : pad);
  paperLabel(title, x + titleInset, y + 44, compact ? 20 : 26, titleW);
  if (sub) text(sub, x + pad, y + (compact ? 68 : 77), {
    size: compact ? 13 : 16, color: C.ink2, maxW: w - pad * 2,
  });
  g.fillStyle = UI_EDGE.divider;
  g.fillRect(x + pad, y + (compact ? 84 : sub ? 99 : 78), w - pad * 2, 1);
  drawExitControl(x, y, w, exit);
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
