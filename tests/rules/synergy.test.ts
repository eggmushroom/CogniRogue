import { BAL, LINK_POWER } from '../../src/core/model';
import type { PowerId } from '../../src/core/model';
import {
  G, answer, defOf, endTurn, submitCombo, toggleCard, startBattle, startTurn, usePower, lastFeedback,
  onFx, planStrike, panelOf,
} from '../../src/core';
import { cardRuleOf } from '../../src/core/cards/synergy';
import { ok, battle } from './fixture';

// 资源联动：加算、乘算、段数，以及换序
{
  const setup = (hand: string[], powers: PowerId[] = []) => {
    const e = battle(1, 'shard');
    e.mech = undefined;
    G.powers = powers;
    G.block = 0;
    G.drawnThisTurn = 0;
    G.drawnThisBattle = G.hand.length;
    G.hand = hand;
    G.draw = [];
    G.discard = [];
    return e;
  };
  const play = (slots: number[], right = slots.map(() => true)) => {
    if (!slots.every(toggleCard) || !submitCombo()) throw new Error('联动测试无法提交');
    right.forEach((good) => {
      const { view } = panelOf('question')!;
      answer(good ? view.answer : (view.answer + 1) % view.options.length);
    });
  };

  // 机制覆盖：block, source.block
  let e = setup(['c84', 'c93']);
  play([1, 0]);
  ok(e.hp === 991 && G.block === 8, '合页 → 铸甲为刃：8 点格挡转成 8 伤，格挡不消耗');
  e = setup(['c84', 'c93']);
  play([0, 1]);
  ok(e.hp === 999 && G.block === 8, '倒序没有额外惩罚：铸甲先按当时的 0 格挡结算');

  const hits = () => lastFeedback()?.hits ?? [];
  const expectHits = (per: number, count: number) => hits().length === count && hits().every((h) => h === per);
  // 机制覆盖：attack.damage, attack.count, prepare.extraHits
  setup(['c94']);
  play([0]);
  ok(expectHits(3, 5), '五页飞刃单独打是 3×5');
  setup(['c97', 'c94']);
  play([0, 1]);
  ok(expectHits(3, 6), '添锋只多一段，五页飞刃打 3×6');

  e = setup(['c85', 'c97', 'c94']);
  play([0, 1, 2], [false, true, true]);
  ok(expectHits(3, 6) && e.hp === 981, '续火答错没有翻倍，添锋仍追加一段');

  e = setup(['c00', 'c85', 'c02', 'c96']);
  e.block = 5;
  play([0, 1, 2, 3]);
  ok(e.hp === 988 && e.block === 0 && G.block === 32 && !G.nextBoost,
    '攻击造成 16 伤，被挡 5 点；格挡倍率独立兑现为 32');

  e = setup(['c97', 'c19']);
  play([0, 1]);
  ok(expectHits(5, 4) && e.hp === 979, '三缸活塞替换高单段落锤：追加脉冲仍完整追加一段，合计 20 伤');

  for (const start of [['c85', 'c97'], ['c97', 'c85']]) {
    const ids = [...start, 'c84', 'c94'];
    e = setup(ids);
    play([0, 1, 2, 3]);
    ok(expectHits(6, 6) && !G.nextBoost && G.block === 0 && e.hp === 963,
      `${start.join(' → ')}：零伤铸甲不消耗蓄势，两个独立放大器可交换，实战一致打 6×6`);
  }

  e = setup(['c85', 'c97', 'base:strike', 'c94']);
  play([0, 1, 2, 3], [true, true, false, true]);
  ok(expectHits(6, 6) && e.hp === 963 && G.stamina === BAL.staminaPerTurn - 1,
    '答错的攻击不生产伤害、也不消费已经积累的蓄势');
  setup(['c85', 'c97', 'base:strike', 'c94']);
  play([0, 1, 2, 3]);
  ok(expectHits(3, 5), '若基础斩击成功先打，它兑现蓄势；玩家要选择把蓄势给谁');

  // 机制覆盖：prepare.addDamage, prepare.damageMultiplier
  setup(['c85', 'c85', 'c33', 'c100', 'c97', 'c94']);
  play([0, 1, 2, 3, 4, 5]);
  ok(expectHits(44, 6), '同轴相加／相乘：(+3 +5) 后 ×2 ×2，段数单独累加');

  setup(['c85', 'c97', 'c94']);
  play([0]);
  play([0]);
  G.turn += 1;
  startTurn();
  G.hand = ['c94'];
  play([0]);
  ok(expectHits(6, 6), '蓄势跨批和回合保留，兑现时清空');

  setup(['c97', 'c17']);
  G.draw = ['base:guard', 'base:guard'];
  play([0, 1]);
  ok(expectHits(4, 3) && G.hand.length === 1 && G.draw.length === 1,
    '追加段数不重复抽牌');
  setup(['c97', 'c88']);
  const hp = G.hp;
  play([0, 1]);
  ok(expectHits(5, 2) && G.hp === hp - 3 && G.block === 3,
    '追加段数不重复格挡或自伤');
  setup(['c97', 'c94'], ['brush']);
  usePower('brush');
  play([0, 1]);
  ok(expectHits(3, 6), '已花掉的毛笔不会影响添锋');
  setup(['c97', 'c94'], ['brush']);
  play([0]);
  ok(planStrike('c94').hits.length === 7, '毛笔让添锋多给一段蓄势，下一张五页飞刃打 7 段');
  setup(['c110', 'base:guard', 'c94'], ['brush', 'seed']);
  play([0]);
  ok(planStrike('c94').hits[0] === 3 + 12 + LINK_POWER.guardAdd
    && planStrike('base:guard').blk === planStrike('base:guard', { noBoost: true }).blk * 9,
    '毛笔的蓄势固定值相加、倍率相乘，种纸加伤只触发一次');
  setup(['c97+', 'c94'], ['brush', 'ribbon']);
  play([0]);
  ok(planStrike('c94').hits.length === 5 + 4 + LINK_POWER.extraHits,
    '毛笔重复精炼添锋的段数，缎带只触发一次');
  setup(['c85', 'c94'], ['brush']);
  play([0, 1]);
  ok(expectHits(12, 5), '毛笔重复续火的伤害倍率，下一张攻击变为四倍伤害');
  setup(['c73', 'c94'], ['brush']);
  const beforeBrush = G.hp;
  play([0, 1]);
  ok(G.edge === 6 && G.hp === beforeBrush - 3 && expectHits(9, 5),
    '毛笔重复锋芒毕露的锋芒收益，自伤只扣一次');
  setup(['c94'], ['brush']);
  G.nextBoost = { hits: 1, mul: 1, add: 0 };
  play([0]);
  ok(expectHits(3, 11), '毛笔重复基础五段，预先存下的额外一段随后只加一次');
  setup(['c97+', 'c94'], ['ribbon']);
  play([0, 1]);
  ok(expectHits(3, 8) && cardRuleOf(defOf('c97+')).includes('次数 +2'),
    '添锋精炼给 +2，缎带再加 1，卡面精炼文字同源');

  // 机制覆盖：draw
  e = setup(['c92', 'c84'], ['syllabus', 'mirrorcard', 'margin']);
  G.draw = ['base:guard'];
  play([0, 1]);
  ok(e.hp === 999 - LINK_POWER.drawBlock && G.block === LINK_POWER.drawBlock
    && expectHits(LINK_POWER.drawBlock, 1),
  '课表只按实际抽到的牌给格挡，格挡可转伤害');
  setup(['c92'], ['syllabus', 'mirrorcard']);
  G.draw = Array(4).fill('base:guard');
  play([0]);
  ok(G.block === 2 * LINK_POWER.drawBlock && G.hand.length === 2 + BAL.answerDraw,
    '课表不计双面镜额外抽牌');
  setup(['c85', 'c93', 'c94'], ['seed']);
  play([0, 1, 2]);
  ok(expectHits((3 + LINK_POWER.guardAdd) * 2, 5), '种纸把盾牌变成加伤来源，再一起乘算');
  setup(['c88'], ['ink']);
  const inkHp = G.hp;
  play([0]);
  ok(G.hp === inkHp - (3 - LINK_POWER.selfHpCut), '墨水瓶只降低卡牌自伤');

  // 机制覆盖：attack.pierce
  e = setup(['base:strike', 'c07']);
  e.block = 9;
  play([0]);
  ok(e.hp === 999 && e.block === 5 && lastFeedback()?.absorbed === 4, '普通攻击自然打掉格挡，无需独立卸甲');
  play([0]);
  ok(e.hp === 990 && e.block === 5, '穿甲探针直接伤血，不同时削减格挡');

  // 机制覆盖：prepare.blockMultiplier
  e = setup(['c00', 'c85', 'base:strike', 'c93', 'c84']);
  play([0, 1, 2, 3, 4]);
  ok(e.hp === 975 && G.block === 16 && expectHits(16, 1) && !G.nextBoost,
  '架盾与续火独立消费：斩击用翻倍，合页叠 16 挡，最后铸甲打 16');
  setup(['c00', 'c93', 'base:guard']);
  play([0, 1, 2], [true, false, true]);
  ok(G.block === 12 && !G.nextBoost, '答错的盾不消费格挡倍率');

  // 机制覆盖：edge, source.strikes
  e = setup(['c23', 'c94', 'c47']);
  e.block = 12;
  const rawHits: number[] = [];
  const stop = onFx((ev) => { if (ev.t === 'dmg') rawHits.push(ev.n + ev.absorbed); });
  try { play([0, 1, 2]); } finally { stop(); }
  ok(rawHits.join(',') === '5,5,5,5,5,16'
    && expectHits(16, 1) && G.strikesThisTurn === 6 && G.edge === 2 && e.hp === 970,
  '开刃每次 +2；被盾挡住的打击也计入收刀式');
  G.turn += 1;
  startTurn();
  ok(G.edge === 0 && G.strikesThisTurn === 0 && G.selfPaidThisTurn === 0, '锋芒、打击计数、自伤计数回合重置');

  // 机制覆盖：selfHp, source.selfPaid
  e = setup(['c91', 'c53']);
  play([0, 1]);
  ok(G.selfPaidThisTurn === 2 && e.hp === 987 && expectHits(12, 1),
    '以伤换页的 2 点实际自伤被血账清算转化为 6 伤');
  e = setup(['c91', 'c53'], ['ink']);
  play([0, 1]);
  ok(G.selfPaidThisTurn === 0 && G.selfPaidThisBattle === 0 && e.hp === 993,
    '自伤被墨水瓶免掉时，回合和整场都不增长血账');

  // 机制覆盖：source.drawn
  e = setup(['c92', 'c83']);
  G.draw = ['base:guard', 'base:guard'];
  play([0, 1]);
  ok(e.hp === 994 && G.drawnThisTurn === 2, '博览强记读取实际抽到的两张牌');

  // 机制覆盖：source.battleDrawn, source.battleSelfPaid
  e = setup(['c91', 'c114']);
  e.dmg = 1;
  e.moves = [{ k: 'atk' }];
  G.draw = Array(8).fill('base:guard');
  const battleHp = G.hp;
  play([0]);
  endTurn();
  ok(G.turn === 2 && G.drawnThisTurn === 5 && G.drawnThisBattle === 13 && G.hp === battleHp - 3
    && G.selfPaidThisTurn === 0 && G.selfPaidThisBattle === 2,
    `增长跨回合保留：主动抽三张加起手五张；仅记录卡牌损失的两点生命（turn=${G.turn}, draw=${G.drawnThisTurn}/${G.drawnThisBattle}, hp=${G.hp}/${battleHp - 3}, paid=${G.selfPaidThisTurn}/${G.selfPaidThisBattle}）`);
  ok(cardRuleOf(defOf('c114')).includes('本场战斗') && cardRuleOf(defOf('c103')).includes('本场战斗')
    && cardRuleOf(defOf('c83')).includes('本回合'), '整场计数与旧的回合计数在卡面上清楚区分');
  G.hand = ['c114', 'c103'];
  G.draw = ['base:guard'];
  G.discard = [];
  e.mech = 'thorns';
  e.mechV = 2;
  play([0]);
  const allBattleHits = lastFeedback()?.hits ?? [];
  ok(allBattleHits.length === 6 && allBattleHits.every(n => n === 9)
    && G.drawnThisBattle === 14 && G.selfPaidThisBattle === 2 && G.hp === battleHp - 5,
    `万卷归一读取上一回合抽牌留下的整场累计；本牌结算后抽到的牌不追溯加进伤害（hits=${allBattleHits}, draw=${G.drawnThisBattle}, paid=${G.selfPaidThisBattle}, hp=${G.hp}/${battleHp - 5}）`);
  play([0]);
  ok(e.hp === 927 && expectHits(9, 2) && G.drawnThisBattle === 14 && G.selfPaidThisBattle === 5
    && G.hp === battleHp - 10,
    `高阶卡读取本场先前的实际卡牌自伤；敌方反伤与当前牌自伤在之后结算，不计入当前伤害（enemy=${e.hp}, hits=${lastFeedback()?.hits}, draw=${G.drawnThisBattle}, paid=${G.selfPaidThisBattle}, hp=${G.hp}/${battleHp - 10}）`);
  G.hand = ['c91'];
  play([0], [false]);
  ok(G.drawnThisBattle === 14 && G.selfPaidThisBattle === 5,
    `答错不增加整场抽牌或自伤（draw=${G.drawnThisBattle}, paid=${G.selfPaidThisBattle}）`);
  startBattle(G.node!);
  ok(G.drawnThisBattle === G.drawnThisTurn && G.drawnThisBattle > 0 && G.selfPaidThisBattle === 0,
    '新战斗重置整场累计，从本场首轮实际抽牌开始');

  // 机制覆盖：source.played
  e = setup(['c04', 'c85', 'c86', 'c86']);
  G.draw = ['base:guard'];
  play([0]);
  ok(G.drawnThisTurn === 1 && G.hand.includes('base:guard'), '抽到新牌计入本轮抽牌数');
  play([0]);
  ok(e.hp === 999, '续火本身不造成伤害');
  play([0]);
  ok(expectHits(8, 1) && e.hp === 991, '第一张叠章享受续火翻倍');
  play([0]);
  ok(expectHits(7, 1) && e.hp === 984 && G.cardPlays.c86 === 2, '第二张叠章只按本场同名卡次数成长');

  // 机制覆盖：heal, attack.drain
  e = setup(['c12', 'c60']);
  G.hp = 40;
  e.block = 9;
  play([0]);
  ok(G.hp === 45 && e.hp === 999, '绷带直接治疗，不依赖攻击');
  play([0]);
  ok(G.hp === 48 && e.hp === 994, '吸血只按打进生命的那一段结算');
}
