import type { CardId, Foe, GameState } from '../model/types';
import { resolveCard } from '../cards/registry';
import { rulesStatic } from '../cards/powers';
import type { LinkState } from './link';
import { planCardStrike } from './strike';
import { applyHit, newSettlement } from './plan';
import type { FightPowers } from '../cards/charges';
import type { Settlement } from './plan';
import { answerRepeat, planCorrect, planMiss } from './answer-rules';
import { foeRules } from './foe-rules';

type CardState = LinkState & FightPowers & Readonly<Pick<GameState,
  'hp' | 'maxHp' | 'upGrade' | 'cardPlay' | 'stamina' | 'answerDrawsThisTurn'>> & { readonly enemy: Readonly<Foe> | null };

/** 每张牌发动前读取一次。缺少答题结果表示免答，不触发答题宝物。 */
export function buildSettlement(id: CardId, state: CardState, response?: { right: boolean; topic: string }): Settlement {
  const answer = state.cardPlay === 'quiz' ? response : undefined;
  const card = resolveCard(id, state.upGrade);
  const s = newSettlement(id, card.eff);
  const e = state.enemy;
  if (answer && !answer.right) {
    s.foeAlive = !e || e.hp > 0;
    planMiss(s, state, answer.topic);
    const note = e && foeRules(e).onMiss?.(e, s);
    if (note) s.notes.push(note);
    return s;
  }

  const rules = rulesStatic(state.powers);
  const repeat = answer ? answerRepeat(s, state) : 1;
  const { out, next, edge, grant } = planCardStrike(card, state, rules, repeat);
  s.play = { next, edge, grant, drawBlock: rules.drawBlock, healOnKill: rules.healOnKill };
  s.pierce = out.pierce;
  const ghost = e && { hp: e.hp, block: e.block };
  s.hits = out.hits.map(raw => {
    const { dealt, absorbed } = ghost ? applyHit(ghost, raw, out.pierce) : { dealt: 0, absorbed: 0 };
    return { raw, dealt, absorbed };
  });
  s.foeAlive = !ghost || ghost.hp > 0;
  const b = s.budget;
  b.blk = out.blk;
  b.draw = b.cardDraw = out.draw;
  b.hurt = b.selfHp = out.selfHp;
  // 内化只按穿过格挡的伤害回血；反伤按牌触发一次，击杀不反伤。
  const healed = s.hits.reduce((n, h) => n + Math.min(out.healPer, h.dealt), out.heal);
  b.heal = Math.max(0, Math.min(state.maxHp - state.hp, healed));
  const back = s.foeAlive && e && s.hits.some(h => h.raw > 0) ? foeRules(e).retaliate?.(e) ?? 0 : 0;
  b.hurt += back;
  if (answer) {
    if (b.selfHp) s.notes.push(`反噬：失去 ${b.selfHp} 点生命。`);
    if (b.draw) s.notes.push(`专注：抽 ${b.draw} 张。`);
    if (back) s.notes.push(`反伤：你受到 ${back} 点。`);
    planCorrect(s, state, answer.topic, rules.answerDraw);
  }
  return s;
}
