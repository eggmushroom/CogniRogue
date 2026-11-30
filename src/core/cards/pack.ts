import { CATALOG } from './catalog';
import type { CardId, Pack } from '../model/types';
import { growthXp } from '../infra/progress';

/**
 * 内置知识卡定义，常量，不接受外部输入。玩家导入的 md 只换题库。
 * 它只装可获取的知识卡；基础牌在 `basics.ts` 的开局池里，杂念在 `registry.ts`。
 * 三个池共用同一个 `CardDef`，不要因为"它们不在 PACK 里"就另建一套卡牌类型。
 */
export const PACK: Pack = { name: '内置卡牌库', cards: CATALOG };

export const GROWTH_TIERS = [
  { level: 1, xp: 50, ids: ['c101', 'c104', 'c105'] },
  { level: 2, xp: 160, ids: ['c106', 'c102', 'c107'] },
  { level: 3, xp: 380, ids: ['c108', 'c109', 'c103'] },
  { level: 4, xp: 750, ids: ['c110', 'c111', 'c112'] },
  { level: 5, xp: 1300, ids: ['c113', 'c114', 'c115'] },
] as const satisfies readonly { level: number; xp: number; ids: readonly [CardId, CardId, CardId] }[];

type GrowthTier = (typeof GROWTH_TIERS)[number];
const unlockXp = new Map<CardId, number>(GROWTH_TIERS.flatMap(({ ids, xp }) => ids.map(id => [id, xp] as const)));
export const isGrowthCard = (id: CardId) => unlockXp.has(id);

/** All random sources of new cards use this gate; known definitions remain loadable in saved decks. */
export function availableRewardCards(xp = growthXp()) {
  return PACK.cards.filter(card => xp >= (unlockXp.get(card.id) ?? 0));
}

export function growthLevel(xp = growthXp()) {
  const at = GROWTH_TIERS.findIndex(tier => xp < tier.xp);
  const level = at < 0 ? GROWTH_TIERS.length : at;
  const next: GrowthTier | undefined = at < 0 ? undefined : GROWTH_TIERS[at];
  const floor = GROWTH_TIERS[level - 1]?.xp ?? 0;
  return { xp, level, floor, next, fraction: next ? (xp - floor) / (next.xp - floor) : 1 };
}
