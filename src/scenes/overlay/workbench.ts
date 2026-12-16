import { g } from '../../gfx/canvas';
import { cut, layer, line, rivet } from '../../gfx/creature-paper';
import { paperFace, paperSurface } from '../../gfx/foreground';
import type { ArtIconName } from '../../gfx/art/icons';
import { toolIcon } from '../../gfx/controls';
import { ARCHIVE, FONT_TITLE, PRINT, withAlpha } from '../../gfx/theme';
import { cutRule, text } from '../../gfx/ui';
import { drawExitControl, type ExitAction } from '../exit-control';
import { panelExit } from '../navigation';

export function stud(x: number, y: number) {
  layer(x, y, 0, rivet, 1.3, 1.3);
}

export function badge(icon: ArtIconName, x: number, y: number, ink = '#36595a', size = 40) {
  const half = size / 2;
  paperFace(x - half, y - half, size, size, ink, PRINT.brass, 2, true, PRINT.ink);
  toolIcon(icon, x, y, size * .7, '#ffe6b5');
}

export function workbench(x: number, y: number, w: number, h: number, title: string, icon: ArtIconName,
  { exit = panelExit(), sub, pad = 40, divider = true, compact = false }: {
    exit?: ExitAction | null; sub?: string; pad?: number; divider?: boolean; compact?: boolean;
  } = {},
) {
  paperSurface(x, y, w, h, ARCHIVE.panel, false, ARCHIVE.rim);
  g.save();
  const headerH = sub ? (compact ? 84 : 100) : 77;
  g.fillStyle = withAlpha(PRINT.ink, .32);
  g.fillRect(x + 4, y + 10, w - 8, headerH - 10);
  g.restore();
  for (const side of [-1, 1]) {
    layer(side > 0 ? x : x + w, y + h, 0, () => {
      cut('M0 -47L8 -39V-19L19 -8H39L47 0H10L0 -10Z', '#91603d', PRINT.brass, 1.2, .2);
      line('M3 -31V-15L15 -3H31', '#dfb876');
      stud(8, -9);
    }, side, 1);
  }
  const back = exit?.kind === 'back' || exit?.side === 'left';
  const left = x + (back ? Math.max(pad, 78) : pad);
  const right = x + w - (exit && !back ? Math.max(pad, 76) : pad);
  const titleY = y + (sub ? compact ? 34 : 39 : 44);
  const iconSize = compact ? 24 : 30;
  const tx = left + iconSize + (compact ? 10 : 14);
  toolIcon(icon, left + iconSize / 2, titleY, iconSize, PRINT.parchment);
  text(title, tx, titleY, { size: compact ? 21 : 26, weight: 700, color: '#f3dfb9', family: FONT_TITLE,
    maxW: right - tx });
  if (sub) text(sub, left, y + (compact ? 66 : 78), {
    size: compact ? 14 : 16, color: ARCHIVE.secondary, maxW: right - left,
  });
  if (divider) cutRule(x + pad, y + headerH, w - pad * 2, PRINT.brass, .52);
  drawExitControl(x, y, w, exit);
}

export function legend(label: string, x: number, y: number, w: number, color: string = PRINT.parchment) {
  const cx = x + w / 2;
  const pad = label.length * 10 + 16;
  cutRule(x, y, w / 2 - pad, PRINT.brass);
  cutRule(cx + pad, y, w / 2 - pad, PRINT.brass);
  text(label, cx, y, { align: 'center', size: 19, weight: 600, color });
}
