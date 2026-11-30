import type { CardAmount, CardEffects, Eff } from './types';

interface EffDef { key: Eff; name: string; color: string }

/** 视觉风格，不参与任何数值或卡牌类别的判定。 */
export const EFFS: Record<Eff, EffDef> = {
  strike: { key: 'strike', name: '猛击', color: '#e08048' },
  pierce: { key: 'pierce', name: '洞察', color: '#4fd6cf' },
  guard: { key: 'guard', name: '巩固', color: '#6f9ee8' },
  drain: { key: 'drain', name: '内化', color: '#d06fa8' },
  chain: { key: 'chain', name: '串联', color: '#e0a84c' },
  focus: { key: 'focus', name: '专注', color: '#a78bfa' },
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

export function resolveEff(
  key: Eff, effects: CardEffects, damage: number, block: number, repeat: number,
): EffOut {
  const attack = effects.attack;
  return {
    key,
    hits: attack && damage > 0
      ? Array.from({ length: attack.count * repeat }, () => damage) : [],
    blk: block * repeat,
    heal: (effects.heal ?? 0) * repeat,
    healPer: attack?.drain ?? 0,
    draw: (effects.draw ?? 0) * repeat,
    selfHp: effects.selfHp ?? 0,
    pierce: !!attack?.pierce,
  };
}
/**
 * 一张牌卡面上要写的数字。卡面（ui.ts）和答题面板（effSummaryOf）都读它，
 * 免得"最多回复 / 最多抽"这类公式各算一份，改一处漏一处。
 */
export interface EffFace {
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

/**
 * 从 `planStrike` 给出的结果生成同一段文案。
 * 文案只认 EffOut，不接收 atk/blk：卡面写的数就是打出来的数。
 */
export function effSummaryOf(o: EffOut, key: Eff): string {
  const f = effFace(o);
  const parts = [
    f.per > 0 ? (f.hits > 1 ? `${f.per}×${f.hits} 伤害` : `${f.per} 伤害`) : '',
    f.pierce && f.per > 0 ? '无视格挡' : '',
    f.blk > 0 ? `${f.blk} 格挡` : '',
    f.healMax > 0 ? `最多回血 ${f.healMax}` : '',
    f.drawMax > 0 ? `最多抽 ${f.drawMax} 张` : '',
    f.selfHp > 0 ? `失去 ${f.selfHp} 生命` : '',
  ].filter(Boolean);
  return parts.length ? `${EFFS[key].name}：${parts.join(' · ')}` : '';
}
