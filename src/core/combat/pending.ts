import { BAL } from '../model/balance';
import { G } from '../infra/state';
import { reviveHp } from '../infra/write';
import { usePower } from '../cards/charges';

/** 战斗胜负的唯一判定点。 */
export function checkPending() {
  if (!G.enemy) return;
  // 无尽测试没有「带着零血开下一场」的胜利；同归于尽也要结束。
  if (G.endless && G.hp <= 0) { G.pending = 'dead'; return; }
  if (G.enemy.hp <= 0) G.pending = G.node && G.node.type === 'boss' ? 'win' : 'clear';
  else if (G.hp <= 0) {
    if (usePower('wish')) {
      G.pending = null;
      reviveHp(BAL.wishHp);
      return;
    }
    G.pending = 'dead';
  }
}

/**
 * 战斗结束的结算入口：combat 只标 `G.pending`，真正开奖励 / 过幕 / 结算由 journey
 * 注册进来。没有注册时 `requestSettle()` 是 no-op。
 */
type SettleHandler = () => void;

let settle: SettleHandler | null = null;

export function setSettleHandler(handler: SettleHandler) {
  settle = handler;
}

export function requestSettle() {
  settle?.();
}
