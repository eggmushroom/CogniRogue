import type { CardId } from '../model/types';

/** 起手直接学会一组联动：合页叠盾，铸甲为刃把盾读成伤害。 */
export const STARTER_PAIR = ['c84', 'c93'] as const;

export function startDeck(): CardId[] {
  return [...STARTER_PAIR];
}
