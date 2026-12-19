import assert from 'node:assert/strict';
import { BAL, LINK_POWER, G, defOf, planCardStrike, rulesStatic } from '../../src/core';
import { attackOf, planFoeAction } from '../../src/core/combat/foe-plan';
import { EMPTY_LINK } from '../../src/core/combat/link';
import { modified } from '../../src/core/model/modifiers';
import { battle } from './fixture';

// 同一阶段只在最后保底；来源调换顺序不应改变加乘结果。
{
  const changes = [{ add: -8 }, { mul: 2 }, { add: 6, mul: 3 }];
  assert.equal(modified(5, ...changes), 18);
  assert.equal(modified(5, ...changes.reverse()), 18);
  assert.equal(modified(5, { add: -8 }), 0);
  assert.equal(modified(5, { mul: 0 }), 0);
}

// 单张混合牌：重复扩展原有段数和盾；蓄势追加的段数、宝物格挡和自伤各算一次。
{
  const card = {
    ...defOf('base:strike'),
    effects: { attack: { damage: 3, count: 2 }, block: 4, selfHp: 3 },
  };
  const boost = { add: 4, mul: 2, hits: 1, guardMul: 3 };
  const state = { ...EMPTY_LINK, edge: 2, nextBoost: boost };
  const rules = rulesStatic(['press', 'code', 'ink']);
  const { out, next } = planCardStrike(card, state, rules, 2);
  assert.deepEqual(out.hits, Array(5).fill((3 + BAL.pressAtk + 2 + 4) * 2));
  assert.equal(out.blk, (4 * 2 + BAL.codeBlk) * 3);
  assert.equal(out.selfHp, Math.max(0, 3 - LINK_POWER.selfHpCut));
  assert.equal(next, null);

  const empty = planCardStrike({ ...card, effects: { attack: { damage: 0, count: 1 } } }, state, rules);
  assert.deepEqual(empty.out.hits, []);
  assert.equal(empty.out.blk, 0);
  assert.equal(empty.out.selfHp, 0);
  assert.deepEqual(empty.next, boost);
}

// 敌方意图先计每段，再计整次攻击。减伤发生在拆段前，玩家的格挡只抵一次。
{
  const e = battle(1, 'shard');
  e.moves = [{ k: 'atk', add: 1, times: 3 }];
  e.dmg = 7;
  e.mech = 'reviewer';
  e.mechV = 5;
  G.turn = 2;
  G.block = 6;
  G.powers = ['seal', 'nightlight'];
  const rules = rulesStatic(G.powers);
  assert.deepEqual(attackOf(e, G), { per: 8, times: 3, total: 29 });
  const plan = planFoeAction(e, G, rules);
  const total = 29 - BAL.sealCut - BAL.nightCut;
  const per = Math.floor(total / 3);
  assert.deepEqual(plan.hits.map(h => h.raw), [per, per, total - 2 * per]);
  assert.equal(plan.hits.reduce((n, h) => n + h.dealt, 0), total - 6);
  assert.deepEqual(plan.uses, ['seal']);
  assert.equal(G.block, 6);
}
