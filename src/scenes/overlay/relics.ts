import { POWER_BY_ID } from '../../core/model';
import type { PowerDef, PowerId } from '../../core/model';
import { drawPowerIcon } from '../../gfx/art/powers';
import { g, VH, VW, wrapText } from '../../gfx/canvas';
import { C, font, FONT_TITLE } from '../../gfx/theme';
import { cutRule, text } from '../../gfx/ui';
import { box, heading, overflowAffordance, PANEL_W, scrollArea } from './common';

export const RELIC_SCOPE: Record<PowerDef['scope'], string> = {
  always: '持有时生效',
  fight: '每场一次',
  stage: '每幕一次',
  run: '每局一次',
  instant: '获得时结算',
};

export function drawRelicItem(
  p: PowerDef, x: number, y: number, w: number,
  opts: { muted?: boolean } = {},
) {
  g.save();
  if (opts.muted) g.globalAlpha *= 0.46;
  drawPowerIcon(x + 12, y + 8, 68, p.id);
  text(p.name, x + 92, y + 30, { size: 21, weight: 700, family: FONT_TITLE, color: C.ink });
  text(RELIC_SCOPE[p.scope], x + 92, y + 53, { size: 13, color: C.dim });
  g.font = font(16);
  const lines = wrapText(p.card, w - 32);
  const effectY = y + 84;
  lines.forEach((ln, i) => text(ln, x + 16, effectY + i * 20, { size: 16, color: C.ink2 }));
  g.restore();
}

export function drawRelicList(ids: readonly PowerId[]) {
  const w = PANEL_W.stage, pad = 40, gap = 14, cols = 3;
  const hItem = 156, wList = w - pad * 2;
  const wItem = (wList - gap * (cols - 1)) / cols;
  const contentH = ids.length ? Math.ceil(ids.length / cols) * (hItem + gap) - gap : 0;
  // 面板跟着内容收高：两三件宝物不该撑出一整屏空白；装不下时仍然是满高 + 滚动。
  const h = ids.length ? Math.min(722, 132 + contentH + 34) : 300;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  box(x, y, w, h);
  heading('本局宝物', x, y + 57, undefined, undefined, { inset: pad });
  cutRule(x + pad, y + 111, w - pad * 2, C.lineHi, 0.6);
  if (!ids.length) {
    text('还没有宝物。击败精英、过幕首领，或在商店购买。', VW / 2, y + 132 + (h - 166) / 2,
      { size: 17, color: C.dim, align: 'center' });
    return;
  }
  const view = scrollArea(x + pad, y + 132, wList, h - 166, contentH, 'owned-relics');
  ids.forEach((id, i) => {
    const iy = view.y + Math.floor(i / cols) * (hItem + gap);
    if (iy + hItem < view.y0 || iy > view.y0 + view.h) return;
    drawRelicItem(POWER_BY_ID[id], view.x + i % cols * (wItem + gap), iy, wItem);
  });
  view.restore();
  overflowAffordance(view, x + pad, wList);
}
