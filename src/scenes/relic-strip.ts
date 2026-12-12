import { POWER_BY_ID } from '../core/model';
import type { PowerId } from '../core/model';
import { drawPowerIcon } from '../gfx/art/powers';
import { g, viewport } from '../gfx/canvas';
import { paperSurface } from '../gfx/foreground';
import { ARCHIVE, C, FONT_TITLE, font } from '../gfx/theme';
import { text, type HoverDetail } from '../gfx/ui';
import { hover, onClick } from '../input';
import { RELIC_SCOPE, relicEffectLines, relicSpent } from './overlay/relics';

const SIZE = 32;
const GAP = 8;
const HOVER_SIZE = 48;
const PREVIEW_WIDTH = 272;
const PREVIEW_INSET = 14;

export function drawRelicStrip(ids: readonly PowerId[], left: number, top: number, width: number, open?: (id: PowerId) => void): HoverDetail | undefined {
  const columns = Math.max(1, Math.floor((width + GAP) / (SIZE + GAP)));
  let focused: { id: PowerId; x: number; y: number } | undefined;
  ids.forEach((id, i) => {
    const relic = POWER_BY_ID[id];
    if (!relic) return;
    const x = left + i % columns * (SIZE + GAP);
    const y = top + Math.floor(i / columns) * (SIZE + GAP);
    if (open) onClick(x, y, SIZE, SIZE, () => open(id), '查看宝物', i);
    if (open && hover(x, y, SIZE, SIZE)) focused = { id, x, y };
    else {
      g.save();
      if (relicSpent(relic)) g.globalAlpha *= .48;
      drawPowerIcon(x, y, SIZE, relic.id);
      g.restore();
    }
  });
  if (!focused) return;
  const { id, x, y } = focused;
  const relic = POWER_BY_ID[id];
  const scope = relicSpent(relic) || RELIC_SCOPE[relic.scope];
  const cx = x + SIZE / 2;
  const cy = y + SIZE / 2;
  drawPowerIcon(cx - HOVER_SIZE / 2, cy - HOVER_SIZE / 2, HOVER_SIZE, id);
  const offset = HOVER_SIZE / 2 + 10;
  const right = cx + offset + PREVIEW_WIDTH <= viewport.x + viewport.w - 12;
  const leftEdge = right ? cx + offset : cx - offset - PREVIEW_WIDTH;

  g.save();
  g.font = font(17);
  const lines = relicEffectLines(relic.card, PREVIEW_WIDTH - PREVIEW_INSET * 2);
  const height = 48 + lines.length * 24;
  // 单件时贴着图标展开；有相邻藏品时避开整排热区，方便横移比较。
  const rows = Math.ceil(ids.length / columns);
  const clearSide = right && rows === 1 && x === left + (ids.length - 1) * (SIZE + GAP);
  const topEdge = clearSide ? cy : top + rows * (SIZE + GAP) + 4;
  paperSurface(leftEdge, topEdge, PREVIEW_WIDTH, height, ARCHIVE.panel, true, relic.color);
  text(relic.name, leftEdge + PREVIEW_INSET, topEdge + 22,
    { size: 19, family: FONT_TITLE, weight: 700, color: C.gold, maxW: 132 });
  text(scope, leftEdge + PREVIEW_WIDTH - PREVIEW_INSET, topEdge + 22,
    { size: 14, align: 'right', color: relic.color });
  g.fillStyle = ARCHIVE.edge;
  g.fillRect(leftEdge + PREVIEW_INSET, topEdge + 38, PREVIEW_WIDTH - PREVIEW_INSET * 2, 1);
  lines.forEach((line, i) => text(line, leftEdge + PREVIEW_INSET, topEdge + 57 + i * 24, { size: 17, color: C.ink }));
  g.restore();
  return { cx, y: topEdge, title: relic.name, color: relic.color, detail: `${scope} · ${relic.card}` };
}
