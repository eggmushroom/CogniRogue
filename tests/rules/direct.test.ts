import assert from 'node:assert/strict';
import {
  FOES, PACK, POWERS, beginBattle, buildSettlement, buyShopOffer, intentText, makeFoe, mechNote,
  obtainableCards, openPowerDrop, openShop, takeQuestion,
  G, JUNK_ID, SAVE_KEY, answer, availableNodes, canPlayCard, endRun, enterNode, lastFeedback,
  loadQuestionBank, panelOf, pendingAnswerEvents, playCard, playRequirement, resumeRun, setScheduler,
  skipReward, startGameOnlyRun, startRun, startStudy, submitCombo, toggleCard,
} from '../../src/core';
import { acquireRelic, availableRelics } from '../../src/core/journey/relics';
import { attackOf } from '../../src/core/combat/foe-plan';
import { PROGRESS_KEY } from '../../src/core/infra/progress';

// 刻意不引用 fixture，它会在模块加载时初始化内置题库。
setScheduler((_, fn) => fn());
const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, raw: string) => store.set(key, raw),
  removeItem: (key: string) => store.delete(key),
} });

startGameOnlyRun();
assert.equal(G.runBankId, '');
assert.equal(enterNode('0:0'), true);
assert.equal(playRequirement(), 'direct');
assert.equal(G.runQuestions.length + G.qLeft.length + G.runCursor, 0);
G.powers = ['loupe', 'brush', 'bookmark', 'margin'];
G.hand = ['base:strike', 'base:guard', JUNK_ID];
const foe = G.enemy!;
Object.assign(foe, { hp: 100, maxHp: 100, block: 0, mech: undefined });
G.stamina = 0; // 即使上游传来零体力，纯游戏局仍可出牌。
const stamina = G.stamina;
const openingBlock = G.block;
assert.equal(toggleCard(2), false);
assert.ok(toggleCard(1) && toggleCard(0) && submitCombo());
assert.equal(G.panel.k, 'none');
assert.equal(G.combo, null);
assert.equal(foe.hp, 96);
assert.equal(G.block - openingBlock, 6);
assert.deepEqual(G.hand, [JUNK_ID]);
assert.deepEqual(G.spentCards, ['base:guard', 'base:strike']);
assert.equal(G.stamina, stamina);
assert.deepEqual(G.onceUsed, {});
assert.equal(G.okThisTurn + G.answerDraws + G.runOk + G.runBad, 0);
assert.equal(lastFeedback(), null);
assert.deepEqual(G.runAnswers, []);
assert.deepEqual(G.qPicked, {});
assert.deepEqual(pendingAnswerEvents(), []);

foe.hp = 1;
G.hand = ['base:strike'];
assert.ok(playCard(0) && panelOf('reward'));
skipReward();
assert.ok(G.screen === 'map' && availableNodes().length > 0);
assert.equal(store.has(SAVE_KEY), false);
endRun(true);
assert.equal(panelOf('report')?.data.growth.victory, 0);
assert.equal(store.has(PROGRESS_KEY), false);

// 商店、掉落和直接授予共用过滤条件。构造陈旧货架，确保拒绝购买发生在扣款之前。
startGameOnlyRun();
const quizPowers = ['mirrorcard', 'bookmark', 'eraser', 'slipcase', 'scratch', 'loupe', 'margin', 'gluepot', 'brush'];
const common = POWERS.filter(p => !quizPowers.includes(p.id));
assert.deepEqual(availableRelics(), common);
assert.deepEqual(obtainableCards(), PACK.cards);
for (const power of POWERS) {
  if (quizPowers.includes(power.id)) assert.equal(acquireRelic(power.id), null);
}
G.powers = common.map(p => p.id);
assert.equal(openPowerDrop(), false);
openShop();
const shop = panelOf('shop')!;
assert.equal(shop.offers.some(item => item.k === 'relic'), false);
shop.offers.unshift({ k: 'relic', id: 'loupe', price: 1 });
const gold = G.gold;
assert.equal(buyShopOffer(0), false);
assert.equal(G.gold, gold);

// 逐个核对全部敌人。普通机制、招式和共享模板不应受影响。
startGameOnlyRun();
const quizMechs = ['reviewer', 'oblivion', 'lethe', 'leech', 'bulwark'];
for (const tpl of FOES) {
  const original = makeFoe(tpl, 1);
  const mech = original.mech;
  beginBattle(original);
  const active = G.enemy!;
  assert.equal(original.mech, mech);
  assert.deepEqual(active.moves, tpl.moves);
  if (!mech || !quizMechs.includes(mech)) {
    assert.equal(active.mech, mech);
    continue;
  }
  assert.equal(active.mech, undefined);
  assert.equal(active.mechV, undefined);
  assert.equal(mechNote(active), null);
  G.topicWrong = { example: 5 };
  assert.deepEqual(attackOf(original, G), attackOf(active, G));
  if (mech === 'reviewer' && tpl.key === 'examiner') {
    assert.equal(intentText(active).text, String(active.dmg));
  }
}
assert.equal(takeQuestion(), null);
G.powers = ['brush', 'gluepot', 'mirrorcard', 'scratch'];
for (const right of [true, false]) {
  const normal = buildSettlement('base:strike', G);
  assert.deepEqual(buildSettlement('base:strike', G, { right, topic: 'example' }), normal);
}

// 缺题的旧挑战不能自动免答，切回学习或恢复旧断点也不能继承免答状态。
startRun(null, [], ['示例'], [], 'words');
assert.equal(canPlayCard('base:strike'), false);
assert.deepEqual(availableRelics(), POWERS);
assert.ok(obtainableCards().length < PACK.cards.length);
const examiner = makeFoe(FOES.find(tpl => tpl.key === 'examiner')!, 1);
beginBattle(examiner);
assert.ok(attackOf(examiner, G).total > examiner.dmg);
assert.ok(mechNote(G.enemy!));
assert.ok(loadQuestionBank('# 示例\n## 算术\n### 2+2=?\nA) 3\nB) 4\n= B\n').ok && startStudy());
const checkpoint = store.get(SAVE_KEY);
assert.ok(checkpoint);
startGameOnlyRun();
assert.ok(enterNode('0:0') && playCard(0));
assert.equal(panelOf('question'), null);
endRun(false);
assert.equal(store.get(SAVE_KEY), checkpoint);
assert.ok(resumeRun() && enterNode('0:0') && playCard(0));
const question = panelOf('question');
assert.ok(question);
answer(question.view.answer);
assert.equal(G.runOk, 1);
assert.equal(pendingAnswerEvents().length, 1);
