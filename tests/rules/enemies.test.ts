import { BAL, FOES, POWERS } from '../../src/core/model';
import type { MapNode } from '../../src/core/model';
import {
  G, answer, askCard, canAsk, endTurn, intentText, skipReward, takeCard, startTurn, openReward,
  openPowerDrop, PACK, startRun, floorOf, isUpgraded, makeFoe, rulesOf, lastFeedback, panelOf, mechAmt,
  mechNote,
} from '../../src/core';
import { ok, panelKind, playCorrectAt, battle } from './fixture';

// 敌人机制


// fog：抽牌 -1
{
  battle(2, 'bookmoth');
  ok(G.drawCut === 1, '蠹蛾：本场抽牌 -1');
  // 再数一次手牌，确认减抽真的落到 drawTo。
  startTurn();
  ok(G.hand.length === BAL.drawPerTurn - 1, `蠹蛾：起手只有 ${G.hand.length} 张（应 ${BAL.drawPerTurn - 1} 张）`);
  G.drawCut = 0;
}

// thorns：反伤
{
  battle(3, 'ghostprint');
  const before = G.hp;
  const strike = PACK.cards.find((card) => card.kind === 'knowledge' && card.eff === 'strike' && typeof card.effects.attack?.damage === 'number' && !card.effects.selfHp)!;
  G.hand = [strike.id];

  const i = 0;
  ok(canAsk(G.hand[i]), '反伤测试固定使用可答的攻击牌');
  askCard(i);
  if (G.panel.k === 'question') answer(G.panel.view.answer);
  ok(!G.busy, '答题结算完成后解除战斗锁');
  ok(G.hp < before, `影印：反伤落地（${before} → ${G.hp}）`);
}

// bulwark：叠甲
{
  const e = battle(4, 'leathercover');
  e.block = 0;
  const i = G.hand.findIndex((c) => canAsk(c));
  if (i >= 0) {
    askCard(i);
    if (G.panel.k === 'question') {
      const v = G.panel.view;
      answer((v.answer + 1) % v.options.length);
    }
    ok(!G.busy, '答错结算完成后解除战斗锁');
  }
  ok(e.block > 0, `皮革封面：答错后它叠了 ${e.block} 格挡`);
}

// haste：伤害递增
{
  const e = battle(4, 'stitchdoll');
  const d0 = e.dmg;
  endTurn();
  ok(e.dmg > d0, `缝线傀儡：攻击 ${d0} → ${e.dmg}`);
}

// leech：只吃答错，回血读 mechV，且不越血线上限。
{
  const e = battle(2, 'grubqueen');
  const cap = mechAmt(e);
  const card = PACK.cards.find((c) => c.kind === 'knowledge')!;

  const missOnce = () => {
    // 每轮先开新回合，清掉上一块答题面板。
    startTurn();

    G.hand[0] = card.id;
    const hp0 = e.hp;
    askCard(0);
    const p0 = G.panel;
    if (p0.k === 'question') answer((p0.view.answer + 1) % p0.view.options.length);
    if (p0.k !== 'question') throw new Error('书蛀母：没弹出题');
    return e.hp - hp0;
  };

  e.hp = e.maxHp - 40;
  ok(missOnce() === cap, `书蛀母：答错回 ${cap} 点`);

  // 差 2 点满血时答错只补到满。
  e.hp = e.maxHp - 2;
  missOnce();
  ok(e.hp === e.maxHp, `书蛀母：回血不越上限（${e.hp}/${e.maxHp}）`);

  // 满血时答错不回血。
  e.hp = e.maxHp;
  ok(missOnce() === 0, '书蛀母：满血时答错不回血');

  // 答对不回血。
  e.hp = e.maxHp - 30;
  const hp1 = e.hp;

  G.hand[0] = card.id;
  askCard(0);
  if (G.panel.k === 'question') answer(G.panel.view.answer);
  ok(e.hp <= hp1, `书蛀母：答对不回血（${hp1} → ${e.hp}）`);
}

// 攻击牌和格挡牌答错都只扣体力、消耗题目，不结算牌效或补抽。
for (const eff of ['pierce', 'guard']) {
  const enemy = battle(1, 'examiner');
  const card = PACK.cards.find(c => c.kind === 'knowledge' && c.eff === eff)!;
  G.hand[0] = card.id;
  const { block, stamina, runBad } = G;
  const { hp } = enemy;
  const hand = G.hand.length, remaining = G.qLeft.length, spent = G.spentCards.length;
  askCard(0);
  const q = panelOf('question');
  if (!q) throw new Error(`${eff} 没有弹题`);
  answer((q.view.answer + 1) % q.view.options.length);
  ok(G.block === block && enemy.hp === hp, `${eff} 答错不补格挡、不造成伤害`);
  ok(G.stamina === stamina - 1 && G.runBad === runBad + 1 && G.qLeft.length === remaining - 1,
    `${eff} 答错扣一点体力，记录一次错误并消耗一道题`);
  ok(G.hand.length === hand - 1 && G.spentCards.length === spent + 1 && G.spentCards.at(-1) === card.id,
    `${eff} 答错不补抽，该牌移出本回合牌池`);
  ok(!G.draw.includes(card.id), `${eff} 答错的牌不会回到抽牌堆`);
  ok(lastFeedback()?.note?.includes('不再参与抽牌') === true, `${eff} 反馈说明牌的去向`);
}

// 多段反馈
// 反馈面板读 fb.parts，其和等于 fb.dmg。
{
  const e = battle(1, 'examiner');
  const chain = PACK.cards.find((c) => c.kind === 'knowledge' && c.eff === 'chain')!;
  G.hand[0] = chain.id;

  e.block = 5;
  askCard(0);
  if (G.panel.k !== 'question') throw new Error('多段测试：没弹题');
  answer(G.panel.view.answer);
  // 答对不再画判定面板，但结果本身还在：段数/伤害从最近一次判定里读。
  const fb = lastFeedback();
  if (!fb) throw new Error('多段测试：没有判定结果');
  const raw = fb.hits.reduce((n: number, x: number) => n + x, 0);
  const parts = fb.parts.reduce((n: number, part: { d: number }) => n + part.d, 0);
  ok(raw > fb.dmg, `多段原始 ${raw} > 实际 ${fb.dmg}（有格挡）`);
  ok(parts === fb.dmg, `parts 相加 ${parts} = 实际 ${fb.dmg}`);
}

// 增益上限
{
  startRun();
  G.powers = POWERS.map((p) => p.id);
  openPowerDrop();
  ok(panelKind() === 'none', `${POWERS.length} 个拿齐后不再开掉落面板（${panelKind()}）`);
  ok(G.powers.length === POWERS.length, `已有的不会被重复塞进来（${G.powers.length} 个）`);
  // 精英战后照给知识卡，跳过增益，不开空面板。
  G.node = { r: 6, i: 0, key: '6:0', col: 1, type: 'elite' } as MapNode;
  openReward();
  skipReward();
  ok(panelKind() === 'none' && G.screen === 'map', '精英奖励走完就回地图，不会开空面板');
}

// 增益叠加
{
  // 索引卡空手 +2，与板书叠加。
  startRun();
  G.powers = ['index'];
  ok(rulesOf({ handLeft: 2 }).draw === BAL.drawPerTurn + BAL.indexDraw,
    `索引卡：空手时抽牌 +${BAL.indexDraw}（${rulesOf({ handLeft: 2 }).draw}）`);
  G.powers = ['board', 'index'];
  ok(rulesOf({ handLeft: 2 }).draw === BAL.drawPerTurn + BAL.boardDraw + BAL.indexDraw,
    `索引卡 + 板书：两个来源叠加（${rulesOf({ handLeft: 2 }).draw}）`);

  // 账本：幕内第一次奖励多一张且直接精炼。
  startRun();
  G.powers = ['ledger'];
  G.onceStage = {};
  // 这里原来写的是 `type: 'battle'` 再套 `as unknown as MapNode`，而 NodeType 里
  // 根本没有 'battle'（是 'fight'）—— 断言让这个错值编译通过、一直没被发现。
  // 去掉断言后 tsc 立刻报出来，这就是「测试里的 as unknown as」的实际代价。
  G.node = { r: 1, i: 0, key: '1:0', col: 1, type: 'fight', next: [] };
  openReward();
  const rw = panelOf('reward')!;
  ok(rw.k === 'reward' && rw.ledger === true
    && rw.cards.length === BAL.rewardPicks + BAL.ledgerPicks,
    `账本：第一次奖励 ${rw.cards.length} 个选项，并标记精炼`);
  const before = G.deck.length;
  takeCard(0);
  ok(isUpgraded(G.deck[before]), `账本：选中的牌直接精炼（${G.deck[before]}）`);

  openReward();
  const rw2 = panelOf('reward')!;
  ok(rw2.k === 'reward' && rw2.ledger !== true,
    '账本：同一幕第二次奖励不再多给，也不再精炼');

  // 折角：第一回合多 2 张。
  battle(1, 'examiner');
  G.powers = ['dogear'];
  G.turn = 1;
  startTurn();
  ok(G.hand.length === BAL.drawPerTurn + BAL.dogearDraw,
    `折角：第一回合手牌 ${G.hand.length} 张（应 ${BAL.drawPerTurn + BAL.dogearDraw}）`);

  // 书签：第一次答对给格挡。
  battle(1, 'examiner');
  G.powers = ['bookmark'];

  G.block = 0;
  G.hand[0] = PACK.cards.find((c) => c.kind === 'knowledge' && typeof c.effects.block === 'number' && c.effects.block > 0)!.id;
  askCard(0);
  if (G.panel.k !== 'question') throw new Error('书签测试：没弹题');
  answer(G.panel.view.answer);
  ok(G.block >= BAL.bookmarkBlock, `书签：第一次答对补 ${BAL.bookmarkBlock} 点格挡（${G.block}）`);
}

// mechV
{
  const e = battle(1, 'examiner');
  e.dmg = 10;
  e.moves = [{ k: 'atk' }];
  e.mv = 0;
  e.mechV = 5;
  G.okThisTurn = 0;
  G.block = 0;
  G.turn = 2;
  G.hp = 70;
  endTurn();
  ok(70 - G.hp === 15, `复习官 mechV=5：实际结算 ${70 - G.hp}（10+5）`);

  const o = battle(5, 'oblivion');
  o.dmg = 10;
  o.moves = [{ k: 'atk' }];
  o.mv = 0;
  G.topicWrong = { '基础动词': 1 };
  G.topOkTopic = null;
  G.okThisTurn = 0;
  G.block = 0;
  G.turn = 2;
  G.hp = 70;
  endTurn();
  ok(70 - G.hp === 14, `遗忘：实际结算 ${70 - G.hp}（10+4）`);
}

// 机制的数字：玩家读到的那句话必须就是结算真正扣的那个数
//
// 这一段的判据不是「文案写对了」，而是「文案里的数和结算落地的是同一个」。
// 穿透曾经写着「无视一半格挡」而实现是固定点数 —— 文案区全绿、结算也全绿，
// 只有玩家对不上账。所以每条机制都要走两步：先算出结算真实发生的量，
// 再要求状态牌那句话里出现同一个数。
{
  /** 从一句话里取出所有整数，用来和结算读数对齐。 */
  const numsIn = (s: string) => (s.match(/-?\d+/g) ?? []).map(Number);

  // 穿透：格挡先减 mechAmt，剩下的才吸收。文案里的数必须等于剪掉的那段。
  {
    const e = battle(3, 'compositor');
    const n = mechAmt(e);
    e.moves = [{ k: 'atk' }];
    e.mv = 0;
    e.dmg = 20;
    G.block = 20;
    G.hp = 70;
    G.turn = 2;
    const note = mechNote(e)!;
    const blockBefore = G.block;
    endTurn();
    // 这一下打完之后，实际吸收的格挡 = 原始格挡 − 被穿透剪掉的 n（伤害没打穿时）。
    const absorbed = Math.min(20 - n, 20);
    ok(70 - G.hp === 20 - absorbed,
      `穿透：格挡 ${blockBefore} 先减 ${n}，这一下实际掉 ${70 - G.hp} 点（应 ${20 - absorbed}）`);
    ok(numsIn(note).includes(n),
      `穿透：状态牌写的是「${note}」，里面有结算用的那个 ${n}`);
    ok(!/一半|减半/.test(note), `穿透：说的是固定点数，不是「一半」（${note}）`);
  }

  // 复习官：答错（本回合没答对）时多挨 mechAmt，文案里的数就是它。
  {
    const e = battle(1, 'examiner');
    const n = mechAmt(e);
    e.moves = [{ k: 'atk' }];
    e.mv = 0;
    e.dmg = 10;
    G.okThisTurn = 0;
    G.block = 0;
    G.hp = 70;
    G.turn = 2;
    const note = mechNote(e)!;
    endTurn();
    ok(70 - G.hp === 10 + n, `复习官：实际掉 ${70 - G.hp} 点（10 + ${n}）`);
    ok(numsIn(note).includes(n), `复习官：状态牌里的 ${n} 就是结算加的那个数（${note}）`);
  }

  // 遗忘：加的部分和削回去的部分都必须能在结算里对上。
  {
    const e = battle(5, 'oblivion');
    const n = mechAmt(e);
    e.moves = [{ k: 'atk' }];
    e.mv = 0;
    e.dmg = 10;
    G.topicWrong = { '基础动词': 1 };
    G.topOkTopic = null;
    G.okThisTurn = 0;
    G.block = 0;
    G.hp = 70;
    G.turn = 2;
    const note = mechNote(e)!;
    endTurn();
    ok(70 - G.hp === 10 + n, `遗忘：实际掉 ${70 - G.hp} 点（10 + ${n}）`);
    ok(numsIn(note).includes(n), `遗忘：状态牌里的 ${n} 是加上的那个数（${note}）`);
    ok(numsIn(note).includes(BAL.mech.oblivionReduce),
      `遗忘：状态牌里的 ${BAL.mech.oblivionReduce} 是答对削回去的那个数（${note}）`);

    // 同一主题答对过：削回去的那段也要真的发生。
    G.topicWrong = { '基础动词': 1 };
    G.topOkTopic = '基础动词';
    G.okThisTurn = 1;
    G.block = 0;
    G.hp = 70;
    G.turn = 2;
    e.mv = 0;
    endTurn();
    ok(70 - G.hp === 10 + n - BAL.mech.oblivionReduce,
      `遗忘：答对该主题后削回 ${BAL.mech.oblivionReduce}，掉 ${70 - G.hp} 点（10+${n}−${BAL.mech.oblivionReduce}）`);
  }

  // 反伤、加速、叠甲、少抽、啃食：文案里的数就是结算的那个数。
  const sameNumCases: [number, string][] = [
    [3, 'ghostprint'], [4, 'stitchdoll'], [4, 'leathercover'], [2, 'bookmoth'],
  ];
  for (const [stage, key] of sameNumCases) {
    const e = battle(stage, key);
    const note = mechNote(e);
    ok(!!note && numsIn(note).includes(mechAmt(e)),
      `${e.name}：状态牌里的数就是 mechAmt(${e.name}) = ${mechAmt(e)}（${note}）`);
    // 玩家看得到的每一句都不许出现「比例」式说法：机制的量和格挡残量无关。
    ok(!/一半|减半|%/.test(note ?? ''), `${e.name}：机制说明不含比例（${note}）`);
  }

  // fog：文案里的数就是这一场实际少抽的张数。
  {
    const e = battle(2, 'bookmoth');
    const n = mechAmt(e);
    ok(G.drawCut === n, `蠹蛾：drawCut ${G.drawCut} = 状态牌上的 ${n}`);
    ok(numsIn(mechNote(e)!).includes(G.drawCut), `蠹蛾：状态牌里的数就是实际少抽的张数（${G.drawCut}）`);
  }

  /**
   * 全表兜底：**每一只带机制的怪**，`mechAmt()` 都必须给出一个正数，而且
   * 状态牌那句话里必须写着这个数。
   *
   * 这一条替代了逐只怪硬编码的清单：新增一种怪 / 一种机制，只要 `BAL.mech`
   * 漏了键、或者 `mechNote()` 漏了分支，这里就红 —— 而不是等玩家在状态牌上
   * 读到「你的格挡少 0 点」。穿透当初就是这个死法。
   */
  {
    const mechFoes = FOES.filter((f) => f.mech);
    const bad = mechFoes.filter((f) => {
      const e = makeFoe(f, floorOf(f.stage, 3));
      const amt = mechAmt(e);
      const note = mechNote(e);
      return !(amt > 0) || !note || !numsIn(note).includes(amt);
    });
    ok(bad.length === 0,
      `每只带机制的怪都能查到正数、状态牌也写着它（${mechFoes.length} 只，${bad.map((f) => f.name).join('、') || '无问题'}）`);
    // 机制清单本身也要对得上：`BAL.mech` 的每个键都得有至少一只怪会用。
    const used = new Set(mechFoes.map((f) => f.mech));
    const unused = Object.keys(BAL.mech)
      .filter((k) => k !== 'oblivionReduce' && !used.has(k as never));
    ok(unused.length === 0, `BAL.mech 里没有没人用的键（${unused.join('、') || '无'}）`);
  }
}

// 吸血
// 按实际伤害回血；单纯治疗用相同美术，但不受敌方格挡影响。
{
  battle(1, 'examiner');

  const cast = () => {
    G.hand[0] = 'c60';
    askCard(0);
    if (G.panel.k !== 'question') throw new Error('内化测试：没弹题');
    answer(G.panel.view.answer);
    const fb = lastFeedback();
    if (!fb) throw new Error('内化测试：没有判定结果');
    return fb;
  };

  G.hp = 40;
  const normal = cast();
  ok(normal.dmg > 0 && normal.heal > 0, `内化：${normal.dmg} 伤害回 ${normal.heal} 点`);

  startTurn();
  G.hp = 40;
  G.enemy!.block = 999;
  const blocked = cast();
  ok(blocked.dmg === 0 && blocked.heal === 0 && G.hp === 40,
    `内化：被全挡后 0 伤害回 ${blocked.heal} 点（血量 ${G.hp}）`);

  startTurn();
  G.enemy!.block = 0;
  G.hp = G.maxHp;
  const full = cast();
  ok(full.dmg > 0 && full.heal === 0 && G.hp === G.maxHp,
    `内化：满血时打出 ${full.dmg} 伤害，实回 ${full.heal} 点`);
}

// 反伤
// 每次打出攻击都反伤，被格挡吃光也算；纯格挡不算。
{
  const e = battle(3, 'ghostprint');
  G.hp = 40;
  e.block = 999;
  const before = G.hp;
  const strike = PACK.cards.find((card) => card.kind === 'knowledge' && card.eff === 'strike' && typeof card.effects.attack?.damage === 'number' && !card.effects.selfHp)!;
  G.hand = [strike.id];

  const i = 0;
  ok(canAsk(G.hand[i]), '反伤测试固定使用可答的攻击牌');
  askCard(i);
  const p1 = panelOf('question');
  if (!p1) throw new Error('反伤测试：没弹题');
  answer(p1.view.answer);
  const th = mechAmt(e);
  ok(G.hp === before - th, `影印：攻击被全挡也反伤 ${th} 点（${before} → ${G.hp}）`);

  // 反伤可以致死；要挑一张不带回血的牌。
  const e2 = battle(3, 'ghostprint');
  const plain = PACK.cards.find(
    (c) => c.kind === 'knowledge' && c.eff === 'strike',
  )!;
  G.hp = 1;
  e2.block = 0;

  G.hand[0] = plain.id;
  askCard(0);
  const p2 = panelOf('question');
  if (!p2) throw new Error('反伤致死测试：没弹题');
  answer(p2.view.answer);
  ok(G.hp <= 0 && (G.pending as string | null) === 'dead',
    `反伤致死：1 点血打影印 → ${G.hp}，判负`);

  // 击杀那一击不反伤。
  const e4 = battle(3, 'ghostprint');
  e4.hp = 1;
  e4.maxHp = 1;
  G.hp = 1;

  G.hand[0] = plain.id;
  askCard(0);
  const p4 = panelOf('question');
  if (!p4) throw new Error('反伤击杀测试：没弹题');
  answer(p4.view.answer);
  ok(G.hp === 1 && (G.pending as string | null) === 'clear',
    `击杀不反伤：血量 ${G.hp}，判定 ${G.pending}`);

  // 纯格挡基础牌不算一次攻击。
  const e3 = battle(3, 'ghostprint');
  G.hp = 40;
  e3.block = 999;
  G.hand[0] = 'base:guard';

  playCorrectAt(0);
  ok(G.hp === 40, `基础格挡没有攻击段，不触发反伤（${G.hp}）`);
}

// 意图
// 意图显示结算后的数。
{
  const e = battle(1, 'examiner');
  e.dmg = 10;
  e.moves = [{ k: 'atk' }];
  e.mv = 0;
  e.mechV = 5;
  G.okThisTurn = 0;
  ok(intentText(e).text === '15', `复习官意图：没答对时写 15（${intentText(e).text}）`);
  G.okThisTurn = 1;
  ok(intentText(e).text === '10', `复习官意图：答对后回到 10（${intentText(e).text}）`);

  const o = battle(5, 'oblivion');
  o.dmg = 10;
  o.moves = [{ k: 'atk' }];
  o.mv = 0;
  G.topicWrong = { '基础动词': 1 };
  G.topOkTopic = null;
  ok(intentText(o).text === '14', `遗忘意图：错题主题 +4 → 14（${intentText(o).text}）`);
  G.topOkTopic = '基础动词';
  ok(intentText(o).text === '11', `遗忘意图：该主题答对 -3 → 11（${intentText(o).text}）`);

  // 多段 + 修正时标签写总数。
  o.moves = [{ k: 'atk', add: -4, times: 2 }];
  o.mv = 0;
  ok(intentText(o).text === '13', `遗忘多段意图写总数 13（${intentText(o).text}）`);
  G.block = 0;
  G.hp = 70;
  G.turn = 2;
  endTurn();
  ok(70 - G.hp === 13, `遗忘：意图 13 与结算同源（实受 ${70 - G.hp}）`);
}
