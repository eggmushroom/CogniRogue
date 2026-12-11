import { availableRewardCards, isGrowthCard } from '../cards/pack';
import { rulesStatic } from '../cards/powers';
import { deckCopies, defOf } from '../cards/registry';
import { G } from '../infra/state';
import { shuffle } from '../infra/util';
import { spendGold } from '../infra/write';
import { BAL, POWER_BY_ID } from '../model/data';
import type { ShopOffer } from '../model/types';
import { finishNode } from './nodes';
import { acquireRelic, availableRelics } from './relics';

export function openShop() {
  const { stock, relicStock, cardPrice, growthPrice, relicPrice } = BAL.economy;
  const copies = deckCopies();
  const cap = rulesStatic().maxCopies;
  const cards = availableRewardCards().filter(({ id }) => (copies[id] ?? 0) < cap);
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

export function shopOfferBlocker(offer: ShopOffer): 'sold' | 'copies' | 'owned' | 'gold' | null {
  if (offer.sold) return 'sold';
  if (offer.k === 'relic') {
    if (G.powers.includes(offer.id) || !Object.hasOwn(POWER_BY_ID, offer.id)) return 'owned';
  } else if ((deckCopies()[offer.id] ?? 0) >= rulesStatic().maxCopies) return 'copies';
  return G.gold < offer.price ? 'gold' : null;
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
