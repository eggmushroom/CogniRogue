import assert from 'node:assert/strict';
import { BAL, G, buildSettlement, onFx, planStrike, rulesStatic, settle } from '../../src/core';
import { planFoeAction } from '../../src/core/combat/foe-plan';
import { battle } from './fixture';

const right = { right: true, topic: '词汇' };
const miss = { right: false, topic: '词汇' };

// 同一份输入可以脱离当前局复算；精炼、宝物、格挡与蓄势不能偷读现场。
{
  const e = battle(1, 'shard');
  e.block = 3;
  G.powers = ['brush', 'bookmark', 'mirrorcard', 'margin', 'press'];
  G.nextBoost = { mul: 2, add: 1, hits: 1 };
  const before = structuredClone(G);
  const plan = buildSettlement('base:strike+', G, right);
  for (let i = 0; i < 100; i++) {
    assert.deepEqual(buildSettlement('base:strike+', G, right), plan);
    planStrike('base:strike+');
  }
  assert.deepEqual(G, before, '预览不改变游戏状态');
  assert.equal(plan.hits[0].absorbed, 3);
  assert.equal(plan.hits.length, 1 + BAL.brushRepeat + 1);
  G.upGrade += 3;
  G.powers = [];
  G.nextBoost = null;
  e.block = 0;
  assert.deepEqual(buildSettlement('base:strike+', before, right), plan);
  assert.notDeepEqual(buildSettlement('base:strike+', G, right), plan);
}

// 真实提交只发生一次；临时加成、答题宝物、计数和伤害必须在同一手兑现。
{
  const e = battle(1, 'shard');
  G.powers = ['brush', 'bookmark', 'mirrorcard'];
  G.nextBoost = { mul: 2, add: 0, hits: 0 };
  const plan = buildSettlement('base:strike+', G, right);
  const hp = e.hp;
  let commits = 0;
  const off = onFx(event => { if (event.t === 'cardCommit') commits++; });
  settle(plan);
  settle(plan);
  off();
  assert.equal(commits, 1);
  assert.equal(e.hp, hp - plan.hits.reduce((sum, h) => sum + h.dealt, 0));
  assert.equal(G.nextBoost, null);
  assert.equal(G.cardsThisTurn, 1);
  assert.equal(G.strikesThisTurn, plan.hits.length);
  assert.equal(G.cardPlays['base:strike'], 1);
  assert.equal(G.okThisTurn, 1);
  assert.equal(G.answerDrawsThisTurn, BAL.answerDraw);
  assert.deepEqual(G.onceUsed, { brush: true, bookmark: true });
  assert.equal(buildSettlement('base:strike', G, right).hits.length, 1);
}

// 失误不出牌；补救与敌方反应都能预演，不能提前消耗或直接改动敌人。
{
  const e = battle(1, 'shard');
  e.mech = 'bulwark';
  e.mechV = 7;
  G.powers = ['gluepot', 'scratch', 'eraser', 'slipcase'];
  G.nextBoost = { mul: 2, add: 0, hits: 0 };
  const before = structuredClone(G);
  const s = buildSettlement('base:strike', G, miss);
  assert.deepEqual(G, before);
  assert.equal(s.recover, true);
  settle(s);
  assert.equal(e.block, 7);
  assert.equal(G.cardsThisTurn, 0);
  assert.deepEqual(G.nextBoost, before.nextBoost);
  assert.deepEqual(G.topicWrong, before.topicWrong);
  const again = buildSettlement('base:strike', G, miss);
  assert.deepEqual(again.uses, []);
  settle(again);
  assert.equal(G.topicWrong[miss.topic], 1);
}

// 敌人首击被口哨取消时，不应占用封蜡；丢弃预演也不能花掉口哨。
{
  const e = battle(1, 'shard');
  e.moves = [{ k: 'atk' }];
  G.powers = ['whistle', 'seal'];
  const rules = rulesStatic(G.powers);
  const preview = planFoeAction(e, G, rules);
  assert.deepEqual(G.onceUsed, {});
  const actual = planFoeAction(e, G, rules);
  assert.deepEqual(actual, preview);
  settle(actual);
  assert.deepEqual(G.onceUsed, { whistle: true });
}
