import { G } from './state';

/**
 * 玩家资源的写入通道；体力的回合重置由 state.ts 负责。
 * 不变量：体力不会低于 0；事件扣血下限 1；`setBlock` 是设值，`grantBlock` 是累加。
 * 函数返回实际生效的量。架构检查由 `tools/invariants.mjs` 执行。
 */

/** 加格挡；非正数返回 0，返回实际加了多少。 */
export function grantBlock(n: number): number {
  if (!(n > 0)) return 0;
  const add = Math.round(n);
  G.block += add;
  return add;
}

/** 把格挡设成某个值，不累加；回合开始时用。 */
export function setBlock(n: number): void {
  G.block = Math.max(0, Math.round(n));
}

/** 扣血，`floor` 是下限；返回实际掉血量。 */
export function loseHp(n: number, floor = 0): number {
  if (!(n > 0)) return 0;
  const before = G.hp;
  G.hp = Math.max(floor, G.hp - Math.round(n));
  return before - G.hp;
}

/** 回血，不超过上限；返回实际回血量。 */
export function healHp(n: number): number {
  if (!(n > 0)) return 0;
  const before = G.hp;
  G.hp = Math.min(G.maxHp, G.hp + Math.round(n));
  return G.hp - before;
}

/** 回满血。 */
export function refillHp(): void {
  G.hp = G.maxHp;
}

/** 抬高生命上限，返回新上限。 */
export function raiseMaxHp(n: number): number {
  if (n > 0) G.maxHp += Math.round(n);
  return G.maxHp;
}

/** 免死：把血设成 n，最少 1。 */
export function reviveHp(n: number): number {
  G.hp = Math.max(1, Math.min(G.maxHp, Math.round(n)));
  return G.hp;
}

/** 答错消耗一点体力；没有任何出牌费用。 */
export function loseStamina() {
  G.stamina = Math.max(0, G.stamina - 1);
}
