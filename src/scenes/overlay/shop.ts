import { defOf } from '../../core/cards';
import { planStrike } from '../../core/combat/strike';
import { G } from '../../core/infra';
import { browseShop, buyShopOffer, leaveShop, shopOfferBlocker } from '../../core/journey';
import { POWER_BY_ID } from '../../core/model';
import type { Panel, PowerId, ShopOffer } from '../../core/model';
import { drawArtIcon } from '../../gfx/art/icons';
import { playBattleSound } from '../../gfx/battle-audio';
import { g, VH, VW } from '../../gfx/canvas';
import { clamp01, easeOut } from '../../gfx/geom';
import { drawStopArrival, reduceMotion } from '../../gfx/motion';
import { C, FONT_NUM, FONT_TITLE } from '../../gfx/theme';
import { action, BTN_H, cutRule, drawCard, drawHoverDetail, hoverLabel, text } from '../../gfx/ui';
import { hover, inputScope, onClick } from '../../input';
import { drawPowerIcon } from '../../gfx/art/powers';
import { drawShopkeeper } from '../interlude-illustration';
import { box, heading, hint, menuFace, PANEL_W } from './common';
import { RELIC_SCOPE } from './relics';

let activeShop: Extract<Panel, { k: 'shop' }> | undefined;
let shelfProgress = 0;
let enteredAt = 0;

const openShelf = () => browseShop(true);

export function drawShopScene(shop: Extract<Panel, { k: 'shop' }>, t: number, dt: number) {
  if (shop !== activeShop) {
    activeShop = shop;
    shelfProgress = Number(shop.browsing);
    enteredAt = t;
  }
  shelfProgress = reduceMotion() ? Number(shop.browsing)
    : clamp01(shelfProgress + dt / (shop.browsing ? .36 : .27) * (shop.browsing ? 1 : -1));
  drawShopkeeper(t, dt, t - enteredAt, !shop.browsing && shelfProgress === 0 ? openShelf : undefined);
  drawStopArrival('shop', () => {
    if (shelfProgress === 0) {
      action(VW - 280, 697, 208, BTN_H, '离开商店', leaveShop, 'ghost');
      return;
    }

    const y = -240 * (1 - easeOut(shelfProgress));
    g.save();
    g.globalAlpha *= clamp01(shelfProgress * 2.5);
    g.translate(0, y);
    inputScope(0, y, shop.browsing && shelfProgress === 1, () => drawShop(shop));
    g.restore();
  });
}

function drawShop(p: Extract<Panel, { k: 'shop' }>) {
  const w = PANEL_W.stage, h = 644, pad = 36;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + pad;
  const right = x + w - pad;
  box(x, y, w, h, null, null);
  heading('商店', x, y + 52, undefined, undefined, { inset: pad, exit: null });
  drawArtIcon('coin', right - 82, y + 52, 24, C.gold);
  text(String(G.gold), right, y + 52, { size: 24, family: FONT_NUM, color: C.gold, weight: 600, align: 'right' });
  cutRule(left, y + 88, w - pad * 2, C.lineHi, 0.6);

  // 宝物一列要放下「金币 + 三位数价格 + 购物车」：三件宝物时每格 114px，价格按钮才不会压到图标。
  const cardW = 744, relicW = 366, relicX = right - relicW;
  const gap = 18, cy = y + 136;
  const stock = p.offers.map((offer, i) => ({ offer, i }));
  const cards = stock.filter(entry => entry.offer.k === 'card');
  const relics = stock.filter(entry => entry.offer.k === 'relic');
  const cardCols = Math.max(1, Math.min(cards.length, 4));
  const cw = Math.min(214, (cardW - gap * (cardCols - 1)) / cardCols);
  const ch = Math.min(292, cw / 0.74);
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
  const relicCols = Math.max(1, relics.length);
  const tileW = (relicW - 12 * (relicCols - 1)) / relicCols;
  relics.forEach(({ offer, i }, j) => {
    const rx = relicX + j * (tileW + 12), ry = cy;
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
  cutRule(left, y + 564, w - pad * 2, C.lineHi, 0.4);
  if (p.notice) hint(p.notice, left, y + 600, true, right - left - 224);
  action(right - 172, y + 578, 172, BTN_H, '返回商人', () => browseShop(false), 'ghost', { size: 18 });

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
    const mid = by + BTN_H / 2;
    const lit = !block && hover(bx, by, bw, BTN_H);
    menuFace(bx, by, bw, BTN_H, lit);
    if (!offer.sold && (offer.k === 'card' || !block || block === 'gold')) {
      const ink = G.gold >= offer.price ? C.gold : C.red;
      drawArtIcon('coin', bx + 20, mid, 16, ink);
      text(String(offer.price), bx + 36, mid, { size: 19, color: ink, weight: 600, family: FONT_NUM });
    }
    if (block && block !== 'gold') {
      text(label, offer.k === 'relic' ? bx + bw / 2 : bx + bw - 8, mid, {
        size: offer.k === 'relic' ? 13 : 12,
        color: C.dim,
        align: offer.k === 'relic' ? 'center' : 'right',
        weight: 600,
        maxW: offer.k === 'relic' ? bw - 8 : bw - 82,
      });
    } else if (!block) {
      drawArtIcon('cart', bx + bw - 23, mid, 24, lit ? C.gold : C.ink);
      if (lit) hoverLabel(label, bx + bw - 24, by - 42);
      onClick(bx, by, bw, BTN_H, () => {
        if (G.panel === p && buyShopOffer(i)) playBattleSound('purchase');
      }, label);
    }
  }
}
