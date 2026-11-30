import type { CardId } from '../model/types';
import { defOf } from './registry';
import { cardKind } from './kinds';
import { BAL } from '../model/data';

/** 按牌组中的可出手牌数量预抽题，另留余量给答错或重复出牌。 */
export function battleQuestionCount(deck: CardId[]): number {
  const playable = deck.filter((id) => cardKind(defOf(id)) !== 'junk').length;
  const n = Math.round((playable * BAL.qPer) / BAL.qOf) + BAL.qPad;
  return Math.max(6, Math.min(20, n));
}
