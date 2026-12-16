import { defOf } from '../../core/cards';
import { planStrike } from '../../core/combat/strike';
import { G } from '../../core/infra';
import { browseShop, buyShopOffer, leaveShop, shopOfferBlocker } from '../../core/journey';
import { POWER_BY_ID } from '../../core/model';
import type { Panel, PowerId, ShopOffer } from '../../core/model';
import { hudMark } from '../../gfx/art/run-hud';
import { controlFace } from '../../gfx/controls';
import { playBattleSound } from '../../gfx/battle-audio';
import { g, VH, viewport, VW, wrapText } from '../../gfx/canvas';
import { clamp01, easeOut } from '../../gfx/geom';
import { advanceHover, drawStopArrival, reduceMotion } from '../../gfx/motion';
import { C, font, FONT_NUM, FONT_TITLE, PRINT, withAlpha } from '../../gfx/theme';
import { action, BTN_H, cutRule, drawCard, text } from '../../gfx/ui';
import { hover, inputScope, onClick } from '../../input';
import { drawPowerIcon, relicTint } from '../../gfx/art/powers';
import { drawShopkeeper } from '../interlude-illustration';
import { hint, PANEL_W } from './common';
import { legend, workbench } from './workbench';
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
  const counterY = drawShopkeeper(t, dt, t - enteredAt, !shop.browsing && shelfProgress === 0 ? openShelf : undefined);
  drawStopArrival('shop', () => {
    if (shelfProgress === 0) {
      const tall = viewport.h > viewport.w;
      const top = Math.min(counterY + (tall ? 110 : 60), viewport.y + viewport.h - (tall ? 360 : 185));
      const w = tall ? 536 : 262;
      action((VW - w) / 2, top, w, tall ? 122 : 60, '查看商品', openShelf, 'primary',
        { mark: tall ? undefined : 'shop', size: tall ? 46 : 24 });
      const back = tall ? 380 : 188;
      action((VW - back) / 2, top + (tall ? 178 : 113), back, tall ? 102 : BTN_H, '离开商店', leaveShop, 'ghost',
        { mark: tall ? undefined : 'forward', size: tall ? 39 : 20, floating: true });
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
  const w = PANEL_W.stage, h = 574, pad = 36;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + pad;
  const right = x + w - pad;
  workbench(x, y, w, h, '商店', 'shop', { pad, exit: null });
  hudMark('coin', right - 24 - String(G.gold).length * 15, y + 44, .95);
  text(String(G.gold), right, y + 45, { size: 24, family: FONT_NUM, color: C.numRule, weight: 600, align: 'right' });

  const cardW = 744, relicW = 350, relicX = right - relicW;
  const gap = 18, cy = y + 158;
  const stock = p.offers.map((offer, i) => ({ offer, i }));
  const cards = stock.filter(entry => entry.offer.k === 'card');
  const relics = stock.filter(entry => entry.offer.k === 'relic');
  const cardCols = Math.max(1, Math.min(cards.length, 4));
  const cw = Math.min(214, (cardW - gap * (cardCols - 1)) / cardCols);
  const ch = Math.min(292, cw / 0.74);
  const start = left + (cardW - cards.length * (cw + gap) + gap) / 2;
  legend('知识卡', left, y + 109, cardW);
  legend('宝物', relicX, y + 109, relicW);
  const cardY = cy + (292 - ch) / 2;
  const split = relicX - (relicX - left - cardW) / 2;
  g.fillStyle = withAlpha(PRINT.brass, .3);
  g.fillRect(split, y + 106, 1, h - 210);
  let blocked: number | undefined;
  if (!cards.length) {
    text('没有可购买的知识卡。', left + cardW / 2, cy + ch / 2,
      { size: 17, color: C.dim, align: 'center' });
  }
  cards.forEach(({ offer, i }, j) => {
    const cx = start + j * (cw + gap);
    const { preview, lit } = product(offer, i, cx, cardY, cw, ch);
    const scale = 1 + preview * 0.1;
    g.save();
    if (offer.sold) g.globalAlpha *= 0.42;
    g.translate(cx + cw / 2, cardY + ch);
    g.scale(scale, scale);
    drawCard(-cw / 2, -ch, cw, ch, defOf(offer.id), planStrike(offer.id, { noBoost: true }), { highlighted: lit });
    g.restore();
  });
  let detail = relics.find(({ offer }) => !offer.sold)?.offer;
  if (!relics.length) text('没有新的宝物。', relicX + relicW / 2, cy + 28, {
    size: 17, color: C.dim, align: 'center',
  });
  const relicCols = Math.max(1, relics.length);
  const tileW = (relicW - 12 * (relicCols - 1)) / relicCols;
  relics.forEach(({ offer, i }, j) => {
    const rx = relicX + j * (tileW + 12);
    const { hoverItem, preview, lit } = product(offer, i, rx, cy, tileW, 113);
    const relic = POWER_BY_ID[offer.id];
    const size = 80 + preview * 12;
    g.save();
    if (offer.sold) g.globalAlpha *= .42;
    drawPowerIcon(rx + (tileW - size) / 2, cy + 76 - size, size, offer.id as PowerId);
    text(relic.name, rx + tileW / 2, cy + 96, {
      size: 17, family: FONT_TITLE, weight: 600, align: 'center', maxW: tileW - 2,
      color: offer.sold ? C.dim : lit ? C.numRule : relicTint(relic.id),
    });
    g.restore();
    if (hoverItem) detail = offer;
  });

  if (detail) {
    const relic = POWER_BY_ID[detail.id];
    const dy = y + 341;
    cutRule(relicX, dy, relicW, PRINT.brass);
    text(relic.name, relicX + 8, dy + 30, { size: 20, color: PRINT.parchment, weight: 700 });
    text(RELIC_SCOPE[relic.scope], right - 6, dy + 30, { size: 15, color: C.ink2, align: 'right' });
    g.font = font(17);
    wrapText(relic.card, relicW - 24).forEach((row, i) => {
      text(row, relicX + 8, dy + 64 + i * 26, { size: 17, color: C.ink });
    });
  }
  cutRule(left, y + h - 84, w - pad * 2, PRINT.brass);
  if (blocked) hint(`还差 ${blocked} 金币`, left, y + h - 44);
  else if (p.notice) hint(p.notice, left, y + h - 44, true, right - left - 224);
  action(right - 172, y + h - 66, 172, BTN_H, '返回商人', () => browseShop(false), 'ghost', { size: 18, mark: 'back' });

  // 商品和标价共享悬停状态，缩放时只让商品从底边向上展开。
  function product(offer: ShopOffer, i: number, x: number, top: number, width: number, height: number) {
    const card = offer.k === 'card';
    const priceTop = top + height + 8;
    const growW = card ? width * .1 : 0;
    const growH = card ? height * .1 : 12;
    const last = previews.get(offer) ?? 0;
    const hoverItem = hover(x - growW * last / 2, top - growH * last, width + growW * last,
      priceTop + BTN_H - top + growH * last);
    const preview = offer.sold ? 0 : advanceHover(last, hoverItem, dt);
    previews.set(offer, preview);
    const block = shopOfferBlocker(offer);
    const lit = hoverItem && !block;
    const cx = x + width / 2;
    const tagW = Math.min(width - 4, 140);
    const tag = controlFace(cx - tagW / 2, priceTop + 3, tagW, 38,
      block ? 'disabled' : 'primary', lit);
    const mid = tag + 19;
    if (block === 'gold' && hoverItem) blocked = offer.price - G.gold;
    if (block && block !== 'gold') {
      text(unavailable[block], cx, mid, { size: 16, color: C.dim, weight: 600, align: 'center', maxW: width });
    } else {
      const amount = String(offer.price);
      const ink = block === 'gold' ? C.numDmg : PRINT.ink;
      g.save();
      g.translate(cx, mid);
      const scale = block ? 1 : 1 + preview * 0.1;
      g.scale(scale, scale);
      g.font = font(20, 600, FONT_NUM);
      const left = -(g.measureText(amount).width + 26) / 2;
      hudMark('coin', left + 9, 0, .68);
      text(amount, left + 26, 0, { size: 20, weight: 600, color: ink, family: FONT_NUM });
      g.restore();
    }
    if (!block) {
      const buy = () => {
        if (G.panel === p && p.browsing && p.offers[i] === offer && buyShopOffer(i)) playBattleSound('purchase');
      };
      onClick(x, priceTop, width, BTN_H, buy, card ? '购买' : '购买宝物', i);
      onClick(x - growW * preview / 2, top - growH * preview, width + growW * preview,
        priceTop - top + growH * preview, buy, card ? '商店卡牌' : '商店宝物', i, 'pointer', undefined, offer);
    }
    return { hoverItem, preview, lit };
  }
}
