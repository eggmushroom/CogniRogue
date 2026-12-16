import { BAL } from '../model/data';
import type { CardDef, CardId, Combo, ComboCard, Feedback, QView, Question } from '../model/types';
import { G, topTopic } from '../infra/state';
import { after } from '../infra/schedule';
import { onPlayerMiss } from './foe';
import { requestSettle } from './pending';
import { defOf } from '../cards/registry';
import { correctExtras, onceThisFight, rulesOf } from '../cards/powers';
import { loseStamina } from '../infra/write';
import { nextComboQuestion } from './play';
import { refreshStudyTurnAvailability } from './questions';
import { recordAnswer, recordRetry } from '../library/stagemem';
import { isRetired, neverAnswered, studyRefillTrigger, studyTopicLabel } from '../library/stage';
import {
  addNote, appliedCardFace, buildSettlement, emptySettlement, planThorns, settle, viewOf,
} from './settlement';
import type { Settlement, StrikeView } from './settlement';

/**
 * 每题立即判定并扣除失误体力；整组结束才按原顺序发动牌效。
 */

/** 一次答题的全部中间结果；唯一的结算真值是 `s`，其余是答题自己的身份信息。 */
class AnswerCtx {
  s: Settlement;
  backToHand = false;

  constructor(
    readonly idx: number,
    readonly qid: string,
    readonly choice: number,
    readonly id: CardId,
    readonly card: CardDef,
    readonly q: Question,
    readonly view: QView,
    readonly right: boolean,
  ) {
    this.s = emptySettlement(id);
  }

  /** 反馈只读这一份派生视图；预算再怎么改，都不会出现漏拷的字段。 */
  get v(): StrikeView {
    return viewOf(this.s);
  }
}

function resolveRight(ctx: AnswerCtx) {
  // 毛笔：这一场第一次答对，重复基础牌效，与额外打击段数分开。
  const extras = correctExtras(G.onceUsed, G.answerDrawsThisTurn);
  if (extras.brush) onceThisFight('brush');
  ctx.s = buildSettlement(ctx.id, { repeat: 1 + extras.brush });
  if (extras.brush) addNote(ctx.s, `毛笔：这一场第一次答对，效果结算 ${1 + extras.brush} 次。`);
  if (ctx.v.selfHp) addNote(ctx.s, `反噬：失去 ${ctx.v.selfHp} 点生命。`);
  if (ctx.v.drawn) addNote(ctx.s, `专注：抽 ${ctx.v.drawn} 张。`);
  // 反伤只把伤害记进计划；敌人是否还活着读预演结果，段伤害还没逐段落地。
  const back = planThorns(ctx.s);
  if (back) addNote(ctx.s, `反伤：你受到 ${back} 点。`);

  // 答对抽牌由双面镜提供，默认关闭；上限读 `rulesOf().answerDraw`。
  if (extras.mirror) {
    ctx.s.budget.draw += extras.mirror;
    G.answerDrawsThisTurn += extras.mirror;
    G.answerDraws += extras.mirror;
    addNote(ctx.s, `答对：抽 ${extras.mirror} 张（本回合 ${G.answerDrawsThisTurn}/${rulesOf().answerDraw}）。`);
  }

  // 书签：这一场第一道答对补格挡，和双面镜（给牌）分属两条线。
  if (extras.bookmark && onceThisFight('bookmark')) {
    ctx.s.budget.blk += extras.bookmark;
    addNote(ctx.s, `书签：这一场第一道答对，获得 ${extras.bookmark} 点格挡。`);
  }

  if (extras.margin && onceThisFight('margin')) {
    ctx.s.budget.draw += extras.margin;
    addNote(ctx.s, `批注：这一场第一次答对，额外抽 ${extras.margin} 张。`);
  }

  G.okThisTurn += 1;
  // 记的是本回合答对的题主题，`topTopic()` 之后可能被改写，结算时重对一次。
  if (ctx.q.topic === topTopic()) G.topOkTopic = ctx.q.topic;
}

function resolveWrong(ctx: AnswerCtx) {
  // 答错不产出牌效，也不会消费已经积累的蓄势。
  addNote(ctx.s, G.stamina ? `答错：体力 −1，剩 ${G.stamina} 点。` : '体力耗尽：本回合剩余牌不生效。');
  // 卡面不生效；独立的失误增益照常触发。
  if (onceThisFight('gluepot')) {
    // 胶水壶：等整组收牌后，把这张牌返还手里。
    ctx.backToHand = true;
    addNote(ctx.s, '胶水壶：这张牌没有离开手牌，这一回合还能再打它。');
  } else {
    addNote(ctx.s, '这张牌本回合不再参与抽牌。');
  }

  // 草稿纸：这一场第一次答错补一张。
  if (onceThisFight('scratch')) {
    ctx.s.budget.draw += BAL.scratchDraw;
    addNote(ctx.s, `草稿纸：这一场第一次答错，补抽 ${BAL.scratchDraw} 张。`);
  }

  // 橡皮：这一场第一次答错补 3 点格挡，不救那一手。
  if (onceThisFight('eraser')) {
    ctx.s.budget.blk += BAL.eraserBlock;
    addNote(ctx.s, `橡皮：这一场第一次答错，补了 ${BAL.eraserBlock} 点格挡。`);
  }

  // 错题簿决定「遗忘」盯哪个主题（`topTopic()`）：书套让这一场第一次答错不上账。
  // 记的是主题不是卡，所以它保护的是"这一题所属的主题"。
  if (onceThisFight('slipcase')) {
    addNote(ctx.s, '书套：「遗忘」忽略这次错答，学习记录照常保存。');
  } else {
    G.topicWrong[ctx.q.topic] = (G.topicWrong[ctx.q.topic] || 0) + 1;
  }

  const missNote = onPlayerMiss(ctx.s);
  if (missNote) addNote(ctx.s, missNote);
}

function feedbackOf(ctx: AnswerCtx): Feedback {
  const v = ctx.v;
  return {
    idx: ctx.idx, qid: ctx.qid, choice: ctx.choice, right: ctx.right,
    dmg: v.dmg, absorbed: v.absorbed, blk: v.blk, eff: ctx.card.eff,
    hits: v.hits, parts: v.parts, heal: v.heal, draw: v.drawn,
    note: ctx.s.notes.join(' '),
    explain: ctx.q.explain, question: ctx.q.q, options: ctx.view.options, answer: ctx.view.answer,
    topic: ctx.q.topic,
  };
}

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
    if (G.practice?.study) {
      if (firstStudyAnswer || isRetired(q)) G.stageTopic = studyTopicLabel();
      refreshStudyTurnAvailability();
    }
  }
  return card.result;
}

/** 错题允许停在原题面复核；推进只消费一次已判定的答题记录。 */
export function advanceAnswer() {
  const line = G.combo;
  if (G.panel.k !== 'question' || G.busy || line?.phase !== 'answer') return;
  if (line.slots[line.at] !== G.panel.idx || !line.cards[line.at]?.response) return;
  line.at += 1;
  G.panel = { k: 'none' };
  nextComboQuestion();
}

/** 无交互的模拟和规则检查直接推进。 */
export function answer(choice: number) {
  if (judgeAnswer(choice)) advanceAnswer();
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

export function replayCombo(line: Combo) {
  if (line !== G.combo || line.phase !== 'answer') return;
  for (const card of line.cards) if (card.result === 'pending') card.result = 'skipped';
  G.busy = true;
  const kept = line.cards.filter(keepsComboCard).length;
  const current = () => G.screen === 'battle' && G.combo === line;
  const later = (ms: number, fn: () => void) => after(ms, () => { if (current()) fn(); });

  const sweep = () => {
    line.phase = 'discard';
    line.at = -1;
    const slots = new Set(line.slots);
    G.hand = G.hand.filter((_, i) => !slots.has(i));
    for (const card of line.cards) if (!card.recover) G.spentCards.push(card.id);
    later(sweepWait(kept), () => {
      for (const card of line.cards) if (card.recover) G.hand.push(card.id);
      G.combo = null;
      G.busy = false;
      // 没牌或没体力都只限制继续出牌，敌人行动必须由玩家主动结束回合触发。
      if (G.pending) requestSettle();
    });
  };
  const act = (order: number): void => {
    const card = line.cards[order];
    if (!card) return sweep();
    const advance = () => act(order + 1);
    const playable = keepsComboCard(card);
    line.phase = 'effect';
    line.at = playable && !G.pending ? order : -1;
    // 失误触发的宝物和敌人反应保留原顺序；体力在作答时已经扣除。
    if (G.pending || card.result === 'skipped') return advance();
    if (playable) later(CARD_LEAD_MS, () => commit(card, line.slots[order], advance));
    else commit(card, line.slots[order], advance);
  };
  const commit = (card: Combo['cards'][number], slot: number, advance: () => void) => {
    if (card.result === 'direct') {
      const s = buildSettlement(card.id);
      planThorns(s);
      settle(s, {
        onCommit: () => { card.applied = appliedCardFace(s, true); },
        onDone: () => {
          if (!current()) return;
          card.applied = appliedCardFace(s);
          lastFb = null;
          later(cardRecovery(s), advance);
        },
      });
      return;
    }
    if (!card.response) return advance();
    const { choice, q, view } = card.response;
    const right = card.result === 'right';
    const ctx = new AnswerCtx(slot, q.qid, choice, card.id, defOf(card.id), q, view, right);
    if (right) resolveRight(ctx);
    else resolveWrong(ctx);
    if (ctx.backToHand) card.recover = true;
    settle(ctx.s, {
      onCommit: () => {
        if (right) card.applied = appliedCardFace(ctx.s, true);
      },
      onDone: () => {
        if (!current()) return;
        if (right) card.applied = appliedCardFace(ctx.s);
        lastFb = feedbackOf(ctx);
        if (right) later(cardRecovery(ctx.s), advance);
        else advance();
      },
    });
  };
  const stamp = (order: number) => {
    const card = line.cards[order];
    if (!card?.response) {
      const dropped = line.cards.length - kept;
      if (!dropped) return act(0);
      line.phase = 'filter';
      line.at = -1;
      return later(sweepWait(dropped), () => act(0));
    }
    line.phase = 'stamp';
    line.at = order;
    later(COMBO_STAMP_MS, () => stamp(order + 1));
  };
  stamp(0);
}
