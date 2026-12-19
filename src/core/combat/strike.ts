import type { CardDef } from '../model/types';
import { resolveEff } from '../model/effects';
import type { Rules } from '../cards/powers';
import { boostGranted, liveAmounts, nextBoostOf } from './link';
import type { LinkState } from './link';

/** 卡面、模拟和结算共用。各来源只提供修正，不直接改写其他来源的结果。 */
export function planCardStrike(
  card: CardDef, state: LinkState, rules: Readonly<Rules>, repeat = 1,
) {
  const live = liveAmounts(card, state);
  const boost = state.nextBoost;
  const out = resolveEff(card, live, repeat,
    rules.strike,
    { damage: { add: state.edge } },
    {
      damage: { add: boost?.add, mul: boost?.mul },
      hits: { add: boost?.hits },
      block: { mul: boost?.guardMul },
    },
  );
  const grant = boostGranted(card, out.blk, rules, repeat);
  const next = nextBoostOf(boost, out.hits.length > 0, out.blk > 0, grant);
  return { out, next, grant, edge: (card.effects.edge ?? 0) * repeat };
}
