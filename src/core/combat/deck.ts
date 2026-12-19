import { BAL } from '../model/data';
import { G, resetTurnState } from '../infra/state';
import { grantBlock, setBlock } from '../infra/write';
import { shuffle } from '../infra/util';
import type { CardId } from '../model/types';
import { defOf, JUNK_ID } from '../cards/registry';
import { usePower } from '../cards/charges';
import { rulesOf } from '../cards/powers';

/** 选牌、提交和结束回合共用规则许可；动画是否落位由界面判断。 */
export function canPlanTurn() {
  return G.screen === 'battle' && !!G.enemy && G.panel.k === 'none'
    && !G.busy && !G.pending && !G.combo;
}

/**
 * combat/deck：牌堆循环与回合开始。
 * 回合结束手牌一律全进弃牌堆（杂念也不例外）；只有抽牌堆见底、还要抽牌时
 * 才把弃牌堆洗回来；数字一律来自 rulesOf()。
 */
export function startTurn(handLeft = G.hand.length) {
  // 索引卡读上一回合剩几张。正常回合由 endTurn 传进来（那时手牌已清），
  // 直接调 startTurn（战斗开局、规则测试）就读此刻的手牌。
  const R = rulesOf({ handLeft });
  resetTurnState();
  // 格挡每回合重设：保底、开局、索引贴三笔都由规则表给，直接覆盖 G.block。
  setBlock(R.turnBlock + R.startBlock + G.carryBlock);
  G.carryBlock = 0;
  // 兜底：正常回合 endTurn 已经清过手牌，这里是空操作；直接调 startTurn 的
  // 调用方（战斗开局、规则测试）也走同一条路，不会出现「牌留在手里跨回合」。
  discardHand();
  // 索引卡/折角已折进 R.draw，drawCut 是蠹蛾砍的；一回合至少看见一张。
  const drawCount = Math.max(1, R.draw - G.drawCut);
  if (G.stage === 1 && G.turn === 1 && !G.endless) balanceOpeningDraw(drawCount);
  drawTo(drawCount);
}

/** 只在首手缺攻或挡时，与下面最近的合适牌交换；抽牌张数和牌组都不变。 */
function balanceOpeningDraw(count: number) {
  const start = G.draw.length - count;
  if (count < 2 || start <= 0) return;

  const attacks = (id: CardId) => defOf(id).effects.attack !== undefined;
  const blocks = (id: CardId) => defOf(id).effects.block !== undefined;
  if (!G.draw.some(attacks) || !G.draw.some(blocks)) return;

  const opening = G.draw.slice(start);
  const ensure = (needed: typeof attacks, keep: typeof attacks) => {
    if (opening.some(needed)) return;
    for (let from = start - 1; from >= 0; from--) {
      const incoming = G.draw[from];
      if (!needed(incoming)) continue;
      // 默认换掉首手最后抽到的一张；不能换走唯一能提供另一种效果的牌。
      const slot = !keep(incoming) && opening.filter(keep).length === 1
        ? opening.findIndex(id => !keep(id)) : 0;
      G.draw[from] = opening[slot];
      G.draw[start + slot] = opening[slot] = incoming;
      return;
    }
  };
  ensure(attacks, blocks);
  ensure(blocks, attacks);
}

/**
 * 回合结束：手里每一张牌都进弃牌堆，一张不留。
 * 本回合结算过的牌直到现在才与剩余手牌一起进入可洗回的弃牌堆。
 * 返回回合结束时留在手里的张数，索引卡要靠它决定下一回合多抽几张。
 */
export function discardHand(): number {
  const n = G.hand.length;
  G.discard.push(...G.spentCards, ...G.hand);
  G.spentCards = [];
  G.hand = [];
  return n;
}

/** 弃牌堆洗回抽牌堆，唯一的洗牌点：毡垫与档案盒都挂这里。 */
function reshuffle() {
  // 抽牌堆还有牌时，弃牌堆一张都不许动；空手洗牌也直接跳过。
  // 这条守卫写在这里，任何新增的调用点都不可能提前把弃牌堆搬回抽牌堆。
  if (G.draw.length || !G.discard.length) return;
  // 毡垫：第一次洗牌前剔掉杂念；弃牌堆没有杂念时不消耗这次机会。
  if (G.discard.some((id) => id === JUNK_ID) && usePower('felt')) {
    let n = 0;
    G.discard = G.discard.filter((id) => {
      if (id !== JUNK_ID || n >= BAL.feltJunk) return true;
      n += 1;
      return false;
    });
  }
  G.draw = shuffle(G.discard);
  G.discard = [];
  // 档案盒：洗牌后补一次格挡。
  const n = rulesOf().reshuffleBlock;
  if (n > 0) {
    grantBlock(n);
  }
}

function drawTo(n: number) {
  drawCards(Math.max(0, n - G.hand.length));
}

export function drawCards(n: number) {
  let got = 0;
  while (n-- > 0) {
    // 只有抽牌堆见底才动弃牌堆；洗完还是没牌（两边都空）就抽不满，直接收手。
    if (!G.draw.length) {
      reshuffle();
      if (!G.draw.length) break;
    }
    G.hand.push(G.draw.pop()!);
    G.drawnThisTurn += 1;
    G.drawnThisBattle += 1;
    got += 1;
  }
  return got;
}
