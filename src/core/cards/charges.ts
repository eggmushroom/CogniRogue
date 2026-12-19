import { POWER_BY_ID } from '../model/data';
import type { PowerId } from '../model/types';
import { G } from '../infra/state';

type Used = Readonly<Partial<Record<PowerId, boolean>>>;
export interface FightPowers {
  readonly powers: readonly PowerId[];
  readonly onceUsed: Used;
}

type PowerState = FightPowers & { readonly onceStage?: Used; readonly onceRun?: Used };
const ledgers = { fight: 'onceUsed', stage: 'onceStage', run: 'onceRun' } as const;

/** 账本只由宝物声明的作用域决定；常驻和拾取效果不持有限次额度。 */
function availableLedger(state: PowerState, id: PowerId) {
  const scope = POWER_BY_ID[id]?.scope;
  if (!scope || scope === 'always' || scope === 'instant') return;
  const key = ledgers[scope];
  if (state[key] && !state[key][id] && state.powers.includes(id)) return key;
}

export function canUsePower(state: PowerState, id: PowerId): boolean {
  return availableLedger(state, id) !== undefined;
}

/** 战斗预演只允许预订本场额度，不能提前消耗，也不能借用幕或整局额度。 */
export function canReserve(state: FightPowers, id: PowerId): boolean {
  return availableLedger(state, id) === 'onceUsed';
}

export function usePower(id: PowerId): boolean {
  const key = availableLedger(G, id);
  if (!key) return false;
  G[key][id] = true;
  return true;
}
