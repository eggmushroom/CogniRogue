import { POWER_BY_ID } from '../core/model';
import type { PowerId } from '../core/model';
import { drawPowerIcon, relicTint } from '../gfx/art/powers';
import { g, viewport } from '../gfx/canvas';
import { paperSurface } from '../gfx/foreground';
import { ARCHIVE, C, FONT_TITLE, font } from '../gfx/theme';
import { text, type HoverDetail } from '../gfx/ui';
import { hover, onClick } from '../input';
import { advanceHover } from '../gfx/motion';
import { RELIC_SCOPE, relicEffectLines, relicSpent } from './overlay/relics';

const SIZE = 32;
const GAP = 8;
const PREVIEW_WIDTH = 272;
const PREVIEW_INSET = 14;

const DROP = SIZE;
const progress = new Map<PowerId, number>();
let owner: PowerId | undefined;

function iconPose(x: number, y: number, amount: number) {
  const size = SIZE * (1 + amount);
  const inset = (SIZE - size) / 2;
  return { x: x + inset, y: y + inset + DROP * amount, size };
}

export function drawRelicStrip(ids: readonly PowerId[], left: number, top: number, width: number,
  open?: (id: PowerId) => void, dt = 1 / 60): HoverDetail | undefined {
  const columns = Math.max(1, Math.floor((width + GAP) / (SIZE + GAP)));
  const slots = ids.map((id, i) => ({ id, i, x: left + i % columns * (SIZE + GAP),
    y: top + Math.floor(i / columns) * (SIZE + GAP) }));
  // 横移先命中相邻原位，向下移才沿着当前放大的图标继续跟踪。
  const focused = open && (slots.find(s => hover(s.x, s.y, SIZE, SIZE)) ?? slots.find(s => {
    if (s.id !== owner) return false;
    const box = iconPose(s.x, s.y, progress.get(s.id) ?? 0);
    return hover(box.x, box.y, box.size, box.size);
  }));
  owner = focused?.id;
  for (const id of progress.keys()) if (!open || !ids.includes(id)) progress.delete(id);

  const paint = ({ id, x, y }: typeof slots[number]) => {
    const relic = POWER_BY_ID[id];
    if (!relic) return;
    const amount = advanceHover(progress.get(id) ?? 0, id === owner, dt);
    if (amount) progress.set(id, amount);
    else progress.delete(id);
    const box = iconPose(x, y, amount);
    g.save();
    if (id !== owner && relicSpent(relic)) g.globalAlpha *= .48;
    drawPowerIcon(box.x, box.y, box.size, id);
    g.restore();
  };
  for (const slot of slots) if (slot !== focused) paint(slot);
  if (focused) paint(focused);
  if (!open) return;
  // 原位和放大后的图标共用一个点击目标，重叠处始终让给相邻宝物的原位。
  const inside = (px: number, py: number, x: number, y: number, size: number) =>
    px >= x && px <= x + size && py >= y && py <= y + size;
  for (const { x, y, id, i } of slots) {
    const box = iconPose(x, y, id === owner ? progress.get(id) ?? 0 : 0);
    const contains = id === owner ? (px: number, py: number) => inside(px, py, x, y, SIZE)
      || (inside(px, py, box.x, box.y, box.size) && !slots.some(s => inside(px, py, s.x, s.y, SIZE))) : undefined;
    onClick(box.x, y, box.size, box.y + box.size - y, () => open(id), '查看宝物', i, 'pointer', contains, POWER_BY_ID[id]);
  }
  if (!focused) return;
  const { id, x, y } = focused;
  const relic = POWER_BY_ID[id];
  const scope = relicSpent(relic) || RELIC_SCOPE[relic.scope];
  const cx = x + SIZE / 2;
  const offset = SIZE + 10;
  // 优先向外侧展开，保护战斗中央的待出牌区。边缘不足时翻到另一侧。
  const roomLeft = cx - viewport.x;
  const need = offset + PREVIEW_WIDTH + 12;
  const right = roomLeft < need || (roomLeft >= viewport.w / 2 && viewport.w - roomLeft >= need);
  const leftEdge = right ? cx + offset : cx - offset - PREVIEW_WIDTH;

  g.save();
  g.font = font(17);
  const lines = relicEffectLines(relic.card, PREVIEW_WIDTH - PREVIEW_INSET * 2);
  const height = 48 + lines.length * 24;
  const rows = Math.ceil(ids.length / columns);
  const topEdge = Math.max(top + rows * (SIZE + GAP) + 4, y + DROP);
  paperSurface(leftEdge, topEdge, PREVIEW_WIDTH, height, ARCHIVE.panel, true, relicTint(id));
  text(relic.name, leftEdge + PREVIEW_INSET, topEdge + 22,
    { size: 19, family: FONT_TITLE, weight: 700, color: C.gold, maxW: 132 });
  text(scope, leftEdge + PREVIEW_WIDTH - PREVIEW_INSET, topEdge + 22,
    { size: 14, align: 'right', color: relicTint(id) });
  g.fillStyle = ARCHIVE.edge;
  g.fillRect(leftEdge + PREVIEW_INSET, topEdge + 38, PREVIEW_WIDTH - PREVIEW_INSET * 2, 1);
  lines.forEach((line, i) => text(line, leftEdge + PREVIEW_INSET, topEdge + 57 + i * 24, { size: 17, color: C.ink }));
  g.restore();
  return { cx, y: topEdge, title: relic.name, color: relicTint(id), detail: `${scope} · ${relic.card}` };
}
