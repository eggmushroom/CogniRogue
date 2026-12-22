/** 卡库检查：形状、精炼和卡牌文案都从可执行的定义派生。 */
import { PACK, BASICS, EFFS, resolveCard, rulesStatic } from '../../src/core';
import type { CardAmount } from '../../src/core';
import { cardRuleOf, dynamicAmount } from '../../src/core/cards/synergy';
import { EMPTY_LINK } from '../../src/core/combat/link';
import { planCardStrike } from '../../src/core/combat/strike';
import { attackForCard, cardAttacks } from '../../src/core/combat/hero-moves';
import { heroStrikeTiming } from '../../src/core/combat/hero-timing';

let fails = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) fails += 1;
};

const basics = [...new Map(BASICS.map((c) => [c.id, c])).values()];
const cards = [...PACK.cards, ...basics];
const attacks = cards.filter(c => c.effects.attack);
ok([['c63', 2], ['c98', 3], ['c102', 2], ['c114', 3]].every(([id, n]) => cardAttacks[id]?.drones === n)
  && !cardAttacks.c08?.drones && !cardAttacks['base:heavy']?.drones,
  '编队牌按预设架数轮流出手，点射与脉冲保持本机发射');
ok(attacks.every(c => {
  const { move } = attackForCard(c.id, c.eff);
  const hits = c.effects.attack!.count + 1;
  let start = 0, prevImpact = -1;
  return Array.from({ length: hits }, (_, i) => heroStrikeTiming(move, hits, i)).every(t => {
    const valid = 0 < t.windup && t.windup < t.release && t.release < t.impact && t.release < t.gap
      && t.hold < t.recovery && start + t.impact > prevImpact;
    prevImpact = start + t.impact;
    start += t.gap;
    return valid;
  });
}), '每段先蓄力再发射，允许齐射弹道重叠，实际命中仍严格有序');
const shot = heroStrikeTiming('volley', 3, 0);
const heavy = heroStrikeTiming('hammer', 1, 0);
ok(heavy.windup > shot.windup && heavy.release - heavy.windup < heavy.windup / 2
  && heroStrikeTiming('volley', 3, 1).impact < shot.impact && heroStrikeTiming('volley', 6, 0).impact === shot.impact,
  '重击慢蓄快放，连续射击只加速追击');
const laser = heroStrikeTiming('laser', 3, 0);
const follow = heroStrikeTiming('laser', 3, 1);
ok(shot.windup >= 220 && shot.release - shot.windup >= 70 && laser.release - laser.windup >= 200
  && laser.gap + follow.impact - laser.impact === follow.gap && follow.gap < 80,
  '点射先架稳，激光先聚能，编队错峰命中');
ok((['laser','pulse','volley'] as const).every(move => {
  const duration = (hits: number) => {
    let elapsed = 0;
    for (let i = 0; i < hits; i++) {
      const t = heroStrikeTiming(move, hits, i);
      elapsed += i === hits - 1 ? t.impact : t.gap;
    }
    return elapsed;
  };
  return duration(6) <= duration(2) + 100 && duration(6) < 850;
}), '六路脉冲、激光与阵列齐射共用一次起势，六发不比双发多等一轮');
ok(!attackForCard('c67', 'pierce', 1).drones && [2, 3, 4, 6].every(hits =>
  attackForCard('c105+', 'pierce', hits).drones === Math.min(4, hits))
  && attackForCard('c113', 'pierce', 3).ward === true && !cardAttacks.c105?.drones,
  '单束从本机发射，多束按实际段数编队，精炼不改原牌配置');
ok([['c24', 3], ['c24+', 4], ['c24+', 6]].every(([id, hits]) => {
  const style = attackForCard(String(id), 'drain', Number(hits));
  return style.siphon && style.move === 'laser' && style.drones === Math.min(Number(hits), 4);
}) && !cardAttacks.c105?.siphon && ['c60', 'c66', 'c77'].every(id => cardAttacks[id]?.move === 'draw'),
  '再生连击按段数编队汲取，普通激光与其他回收牌保持原动作');
const missing = attacks.filter(c => !cardAttacks[c.id] || attackForCard(c.id, c.eff) !== cardAttacks[c.id]
  || attackForCard(c.id + '+', c.eff) !== cardAttacks[c.id]);
ok(!missing.length && Object.keys(cardAttacks).length === attacks.length,
  `每张攻击牌均有明确动作，精炼后与原牌一致（${attacks.length} 种）${missing.map(c => c.name).join('、')}`);
ok(cardAttacks['base:heavy']?.move === 'pulse' && cardAttacks.c26?.move === 'ram'
  && cardAttacks.c36?.move === 'bash' && ['c84', 'c32'].every(id => cardAttacks[id]?.ward && cardAttacks[id]?.move === 'reflect')
  && ['c17', 'c70'].every(id => cardAttacks[id]?.sample && cardAttacks[id]?.move === 'probe'),
  '脉冲、冲撞、盾击、反射和探针采样各用对应动作');
ok(new Set(cards.map((c) => c.id)).size === cards.length
  && new Set(cards.map((c) => c.name)).size === cards.length, `牌的 ID 与名称均唯一（${cards.length} 种）`);
ok(PACK.cards.every((c) => c.kind === 'knowledge'), '奖励卡池只有知识卡');
ok(Object.keys(EFFS).every((k) => PACK.cards.some((c) => c.eff === k)), '六种美术样式仍在使用');
ok(basics.every((c) => Object.keys(c.effects).length === 1 && !cardRuleOf(c)), '基础牌只做一件事');

const nat = (n: number) => Number.isInteger(n) && n >= 0;
const pos = (n: number) => nat(n) && n > 0;
function validAmount(a?: CardAmount) {
  return a === undefined || (typeof a === 'number' ? nat(a)
    : nat(a.base ?? 0) && pos(a.every ?? 1) && pos(a.per ?? 1));
}
const invalid = cards.filter(({ effects: e }) =>
  (e.attack && (!pos(e.attack.count) || !validAmount(e.attack.damage) || !nat(e.attack.drain ?? 0)))
  || !validAmount(e.block)
  || [e.draw, e.heal, e.edge, e.selfHp, e.prepare?.addDamage, e.prepare?.extraHits].some((v) => !nat(v ?? 0))
  || !pos(e.prepare?.blockMultiplier ?? 1) || !pos(e.prepare?.damageMultiplier ?? 1));
ok(!invalid.length, `次数是正整数，效果都有合法数值${invalid.length ? '：' + invalid.map((c) => c.name).join('、') : ''}`);

const rules = rulesStatic([]);
const seed = {
  ...EMPTY_LINK, block: 8, drawnThisTurn: 7, strikesThisTurn: 6, selfPaidThisTurn: 4,
  drawnThisBattle: 20, selfPaidThisBattle: 8,
  cardPlays: Object.fromEntries(cards.map((c) => [c.id, 2])),
};
const flat = cards.filter((c) => {
  const { out, grant, edge } = planCardStrike(c, seed, rules);
  return !out.hits.length && !out.blk && !out.draw && !out.heal && !grant && !edge;
});
ok(!flat.length, '没有没有产出的牌');

const signature = new Map<string, string>();
const duplicates: string[] = [];
for (const c of PACK.cards) {
  const e = c.effects;
  const { out, grant, edge } = planCardStrike(c, EMPTY_LINK, rules);
  const { key: _art, ...value } = out;
  const sig = JSON.stringify([value, grant, edge, dynamicAmount(e.attack?.damage), dynamicAmount(e.block)]);
  if (signature.has(sig)) duplicates.push(`${signature.get(sig)}/${c.name}`);
  signature.set(sig, c.name);
}
ok(!duplicates.length, `知识卡不存在同效果换名牌${duplicates.length ? '：' + duplicates.join('、') : ''}`);

const stat = (id: string) => {
  const { out, grant, edge } = planCardStrike(resolveCard(id, 0), seed, rules);
  return out.hits.reduce((n, h) => n + h, 0) + out.blk + out.heal * 2 + out.healPer * out.hits.length
    + out.draw * 3 - out.selfHp * 2 + edge * 4
    + (grant ? grant.add + (grant.mul - 1) * 5 + grant.hits * 3 + ((grant.guardMul ?? 1) - 1) * 5 : 0);
};
const deadUp = cards.filter((c) => !c.up || stat(c.id + '+') <= stat(c.id));
ok(!deadUp.length, `每张牌精炼都有可执行的提升${deadUp.length ? '：' + deadUp.map((c) => c.name).join('、') : ''}`);
const stateful = cards.filter((c) => dynamicAmount(c.effects.attack?.damage) || dynamicAmount(c.effects.block)
  || c.effects.edge || c.effects.prepare);
ok(stateful.every((c) => cardRuleOf(c)), `读写战场资源的规则由单张牌的字段生成（${stateful.length} 张）`);

console.log(fails ? `\n✗ 卡表检查 ${fails} 项失败` : '\n✓ 卡表检查通过');
process.exitCode = fails ? 1 : 0;
