import type { Combo, ComboCard, Feedback } from '../model/types';
import { G } from '../infra/state';
import { requestSettle } from './pending';
import { loseStamina } from '../infra/write';
import { recordAnswer, recordRetry } from '../library/stagemem';
import { isRetired, neverAnswered, studyRefillTrigger, studyTopicLabel } from '../library/stage';
import { afterInTurn, appliedCardFace, settle } from './settlement';
import { buildSettlement } from './card-plan';
import type { Settlement } from './plan';

function feedbackOf(card: ComboCard, idx: number, s: Settlement): Feedback | null {
  if (!card.response) return null;
  const { q, choice, view } = card.response;
  const { hits, budget } = s;
  return {
    idx, qid: q.qid, choice, right: card.result === 'right', eff: s.eff,
    dmg: hits.reduce((n, h) => n + h.dealt, 0),
    absorbed: hits.reduce((n, h) => n + h.absorbed, 0),
    hits: hits.map(h => h.raw), parts: hits.map(h => ({ d: h.dealt, a: h.absorbed })),
    blk: budget.blk + budget.blkEarly, heal: budget.heal, draw: budget.draw,
    note: s.notes.join(' '), explain: q.explain, question: q.q,
    options: view.options, answer: view.answer, topic: q.topic,
  };
}

/** 每题立即判定并扣除失误体力；整组结束才按原顺序发动牌效。 */
export function judgeAnswer(choice: number) {
  if (G.panel.k !== 'question' || G.busy || G.combo?.phase !== 'answer') return;
  const { idx, qid, q, view } = G.panel;
  const line = G.combo;
  const card = line.cards[line.at];
  if (card?.result !== 'pending' || line.slots[line.at] !== idx || G.hand[idx] !== card.id) return;
  if (!Number.isInteger(choice) || choice < 0 || choice >= view.options.length) return;
  const right = choice === view.answer;
  const attempt = { qid, right, choice: view.originalIndices[choice] + 1, optionOrder: view.originalIndices.slice() };
  G.runAnswers.push({ type: 'answer', ...attempt });
  card.result = right ? 'right' : 'wrong';
  card.response = { choice, q, view };
  const firstAttempt = !G.qAnswered[qid];
  G.qAnswered[qid] = true;
  if (right) {
    G.runOk += 1;
    if (G.endless && firstAttempt) G.endless.firstCorrect += 1;
    G.qSolved[qid] = true;
  } else {
    G.runBad += 1;
    loseStamina();
  }
  // 题库可能回退到其他主题；按原题主题和洗牌前的选项序号记账。
  if (G.endless && !firstAttempt) {
    recordRetry(attempt, q.topic);
  } else {
    const firstStudyAnswer = G.practice?.study && neverAnswered(q);
    const refill = firstStudyAnswer && studyRefillTrigger(q);
    recordAnswer({ stageTopic: q.topic, ...attempt, refill });
    if (G.practice?.study && (firstStudyAnswer || isRetired(q))) G.stageTopic = studyTopicLabel();
  }
  return card.result;
}

/** 最近一张实际结算牌的结果，供模拟和调试读取，不作为战斗面板。 */
let lastFb: Feedback | null = null;
export function lastFeedback() { return lastFb; }

export const COMBO_STAMP_MS = 185;
export const COMBO_SWEEP_MS = 320;
export const CARD_DRAW_MS = 350;
export const comboSweepGap = (count: number) => Math.min(48, 190 / Math.max(1, count - 1));
export const cardDrawGap = (count: number) => Math.min(54, 180 / Math.max(1, count - 1));
const CARD_LEAD_MS = 115;
const sweepWait = (count: number) => 40 + (count ? COMBO_SWEEP_MS + comboSweepGap(count) * (count - 1) : 0);

function cardRecovery(s: Settlement) {
  // 制胜一击不用为下一张牌留起手间隔；有抽牌时仍等牌落手。
  if ((G.pending === 'clear' || G.pending === 'win') && s.hits.length && !s.budget.draw) return 150;
  const recover = s.budget.blk + s.budget.blkEarly > 0 ? 390 : s.hits.length ? 305 : 230;
  const draw = s.budget.draw;
  return draw ? Math.max(recover, CARD_DRAW_MS + cardDrawGap(draw) * (draw - 1)) : recover;
}

export const keepsComboCard = (card: ComboCard) => card.result === 'right' || card.result === 'direct';

/** 结算和动画按同一批原始槽位收牌，不靠牌名猜测被打出的是哪一张。 */
export function remainingHand<T>(hand: readonly T[], line: Combo) {
  const removed = new Set(line.slots);
  return hand.filter((_, i) => !removed.has(i));
}

/** 上一张落地后才计划下一张，不能在提交连招时冻结整组资源。 */
function commitCard(card: ComboCard, slot: number, advance: () => void) {
  const { result, response } = card;
  const answer = response && (result === 'right' || result === 'wrong')
    ? { right: result === 'right', topic: response.q.topic } : undefined;
  if (result !== 'direct' && !answer) return advance();
  const s = buildSettlement(card.id, G, answer);
  settle(s, {
    onCommit: () => {
      if (s.recover) card.recover = true;
      if (!s.wrong) card.applied = appliedCardFace(s, true);
    },
    onDone: () => {
      if (!s.wrong) card.applied = appliedCardFace(s);
      lastFb = feedbackOf(card, slot, s);
      if (s.wrong) advance();
      else afterInTurn(cardRecovery(s), advance);
    },
  });
}

export function replayCombo(line: Combo) {
  if (line !== G.combo || line.phase !== 'answer') return;
  for (const card of line.cards) if (card.result === 'pending') card.result = 'skipped';
  G.busy = true;
  const kept = line.cards.filter(keepsComboCard).length;

  const sweep = () => {
    line.phase = 'discard';
    line.at = -1;
    G.hand = remainingHand(G.hand, line);
    for (const card of line.cards) if (!card.recover) G.spentCards.push(card.id);
    afterInTurn(sweepWait(kept), () => {
      for (const card of line.cards) if (card.recover) G.hand.push(card.id);
      G.combo = null;
      G.busy = false;
      // 没牌或没体力都只限制继续出牌，敌人行动必须由玩家主动结束回合触发。
      if (G.pending) requestSettle();
    });
  };
  const act = (order: number): void => {
    const card = line.cards[order];
    // 体力耗尽后未出题的牌只会出现在队尾；胜负已定也直接收牌。
    if (!card || G.pending || card.result === 'skipped') return sweep();
    const playable = keepsComboCard(card);
    line.phase = 'effect';
    line.at = playable ? order : -1;
    const commit = () => commitCard(card, line.slots[order], () => act(order + 1));
    if (playable) afterInTurn(CARD_LEAD_MS, commit);
    else commit();
  };
  const stamp = (order: number) => {
    const card = line.cards[order];
    if (!card?.response) {
      const dropped = line.cards.length - kept;
      if (!dropped) return act(0);
      line.phase = 'filter';
      line.at = -1;
      return afterInTurn(sweepWait(dropped), () => act(0));
    }
    line.phase = 'stamp';
    line.at = order;
    afterInTurn(COMBO_STAMP_MS, () => stamp(order + 1));
  };
  stamp(0);
}
