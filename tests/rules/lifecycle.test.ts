import assert from 'node:assert/strict';
import {
  BAL, G, POWER_BY_ID, buildSettlement, canUsePower, clearStageOnce, newRunState,
  resetBattleFields, resetTurnState, settle, usePower,
} from '../../src/core';
import { newSettlement, planOnce } from '../../src/core/combat/plan';
import { battle } from './fixture';

// 同一个玩家跨越回合、场次、幕和整局，只失去当前作用域内的状态。
{
  battle(1, 'shard');
  G.powers = ['bookmark', 'atlas', 'wish'];
  for (const id of G.powers) assert.equal(usePower(id), true);
  G.edge = 2;
  G.cardsThisTurn = 3;
  G.cardPlays = { 'base:strike': 4 };
  G.drawnThisBattle = 7;
  G.nextBoost = { add: 2, hits: 1, mul: 2 };
  G.carryBlock = 2;
  G.studyAskedThisTurn.add('q');
  resetTurnState();
  assert.deepEqual([G.edge, G.cardsThisTurn, G.studyAskedThisTurn.size], [0, 0, 0]);
  assert.equal(G.nextBoost?.hits, 1);
  assert.equal(G.cardPlays['base:strike'], 4);
  assert.equal(G.drawnThisBattle, 7);
  assert.equal(G.carryBlock, 2);
  assert.equal(canUsePower(G, 'bookmark'), false);
  resetBattleFields();
  assert.equal(G.nextBoost, null);
  assert.deepEqual(G.cardPlays, {});
  assert.deepEqual([G.drawnThisBattle, G.carryBlock], [0, 0]);
  assert.equal(canUsePower(G, 'bookmark'), true);
  assert.equal(canUsePower(G, 'atlas'), false);
  clearStageOnce();
  assert.equal(canUsePower(G, 'atlas'), true);
  assert.equal(canUsePower(G, 'wish'), false);
  const fresh = newRunState();
  assert.deepEqual(fresh.onceRun, {});
  assert.notEqual(fresh.studyAskedThisTurn, G.studyAskedThisTurn);
  assert.notEqual(fresh.cardPlays, G.cardPlays);
  assert.notEqual(fresh.onceUsed, G.onceUsed);
}

// 同一时机的独立效果按规则顺序触发，不按拾取顺序；预演不能抢走其他时长的额度。
{
  const e = battle(1, 'shard');
  e.mech = 'lethe';
  e.mechV = 3;
  G.powers = ['slipcase', 'eraser', 'scratch', 'gluepot', 'atlas', 'wish'];
  const check = newSettlement(null, 'strike');
  assert.equal(planOnce(check, G, 'atlas'), false);
  assert.equal(planOnce(check, G, 'wish'), false);
  assert.equal(planOnce(check, G, 'eraser'), true);
  assert.equal(planOnce(check, G, 'eraser'), false);
  const miss = { right: false, topic: '主题' };
  const plan = buildSettlement('base:strike', G, miss);
  assert.deepEqual(plan.uses, ['gluepot', 'scratch', 'eraser', 'slipcase']);
  assert.deepEqual(plan, buildSettlement('base:strike', { ...G, powers: [...G.powers].reverse() }, miss));
  const before = e.dmg;
  settle(plan);
  assert.equal(e.dmg, before + 3);
  assert.deepEqual(G.onceStage, {});
  assert.deepEqual(G.onceRun, {});
  assert.deepEqual(buildSettlement('base:strike', G, miss).uses, []);
}

// 平衡实验修改参数后，提示与计划仍从同一数值读取。
{
  battle(1, 'shard');
  G.powers = ['bookmark'];
  const original = BAL.bookmarkBlock;
  try {
    BAL.bookmarkBlock = 17;
    const plan = buildSettlement('base:strike', G, { right: true, topic: '主题' });
    assert.equal(plan.budget.blk, 17);
    assert.match(POWER_BY_ID.bookmark.card, /17/);
    assert.match(plan.notes.join(''), /17/);
  } finally {
    BAL.bookmarkBlock = original;
  }
}
