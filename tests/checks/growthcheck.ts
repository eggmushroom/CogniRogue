import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BAL, EVENTS, FLOOR_MAX, G, GROWTH_TIERS, PACK, SAVE_KEY, applyInstant, availableRewardCards,
  answer, answerHistory, askCard, chooseEventOption, confirmReturnHome, endRun, enterNode, growthLevel,
  initStudyMemory, isGrowthCard, loadQuestionBank, openReward, openShop, panelOf, questionProgress,
  recordAnswer, requestReturnHome, resetStageMemory, resumeRun, resolveCard, rulesStatic, saveRun, setScheduler,
  startEndlessTest, startRun, startStudy, takeCard,
} from '../../src/core';
import { EMPTY_LINK } from '../../src/core/combat/link';
import { planCardStrike } from '../../src/core/combat/strike';
import { growthXp, PROGRESS_KEY, resetGrowthCache } from '../../src/core/infra/progress';
import { settleBattleGrowth } from '../../src/core/journey/growth';

const store = new Map<string, string>([[PROGRESS_KEY, '{invalid']]);
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value); },
  removeItem: (key: string) => { store.delete(key); },
} });
setScheduler((_, fn) => fn());
loadQuestionBank(readFileSync(new URL('../packs/words.md', import.meta.url), 'utf8'));
const [first, second] = GROWTH_TIERS;
const [firstId, ...firstOthers] = first.ids;
const event = EVENTS.find(ev => ev.id === 'index-cards')!;
const shopCards = () => panelOf('shop')!.offers.filter(o => o.k === 'card');
const capOriginals = (except?: string) => {
  G.deck = PACK.cards.filter(c => !isGrowthCard(c.id) && c.id !== except)
    .flatMap(c => Array<string>(BAL.maxCopies).fill(c.id));
};

assert.equal(growthXp(), 0, 'corrupt legacy data starts at zero');
assert.equal(growthLevel().level, 0, 'the initial state has no tier unlocked');
startRun();
const starter = G.deck.slice();

// 其他卡都到上限，逐张确认核心卡是常规随机候选，不需要先解锁或从起手带入。
for (const id of ['c84', 'c93', 'c23', 'c83', 'c53', 'c85', 'c86']) {
  startRun();
  capOriginals(id);
  openReward();
  assert.deepEqual(panelOf('reward')!.cards.map(c => c.id), [id], `${id} can appear in a battle reward`);
  openShop();
  assert.deepEqual(shopCards(), [{ k: 'card', id, price: BAL.economy.cardPrice }], `${id} can appear at the shop`);

  G.powers.push('exlibris');
  assert.deepEqual(applyInstant('exlibris').cards, [id], `${id} can come from Ex Libris`);

  capOriginals(id);
  G.panel = { k: 'event', ev: event };
  chooseEventOption(0);
  assert.deepEqual(panelOf('cardget')!.ids, [id + '+'], `${id} can come from a random card event`);
}

startRun();
capOriginals();
openShop();
assert.deepEqual(shopCards(), [], 'a shop cannot stock locked or copy-capped cards');
openReward();
assert.equal(panelOf('reward')!.cards.length, 0);
G.powers.push('exlibris');
assert.equal(applyInstant('exlibris').cards?.length ?? 0, 0);
G.panel = { k: 'event', ev: event };
const oldHp = G.hp;
chooseEventOption(0);
assert.equal(G.hp, oldHp, 'locked cards cannot be received or paid for');
assert.ok(!G.deck.some(isGrowthCard));

startRun();
endRun(false);
assert.equal(panelOf('report')!.data.growth.total, 0, 'empty run cannot farm experience');

startRun();
const qids = G.runQuestions.slice(0, 32).map(q => q.qid);
assert.equal(qids.length, 32);
G.runOk = 64;
G.runBad = 32;
G.qAnswered = Object.fromEntries(qids.map(qid => [qid, true]));
G.qSolved = Object.fromEntries(qids.slice(0, 16).map(qid => [qid, true]));
G.stage = 3;
G.pos = { r: 11, i: 0 }; // 2 × 15 + 12 = 42 completed floors.
assert.equal(settleBattleGrowth('dead'), 50, 'only distinct questions and completed floors earn XP');
assert.equal(settleBattleGrowth('dead'), 0, 'battles cannot reissue XP');
saveRun();
const oldSnapshot = store.get(SAVE_KEY)!;
assert.ok(oldSnapshot);
endRun(false);
assert.deepEqual(panelOf('report')!.data.growth, {
  before: 0, total: 50, attempts: 4, accuracy: 4, exploration: 42, victory: 0,
}, 'a loss counts progress and each unique question at most once');
assert.equal(growthLevel().level, 1);
assert.equal(JSON.parse(store.get(PROGRESS_KEY)!).xp, 50);
assert.ok(!store.get(SAVE_KEY));
endRun(false);
assert.equal(growthXp(), 50);
const xpBeforeReplay = growthXp();
store.set(SAVE_KEY, oldSnapshot);
assert.ok(resumeRun());
endRun(false);
assert.equal(growthXp(), xpBeforeReplay,
  'replaying the same run snapshot cannot credit experience again');

startRun();
assert.deepEqual(G.deck, starter);
const random = Math.random;
try {
  Math.random = () => 0;
  openReward();
  const cards = panelOf('reward')!.cards;
  assert.equal(cards.length, BAL.rewardPicks);
  assert.equal(new Set(cards.map(c => c.id)).size, cards.length);
  assert.equal(cards[0].id, firstId, 'one reward slot can surface an unlocked growth card');
  assert.ok(takeCard(0));
} finally { Math.random = random; }
assert.ok(G.deck.includes(firstId));
assert.ok(resumeRun() && G.deck.includes(firstId), 'new cards survive a normal run save');
capOriginals();
G.deck.push(...firstOthers.flatMap(id => Array<string>(BAL.maxCopies).fill(id)));
openShop();
assert.deepEqual(shopCards(), [{ k: 'card', id: firstId, price: BAL.economy.growthPrice }],
  'unlocked growth cards can be stocked at the growth price');
G.powers.push('exlibris');
assert.deepEqual(applyInstant('exlibris').cards, [firstId]);
G.panel = { k: 'event', ev: event };
chooseEventOption(0);
assert.deepEqual(panelOf('cardget')!.ids, [firstId + '+']);
G.deck.push(...Array<string>(BAL.maxCopies - 2).fill(firstId));
openReward();
assert.equal(panelOf('reward')!.cards.length, 0, 'growth cards also obey the copy limit');

startRun();
endRun(true, { preview: true });
assert.equal(panelOf('report')!.data.growth.victory, BAL.growthXp.victory);
assert.equal(growthXp(), 50, 'the report preview does not grant XP');
startRun();
endRun(true);
assert.equal(growthXp(), 50 + BAL.growthXp.victory);

// A 400-question clear cannot unlock the entire five-tier progression.
const rate = BAL.growthXp;
const bestWholeBank = Math.floor(400 / rate.attemptsPerXp) + Math.floor(400 / rate.correctPerXp) + FLOOR_MAX * rate.floor + rate.victory;
assert.ok(bestWholeBank >= second.xp && bestWholeBank * 4 < GROWTH_TIERS.at(-1)!.xp);

// Old growth XP is kept, but an old checkpoint does not pay for the same work twice.
const legacy = JSON.parse(oldSnapshot);
delete legacy.growthTracked;
legacy.runId = 'run-old-growth';
store.set(SAVE_KEY, JSON.stringify(legacy));
store.set(PROGRESS_KEY, JSON.stringify({ xp: 750, settled: [] }));
resetGrowthCache();
assert.ok(resumeRun());
assert.equal(growthLevel().level, 4);
assert.equal(settleBattleGrowth('dead'), 0);
G.qSolved = { ...G.qSolved, ...Object.fromEntries(qids.slice(16, 20).map(qid => [qid, true])) };
assert.equal(settleBattleGrowth('dead'), 1);
endRun(false);
assert.deepEqual(panelOf('report')!.data.growth, {
  before: 750, total: 751, attempts: 0, accuracy: 1, exploration: 0, victory: 0,
});

assert.ok(startStudy());
const firstRun = G.runId;
const checkpoint = store.get(SAVE_KEY);
assert.ok(checkpoint);
assert.ok(enterNode('0:0') && askCard(0));
const oldAnswers = answerHistory().length;
answer(panelOf('question')!.view.answer);
assert.ok(askCard(0));
const pendingQuestion = panelOf('question');
requestReturnHome();
assert.equal(panelOf('run-home')?.from, pendingQuestion);
confirmReturnHome();
assert.equal(G.screen, 'title');
assert.equal(answerHistory().length, oldAnswers + 1, 'submitted learning answers survive leaving a battle');
assert.equal(store.get(SAVE_KEY), checkpoint);
assert.ok(resumeRun() && G.runId === firstRun && G.pos === null);
assert.equal(G.screen, 'map');
const topic = G.topics[0];
assert.ok(startEndlessTest([topic]));
requestReturnHome();
confirmReturnHome();
assert.equal(G.screen, 'title');
assert.equal(store.get(SAVE_KEY), checkpoint, 'an endless test cannot overwrite the paused map run');
assert.ok(startStudy() && G.runId !== firstRun);
assert.deepEqual(G.deck, starter);
assert.notEqual(store.get(SAVE_KEY), checkpoint);
requestReturnHome();
confirmReturnHome();
assert.ok(resumeRun() && G.runId !== firstRun);
assert.equal(growthXp(), 751, 'going home and starting fresh retains cross-run experience');

const availableGrowth = (xp: number) => availableRewardCards(xp).filter(c => isGrowthCard(c.id)).map(c => c.id);
assert.equal(GROWTH_TIERS.length, 5);
assert.equal(new Set(GROWTH_TIERS.flatMap(tier => tier.ids)).size, 15);
const expected: string[] = [];
let prev = 0;
let step = 0;
for (const [i, tier] of GROWTH_TIERS.entries()) {
  assert.equal(tier.level, i + 1);
  assert.equal(tier.ids.length, 3);
  assert.ok(tier.xp - prev > step, 'the XP gap widens at each tier');
  assert.deepEqual(availableGrowth(tier.xp - 1).sort(), expected.slice().sort());
  assert.equal(growthLevel(tier.xp - 1).next?.level, tier.level);
  expected.push(...tier.ids);
  assert.deepEqual(availableGrowth(tier.xp).sort(), expected.slice().sort());
  assert.equal(growthLevel(tier.xp).level, tier.level);
  step = tier.xp - prev;
  prev = tier.xp;
}
const max = growthLevel(GROWTH_TIERS.at(-1)!.xp + 100);
assert.equal(max.level, GROWTH_TIERS.length);
assert.equal(max.next, undefined);
assert.equal(max.fraction, 1);

// 同等铺垫下比较同一条构筑路线，避免后期解锁仅换名字、不提高上限。
const rules = rulesStatic([]);
const plan = (id: string, state: Partial<typeof EMPTY_LINK> = {}) =>
  planCardStrike(resolveCard(id, 0), { ...EMPTY_LINK, ...state }, rules);
const damage = ({ out }: ReturnType<typeof plan>) => out.hits.reduce((sum, n) => sum + n, 0);
assert.deepEqual(['c102', 'c109', 'c111', 'c114'].map(id => damage(plan(id, { drawnThisBattle: 20 }))), [36, 45, 55, 66]);
assert.deepEqual(['c103', 'c115'].map(id => damage(plan(id, { selfPaidThisBattle: 8 }))), [30, 54]);
const siege = plan('c110', { block: 20 });
const { out: finisher } = plan('c113', { block: 20 + siege.out.blk, nextBoost: siege.next });
assert.equal(siege.out.blk, 24);
assert.deepEqual(finisher.hits, [34, 34, 34]);
assert.equal(finisher.blk, 108);
assert.ok(finisher.pierce);

// The file edition stores history locally; eviction must not erase mastery.
resetStageMemory();
G.runBankId = 'words';
for (let i = 0; i < 51; i++) {
  G.runId = `run-offline-${i}`;
  recordAnswer({ stageTopic: 'Basics', qid: 'q1', right: true, choice: 1 });
}
assert.equal(answerHistory().length, 51, 'source-mode sync queue is never capped');
await initStudyMemory(true);
assert.equal(answerHistory().length, 50, 'old offline records are pruned at startup');
assert.equal(answerHistory()[0].runId, 'run-offline-1');
G.runId = 'run-offline-51';
recordAnswer({ stageTopic: 'Basics', qid: 'q1', right: true, choice: 1 });
assert.equal(answerHistory()[0].runId, 'run-offline-2');
assert.equal(answerHistory().length, 50, 'a new offline run evicts the oldest one');
assert.equal(questionProgress('Basics', 'q1')?.ok, 52);
assert.equal(growthXp(), 751, 'history retention does not change XP');

console.log('✓ 成长回归通过：经验结算、领取路径、五级十五张牌与递进数值');
