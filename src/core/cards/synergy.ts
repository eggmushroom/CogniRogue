import type { CardAmount, CardDef, CardPreparation, CardResource, StrikeBoost } from '../model/types';

const steps: Record<CardResource, (n: number) => string> = {
  block: (n) => `当前每有 ${n} 点格挡`,
  drawn: (n) => `本回合每抽到 ${n} 张牌`,
  strikes: (n) => `本回合已打击的次数每满 ${n} 次`,
  selfPaid: (n) => `本回合每因卡牌失去 ${n} 点生命`,
  battleDrawn: (n) => `本场战斗每抽到 ${n} 张牌`,
  battleSelfPaid: (n) => `本场战斗每因卡牌失去 ${n} 点生命`,
  played: (n) => `本场每已打出本牌 ${n} 次`,
};

export const dynamicAmount = (a?: CardAmount) => typeof a === 'object' ? a : undefined;

export function boostFromPreparation(p?: CardPreparation): StrikeBoost | null {
  const b = { mul: p?.damageMultiplier ?? 1, add: p?.addDamage ?? 0, hits: p?.extraHits ?? 0, guardMul: p?.blockMultiplier ?? 1 };
  return b.mul !== 1 || b.add || b.hits || b.guardMul !== 1 ? b : null;
}

export function boostText({ mul, add, hits, guardMul = 1 }: StrikeBoost): string {
  const attack = [
    add ? `每次 +${add} 伤` : '',
    mul !== 1 ? `伤害 ×${mul}` : '',
    hits ? `打击次数 +${hits}` : '',
  ].filter(Boolean);
  return [
    attack.length ? `下一张攻击：${attack.join('，')}` : '',
    guardMul !== 1 ? `下张提供格挡的牌：格挡 ×${guardMul}` : '',
  ].filter(Boolean).join(' · ');
}

function amountNote(amount: CardAmount | undefined, output: string, multi = false) {
  const a = dynamicAmount(amount);
  if (!a) return '';
  if (a.from === 'block' && !a.base && (a.per ?? 1) === 1 && (a.every ?? 1) === 1 && output === '伤害' && !multi) {
    return '造成等同当前格挡的伤害';
  }
  const every = a.every ?? 1;
  const per = a.per ?? 1;
  return `${steps[a.from](every)}，${multi ? '每次打击' : ''}${output} +${per}`;
}

/** 只描述这张牌自己的读取和写入规则，不预测队列。 */
export function cardRuleOf(card: CardDef): string {
  const e = card.effects;
  const boost = boostFromPreparation(e.prepare);
  return [
    amountNote(e.attack?.damage, '伤害', (e.attack?.count ?? 1) > 1),
    amountNote(e.block, '格挡'),
    e.edge ? `本回合之后每次打击 +${e.edge} 伤` : '',
    boost ? boostText(boost) : '',
  ].filter(Boolean).join(' · ');
}
