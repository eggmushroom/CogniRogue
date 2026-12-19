import { BAL, FOES, POWERS, STAGE_ROWS } from '../../src/core/model';
import type { MapNode, PowerId } from '../../src/core/model';
import {
  G, answer, askCard, cancelPanel, acknowledgeStageReward, defOf, endTurn, requestSettle, skipReward,
  startBattle, openReward, openPowerDrop, loadQuestionBank, PACK, startRun, ackPower,
  genStage, cardKind, makeFoe, restHeal, applyInstant, drawCards, JUNK_ID, effFace,
  planStrike, panelOf, baseIdOf,
} from '../../src/core';
import { cardRuleOf } from '../../src/core/cards/synergy';
import { words, ok, bossNode, statOf } from './fixture';

// 增益落地：卡面写着的那件事真的会发生
//
// `powers.test.ts` 的增益通道检查只证明「这条增益被结算层看见过」：常驻的让 `rulesOf()` 变了一项，
// 一次性的把账翻开了一次。它证明不了**变的是哪个数**、**那件事有没有发生**。
// 书套 / 批注就栽在这里 —— 通道断言全绿，卡面上那句承诺一次都没兑现。
//
// 所以这一段按「消费者」写，不按「规则表」写：装上这张牌，结算里那个数字要变，
// 而且变得和 `BAL` 上写的一样多。这二十条此前一条这样的断言都没有。
{
  /** 开一场，并把增益在 `startBattle` 之前装好 —— 开局格挡和首回合都在那里算。 */
  const open = (powers: PowerId[], type: 'fight' | 'elite' = 'fight') => {
    startRun('test');
    G.stage = 1;
    G.map = genStage(1);
    const nd: MapNode = { r: 3, i: 0, key: '3:0', col: 1, type, next: [] };
    G.node = nd;
    G.powers = powers;
    startBattle(nd);
    return G.enemy!;
  };
  const ask = (id: string, right: boolean) => {

    G.hand[0] = id;
    askCard(0);
    const p = panelOf('question');
    if (!p) throw new Error(`没弹出题目：${id}`);
    answer(right ? p.view.answer : (p.view.answer + 1) % p.view.options.length);
  };
  const bCard = PACK.cards.find((c) => c.kind === 'knowledge')!;
  const strikeCard = PACK.cards.find((c) => c.kind === 'knowledge' && c.eff === 'strike'
    && typeof c.effects.attack?.damage === 'number' && !cardRuleOf(c) && Object.keys(c.effects).length === 1)!;

  // 双面镜：每回合第一次答对抽一张，一回合只给一次。
  // 这条此前只在卡面文案区里出现过 —— 文案断言证明"数字抄得对"，
  // 证明不了那张牌真的会抽。
  const twoB = PACK.cards.filter((c) => c.kind === 'knowledge'
    && !!c.effects.attack && !c.effects.draw && !cardRuleOf(c));
  const drawAfterRight = (powers: PowerId[], times = 1) => {
    open(powers);
    const n = G.hand.length;
    for (let i = 0; i < times; i++) {

      G.hand[0] = twoB[i].id;
      askCard(0);
      const p = panelOf('question');
      if (!p) throw new Error(`双面镜测试：第 ${i + 1} 手没弹题`);
      answer(p.view.answer);
    }
    // 每答一次打出一张（-1），再加上抽回来的。
    return G.hand.length - (n - times);
  };
  const drawNone = drawAfterRight([]);
  const drawOne = drawAfterRight(['mirrorcard']);
  const drawTwo = drawAfterRight(['mirrorcard'], 2);
  ok(drawNone === 0 && drawOne === BAL.answerDraw && drawTwo === BAL.answerDraw,
    `双面镜：答对抽 ${BAL.answerDraw} 张，一回合只给一次（无 ${drawNone} / 一次 ${drawOne} / 两次 ${drawTwo}）`);

  // 独立的抽牌字段：卡面写「抽 2 张」的牌，打完手里就该多出这两张。
  const drawModCard = defOf('c92');
  open([]);
  const handDraw0 = G.hand.length;

  G.hand[0] = drawModCard.id;
  askCard(0);
  answer(panelOf('question')!.view.answer);
  const wantDraw = effFace(planStrike(drawModCard.id, { noBoost: true })).drawMax;
  ok(G.hand.length === handDraw0 - 1 + wantDraw,
    `「${drawModCard.name}」：抽 ${wantDraw} 张，手牌 ${handDraw0} → ${G.hand.length}`);

  // 抽签：这张牌显式抽一张，插画并不默认附带抽牌。
  // 用一张没有额外结算效果的知识卡。
  const focusCard = defOf('c04');
  open([]);
  const handBefore = G.hand.length;

  G.hand[0] = focusCard.id;
  askCard(0);
  answer(panelOf('question')!.view.answer);
  ok(G.hand.length === handBefore,
    `专注：打出（-1）后抽 1 张，手牌不变（${handBefore} → ${G.hand.length}）`);

  // 镇纸 / 护角：开局格挡从 `rulesOf().startBlock` 来，两笔加成叠在同一个数上。
  open([]);
  const plainOpen = G.block;
  open(['paperweight']);
  ok(G.block === plainOpen + BAL.paperweightBlock,
    `镇纸：开局格挡 ${plainOpen} → ${G.block}（+${BAL.paperweightBlock}）`);
  open(['corner']);
  ok(G.block === plainOpen, `护角：普通战不加（${G.block} 点），只认精英 / 首领战`);
  open(['corner'], 'elite');
  ok(G.block === plainOpen + BAL.cornerBlock,
    `护角：精英战开局多 ${BAL.cornerBlock} 点（${plainOpen} → ${G.block}）`);

  // 校规：每张牌的格挡 +1，走 `planStrike` 的第二段（常驻加成）。
  const guardCard = PACK.cards.find((c) => c.eff === 'guard' && typeof c.effects.block === 'number' && c.effects.block > 0 && Object.keys(c.effects).length === 1)!;
  open([]);
  const blkBefore = effFace(planStrike(guardCard.id, { noBoost: true })).blk;
  G.powers = ['code'];
  const blkAfter = effFace(planStrike(guardCard.id, { noBoost: true })).blk;
  ok(blkAfter === blkBefore + BAL.codeBlk,
    `校规：每张牌格挡 +${BAL.codeBlk}（${blkBefore} → ${blkAfter}）`);

  // 索引贴：回合结束留下 2 点。读下一回合的开局格挡，不读 `G.carryBlock` ——
  // 那个数在 `startTurn` 里当场折进 `G.block` 就清零了，读它永远是 0。
  const tabEnd = (powers: PowerId[], damage = 0, times = 1, pierce = false) => {
    const foe = open(powers);
    foe.mech = pierce ? 'pierce' : undefined;
    foe.dmg = damage;
    foe.moves = [damage ? { k: 'atk', times } : { k: 'def', v: 0 }];
    foe.mv = 0;
    G.turn = 2;
    G.block = 7;
    endTurn();
    return G.block;
  };
  const tabNo = tabEnd([]);
  const tabYes = tabEnd(['tab']);
  ok(tabNo === 0 && tabYes === BAL.tabCarry,
    `索引贴：回合结束剩 7 点格挡，带到下一回合 ${tabNo} → ${tabYes} 点（留下 ${BAL.tabCarry}）`);
  ok(tabEnd(['tab'], 6) === 1 && tabEnd(['tab'], 3, 2) === 1 && tabEnd(['tab'], 7) === 0,
    '索引贴：单段和多段攻击都按实际剩余格挡继承，格挡用尽时继承 0 点');
  ok(tabEnd(['tab'], 1, 1, true) === 0, '索引贴：被穿透削减的格挡不带到下一回合');

  // 藏书印：击杀回 3 点，走的是执行器里那一次 `healHp`。
  const killer = open(['stamp']);
  killer.hp = 1;
  killer.block = 0;
  G.hp = 50;
  ask(strikeCard.id, true);
  ok(G.hp === 50 + BAL.stampHeal,
    `藏书印：击杀回 ${BAL.stampHeal} 点（50 → ${G.hp}）`);
  // 这一手把敌人打死了：奖励面板留在这儿会打断后面每一段的 startRun。
  if (panelOf('reward')) skipReward();
  G.pending = null;

  // 只留一个可掉落的宝物，稳定覆盖新得茶和已持有茶两条路径。
  for (const drop of ['tea', 'spine'] as const) {
    startRun('test');
    G.powers = POWERS.map(p => p.id).filter(id => id !== drop);
    G.maxHp = 40;
    G.hp = 9;
    G.node = { ...bossNode };
    G.enemy = { ...makeFoe(FOES.find(f => f.stage === 1 && f.type === 'boss')!, STAGE_ROWS), hp: 0 };
    G.pending = 'win';
    requestSettle();
    const instant = drop === 'spine' ? BAL.spineHp : 0;
    ok(panelOf('powerdrop')?.id === drop && G.stage === 1 && G.maxHp === 40 + instant,
      `${drop}：发放时只有书脊立即增加生命上限`);
    acknowledgeStageReward();
    ok(G.stage === 2 && G.maxHp === 40 + instant + BAL.stageMaxHp + BAL.teaMaxHp,
      `${drop}：确认奖励过幕时，茶的额外生命上限生效一次`);
  }
  // 便签：选卡屏从三张变四张。
  startRun('test');
  G.powers = [];
  openReward();
  const picks0 = panelOf('reward')!.cards.length;
  G.powers = ['sticky'];
  openReward();
  const picks1 = panelOf('reward')!.cards.length;
  ok(picks1 === picks0 + BAL.stickyChoice, `便签：选卡 ${picks0} → ${picks1} 张`);

  // 书挡：同种卡的份数上限 +1，奖励池跟着变宽。
  // 用「牌组里每种卡都到上限」来验，比去认某一张牌稳：池子空不空是确定的。
  const fill = (n: number) => {
    G.deck = [];
    for (const c of PACK.cards) for (let i = 0; i < n; i++) G.deck.push(c.id);
  };
  G.powers = [];
  fill(BAL.maxCopies);
  openReward();
  const capped = panelOf('reward')!.cards.length;
  G.powers = ['shelf'];
  fill(BAL.maxCopies);
  openReward();
  const roomy = panelOf('reward')!.cards.length;
  ok(capped === 0 && roomy > 0,
    `书挡：上限 ${BAL.maxCopies} → ${BAL.maxCopies + BAL.shelfCopies}，塞满后奖励池 ${capped} → ${roomy} 张`);

  // 放大镜：两选一的题不动它、名额也不消耗；四选一的题删掉一个干扰项。
  // 内置题库全是四选一，第一条边界只能换一份题库才测得到。
  {
    const two = '# 两选一\n\n## 短题\n\n### 1+1=?\nA) 1\nB) 2\n= B\n\n### 2+2=?\nA) 3\nB) 4\n= B\n';
    ok(loadQuestionBank(two).ok, '放大镜：换上一份两选一的题库');
    open(['loupe']);

    G.hand[0] = bCard.id;
    askCard(0);
    const v2 = panelOf('question')!.view;
    ok(v2.options.length === 2, `放大镜：两个选项的题不动（${v2.options.length} 项）`);
    cancelPanel();
    ok(!G.onceUsed.loupe, '放大镜：名额没被消耗，留给第一道够删的题');
  }
  {
    const four = '# 四选一\n\n## 短题\n\n### 3+3=?\nA) 5\nB) 6\nC) 7\nD) 8\n= B\n';
    ok(loadQuestionBank(four).ok, '放大镜：换上一份四选一的题库');
    open(['loupe']);

    G.hand[0] = bCard.id;
    askCard(0);
    const v = panelOf('question')!.view;
    ok(v.options.length === 3, `放大镜：四选一的题删掉一项（4 → ${v.options.length}）`);
    ok(v.options[v.answer] === '6', `放大镜：删的是干扰项，答案还是原答案（${v.options[v.answer]}）`);
    answer(v.answer);
    ok(G.runOk > 0, '放大镜：删完仍然答得对');
  }
  loadQuestionBank(words);

  // 口哨：第一回合那一击落空，第二回合照常挨打。
  const whistler = open(['whistle']);
  whistler.moves = [{ k: 'atk' }];
  whistler.mv = 0;
  whistler.dmg = 9;
  whistler.block = 0;
  G.hp = 60;
  endTurn();
  ok(G.hp === 60, `口哨：第一回合那一击落空（${G.hp}/60）`);
  endTurn();
  ok(G.hp < 60, `口哨：第二回合照常挨打（${G.hp}/60）`);

  // 毛笔：这一场第一道答对，效果结算两次。
  const hitOnce = (powers: PowerId[]) => {
    const f = open(powers);
    f.hp = 999;
    f.block = 0;
    ask(strikeCard.id, true);
    return 999 - G.enemy!.hp;
  };
  const once = hitOnce([]);
  const twice = hitOnce(['brush']);
  ok(twice === once * 2, `毛笔：第一道答对结算两次（${once} → ${twice} 伤）`);

  // 毡垫：第一次洗牌剔掉 2 张杂念。
  open(['felt']);
  G.draw = [];
  G.discard = [JUNK_ID, JUNK_ID, JUNK_ID, PACK.cards[0].id];
  drawCards(1);
  const junkLeft = [...G.draw, ...G.hand].filter((id) => id === JUNK_ID).length;
  ok(junkLeft === 3 - BAL.feltJunk,
    `毡垫：第一次洗牌剔掉 ${BAL.feltJunk} 张杂念（3 → ${junkLeft}）`);

  // 草稿纸：这一场第一次答错补抽一张，手牌净不变。
  const handAfterMiss = (powers: PowerId[]) => {
    open(powers);
    G.hand[0] = bCard.id;
    const n = G.hand.length;

    askCard(0);
    const p = panelOf('question')!;
    answer((p.view.answer + 1) % p.view.options.length);
    return { n, after: G.hand.length };
  };
  const miss0 = handAfterMiss([]);
  const miss1 = handAfterMiss(['scratch']);
  ok(miss0.after === miss0.n - 1,
    `草稿纸：没有它时答错净少一张（${miss0.n} → ${miss0.after}）`);
  ok(miss1.after === miss1.n,
    `草稿纸：补抽 ${BAL.scratchDraw} 张，手牌净不变（${miss1.n} → ${miss1.after}）`);

  // 地图册：本幕第一次复习多回 15 点，第二次回到普通值。
  startRun('test');
  G.powers = ['atlas'];
  G.hp = 1;
  restHeal();
  ok(G.hp === 1 + BAL.restHp + BAL.atlasHeal,
    `地图册：本幕第一次复习回 ${BAL.restHp} + ${BAL.atlasHeal} 点（1 → ${G.hp}）`);
  G.hp = 1;
  restHeal();
  ok(G.hp === 1 + BAL.restHp, `地图册：同一幕第二次回到 ${BAL.restHp} 点（1 → ${G.hp}）`);

  // 抛光布 / 书脊 / 藏书票 / 裁纸刀 / 树脂：拿到那一刻就改底盘。
  startRun('test');
  G.powers = ['polish'];
  // 断言按消费者写：不看某个函数返回了几，而是看**精炼后的卡**真的多了几点。
  // 早先这里只验 `upGain()` 变大，于是抛光布空转（没人读那个值）也照样全绿。
  const upAtk0 = statOf('base:strike+').atk;
  const upBlk0 = statOf('base:guard+').blk;
  const focusDraw0 = planStrike('c04+', { noBoost: true }).draw;
  applyInstant('polish');
  ok(statOf('base:strike+').atk === upAtk0 + BAL.polishUp,
    `抛光布：精炼后的攻再多 +${BAL.polishUp}（${upAtk0} → ${statOf('base:strike+').atk}）`);
  ok(statOf('base:guard+').blk === upBlk0 + BAL.polishUp,
    `抛光布：精炼后的挡再多 +${BAL.polishUp}（${upBlk0} → ${statOf('base:guard+').blk}）`);
  // 抛光布只抬攻挡：专注牌的抽牌数不该跟着变，否则就是又退回"一律加数值"。
  ok(planStrike('c04+', { noBoost: true }).draw === focusDraw0,
    `抛光布不动抽牌数（专注牌仍是抽 ${focusDraw0}）`);

  startRun('test');
  G.powers = ['spine'];
  const max0 = G.maxHp;
  const hp0 = G.hp;
  applyInstant('spine');
  ok(G.maxHp === max0 + BAL.spineHp && G.hp === hp0 + BAL.spineHp,
    `书脊：上限与当前血量各 +${BAL.spineHp}（${max0}/${hp0} → ${G.maxHp}/${G.hp}）`);

  startRun('test');
  G.powers = ['exlibris'];
  const deck0 = G.deck.length;
  applyInstant('exlibris');
  ok(G.deck.length === deck0 + BAL.exlibrisCards
    && G.deck.slice(deck0).every((id) => cardKind(defOf(id)) === 'knowledge'),
    `藏书票：牌组 +${BAL.exlibrisCards} 张知识卡（${deck0} → ${G.deck.length}）`);

  startRun('test');
  G.powers = ['slim'];
  G.deck = ['base:strike', 'c04+', 'c04', 'c04', 'base:guard', 'base:guard+', 'c08'];
  applyInstant('slim');
  ok(G.deck.join() === 'base:strike,c04+,base:guard,base:guard+,c08',
    '裁纸刀：同名牌优先移除未精炼副本，保留精炼牌和五张牌的下限');
  applyInstant('slim');
  ok(G.deck.length === 5, '裁纸刀：牌组只剩五张时不移除');
  G.deck = ['base:strike', 'base:guard', 'c04', 'c08', 'c01', 'c02'];
  applyInstant('slim');
  ok(G.deck.length === 6, '裁纸刀：没有重复牌时保留整个牌组');

  startRun('test');
  G.deck = ['base:strike', 'c04', 'c04', 'base:guard+'];
  const expectedDeck = ['base:strike+', 'c04+', 'c04+', 'base:guard+'];
  const drawBefore = planStrike('c04', { noBoost: true }).draw;
  G.powers = POWERS.filter(p => p.id !== 'resin').map(p => p.id);
  openPowerDrop();
  ok(panelOf('powerdrop')?.id === 'resin' && G.deck.join() === expectedDeck.join(),
    '树脂：掉落时立即精炼基础牌、知识卡和所有副本');
  ackPower();
  startBattle(G.map[0].find(node => node.type === 'fight')!);
  ok([...G.draw, ...G.hand].sort().join() === expectedDeck.slice().sort().join()
    && planStrike(G.hand.find(id => baseIdOf(id) === 'c04')!, { noBoost: true }).draw > drawBefore,
    '树脂：下场战斗抽到的是精炼后的牌，知识卡的实际牌效也提高');

  G.powers = [];
  G.pending = null;
  G.screen = 'title';
}
