import { BAL } from '../model/balance';
import type { PowerId } from '../model/types';
import type { FightPowers } from '../cards/charges';
import { planOnce } from './plan';
import type { Settlement } from './plan';

/** 重复只作用于牌本身，答题触发器在牌效计算后统一执行一次。 */
export function answerRepeat(s: Settlement, state: FightPowers) {
  if (!planOnce(s, state, 'brush')) return 1;
  const repeat = 1 + BAL.brushRepeat;
  if (repeat > 1) s.notes.push(`毛笔：这一场第一次答对，效果结算 ${repeat} 次。`);
  return repeat;
}

interface AnswerTrigger {
  id: PowerId;
  apply: (s: Settlement) => void;
  otherwise?: (s: Settlement, topic: string) => void;
}

// 顺序同时决定计划的预订顺序与玩家看到的提示顺序，与宝物拾取顺序无关。
const correct: AnswerTrigger[] = [
  { id: 'bookmark', apply(s) {
    s.budget.blk += BAL.bookmarkBlock;
    s.notes.push(`书签：这一场第一道答对，获得 ${BAL.bookmarkBlock} 点格挡。`);
  } },
  { id: 'margin', apply(s) {
    s.budget.draw += BAL.marginDraw;
    s.notes.push(`批注：这一场第一次答对，额外抽 ${BAL.marginDraw} 张。`);
  } },
];

const missed: AnswerTrigger[] = [
  { id: 'gluepot', apply(s) {
    s.recover = true;
    s.notes.push('胶水壶：这张牌没有离开手牌，这一回合还能再打它。');
  }, otherwise(s) {
    s.notes.push('这张牌本回合不再参与抽牌。');
  } },
  { id: 'scratch', apply(s) {
    s.budget.draw += BAL.scratchDraw;
    s.notes.push(`草稿纸：这一场第一次答错，补抽 ${BAL.scratchDraw} 张。`);
  } },
  { id: 'eraser', apply(s) {
    s.budget.blk += BAL.eraserBlock;
    s.notes.push(`橡皮：这一场第一次答错，补了 ${BAL.eraserBlock} 点格挡。`);
  } },
  { id: 'slipcase', apply(s) {
    s.notes.push('书套：「遗忘」忽略这次错答，学习记录照常保存。');
  }, otherwise(s, topic) {
    s.missedTopic = topic;
  } },
];

function trigger(s: Settlement, state: FightPowers, topic: string, rules: readonly AnswerTrigger[]) {
  for (const rule of rules) {
    if (planOnce(s, state, rule.id)) rule.apply(s);
    else rule.otherwise?.(s, topic);
  }
}

export function planCorrect(s: Settlement, state: FightPowers & { readonly answerDrawsThisTurn: number }, topic: string, cap: number) {
  const extraDraw = state.answerDrawsThisTurn < cap ? BAL.answerDraw : 0;
  s.correct = { topic, extraDraw };
  if (extraDraw) {
    s.budget.draw += extraDraw;
    s.notes.push(`答对：抽 ${extraDraw} 张（本回合 ${state.answerDrawsThisTurn + extraDraw}/${cap}）。`);
  }
  trigger(s, state, topic, correct);
}

export function planMiss(s: Settlement, state: FightPowers & { readonly stamina: number }, topic: string) {
  s.wrong = true;
  s.notes.push(state.stamina ? `答错：体力 −1，剩 ${state.stamina} 点。` : '体力耗尽：本回合剩余牌不生效。');
  trigger(s, state, topic, missed);
}
