import { POWER_BY_ID } from '../../core/model';
import type { PowerDef, PowerId } from '../../core/model';
import { drawPowerIcon } from '../../gfx/art/powers';
import { g, VH, VW, wrapText } from '../../gfx/canvas';
import { ARCHIVE, C, font, FONT_TITLE, withAlpha } from '../../gfx/theme';
import { paperFace } from '../../gfx/foreground';
import { cutRule, text } from '../../gfx/ui';
import { box, heading, overflowAffordance, scrollArea } from './common';

export const RELIC_SCOPE: Record<PowerDef['scope'], string> = {
  always: '持有时生效',
  fight: '每场一次',
  stage: '每幕一次',
  run: '每局一次',
  instant: '获得时结算',
};

export function drawRelicItem(
  p: PowerDef, x: number, y: number, w: number, h: number,
  opts: { muted?: boolean; details?: boolean } = {},
) {
  g.save();
  if (opts.muted) g.globalAlpha *= 0.46;
  paperFace(x, y, w, h, ARCHIVE.inset, withAlpha(p.color, 0.38), 2);
  drawPowerIcon(x + 14, y + 12, 43, p.id);
  text(p.name, x + 67, y + 34, { size: 20, weight: 700, family: FONT_TITLE, color: p.color });
  text(RELIC_SCOPE[p.scope], x + w - 16, y + 34, { size: 13, color: C.dim, align: 'right' });
  g.font = font(16);
  const lines = wrapText(p.card, w - 32);
  lines.forEach((ln, i) => text(ln, x + 16, y + 70 + i * 20, { size: 16, color: C.ink2 }));
  if (opts.details && p.desc) {
    g.font = font(13);
    wrapText(p.desc, w - 32).forEach((ln, i) => text(ln, x + 16, y + 73 + lines.length * 20 + i * 16,
      { size: 13, color: C.dim }));
  }
  g.restore();
}

export function drawRelicList(ids: readonly PowerId[]) {
  const w = 1152, h = 722, pad = 40, gap = 14, cols = 3;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  box(x, y, w, h, C.gold);
  heading('本局宝物', x + pad, y + 57, `已收集 ${ids.length} 件，不占牌组位置。`);
  cutRule(x + pad, y + 111, w - pad * 2, C.gold);
  if (!ids.length) {
    text('还没有宝物。击败精英、过幕首领，或在商店购买。', VW / 2, y + 220,
      { size: 17, color: C.dim, align: 'center' });
    return;
  }
  const hItem = 174, wList = w - pad * 2;
  const wItem = (wList - gap * (cols - 1)) / cols;
  const contentH = Math.ceil(ids.length / cols) * (hItem + gap) - gap;
  const view = scrollArea(x + pad, y + 132, wList, h - 166, contentH, 'owned-relics');
  ids.forEach((id, i) => {
    const iy = view.y + Math.floor(i / cols) * (hItem + gap);
    if (iy + hItem < view.y0 || iy > view.y0 + view.h) return;
    drawRelicItem(POWER_BY_ID[id], view.x + i % cols * (wItem + gap), iy, wItem, hItem, { details: true });
  });
  view.restore();
  overflowAffordance(view, x + pad, wList);
}
