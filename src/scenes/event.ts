import { G } from '../core/infra';
import { curFloor } from '../core/map';
import { chooseEventOption, eventOptionBlocker } from '../core/journey';
import { g, VH, VW, wrapText } from '../gfx/canvas';
import { journal } from '../gfx/art/journal';
import { drawArtIcon } from '../gfx/art/icons';
import { paperFace } from '../gfx/foreground';
import { holding, pressOffset } from '../gfx/controls';
import { CARD_PAPER as ink, font, FONT_NUM, PRINT } from '../gfx/theme';
import { cutRule, text } from '../gfx/ui';
import { hover, onClick } from '../input';
import { drawEventIllustration } from '../gfx/art/event-plates';

const rowW = 526;
const gap = 13;

export function drawEventScene() {
  const p = G.panel;
  if (p.k !== 'event') return;
  const cx = VW / 2, cy = VH / 2 + 30;
  const x = cx - 6;
  journal(cx, cy);
  drawEventIllustration(p.ev.id, cx - 327, cy - 51);
  text(p.ev.title, cx - 327, cy + 178, { size: 33, weight: 700, align: 'center', color: PRINT.parchment, maxW: 370 });

  text('馆中手记', x, cy - 213, { size: 21, weight: 700, color: ink.brass });
  text(`第 ${curFloor()} 层`, x + rowW - 96, cy - 212, { size: 18, align: 'right', color: ink.brass });
  cutRule(x, cy - 188, rowW, ink.brass, .6);
  g.font = font(21);
  const body = wrapText(p.ev.text, rowW);
  body.forEach((s, i) => text(s, x, cy - 156 + i * 32, { size: 21, color: ink.body }));

  g.font = font(18);
  const options = p.ev.opts.map(option => {
    const blocked = eventOptionBlocker(option);
    const sub = blocked ?? option.sub();
    // 只有明确列作独立代价的分句才拆出来，概率损失仍按原说明整句显示。
    const cost = option.payHp && p.ev.id !== 'wrong-page' ? option.payHp : undefined;
    const detail = !blocked && cost ? sub.replace(/[，；]失去 \d+ 点生命$/, '') : sub;
    const lines = detail ? wrapText(detail, rowW - 113) : [];
    return { title: option.t, blocked, lines, cost, h: 65 + lines.length * 23 };
  });
  const total = options.reduce((sum, opt) => sum + opt.h, 0) + gap * (options.length - 1);
  const start = cy - 158 + body.length * 32 + 16;
  let y = start + Math.max(0, (cy + 221 - start - total) / 2);
  options.forEach(({ title, blocked, lines, cost, h }, i) => {
    const lit = !blocked && hover(x, y, rowW, h);
    const top = y + pressOffset(lit);
    const mid = top + h / 2;
    const accent = blocked ? '#705a44' : lit ? '#ffdf9e' : '#274f4e';
    const face = blocked ? '#c9b38e' : holding(lit) ? '#1e3938' : lit ? '#294c4b' : '#f0deb5';
    paperFace(x, top, rowW, h, face, lit ? PRINT.brass : '#9b7a54', blocked || holding(lit) ? 0 : 3, true, '#98734d');
    if (!blocked) {
      g.save();
      g.fillStyle = lit ? '#d5b07a' : '#315656';
      g.beginPath();
      g.moveTo(x + 14, top);
      g.lineTo(x + 51, top);
      g.lineTo(x + 51, mid + 24);
      g.lineTo(x + 32, mid + 15);
      g.lineTo(x + 14, mid + 24);
      g.fill();
      g.restore();
    }
    text(String(i + 1).padStart(2, '0'), x + 32, mid - 5, {
      size: 20, weight: 700, family: FONT_NUM, color: blocked ? accent : lit ? ink.ink : PRINT.parchment, align: 'center',
    });
    text(title, x + 76, lines.length ? top + 28 : mid, {
      size: 22, weight: 700, color: blocked ? '#5c5040' : lit ? '#ffedcd' : ink.ink,
      maxW: rowW - (cost ? 221 : 118),
    });
    if (cost) {
      const red = lit ? '#ffb59a' : ink.danger;
      drawArtIcon('heart', x + rowW - 104, top + 27, 24, red);
      text('−' + cost, x + rowW - 85, top + 28, { size: 21, weight: 700, color: red, family: FONT_NUM });
    }
    lines.forEach((s, j) => text(s, x + 76, top + 59 + j * 23,
      { size: 18, color: blocked ? ink.danger : lit ? '#d7e8db' : ink.muted }));
    if (!blocked) {
      drawArtIcon('forward', x + rowW - 22, mid, 24, accent);
      onClick(x, y, rowW, h, () => chooseEventOption(i), 'eventopt');
    }
    y += h + gap;
  });
}
