import { POWER_BY_ID } from '../core/model';
import type { PowerDef, PowerId } from '../core/model';
import { drawPowerIcon } from '../gfx/art/powers';
import { paperSurface } from '../gfx/foreground';
import { ARCHIVE, UI_EDGE } from '../gfx/theme';
import { hover } from '../input';
import { RELIC_SCOPE } from './overlay/relics';

const SIZE = 32;
const GAP = 8;
const HOVER_SIZE = 48;

export function drawRelicStrip(ids: readonly PowerId[], left: number, top: number, width: number, preview: boolean) {
  const columns = Math.max(1, Math.floor((width + GAP) / (SIZE + GAP)));
  let focused: { relic: PowerDef; x: number; y: number } | undefined;
  ids.forEach((id, i) => {
    const relic = POWER_BY_ID[id];
    if (!relic) return;
    const x = left + i % columns * (SIZE + GAP);
    const y = top + Math.floor(i / columns) * (SIZE + GAP);
    if (preview && hover(x, y, SIZE, SIZE)) focused = { relic, x, y };
    else drawRelicBadge(relic, x, y, SIZE);
  });
  if (!focused) return;
  const { relic, x, y } = focused;
  const overhang = (HOVER_SIZE - SIZE) / 2;
  drawRelicBadge(relic, x - overhang, y - 4, HOVER_SIZE);
  return {
    cx: x + SIZE / 2, y: y + HOVER_SIZE + 4, title: relic.name, color: relic.color,
    detail: [RELIC_SCOPE[relic.scope], relic.card, relic.desc].filter(Boolean).join('\n'),
  };
}

function drawRelicBadge(relic: PowerDef, x: number, y: number, size: number) {
  const raised = size > SIZE;
  paperSurface(x, y, size, size, raised ? ARCHIVE.hover : ARCHIVE.inset, true,
    raised ? relic.color : UI_EDGE.control);
  drawPowerIcon(x + 1, y + 1, size - 2, relic.id);
}
