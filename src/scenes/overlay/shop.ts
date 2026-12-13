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
import { advanceHover, drawStopArrival, reduceMotion } from '../../gfx/motion';
import { C, font, FONT_NUM, FONT_TITLE } from '../../gfx/theme';
import { action, BTN_H, cutRule, drawCard, drawHoverDetail, text } from '../../gfx/ui';
import { hover, inputScope, onClick } from '../../input';
import { drawPowerIcon } from '../../gfx/art/powers';
import { drawShopkeeper } from '../interlude-illustration';
import { box, heading, hint, PANEL_W } from './common';
import { RELIC_SCOPE } from './relics';

let activeShop: Extract<Panel, { k: 'shop' }> | undefined;
const previews = new WeakMap<ShopOffer, number>();
const unavailable = { sold: '已售出', copies: '已达副本上限', owned: '已拥有' };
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
    inputScope(0, y, shop.browsing && shelfProgress === 1, () => drawShop(shop, dt));
    g.restore();
  });
}

function drawShop(p: Extract<Panel, { k: 'shop' }>, dt: number) {
  const w = PANEL_W.stage, h = 644, pad = 36;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + pad;
  const right = x + w - pad;
  box(x, y, w, h, null, null);
  heading('商店', x, y + 52, undefined, undefined, { inset: pad, exit: null });
  drawArtIcon('coin', right - 82, y + 52, 24, C.gold);
  text(String(G.gold), right, y + 52, { size: 24, family: FONT_NUM, color: C.gold, weight: 600, align: 'right' });
  cutRule(left, y + 88, w - pad * 2, C.lineHi, 0.6);

  const cardW = 744, relicW = 366, relicX = right - relicW;
  const gap = 18, cy = y + 160;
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
    const { preview, lit } = product(offer, i, cx, cw, ch);
    const scale = 1 + preview * 0.1;
    g.save();
    if (offer.sold) g.globalAlpha *= 0.42;
    g.translate(cx + cw / 2, cy + ch);
    g.scale(scale, scale);
    drawCard(-cw / 2, -ch, cw, ch, defOf(offer.id), planStrike(offer.id, { noBoost: true }), { highlighted: lit });
    g.restore();
  });
  let relicHover: PowerId | undefined;
  if (!relics.length) text('没有新的宝物。', relicX + relicW / 2, cy + 28, {
    size: 17, color: C.dim, align: 'center',
  });
  const relicCols = Math.max(1, relics.length);
  const tileW = (relicW - 12 * (relicCols - 1)) / relicCols;
  relics.forEach(({ offer, i }, j) => {
    const rx = relicX + j * (tileW + 12);
    const { hoverItem, preview, lit } = product(offer, i, rx, tileW, 80);
    const relic = POWER_BY_ID[offer.id];
    const size = 54 + preview * 12;
    g.save();
    if (offer.sold) g.globalAlpha *= 0.42;
    drawPowerIcon(rx + (tileW - size) / 2, cy + 54 - size, size, offer.id as PowerId);
    text(relic.name, rx + tileW / 2, cy + 69, {
      size: 15, family: FONT_TITLE, weight: 600, align: 'center', maxW: tileW - 2,
      color: offer.sold ? C.dim : lit ? C.gold : relic.color,
    });
    g.restore();
    if (hoverItem && !offer.sold) relicHover = offer.id as PowerId;
  });
  cutRule(left, y + 564, w - pad * 2, C.lineHi, 0.4);
  if (p.notice) hint(p.notice, left, y + 600, true, right - left - 224);
  action(right - 172, y + 578, 172, BTN_H, '返回商人', () => browseShop(false), 'ghost', { size: 18 });

  if (relicHover) {
    const relic = POWER_BY_ID[relicHover];
    drawHoverDetail({ cx: relicX + relicW / 2, y: cy + 86 + BTN_H + 8,
      title: relic.name, detail: RELIC_SCOPE[relic.scope] + '\n' + relic.card, color: relic.color });
  }

  // 商品和标价共享悬停状态，缩放时只让商品从底边向上展开。
  function product(offer: ShopOffer, i: number, x: number, width: number, height: number) {
    const card = offer.k === 'card';
    const bottom = cy + height;
    const priceTop = bottom + (card ? 8 : 6);
    const growW = card ? width * 0.1 : 0;
    const growH = card ? height * 0.1 : 12;
    const last = previews.get(offer) ?? 0;
    const hoverItem = hover(x - growW * last / 2, cy - growH * last, width + growW * last,
      priceTop + BTN_H - cy + growH * last);
    const preview = offer.sold ? 0 : advanceHover(last, hoverItem, dt);
    previews.set(offer, preview);
    const block = shopOfferBlocker(offer);
    const lit = hoverItem && !block;
    const cx = x + width / 2, mid = priceTop + BTN_H / 2;
    if (block && block !== 'gold') {
      text(unavailable[block], cx, mid, { size: 16, color: C.dim, weight: 600, align: 'center', maxW: width });
    } else {
      const amount = String(offer.price);
      const ink = block === 'gold' ? C.red : C.gold;
      g.save();
      g.translate(cx, mid);
      const scale = block ? 1 : 1 + preview * 0.1;
      g.scale(scale, scale);
      g.font = font(20, 600, FONT_NUM);
      const left = -(g.measureText(amount).width + 26) / 2;
      drawArtIcon('coin', left + 10, 0, 20, ink);
      text(amount, left + 26, 0, { size: 20, weight: 600, color: ink, family: FONT_NUM });
      g.restore();
    }
    if (!block) {
      const buy = () => {
        if (G.panel === p && p.browsing && p.offers[i] === offer && buyShopOffer(i)) playBattleSound('purchase');
      };
      onClick(x, priceTop, width, BTN_H, buy, card ? '购买' : '购买宝物', i);
      onClick(x - growW * preview / 2, cy - growH * preview, width + growW * preview,
        priceTop - cy + growH * preview, buy, card ? '商店卡牌' : '商店宝物', i, 'pointer', undefined, offer);
    }
    return { hoverItem, preview, lit };
  }
}
