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
const ART_SIZE = 232;
const PREVIEW_WIDTH = 282;
const PREVIEW_INSET = 20;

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
    drawPowerIcon(x, y, SIZE, relic.id);
  });
  if (!focused) return;
  const { id, x, y } = focused;
  const relic = POWER_BY_ID[id];
  const scope = RELIC_SCOPE[relic.scope];
  const cx = x + SIZE / 2;
  const leftEdge = Math.max(viewport.x + 12, Math.min(cx - PREVIEW_WIDTH / 2, viewport.x + viewport.w - PREVIEW_WIDTH - 12));

  g.save();
  g.font = font(18);
  const lines = wrapText(relic.card, PREVIEW_WIDTH - PREVIEW_INSET * 2);
  const height = 277 + lines.length * 24;
  const below = y + SIZE + 8;
  const topEdge = below + height < viewport.y + viewport.h - 12 ? below : Math.max(viewport.y + 12, y - height - 8);
  paperSurface(leftEdge, topEdge, PREVIEW_WIDTH, height, ARCHIVE.panel, true);
  drawPowerIcon(leftEdge + (PREVIEW_WIDTH - ART_SIZE) / 2, topEdge + 2, ART_SIZE, id);
  text(relic.name, leftEdge + PREVIEW_INSET, topEdge + 220,
    { size: 24, family: FONT_TITLE, weight: 700, color: C.ink });
  text(scope, leftEdge + PREVIEW_WIDTH - PREVIEW_INSET, topEdge + 220,
    { size: 16, align: 'right', color: relic.color });
  g.fillStyle = ARCHIVE.edge;
  g.fillRect(leftEdge + PREVIEW_INSET, topEdge + 239, PREVIEW_WIDTH - PREVIEW_INSET * 2, 1);
  lines.forEach((line, i) => text(line, leftEdge + PREVIEW_INSET, topEdge + 262 + i * 24, { size: 18, color: C.ink2 }));
  g.restore();
  return { cx, y: topEdge, title: relic.name, color: relic.color, detail: `${scope} · ${relic.card}` };
}
