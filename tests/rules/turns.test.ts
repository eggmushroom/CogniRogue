import { BAL, FOES, MODES } from '../../src/core/model';
import type { MapNode, Question } from '../../src/core/model';
import {
  G, answer, askCard, endTurn, startBattle, PACK, startRun, allQuestions, resetStageMemory, recordAnswer,
  studySnapshot, STUDY_SNAPSHOT_V, rightCount, runPool, isRetired, buildRunPool, nextQuestions, sourceBank,
  drawBattleQuestions, takeQuestion, MAX_PICK_PER_RUN, makeFoe, restHeal, grantBlock, setBlock, loseHp,
  healHp, drawCards, JUNK_ID, onFx, panelOf, beginBattle,
} from '../../src/core';
import { ok, battle } from './fixture';

// 资源写入的不变量
// `infra/write.ts` 守的是三种资源各自的那条线。这些断言不是在测实现细节：
// 每一条都对应一次真出过、或者差点出现的 bug（满血飘 +N、
// 事件把人打死、纯攻牌凭空长甲）。
{
  G.maxHp = 70;
  G.hp = 50;
  ok(healHp(100) === 20 && G.hp === 70, 'healHp 封顶在 maxHp（50 + 100 → 70）');
  ok(healHp(5) === 0 && G.hp === 70, '满血时 healHp 返回 0，演出不会凭空飘 +5');

  G.hp = 10;
  ok(loseHp(3) === 3 && G.hp === 7, 'loseHp 直接扣');
  ok(loseHp(99) === 7 && G.hp === 0, 'loseHp 默认下限 0 —— 战斗里可以被这一下打死');

  G.hp = 1;
  ok(loseHp(99, 1) === 0 && G.hp === 1, 'loseHp(_, 1) 不致死 —— 事件代价不该终结一局');

  G.block = 0;
  ok(grantBlock(0) === 0 && G.block === 0, 'grantBlock(0) 不写 —— 纯攻牌不该凭空长甲');
  ok(grantBlock(5) === 5 && G.block === 5, 'grantBlock 是累加');
  setBlock(2);
  ok(G.block === 2, 'setBlock 是设值不是累加（回合开始的重置靠它）');
}

// 三个模式：初始能力 2 / 1 / 0
// 难度靠初始能力数量递进，而不是三个模式共用一个保底。
{
  ok(MODES.length === 3, `模式只有三个（${MODES.length}）`);

  startRun('study');
  ok(G.mode === 'study' && G.powers.length === 2
    && G.powers.includes('paperweight') && G.powers.includes('syllabus'),
    `学习：镇纸 + 课表（${G.powers.join(' / ')}）`);

  startRun('review');
  ok(G.mode === 'review' && G.powers.length === 1 && G.powers[0] === 'syllabus',
    `复习：只带课表（${G.powers.join(' / ')}）`);

  startRun('test');
  ok(G.mode === 'test' && G.powers.length === 0, '测试：没有初始能力');

  // 复习点回多少血，只认 `BAL.restHp`（+修书胶）：
  // 面板上写「回复 N 点」、结算里回 M 点，是这类固定点数最容易被改漏的一处。
  startRun('test');
  G.hp = 1;
  const plainRest = Math.min(G.maxHp - G.hp, BAL.restHp);
  restHeal();
  ok(G.hp - 1 === plainRest, `复习：回 ${BAL.restHp} 点（实际 ${G.hp - 1}）`);

  startRun('test');
  G.powers = ['mend'];
  G.hp = 1;
  const mendRest = Math.min(G.maxHp - G.hp, BAL.restHp + BAL.mendRest);
  restHeal();
  ok(G.hp - 1 >= mendRest - 1,
    `修书胶：复习回 ${BAL.restHp} + ${BAL.mendRest} 点（实际 ${G.hp - 1}）`);
}

// 自伤卡与第四批节奏增益
// 这组测试不靠日志：自伤看真实血量，
// 档案盒看洗牌后的真实格挡。卡面数字和结算必须走同一条路，所以这里直接读 G。
{
  startRun('test');
  G.stage = 1;
  const node: MapNode = { r: 0, i: 0, key: '0:0', col: 1, type: 'fight', next: [] };
  startBattle(node);
  // 固定一只没有反伤/回复机制的木桩，避免敌人机制污染“这张牌自己扣了多少”。
  G.enemy = { ...makeFoe(FOES.find((f) => f.key === 'shard')!, 1), maxHp: 999, hp: 999 };
  G.powers = [];
  G.onceUsed = {};
  G.panel = { k: 'none' };
  G.busy = false;


  G.block = 0;
  G.hp = 60;
  G.maxHp = 70;
  G.cardsThisTurn = 0;
  G.hand = [];
  G.draw = [];
  G.discard = [];

  const playCorrect = () => {
    askCard(0);
    const question = panelOf('question');
    if (!question) throw new Error('结算测试没有出题');
    answer(question.view.answer);
  };

  const hurt = PACK.cards.find((c) => c.id === 'c87')!;
  G.hand = [hurt.id];
  playCorrect();
  ok(G.hp === 57, `过热排气的自伤落到血量上（60 → ${G.hp}，应 57）`);

  // 档案盒：洗牌时补 2 点格挡。直接制造“抽牌堆空、弃牌堆有牌”的洗牌条件。
  G.powers = ['archive'];
  G.onceUsed = {};
  G.hand = [];
  G.draw = [];
  G.discard = ['c04'];
  G.block = 0;
  const got = drawCards(1);
  ok(got === 1 && G.block === 2, `档案盒：洗牌后补 2 点格挡（抽到 ${got} 张 / ${G.block} 挡）`);

  // 羽毛：空手结束回合先补 2 挡，攻击落地时再消耗它。
  G.powers = ['feather'];
  G.onceUsed = {};
  G.hand = [];
  G.draw = [];
  G.discard = [];
  G.block = 0;
  G.hp = 1;
  G.turn = 2;
  G.pending = null;
  G.panel = { k: 'none' };
  G.busy = false;
  G.enemy = { ...makeFoe(FOES.find((f) => f.key === 'shard')!, 1), hp: 999, maxHp: 999, dmg: 100 };
  let absorbed = 0;
  const off = onFx((ev) => { if (ev.t === 'enemyHit') absorbed += ev.absorbed; });
  endTurn();
  off();
  ok(absorbed === BAL.featherBlock && G.block === 0 && G.hp === 0,
    `羽毛：空手补的 ${absorbed} 点格挡在受击时用完（剩 ${G.block} 挡）`);

}

// `state/single-writer` 已在 tools/invariants.mjs 里逐文件扫描同一件事
// （而且连 maxHp 一起扫）；这里不再重复扫一遍源码。

// 固定洗牌结果，覆盖首手保底的交换与不交换边界。
{
  const enemy = battle(1, 'examiner');
  enemy.moves = [{ k: 'def', v: 1 }];
  G.powers = [];
  const strike = 'base:strike', guard = 'base:guard', skill = 'c04', hybrid = 'c05';
  const attacks = Array<string>(BAL.drawPerTurn).fill(strike);
  const guards = Array<string>(BAL.drawPerTurn).fill(guard);
  const skills = Array<string>(BAL.drawPerTurn).fill(skill);
  const sorted = (cards: readonly string[]) => [...cards].sort().join(',');
  const sameHand = (cards: readonly string[]) => G.hand.join(',') === cards.join(',');
  const first = (order: string[], stage = 1, endless = false) => {
    G.stage = stage;
    G.endless = endless ? { kills: 0, firstCorrect: 0 } : null;
    G.deck = [...order].reverse();
    const random = Math.random;
    try {
      Math.random = () => 0.999;
      beginBattle(enemy);
    } finally {
      Math.random = random;
    }
  };

  first([...attacks, guard, strike]);
  ok(sameHand([...attacks.slice(1), guard]) && G.draw.at(-1) === strike,
    '第一幕：全攻击的首手只换最后一张，换入最近的格挡');
  ok(G.drawnThisBattle === BAL.drawPerTurn && sorted([...G.hand, ...G.draw]) === sorted(G.deck),
    '首手保底不改变抽牌计数，不增牌也不丢牌');
  first([...guards, strike, guard]);
  ok(sameHand([...guards.slice(1), strike]), '第一幕：全格挡的首手只换入一张攻击');
  first([...skills, strike, guard]);
  ok(G.hand.includes(strike) && G.hand.includes(guard) && G.hand.length === BAL.drawPerTurn,
    '第一幕：首手全技能时补齐攻防，不覆盖刚换入的牌');
  const mixed = [hybrid, ...skills.slice(1)];
  first([...mixed, strike, guard]);
  ok(sameHand(mixed), '首手已有兼具攻击与格挡的牌时保持原顺序');
  first([...skills, strike]);
  ok(sameHand(skills), '牌组缺少一类效果时保持原样');
  first([...attacks, guard], 2);
  ok(sameHand(attacks), '第二幕起首手仍按原顺序抽');

  first([...attacks, guard], 1, true);
  ok(sameHand(attacks), '自选牌组的无尽测试不启用首手保底');

  const balanced = [strike, guard, ...skills.slice(2)];
  first([...balanced, ...attacks, guard]);
  ok(sameHand(balanced), '首手本来有攻有挡时保持原顺序');
  endTurn();
  ok(G.turn === 2 && sameHand(attacks) && G.draw.at(-1) === guard,
    '第一幕第二回合照常抽牌，不换掉全攻击手牌');
}

// 回合结束：手牌一张不留，洗牌只发生在抽牌堆见底
// 以前杂念会「原地散去」，同 id 的副本在表现层又被认成没动过，玩家看到的是
// 「一回合结束，有的牌没回弃牌堆」。这里把规则和洗牌时机一起钉住。
{
  const e = battle(1, 'examiner');
  // 用一举盾招式，避免敌人往弃牌堆塞杂念干扰计数。
  e.moves = [{ k: 'def', v: 1 }];
  e.mv = 0;
  G.powers = [];
  G.drawCut = 0;
  G.panel = { k: 'none' };
  G.busy = false;
  G.pending = null;
  G.hp = 999;
  G.maxHp = 999;

  // 抽牌堆还够抽：弃牌堆里原有的牌不许被洗走，旧手牌 4 张（含杂念）全进去。
  G.hand = ['base:strike', 'base:guard', 'c08', JUNK_ID];
  G.draw = ['base:guard', 'base:guard', 'base:guard', 'base:guard', 'base:guard', 'base:strike'];
  G.discard = ['c02', 'c03'];
  const kept = G.discard.slice();
  endTurn();
  ok(G.hand.length === BAL.drawPerTurn,
    `回合结束：旧手牌全清，重新抽满 ${BAL.drawPerTurn} 张（实到 ${G.hand.length}）`);
  ok(kept.every((id) => G.discard.includes(id)), '抽牌堆没见底：弃牌堆里原有的牌没被洗走');
  ok(G.discard.filter((id) => id === JUNK_ID).length === 1, '打不出去的杂念也回弃牌堆');
  ok(['base:strike', 'base:guard', 'c08'].every((id) => G.discard.includes(id)),
    '没打出去的 3 张牌全部回弃牌堆');
  ok(G.draw.length > 0, '抽牌堆还有牌：这一回合没有触发洗牌');

  // 抽牌堆见底：这时才允许把弃牌堆洗回来，且一张牌都不能凭空少。
  G.pending = null;
  G.panel = { k: 'none' };
  G.busy = false;
  G.hand = ['base:strike', 'base:guard'];
  G.draw = [];
  G.discard = ['c02', 'c03', 'c04', 'c05', 'c06', 'c07'];
  const total = G.hand.length + G.discard.length;
  endTurn();
  ok(G.discard.length === 0, '抽牌堆见底：弃牌堆整堆洗回抽牌堆');
  ok(G.hand.length + G.draw.length + G.discard.length === total,
    `洗牌不丢牌（${G.hand.length + G.draw.length + G.discard.length}/${total}）`);

  // 战斗在这一回合结束、不再开新回合时，手牌也不能留在手里。
  G.pending = null;
  G.panel = { k: 'none' };
  G.busy = false;
  G.hand = ['base:strike', JUNK_ID];
  G.draw = ['base:guard', 'base:guard'];
  G.discard = [];
  G.enemy!.hp = 0;
  endTurn();
  ok(G.hand.length === 0 && G.discard.includes('base:strike') && G.discard.includes(JUNK_ID),
    '战斗在回合结束时分出胜负：手牌照样全进弃牌堆');
}

{
  // 导出错题：玩家侧数据离开浏览器的唯一一条路。它必须带上**每道题**的对错，
  // 否则生成工具只知道"这一章错得多"，不知道是哪几道 —— 那正好是它要重写的东西。
  resetStageMemory();
  recordAnswer({ stageTopic: '快照章', qid: 'q_a', right: true, choice: 1 });
  recordAnswer({ stageTopic: '快照章', qid: 'q_a', right: false, choice: 2 });
  recordAnswer({ stageTopic: '快照章', qid: 'q_b', right: false, choice: 1 });
  const snap = studySnapshot();
  const t = snap.topics['快照章'];
  ok(snap.v === STUDY_SNAPSHOT_V && t?.ok === 1 && t?.bad === 2
      && t?.q['q_a']?.ok === 1 && t?.q['q_a']?.bad === 1 && t?.q['q_b']?.bad === 1
      && JSON.stringify(t?.q['q_a']?.attempts) === '[1,2]' && JSON.stringify(t?.q['q_b']?.attempts) === '[1]',
    `导出快照带上逐题对错和选择顺序（${t?.ok} 对 / ${t?.bad} 错 / ${Object.keys(t?.q ?? {}).length} 道）`);
  // 生成工具拿到的是文本，不是内存对象：往返一圈数字必须不变
  const round = JSON.parse(JSON.stringify(snap)) as typeof snap;
  ok(round.topics['快照章']?.q['q_a']?.bad === 1 && round.topics['快照章']?.ok === 1,
    '快照序列化往返之后数字不变');
  resetStageMemory();
  ok(studySnapshot().topics['快照章'] === undefined, '重置之后快照也清空');
}

{
  // 本局的临时题库：整局一份池子，按主题**连续**排列，五幕共用。
  resetStageMemory();
  const topics = Object.keys(sourceBank().byTopic).slice(0, 2) as [string, string];
  // 这些主题里还有多少道没退役的题 —— 就是"该不该补题"的判据
  const live = (ts: readonly string[]) =>
    allQuestions().filter((q) => ts.includes(q.topic) && !isRetired(q)).length;
  buildRunPool(topics);
  const queue = G.runQuestions;
  ok(queue.length > 0, `临时题库建出 ${queue.length} 道`);
  ok(queue.length <= topics.length * BAL.runTopicQuota,
    `每个主题最多 ${BAL.runTopicQuota} 道（${topics.length} 个主题 → 上限 ${topics.length * BAL.runTopicQuota}）`);

  // 连续性：队列是一段一段的，不会把两个主题的题打散混在一起
  const order = queue.map(q => q.topic);
  const cut = order.findIndex((t) => t !== topics[0]);
  ok(cut > 0 && order.slice(cut).every((t) => t === topics[1]),
    `按主题连续：前 ${cut} 道是「${topics[0]}」，之后全是「${topics[1]}」`);

  // 抽题只往前走，不回头
  const got = nextQuestions(3);
  ok(got.length === 3 && got[0]?.qid === queue[0].qid && G.runCursor === 3,
    `取 3 道，游标走到 ${G.runCursor}`);
  nextQuestions(queue.length);
  ok(G.runCursor === queue.length, '队列走完，游标停在末尾');
  ok(nextQuestions(5).length === 0, '走完之后不再给新题（回头交给 takeQuestion 复用兜底）');

  // 退役在**建池时**生效；局内不再筛，否则池子会提前见底
  const first = queue[0];
  for (let i = 0; i < BAL.retireAt; i++) recordAnswer({ stageTopic: first.topic, qid: first.qid, right: true, choice: first.answer + 1 });
  ok(rightCount(first.topic, first.qid) === BAL.retireAt,
    `答对 ${BAL.retireAt} 次，计数就是 ok = ${rightCount(first.topic, first.qid)}`);
  ok(isRetired(first), '这道题被判退役');
  buildRunPool(topics);
  ok(!G.runQuestions.some(q => q.qid === first.qid), '退役的题不再进下一局的池子');

  // 整章答满：退回该主题全部的题，而不是建出空池 —— 空池会让知识卡变成点不开的死牌
  for (const q of allQuestions()) {
    for (let i = 0; i < BAL.retireAt; i++) recordAnswer({ stageTopic: q.topic, qid: q.qid, right: true, choice: q.answer + 1 });
  }
  ok(live(topics) === 0, '两个主题的活题都是 0（这就是"该补题了"的信号）');
  buildRunPool(topics);
  ok(G.runQuestions.length > 0, `整章答满时仍建出 ${G.runQuestions.length} 道，不留空池`);

  resetStageMemory();
  buildRunPool(topics);
  ok(live(topics) > 0 && G.runQuestions.length > 0,
    `重置记忆后活题 ${live(topics)} 道（退役是记忆驱动的，不是把题删了）`);
}

{
  // 局内均衡：答对即出局；一直答错的题抽满 MAX_PICK_PER_RUN 次也让位。
  // 只有队列而不看这两个计数的话，一道一直答错的题会被连抽十几次，
  // 把别的题全挤掉 —— 这一组挡的就是那件事。
  resetStageMemory();
  const topics = Object.keys(sourceBank().byTopic).slice(0, 2);
  buildRunPool(topics);
  ok(G.runQuestions.length > 8, `临时题库 ${G.runQuestions.length} 道，够做这组断言`);

  G.qPicked = {};
  G.qSolved = {};
  const solved = G.runQuestions.slice(0, 3).map(q => q.qid);
  const capped = G.runQuestions.slice(3, 6).map(q => q.qid);
  solved.forEach((id) => { G.qSolved[id] = true; });
  capped.forEach((id) => { G.qPicked[id] = MAX_PICK_PER_RUN; });
  G.runCursor = 0;

  drawBattleQuestions();
  const left = G.qLeft.map((q) => q.qid);
  ok(!solved.some((id) => left.includes(id)), '答对过的题不再进本场');
  ok(!capped.some((id) => left.includes(id)), `抽满 ${MAX_PICK_PER_RUN} 次的题不再进本场`);
  ok(left.length > 0, `跳掉 6 道之后本场仍抽到 ${left.length} 道`);
  ok(G.runCursor > 6, `被跳过的题也让游标往前走（游标 ${G.runCursor}）`);

  // 答对即出局要验在发牌那条路上：takeQuestion 才是真正把手牌发出去的地方
  const head = runPool()[0] as Question;
  G.qSolved = {};
  G.qPicked = {};
  G.qLeft = [head];
  ok(takeQuestion()?.qid === head.qid, '第一次发牌给的是本局题池的第一道');
  G.qSolved[head.qid] = true;
  G.qLeft = [head];
  ok(takeQuestion()?.qid !== head.qid, '答对之后，同一道题不再发给玩家');
}
