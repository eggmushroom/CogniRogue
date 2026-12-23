import { BAL } from '../model/data';
import { modified } from '../model/modifiers';
import type { Foe, GameState, Move } from '../model/types';
import type { Rules } from '../cards/powers';
import { newSettlement, planHeroHits, planOnce } from './plan';
import type { FightPowers } from '../cards/charges';
import { foeRules } from './foe-rules';
import type { AttackState } from './foe-rules';

const PLAIN_ATK: Move = { k: 'atk' };

export function moveOf(e: Readonly<Foe>) {
  const arr = e.moves && e.moves.length ? e.moves : [PLAIN_ATK];
  return arr[(e.mv || 0) % arr.length];
}

/** 意图与结算共用敌方总伤，暂不扣除玩家的减伤和格挡。 */
export function attackOf(e: Readonly<Foe>, state: AttackState) {
  const m = moveOf(e);
  const per = modified(e.dmg, { add: m.add });
  const times = m.times ?? 1;
  const bonus = state.cardPlay === 'quiz' ? foeRules(e).quizAttackBonus?.(e, state) : 0;
  const total = modified(per * times, { add: bonus });
  return { per, times, total };
}

/** 把最终总伤摊回每一段：无修正时正好等于意图公示的 `per×times`。 */
function splitDamage(total: number, times: number): number[] {
  const n = Math.max(1, times);
  const base = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? total - base * (n - 1) : base));
}

export function planFoeAction(
  e: Readonly<Foe>, state: FightPowers & AttackState & Readonly<Pick<GameState, 'turn' | 'block'>>, R: Readonly<Rules>,
) {
  const s = newSettlement(null, 'strike');

  // 羽毛：回合结束是最后一次看格挡的时机，先算它再让敌人出招。
  const feather = R.endBlock > 0 && state.block === 0 ? R.endBlock : 0;
  if (feather) {
    s.budget.blkEarly += feather;
  }
  const m = moveOf(e);

  // 首动为攻击才预订口哨；即使开启首回合保护，也要独立处理口哨名额。
  const whistled = m.k === 'atk' && state.turn === 1 && planOnce(s, state, 'whistle');
  if (m.k === 'atk' && state.turn === 1 && (whistled || BAL.calmFirstTurn)) {
    s.actions.push({ t: 'enemyAct', k: 'calm', n: 0 });
  } else if (m.k === 'atk') {
    const f = attackOf(e, state);
    // 封蜡和夜灯各减一次总伤，再拆段抵扣格挡。零伤攻击仍占用首次挨打的名额。
    const seal = planOnce(s, state, 'seal') ? BAL.sealCut : 0;
    const dmg = modified(f.total, { add: -seal }, { add: -R.dmgCut });
    // 羽毛在第一段前补甲，穿透只削减本次可用的格挡。
    const pierce = foeRules(e).pierce?.(e) ?? 0;
    const guard = modified(state.block, { add: feather }, { add: -pierce });
    planHeroHits(s, splitDamage(dmg, f.times), guard);
  } else if (m.k === 'def') {
    const n = m.v ?? 0;
    s.actions.push({ t: 'enemyAct', k: 'def', n });
  } else if (m.k === 'jam') {
    const n = m.n ?? 1;
    s.actions.push({ t: 'enemyAct', k: 'jam', n });
  } else if (m.k === 'buff') {
    const n = m.v ?? 0;
    s.actions.push({ t: 'enemyAct', k: 'buff', n });
  }
  return s;
}
