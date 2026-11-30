/** 卡库检查：形状、精炼和卡牌文案都从可执行的定义派生。 */
import { PACK, BASICS, EFFS } from '../src/core';
import type { CardAmount } from '../src/core';
import { cardRuleOf, dynamicAmount } from '../src/core/cards/synergy';
import { EMPTY_LINK } from '../src/core/combat/link';
import { planCardStrike } from '../src/core/combat/strike';

let fails = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) fails += 1;
};

const basics = [...new Map(BASICS.map((c) => [c.id, c])).values()];
const cards = [...PACK.cards, ...basics];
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

const seed = {
  ...EMPTY_LINK, block: 8, drawnThisTurn: 7, strikesThisTurn: 6, selfPaidThisTurn: 4,
  drawnThisBattle: 20, selfPaidThisBattle: 8,
  cardPlays: Object.fromEntries(cards.map((c) => [c.id, 2])),
};
const flat = cards.filter((c) => {
  const { out, grant, edge } = planCardStrike(c.id, {}, seed);
  return !out.hits.length && !out.blk && !out.draw && !out.heal && !grant && !edge;
});
ok(!flat.length, '没有没有产出的牌');

const signature = new Map<string, string>();
const duplicates: string[] = [];
for (const c of PACK.cards) {
  const e = c.effects;
  const { out, grant, edge } = planCardStrike(c.id, { noBoost: true });
  const { key: _art, ...value } = out;
  const sig = JSON.stringify([value, grant, edge, dynamicAmount(e.attack?.damage), dynamicAmount(e.block)]);
  if (signature.has(sig)) duplicates.push(`${signature.get(sig)}/${c.name}`);
  signature.set(sig, c.name);
}
ok(!duplicates.length, `知识卡不存在同效果换名牌${duplicates.length ? '：' + duplicates.join('、') : ''}`);

const stat = (id: string) => {
  const { out, grant, edge } = planCardStrike(id, {}, seed);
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
