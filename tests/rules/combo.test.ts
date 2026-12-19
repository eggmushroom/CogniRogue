import { BAL } from '../../src/core/model';
import {
  G, answer, cancelPanel, endTurn, submitCombo, toggleCard, drawCards, JUNK_ID, onFx, setScheduler, panelOf,
  answerHistory, judgeAnswer, advanceAnswer, COMBO_STAMP_MS, COMBO_SWEEP_MS, comboSweepGap,
} from '../../src/core';
import { ok, playCorrectAt, battle } from './fixture';

function combatClock() {
  const scheduled: { at: number; fn: () => void }[] = [];
  let clock = 0;
  setScheduler((ms, fn) => { scheduled.push({ at: clock + ms, fn }); });
  const tick = () => {
    scheduled.sort((a, b) => a.at - b.at);
    const { at, fn } = scheduled.shift()!;
    clock = at;
    fn();
  };
  return {
    tick,
    get now() { return clock; },
    get pending() { return scheduled.length; },
    drain() { while (scheduled.length) tick(); },
  };
}

// 连招顺序、抽牌和体力耗尽
{
  const e = battle(1, 'shard');
  e.hp = e.maxHp = 999;
  e.mech = undefined;
  e.moves = [{ k: 'def', v: 0 }];
  G.powers = [];
  G.block = 0;
  G.hand = ['base:guard', 'base:strike', 'c52', 'base:strike', 'base:guard', 'c91', 'base:guard', 'base:strike'];
  G.draw = ['base:strike', 'base:guard', 'base:strike', 'base:guard', 'base:strike'];
  G.discard = [];
  const order = [7, 4, 1, 0, 3]; // 攻 → 挡 → 攻 → 挡 → 攻，多个同 id 的副本。
  const pickedCount = () => Object.values(G.qPicked).reduce((n, count) => n + count, 0);
  const slot = () => panelOf('question')?.idx;
  const response = (right: boolean) => {
    const { view } = panelOf('question')!;
    answer(right ? view.answer : (view.answer + 1) % view.options.length);

  };
  const select = (indices: number[]) => {
    if (!indices.every(toggleCard) || !submitCombo()) throw new Error('选牌或提交失败');
  };

  const q0 = pickedCount();
  const turn0 = G.turn;
  const hp0 = G.hp;
  const records = () => answerHistory().filter((r) => r.type === 'answer' && r.runId === G.runId).length;
  toggleCard(4);
  toggleCard(4);
  order.forEach((idx) => toggleCard(idx));
  ok(G.selected.join(',') === order.join(',') && pickedCount() === q0 && G.stamina === 5,
    '点选、撤选、重选只改变顺序，不耗体力、不发题');
  ok(submitCombo() && slot() === 7 && pickedCount() === q0 + 1, '提交后只发第一道题');
  const first = panelOf('question');
  cancelPanel();
  endTurn();
  ok(!toggleCard(2) && !submitCombo() && panelOf('question') === first && G.turn === turn0,
    '连招提交后锁定，不能换牌、取消题目或提前结束回合');

  response(false);
  ok(slot() === 4 && G.stamina === 4 && G.hand.length === 8,
    '答错立即扣体力，暂不移除卡牌');
  response(true);
  ok(slot() === 1 && G.block === 0 && e.hp === 999, '答对时不结算格挡，仍能定位正确副本');
  response(false);
  ok(slot() === 0, '后续题保持提交时的手牌下标');
  response(false);
  response(true);
  ok(!G.combo && G.stamina === 2 && G.runOk === 2 && G.runBad === 3 && G.hp === hp0
    && G.block === 6 && e.hp === 995 && G.hand.join(',') === 'c52,c91,base:guard',
    '八选五、错三题：仅两张牌生效，剩三张手牌和两点体力');

  select([2, 0, 1]);
  response(true);
  response(true);
  response(true);
  ok(!G.combo && G.stamina === 2 && G.hand.length === 5 && G.draw.length === 0
    && G.spentCards.length === 8 && !G.discard.length && G.block === 15,
    '一盾两抽全对：正好抽五张，格挡结算，体力不变');
  ok(drawCards(1) === 0, '抽牌堆见底时不能把本回合已结算的牌洗回来');

  const q8 = pickedCount();
  const moveBefore = e.mv;
  G.hand.push('base:guard'); // 留一张可出牌，验证体力耗尽不会自动清掉它。
  select([0, 1, 2, 3, 4]);
  const last = G.combo!;
  response(false);
  ok(G.stamina === 1 && G.turn === turn0 && G.hand.length === 6, '答题阶段立即显示体力消耗');
  response(false);
  ok(!G.combo && !G.busy && last.cards.map((c) => c.result).join(',') === 'wrong,wrong,skipped,skipped,skipped'
    && pickedCount() === q8 + 2 && records() === 10 && G.turn === turn0 && G.stamina === 0
    && G.hand.join() === 'base:guard' && e.mv === moveBefore
    && G.runOk === 5 && G.runBad === 5,
    '体力耗尽后跳过剩余三题，保留未选手牌，敌人不行动');
  ok(!toggleCard(0) && !submitCombo(), '体力耗尽后不能继续选牌或提交');
  endTurn();
  ok(G.turn === turn0 + 1 && G.stamina === 5 && e.mv === moveBefore + 1, '手动结束后敌人才行动，并恢复下一回合体力');

  G.hand = [JUNK_ID, 'base:guard'];
  ok(!toggleCard(0), '杂念不可选');
  select([1]);
  response(true);
  ok(!G.combo && G.turn === turn0 + 1 && G.stamina === 5, '可以只出一张基础牌，答对不耗体力');
  endTurn();
  ok(G.turn === turn0 + 2, '只剩不可出牌时可以主动结束回合');
}

{
  const e = battle(1, 'shard');
  e.mech = 'bulwark';
  e.mechV = 2;
  G.powers = ['eraser', 'gluepot'];
  G.block = 0;
  G.hand = ['base:strike', 'c84', 'base:guard', 'base:guard'];
  const clock = combatClock();
  const acted: number[] = [];
  const off = onFx((event) => {
    if (event.t === 'cardCommit' && !event.wrong) acted.push(G.combo!.at);
  });
  try {
    [2, 0, 1].forEach(toggleCard);
    submitCombo();
    playCorrectAt(2);
    const panel = panelOf('question')!;
    const wrong = (panel.view.answer + 1) % panel.view.options.length;
    const records = G.runAnswers.length;
    judgeAnswer(wrong);
    judgeAnswer(panel.view.answer);
    ok(panelOf('question') === panel && G.stamina === 4 && G.runAnswers.length === records + 1
      && G.combo?.cards[1].result === 'wrong' && !clock.pending && !acted.length,
      '错题停留，不能重复作答、重复扣体力或自动推进');
    advanceAnswer();
    advanceAnswer();
    playCorrectAt(1);
    const line = G.combo!;
    const verdicts = [];
    let untouched = true;
    while (line.phase === 'stamp' && clock.pending) {
      verdicts.push(line.cards[line.at].result);
      untouched &&= e.hp === 999 && !e.block && !G.block && G.stamina === 4 && !acted.length;
      clock.tick();
    }
    ok(verdicts.join() === 'right,wrong,right' && untouched && line.phase === 'filter' && !acted.length,
      '整组依次盖章再筛掉错牌，期间不重复扣体力、不提前发动牌效');
    clock.drain();
    ok(acted.join() === '0,2' && !line.cards[1].applied && G.stamina === 4
      && G.block === 6 + BAL.eraserBlock && e.hp === 999 - G.block + 2
      && G.hand.join() === 'base:guard,base:strike' && G.spentCards.join() === 'base:guard,c84',
      '只打对牌且保留原顺序；错牌仍触发橡皮、敌方格挡和胶水壶，不重复弃置');
  } finally {
    off();
    setScheduler((_, fn) => fn());
  }
}

{
  const e = battle(1, 'shard');
  e.mech = undefined;
  e.moves = [{ k: 'def', v: 0 }];
  G.powers = [];
  G.hand = Array(5).fill('base:strike');
  const count = G.hand.length;
  const turn = G.turn;
  const move = e.mv;
  const hp = G.hp;
  const clock = combatClock();
  try {
    if (!G.hand.every((_, i) => toggleCard(i)) || !submitCombo()) throw new Error('全错连招无法提交');
    for (let i = 0; i < count; i += 1) {
      const { view } = panelOf('question')!;
      answer((view.answer + 1) % view.options.length);
    }
    const line = G.combo!;
    while (line.phase === 'stamp' && clock.pending) clock.tick();
    ok(line.phase === 'filter' && clock.now === count * COMBO_STAMP_MS && G.busy && G.stamina === 0,
      '全错连招按顺序盖章后错牌离场，体力在答题时已扣完');
    endTurn();
    ok(G.turn === turn && e.mv === move && G.busy, '错牌离场时的结束回合点击不生效');

    const filterStarted = clock.now;
    while (line.phase === 'filter' && clock.pending) clock.tick();
    const flight = COMBO_SWEEP_MS + comboSweepGap(count) * (count - 1);
    ok(line.phase === 'discard' && clock.now - filterStarted >= flight && clock.now - filterStarted <= flight + 80,
      '错牌飞完后进入按槽位收牌，不为每张普通失误排队等待');
    clock.drain();
    ok(!G.combo && !G.busy && clock.now - filterStarted <= flight + 150
      && G.stamina === 0 && G.runBad === count && G.cardsThisTurn === 0 && G.hp === hp && e.hp === 999
      && G.hand.length === 0 && G.spentCards.length === count && G.turn === turn && e.mv === move,
      '全错且空手也在离场后及时解锁，并留在当前回合等待手动结束');
    endTurn();
    clock.drain();
    ok(G.turn === turn + 1 && e.mv === move + 1, '点结束回合后才触发敌方行动');
  } finally {
    setScheduler((_, fn) => fn());
  }
}

// 在起手和命中之间切换战斗，旧计时器不应写入新战斗。
{
  const clock = combatClock();
  try {
    const first = battle(1, 'shard');
    G.hand = ['base:strike'];
    playCorrectAt(0);
    while (clock.pending && !G.combo?.cards[0].applied) clock.tick();
    ok(!!G.combo?.cards[0].applied && first.hp === 999 && clock.pending > 0, '攻击起手时伤害仍未落地');
    const next = battle(1, 'shard');
    clock.drain();
    ok(next.hp === 999 && !G.combo && !G.busy, '上一场已起手的牌不会命中新敌人');

    next.moves = [{ k: 'atk' }];
    G.turn = 2;
    endTurn();
    ok(G.busy && clock.pending > 0, '敌人已出手但尚未命中');
    battle(1, 'shard');
    const { hp, block, hand } = G;
    clock.drain();
    ok(G.turn === 1 && G.hp === hp && G.block === block && G.hand === hand && !G.busy,
      '旧敌人的命中和收尾不能扣血、换牌或推进新战斗回合');
  } finally {
    setScheduler((_, fn) => fn());
  }
}

{
  const e = battle(1, 'shard');
  e.hp = 1;
  e.mech = undefined;
  G.powers = [];
  G.hand = ['base:guard', 'base:strike'];
  toggleCard(1);
  toggleCard(0);
  submitCombo();
  const line = G.combo!;
  playCorrectAt(1);
  ok(e.hp === 1 && panelOf('question')?.idx === 0, '即使首牌可以击杀，也先完成所有答题');
  playCorrectAt(0);
  ok(e.hp <= 0 && line.cards[1].result === 'right' && G.cardsThisTurn === 1
    && G.runOk === 2 && G.runBad === 0 && G.spentCards.length === 2,
    '击杀后剩余已答牌仍有结果且一起弃置，但不会再执行效果');
}

{
  const damageWithOrder = (order: number[]) => {
    const e = battle(1, 'shard');
    e.mech = undefined;
    G.powers = [];
    G.block = 0;
    G.hand = ['base:guard', 'c84'];
    order.forEach(toggleCard);
    submitCombo();
    playCorrectAt(order[0]);
    playCorrectAt(0);
    return 999 - e.hp;
  };
  ok(damageWithOrder([0, 1]) === 6 && damageWithOrder([1, 0]) === 0,
    '盾 → 铸甲为刃比倒序多打 6 点：连招按上一张结算后的实时状态计算');
}
