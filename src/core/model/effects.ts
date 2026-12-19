import type { CardAmount, CardDef, Eff } from './types';
import { modified } from './modifiers';
import type { StrikeModifier } from './modifiers';

interface EffDef { key: Eff; name: string; color: string }

/** 视觉风格，不参与任何数值或卡牌类别的判定。 */
export const EFFS: Record<Eff, EffDef> = {
  strike: { key: 'strike', name: '猛击', color: '#cb865d' },
  pierce: { key: 'pierce', name: '洞察', color: '#62c3be' },
  guard: { key: 'guard', name: '巩固', color: '#80a2d7' },
  drain: { key: 'drain', name: '内化', color: '#c27da6' },
  chain: { key: 'chain', name: '串联', color: '#cba361' },
  focus: { key: 'focus', name: '专注', color: '#9378e3' },
};

export const baseAmount = (amount?: CardAmount): number =>
  typeof amount === 'number' ? amount : amount?.base ?? 0;

/** 一张牌本次兑现的数值；卡面与实战共读，不从图标推出效果。 */
export interface EffOut {
  key: Eff;
  hits: number[];
  blk: number;
  heal: number;
  healPer: number;
  draw: number;
  selfHp: number;
  pierce: boolean;
}

/** 重复先扩展原生段数和格挡；整牌加成只算一次，自伤不随重复翻倍。 */
export function resolveEff(
  { eff, effects }: Pick<CardDef, 'eff' | 'effects'>, live: { damage: number; block: number }, repeat: number,
  ...changes: StrikeModifier[]
): EffOut {
  const value = (key: keyof StrikeModifier, base: number) => modified(base, ...changes.map(c => c[key]));
  const attack = effects.attack;
  // 零资源的动态牌不能凭加成凭空打出一段，非格挡牌也不能凭空生盾。
  const count = attack && live.damage > 0 ? attack.count * repeat : 0;
  const hits = count > 0 ? value('hits', count) : 0;
  const damage = hits ? value('damage', live.damage) : 0;
  const block = live.block * repeat;
  return {
    key: eff,
    hits: Array.from({ length: hits }, () => damage),
    blk: block > 0 ? value('block', block) : 0,
    heal: (effects.heal ?? 0) * repeat,
    healPer: attack?.drain ?? 0,
    draw: (effects.draw ?? 0) * repeat,
    selfHp: value('selfHp', effects.selfHp ?? 0),
    pierce: !!attack?.pierce,
  };
}

/** 卡面和帮助页共用的逐段伤害、回复及抽牌上限。 */
interface EffFace {
  /** 每段伤害 */
  per: number;
  /** 段数 */
  hits: number;
  blk: number;
  pierce: boolean;
  /** 整张牌最多回多少血；0 表示不是回血牌 */
  healMax: number;
  /** 抽牌上限 */
  drawMax: number;
  /** 打出后失去的生命 */
  selfHp: number;
}

export function effFace(out: EffOut): EffFace {
  const per = out.hits[0] ?? 0;
  return {
    per,
    hits: out.hits.length,
    blk: out.blk,
    pierce: out.pierce,
    healMax: out.heal + Math.min(out.healPer, per) * out.hits.length,
    drawMax: out.draw,
    selfHp: out.selfHp,
  };
}
