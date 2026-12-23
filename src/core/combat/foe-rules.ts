import { BAL, mechAmt } from '../model/data';
import type { Foe, GameState, Mech } from '../model/types';
import { topTopic } from './plan';
import type { Settlement } from './plan';

export type AttackState = Readonly<Pick<GameState, 'cardPlay' | 'okThisTurn' | 'topOkTopic'>> & {
  readonly topicWrong: Readonly<Record<string, number>>;
};

type Amount = (e: Readonly<Foe>) => number;
interface FoeRule {
  drawCut?: Amount;
  attackGrowth?: Amount;
  pierce?: Amount;
  retaliate?: Amount;
  quizAttackBonus?: (e: Readonly<Foe>, state: AttackState) => number;
  onMiss?: (e: Readonly<Foe>, s: Settlement) => string;
}

/** 机制只挂到自己的生效时机；行动编排无需识别敌人的机制名。 */
const rules: Record<Mech, FoeRule> = {
  fog: { drawCut: mechAmt },
  haste: { attackGrowth: mechAmt },
  pierce: { pierce: mechAmt },
  thorns: { retaliate: e => Math.max(0, mechAmt(e)) },
  reviewer: { quizAttackBonus: (e, state) => state.okThisTurn === 0 ? mechAmt(e) : 0 },
  oblivion: { quizAttackBonus(e, state) {
    const topic = topTopic(state.topicWrong);
    if (!topic) return 0;
    return mechAmt(e) - (state.topOkTopic === topic ? BAL.mech.oblivionReduce : 0);
  } },
  leech: { onMiss(e, s) {
    const n = Math.min(mechAmt(e), e.maxHp - e.hp);
    if (n <= 0) return '';
    s.actions.push({ t: 'foeHeal', n });
    return `${e.name}啃食这次失误，回复 ${n} 点。`;
  } },
  lethe: { onMiss(e, s) {
    const n = mechAmt(e);
    if (n > 0) s.actions.push({ t: 'enemyAct', k: 'buff', n });
    return `${e.name}吞下这次遗忘：它的攻击永久 +${n}。`;
  } },
  bulwark: { onMiss(e, s) {
    const n = mechAmt(e);
    if (n > 0) s.actions.push({ t: 'enemyAct', k: 'def', n });
    return `它趁机加固：获得 ${n} 点格挡。`;
  } },
};

/** 只剥离依赖答题的机制，保留敌人的基础数值、行动表和原始模板。 */
export function withoutQuizMechanic(e: Foe): Foe {
  const rule = foeRules(e);
  return rule.onMiss || rule.quizAttackBonus ? { ...e, mech: undefined, mechV: undefined } : e;
}

export function foeRules(e: Readonly<Foe>): Readonly<FoeRule> {
  return e.mech ? rules[e.mech] : {};
}
