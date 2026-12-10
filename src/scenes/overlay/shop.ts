import { defOf } from '../../core/cards';
import { planStrike } from '../../core/combat/strike';
import { G } from '../../core/infra';
import { buyShopOffer, leaveShop, shopOfferBlocker } from '../../core/journey';
import { POWER_BY_ID } from '../../core/model';
import type { Panel, PowerId, ShopOffer } from '../../core/model';
import { drawArtIcon } from '../../gfx/art/icons';
import { playBattleSound } from '../../gfx/battle-audio';
import { g, VH, VW } from '../../gfx/canvas';
import { C, FONT_NUM, FONT_TITLE } from '../../gfx/theme';
import { action, cutRule, drawCard, drawHoverDetail, hoverLabel, text } from '../../gfx/ui';
import { hover, onClick } from '../../input';
import { drawPowerIcon } from '../../gfx/art/powers';
import { box, heading, menuFace, overflowAffordance, scrollArea } from './common';
import { RELIC_SCOPE } from './relics';

export function drawShop(p: Extract<Panel, { k: 'shop' }>) {
  const w = 1200, h = 644, pad = 36;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + pad;
  const right = x + w - pad;
  box(x, y, w, h, C.lineHi, null);
  heading('商店', left, y + 52);
  drawArtIcon('coin', right - 82, y + 52, 24, C.gold);
  text(String(G.gold), right, y + 52, { size: 24, family: FONT_NUM, color: C.gold, weight: 600, align: 'right' });
  cutRule(left, y + 88, w - pad * 2, C.lineHi, 0.6);

  const cardW = 744, relicW = 320, relicX = right - relicW;
  const ch = 292, gap = 18, cy = y + 136;
  const stock = p.offers.map((offer, i) => ({ offer, i }));
  const cards = stock.filter(entry => entry.offer.k === 'card');
  const relics = stock.filter(entry => entry.offer.k === 'relic');
  const cardCols = Math.max(1, Math.min(cards.length, 4));
  const cw = Math.min(214, (cardW - gap * (cardCols - 1)) / cardCols);
  const start = left + (cardW - cards.length * (cw + gap) + gap) / 2;
  text('知识卡', left, y + 112, { size: 17, color: C.ink2, family: FONT_TITLE, weight: 600 });
  text('宝物', relicX, y + 112, { size: 17, color: C.ink2, family: FONT_TITLE, weight: 600 });
  if (!cards.length) {
    text('没有可购买的知识卡。', left + cardW / 2, cy + ch / 2,
      { size: 17, color: C.dim, align: 'center' });
  }
  cards.forEach(({ offer, i }, j) => {
    const cx = start + j * (cw + gap);
    g.save();
    if (offer.sold) g.globalAlpha *= 0.42;
    drawCard(cx, cy, cw, ch, defOf(offer.id), planStrike(offer.id, { noBoost: true }), {
      highlighted: !offer.sold && hover(cx, cy, cw, ch),
    });
    g.restore();

    purchase(cx, cy + ch + 8, cw, offer, i);
  });
  let relicHover: { cx: number; cy: number; id: string } | undefined;
  if (!relics.length) text('没有新的宝物。', relicX + relicW / 2, cy + 28, {
    size: 17, color: C.dim, align: 'center',
  });
  const relicCols = 3, tileW = (relicW - 12 * (relicCols - 1)) / relicCols;
  const relicRowH = 134;
  const relicViewport = scrollArea(relicX, cy, relicW, 420,
    Math.ceil(relics.length / relicCols) * relicRowH, 'shop-relics');
  relics.forEach(({ offer, i }, j) => {
    const row = Math.floor(j / relicCols), col = j % relicCols;
    const rx = relicViewport.x + col * (tileW + 12), ry = relicViewport.y + row * relicRowH;
    const relic = POWER_BY_ID[offer.id];
    g.save();
    if (offer.sold) g.globalAlpha *= 0.42;
    drawPowerIcon(rx + (tileW - 54) / 2, ry, 54, offer.id as PowerId);
    text(relic.name, rx + tileW / 2, ry + 69, {
      size: 15, family: FONT_TITLE, weight: 600, align: 'center', maxW: tileW - 2,
      color: offer.sold ? C.dim : relic.color,
    });
    g.restore();
    if (!offer.sold && hover(rx + (tileW - 60) / 2, ry - 2, 60, 60)) {
      relicHover = { cx: rx + tileW / 2, cy: ry + 3, id: offer.id };
    }
    purchase(rx, ry + 86, tileW, offer, i);
  });
  relicViewport.restore();
  overflowAffordance(relicViewport, relicX, relicW);

  cutRule(left, y + 564, w - pad * 2, C.lineHi, 0.4);
  if (p.notice) {
    drawArtIcon('check', left + 9, y + 600, 18, C.green);
    text(p.notice, left + 28, y + 600, { size: 16, color: C.ink2, maxW: right - left - 224 });
  }
  action(right - 172, y + 580, 172, 40, '离开商店', leaveShop, 'ghost', { size: 18 });

  if (relicHover) {
    const relic = POWER_BY_ID[relicHover.id];
    const detail = RELIC_SCOPE[relic.scope] + '\n' + relic.card;
    const above = relicHover.cy > y + h / 2;
    drawHoverDetail({ cx: relicHover.cx, y: relicHover.cy + (above ? -12 : 36),
      title: relic.name, detail, color: relic.color, above });
  }

  function purchase(bx: number, by: number, bw: number, offer: ShopOffer, i: number) {
    const block = shopOfferBlocker(offer);
    const disabled = { sold: '已售出', copies: '已达副本上限', owned: '已拥有', gold: '金币不足' };
    const label = block ? disabled[block] : offer.k === 'relic' ? '购买宝物' : '购买';
    const lit = !block && hover(bx, by, bw, 40);
    menuFace(bx, by, bw, 40, lit);
    if (!offer.sold) {
      const ink = block ? C.dim : C.gold;
      drawArtIcon('coin', bx + 20, by + 20, 16, ink);
      text(String(offer.price), bx + 36, by + 20, { size: 19, color: ink, weight: 600, family: FONT_NUM });
    }
    if (block) {
      text(label, bx + bw - 16, by + 20, { size: 17, color: C.dim, align: 'right', weight: 600 });
    } else {
      drawArtIcon('cart', bx + bw - 23, by + 20, 24, lit ? C.gold : C.ink);
      if (lit) hoverLabel(label, bx + bw - 24, by - 42);
      onClick(bx, by, bw, 40, () => {
        if (G.panel === p && buyShopOffer(i)) playBattleSound('purchase');
      }, label);
    }
  }
}
