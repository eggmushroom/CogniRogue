import { BAL } from '../model/data';
import type { CardId } from '../model/types';
import { BASICS } from './basics';
import { availableRewardCards } from './pack';

export const TEST_DECK_SIZE = BASICS.length;
const basics = [...new Map(BASICS.map(card => [card.id, card])).values()];

export function testCardPool() {
  return [...basics, ...availableRewardCards()];
}

export function testCopyLimit(id: CardId) {
  return BASICS.filter(card => card.id === id).length || BAL.maxCopies;
}

export function validTestDeck(deck: readonly CardId[]) {
  if (deck.length !== TEST_DECK_SIZE) return false;
  const unlocked = new Set(testCardPool().map(card => card.id));
  const copies = new Map<CardId, number>();
  return deck.every(id => {
    const n = (copies.get(id) ?? 0) + 1;
    copies.set(id, n);
    return unlocked.has(id) && n <= testCopyLimit(id);
  });
}
