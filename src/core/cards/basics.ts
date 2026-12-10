import type { CardDef, CardId } from '../model/types';

/**
 * 初始基础牌提供固定的基础攻防，不绑定任何联动。
 * 和知识卡一样要答题，可精炼、遗忘，但不进随机奖励池。
 */
const STRIKE: CardDef = {
  id: 'base:strike', name: '活塞冲拳',
  effects: { attack: { damage: 4, count: 1 } }, eff: 'strike', kind: 'basic', type: 'attack',
  // 纯攻击牌：精炼只加伤害。基础牌是"保底"，精炼方向也该是直的。
  up: { damage: 5 },
};

const GUARD: CardDef = {
  id: 'base:guard', name: '展开护板',
  effects: { block: 6 }, eff: 'guard', kind: 'basic', type: 'defense',
  // 纯防御牌：只加格挡，不凭空长出攻击。
  up: { block: 6 },
};

const TWIN: CardDef = {
  // 保留旧重击的 ID，让已有牌组和精炼记录直接读到新牌。
  id: 'base:heavy', name: '双联脉冲',
  effects: { attack: { damage: 4, count: 2 } }, eff: 'chain', kind: 'basic', type: 'attack',
  up: { damage: 1 },
};

export const BASICS: CardDef[] = [
  STRIKE, STRIKE, STRIKE, STRIKE,
  GUARD, GUARD, GUARD, GUARD,
  TWIN, TWIN,
];

/** 基础牌的 id 集合：基础牌只在开局发放，不属于知识卡奖励池。 */
const BASIC_IDS = new Set(BASICS.map((c) => c.id));

export const isBasicId = (id: string): boolean => BASIC_IDS.has(id);

/** 初始牌组是一串 id，精炼过的那张换成带 `+` 的 id。 */
export const basicDeck = (): CardId[] => BASICS.map((c) => c.id);
