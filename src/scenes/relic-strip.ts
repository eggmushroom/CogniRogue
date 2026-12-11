import { POWER_BY_ID } from '../core/model';
import type { PowerId } from '../core/model';
import { drawPowerIcon } from '../gfx/art/powers';
import { g, viewport, wrapText } from '../gfx/canvas';
import { paperSurface } from '../gfx/foreground';
import { ARCHIVE, C, FONT_TITLE, font } from '../gfx/theme';
import { text, type HoverDetail } from '../gfx/ui';
import { hover, onClick } from '../input';
import { RELIC_SCOPE } from './overlay/relics';

const SIZE = 32;
const GAP = 8;
const HOVER_SIZE = 44;
const PREVIEW_WIDTH = 248;
const PREVIEW_INSET = 14;

export function drawRelicStrip(ids: readonly PowerId[], left: number, top: number, width: number, open?: () => void): HoverDetail | undefined {
  const columns = Math.max(1, Math.floor((width + GAP) / (SIZE + GAP)));
  let focused: { id: PowerId; x: number; y: number } | undefined;
  ids.forEach((id, i) => {
    const relic = POWER_BY_ID[id];
    if (!relic) return;
    const x = left + i % columns * (SIZE + GAP);
    const y = top + Math.floor(i / columns) * (SIZE + GAP);
    if (open) onClick(x, y, SIZE, SIZE, open, '查看宝物');
    if (open && hover(x, y, SIZE, SIZE)) focused = { id, x, y };
    else drawPowerIcon(x, y, SIZE, relic.id);
  });
  if (!focused) return;
  const { id, x, y } = focused;
  const relic = POWER_BY_ID[id];
  const scope = RELIC_SCOPE[relic.scope];
  const cx = x + SIZE / 2;
  const cy = y + SIZE / 2;
  drawPowerIcon(cx - HOVER_SIZE / 2, cy - HOVER_SIZE / 2, HOVER_SIZE, id);
  const leftEdge = Math.max(viewport.x + 12, Math.min(x, viewport.x + viewport.w - PREVIEW_WIDTH - 12));

  g.save();
  g.font = font(16);
  const lines = wrapText(relic.card, PREVIEW_WIDTH - PREVIEW_INSET * 2);
  const height = 45 + lines.length * 22;
  const below = cy + HOVER_SIZE / 2 + 5;
  const topEdge = below + height < viewport.y + viewport.h - 12
    ? below : Math.max(viewport.y + 12, cy - HOVER_SIZE / 2 - height - 5);
  paperSurface(leftEdge, topEdge, PREVIEW_WIDTH, height, ARCHIVE.panel, true);
  text(relic.name, leftEdge + PREVIEW_INSET, topEdge + 22,
    { size: 19, family: FONT_TITLE, weight: 700, color: C.ink, maxW: 132 });
  text(scope, leftEdge + PREVIEW_WIDTH - PREVIEW_INSET, topEdge + 22,
    { size: 14, align: 'right', color: relic.color });
  g.fillStyle = ARCHIVE.edge;
  g.fillRect(leftEdge + PREVIEW_INSET, topEdge + 38, PREVIEW_WIDTH - PREVIEW_INSET * 2, 1);
  lines.forEach((line, i) => text(line, leftEdge + PREVIEW_INSET, topEdge + 54 + i * 22, { size: 16, color: C.ink2 }));
  g.restore();
  return { cx, y: topEdge, title: relic.name, color: relic.color, detail: `${scope} · ${relic.card}` };
}
