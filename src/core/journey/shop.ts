import { isGrowthCard } from '../cards/pack';
import { obtainableCards, rulesStatic } from '../cards/powers';
import { deckCopies, defOf } from '../cards/registry';
import { G } from '../infra/state';
import { shuffle } from '../infra/util';
import { spendGold } from '../infra/write';
import { BAL, POWER_BY_ID } from '../model/data';
import type { Panel, ShopOffer } from '../model/types';
import { finishNode } from './nodes';
import { acquireRelic, availableRelics } from './relics';

export function openShop() {
  const { stock, relicStock, cardPrice, growthPrice, relicPrice } = BAL.economy;
  const cards = obtainableCards();
  const offers: ShopOffer[] = [
    ...shuffle(cards).slice(0, stock).map(({ id }) => ({
      k: 'card' as const, id, price: isGrowthCard(id) ? growthPrice : cardPrice,
    })),
    ...shuffle(availableRelics()).slice(0, relicStock)
      .map(({ id }) => ({ k: 'relic' as const, id, price: relicPrice })),
  ];
  G.panel = { k: 'shop', offers, browsing: false };
}

export function browseShop(browsing: boolean) {
  if (G.panel.k === 'shop') G.panel.browsing = browsing;
}

export function shopOfferBlocker(offer: ShopOffer, copies?: Record<string, number>): 'sold' | 'copies' | 'owned' | 'gold' | null {
  if (offer.sold) return 'sold';
  if (offer.k === 'relic') {
    if (G.powers.includes(offer.id) || !Object.hasOwn(POWER_BY_ID, offer.id)) return 'owned';
  } else if (((copies ?? deckCopies())[offer.id] ?? 0) >= rulesStatic().maxCopies) return 'copies';
  return G.gold < offer.price ? 'gold' : null;
}

/** 同一货架只统计一次牌组；点击时验证货架是否仍有效，并按实时余额和牌组重新判定。 */
export function shopStock(shop: Extract<Panel, { k: 'shop' }>) {
  const { gold } = G;
  const copies = deckCopies();
  function item(offer: ShopOffer, i: number) {
    const block = shopOfferBlocker(offer, copies);
    return {
      offer, i, block, shortfall: block === 'gold' ? offer.price - gold : 0,
      buy: () => G.panel === shop && shop.browsing && shop.offers[i] === offer && buyShopOffer(i),
    };
  }
  const cards: ReturnType<typeof item>[] = [], relics: ReturnType<typeof item>[] = [];
  shop.offers.forEach((offer, i) => (offer.k === 'card' ? cards : relics).push(item(offer, i)));
  return { gold, cards, relics };
}

export function buyShopOffer(i: number): boolean {
  const shop = G.panel;
  if (shop.k !== 'shop') return false;
  const offer = shop.offers[i];
  if (!offer || shopOfferBlocker(offer) || !spendGold(offer.price)) return false;
  offer.sold = true;
  if (offer.k === 'card') {
    G.deck.push(offer.id);
    shop.notice = `「${defOf(offer.id).name}」已加入牌组`;
  } else {
    const got = acquireRelic(offer.id);
    const name = POWER_BY_ID[offer.id].name;
    shop.notice = got?.cards?.length ? `已获得「${name}」` : got?.note || `已获得「${name}」`;
    if (got?.cards?.length) {
      G.panel = { k: 'cardget', ids: got.cards, title: `${name} · 获得知识卡`, returnShop: shop };
    }
  }
  return true;
}

export function leaveShop() {
  if (G.panel.k === 'shop') finishNode();
}
