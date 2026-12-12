import { baseIdOf } from '../cards/registry';
import type { CardId, Eff } from '../model/types';

export type RangedMove = 'pulse' | 'lightning' | 'laser' | 'volley' | 'probe' | 'heat' | 'reflect' | 'data' | 'matrix';
export type HeroMove = RangedMove | 'drive' | 'lift' | 'hammer' | 'draw' | 'ram' | 'bash' | 'drill';

export interface HeroAttack {
  move: HeroMove;
  drones?: 2 | 3;
  ward?: boolean;
  scan?: boolean;
  sample?: boolean;
}

// 只用基础 ID 选择表现。段数、精炼和实际伤害均由结算事件决定。
export const cardAttacks: Partial<Record<CardId, HeroAttack>> = {
  'base:strike': { move: 'drive' }, c05: { move: 'drive' }, c19: { move: 'drive' }, c20: { move: 'drive' },
  c47: { move: 'lift' }, c37: { move: 'hammer' }, c86: { move: 'hammer' },
  c10: { move: 'ram' }, c26: { move: 'ram' }, c35: { move: 'drill' },
  c06: { move: 'bash', ward: true }, c36: { move: 'bash', ward: true },
  c84: { move: 'reflect', ward: true }, c32: { move: 'reflect', ward: true },
  c68: { move: 'volley', ward: true }, c69: { move: 'probe', ward: true },
  c62: { move: 'laser', ward: true }, c113: { move: 'laser', ward: true },
  'base:heavy': { move: 'pulse' }, c02: { move: 'pulse' }, c16: { move: 'pulse' },
  c25: { move: 'pulse' }, c28: { move: 'pulse', scan: true }, c41: { move: 'pulse' }, c57: { move: 'pulse' },
  c83: { move: 'lightning' }, c89: { move: 'lightning' },
  c08: { move: 'volley' }, c21: { move: 'volley' }, c48: { move: 'volley' }, c63: { move: 'volley', drones: 2 },
  c71: { move: 'volley' }, c76: { move: 'volley' }, c90: { move: 'volley' }, c94: { move: 'volley' },
  c98: { move: 'volley', drones: 3 }, c107: { move: 'volley' }, c114: { move: 'volley', drones: 3 },
  c07: { move: 'probe' }, c17: { move: 'probe', sample: true }, c70: { move: 'probe', sample: true },
  c13: { move: 'laser' }, c67: { move: 'laser' }, c75: { move: 'laser' }, c105: { move: 'laser' },
  c34: { move: 'heat' }, c42: { move: 'heat' }, c53: { move: 'heat' }, c80: { move: 'heat' },
  c88: { move: 'heat', ward: true }, c99: { move: 'heat' }, c103: { move: 'heat' }, c115: { move: 'heat' },
  c24: { move: 'draw' }, c60: { move: 'draw' }, c66: { move: 'draw', ward: true }, c77: { move: 'draw' },
  c18: { move: 'data' }, c46: { move: 'data' }, c50: { move: 'data' }, c109: { move: 'data' },
  c56: { move: 'matrix' }, c102: { move: 'matrix', drones: 2 }, c111: { move: 'matrix' },
};

export function attackForCard(card: CardId | null | undefined, kind: Eff): HeroAttack {
  const style = card && cardAttacks[baseIdOf(card)];
  return style || { move: kind === 'pierce' ? 'laser' : kind === 'drain' ? 'draw' : 'drive' };
}
