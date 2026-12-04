import { G } from '../infra/state';
import { baseIdOf } from '../cards/registry';
import { boostFromPreparation, dynamicAmount } from '../cards/synergy';
import { baseAmount } from '../model/effects';
import type { Rules } from '../cards/powers';
import type { CardAmount, CardDef, CardId, CardResource, StrikeBoost } from '../model/types';

export interface LinkState {
  block: number;
  drawnThisTurn: number;
  strikesThisTurn: number;
  selfPaidThisTurn: number;
  drawnThisBattle: number;
  selfPaidThisBattle: number;
  edge: number;
  cardPlays: Readonly<Record<string, number>>;
  nextBoost: StrikeBoost | null;
}

export const EMPTY_LINK: LinkState = {
  block: 0, drawnThisTurn: 0, strikesThisTurn: 0, selfPaidThisTurn: 0, edge: 0,
  drawnThisBattle: 0, selfPaidThisBattle: 0, cardPlays: {}, nextBoost: null,
};
export const BOOST_CAP = { mul: 16, hits: 5 } as const;

function resourceValue(source: CardResource, id: CardId, state: LinkState) {
  switch (source) {
    case 'block': return state.block;
    case 'drawn': return state.drawnThisTurn;
    case 'strikes': return state.strikesThisTurn;
    case 'selfPaid': return state.selfPaidThisTurn;
    case 'battleDrawn': return state.drawnThisBattle;
    case 'battleSelfPaid': return state.selfPaidThisBattle;
    case 'played': return state.cardPlays[baseIdOf(id)] ?? 0;
  }
}

export function liveAmounts(card: CardDef, state: LinkState) {
  function value(amount: CardAmount | undefined) {
    const base = baseAmount(amount);
    const a = dynamicAmount(amount);
    if (!a) return base;
    const resource = resourceValue(a.from, card.id, state);
    return base + Math.floor(resource / (a.every ?? 1)) * (a.per ?? 1);
  }
  return {
    damage: value(card.effects.attack?.damage),
    block: value(card.effects.block),
  };
}

export function boostGranted(card: CardDef, ownBlock: number, rules: Rules, repeat: number): StrikeBoost | null {
  const base = boostFromPreparation(card.effects.prepare);
  // 毛笔重复牌自己的蓄势；种纸和缎带仍按打出一张牌触发一次。
  return normalBoost(
    (base?.mul ?? 1) ** repeat,
    (base?.add ?? 0) * repeat + (ownBlock > 0 ? rules.guardAdd : 0),
    base?.hits ? base.hits * repeat + rules.extraHits : 0,
    (base?.guardMul ?? 1) ** repeat,
  );
}

function normalBoost(mul: number, add: number, hits: number, guardMul: number): StrikeBoost | null {
  return mul !== 1 || add || hits || guardMul !== 1
    ? { mul: Math.min(BOOST_CAP.mul, mul), add, hits: Math.min(BOOST_CAP.hits, hits), guardMul: Math.min(BOOST_CAP.mul, guardMul) }
    : null;
}

/** 先兑现已有加成再存本张产出；攻击与格挡互不消费。 */
export function nextBoostOf(old: StrikeBoost | null, attack: boolean, block: boolean, grant: StrikeBoost | null) {
  return normalBoost(
    (attack ? 1 : old?.mul ?? 1) * (grant?.mul ?? 1),
    (attack ? 0 : old?.add ?? 0) + (grant?.add ?? 0),
    (attack ? 0 : old?.hits ?? 0) + (grant?.hits ?? 0),
    (block ? 1 : old?.guardMul ?? 1) * (grant?.guardMul ?? 1),
  );
}

export function commitLink(id: CardId, next: StrikeBoost | null, count: number, edge: number) {
  const key = baseIdOf(id);
  G.cardPlays[key] = (G.cardPlays[key] ?? 0) + 1;
  G.nextBoost = next;
  G.strikesThisTurn += count;
  G.edge += edge;
}
