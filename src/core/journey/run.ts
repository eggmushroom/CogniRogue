import { BAL, FOES, MODE_BY_ID, STAGES, STAGE_ROWS } from '../model/data';
import type { CardId, ModeId, PowerId, Question } from '../model/types';
import { G, newRunState, resetBattleFields } from '../infra/state';
import { pick, shuffle } from '../infra/util';
import { grantGold, raiseMaxHp, refillHp } from '../infra/write';
import { basicDeck } from '../cards/basics';
import { validTestDeck } from '../cards/test-deck';
import { applyInstant, clearStageOnce, rulesOf } from '../cards/powers';
import { activeBankId, bankTopicTitle, sourceBank } from '../library/bank';
import { buildRunPool, isRetired, runLabel, studyTopicLabel } from '../library/stage';
import { wrongCount } from '../library/stagemem';
import { availableNodes, floorOf, genStage } from '../map/gen';
import { beginBattle, makeFoe, setSettleHandler, startBattle } from '../combat';
import { drawEvent } from './events';
import { openReward, openPowerDrop } from './rewards';
import { openShop } from './shop';
import { endRun } from './report';
import { settleBattleGrowth } from './growth';
import { clearRun, saveRun } from './save';
import { neverAnswered, orderedStudyTopics } from './chapters';

// combat 只标出 G.pending，结算由这里接管
// 注册发生在 journey 加载时，战斗代码不再反向 import journey。
setSettleHandler(settlePending);

/** 没指定主题时随机抽 `BAL.topicsMin`–`BAL.topicsMax` 个：这就是「从所有主题里随机抽」那条路。 */
function pickTopics(): string[] {
  const all = Object.keys(sourceBank().byTopic);
  if (!all.length) return [];
  const want = BAL.topicsMin + Math.floor(Math.random() * (BAL.topicsMax - BAL.topicsMin + 1));
  return shuffle(all).slice(0, Math.min(want, all.length));
}

function newRunId() {
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function initializeRun(mode: ModeId | null, startPowers: PowerId[], topics: string[], bankId: string,
  { rows, testDeck }: { rows?: number; testDeck?: readonly CardId[] } = {}) {
  if (!testDeck) clearRun(); // 无尽不续档，也不覆盖正在学习或复习的存档。
  Object.assign(G, newRunState(), {
    screen: 'map', mode, deck: testDeck ? [...testDeck] : basicDeck(),
    map: testDeck ? [] : genStage(1, rows), powers: startPowers,
    topics, stageTopic: runLabel(topics), runBankId: bankId, runId: newRunId(),
  });
  for (const id of startPowers) applyInstant(id);
}

function useQuestionSnapshot(pool: Question[]) {
  G.runQuestions = pool;
  G.runQueue = pool.map(q => q.qid);
}

/** 保留完整塔通用入口，供旧挑战、模拟和调试使用。 */
export function startRun(mode: ModeId | null = null, extraPowers: PowerId[] = [], topics?: string[], pool?: Question[], bankId = activeBankId()) {
  const powers = [...new Set([...(mode ? MODE_BY_ID[mode].powers : []), ...extraPowers])];
  const picked = (topics?.length ? topics : pickTopics()).slice(0, BAL.topicsMax);
  initializeRun(mode, powers, picked, bankId);
  if (pool) {
    useQuestionSnapshot(pool);
  } else buildRunPool(picked);
}

/** 五幕地图固定；题库整本入池，章节在抽题时按掌握进度推进。 */
export function startStudy(): boolean {
  const bankId = activeBankId();
  const bank = sourceBank();
  const topics = orderedStudyTopics(bank);
  const pool = topics.flatMap(topic => shuffle(bank.byTopic[topic]));
  if (!pool.length) return false;
  initializeRun('study', MODE_BY_ID.study.powers.slice(), topics, bankId);
  useQuestionSnapshot(pool);
  G.practice = { study: true, battle: 0, lastAsked: {} };
  G.stageTopic = studyTopicLabel();
  saveRun();
  return true;
}

export function startReview(topics: readonly string[]): boolean {
  const bank = sourceBank();
  const picked = [...new Set(topics)].filter(topic => bank.byTopic[topic]?.length).slice(0, BAL.topicsMax);
  if (!picked.length) return false;
  const priority = (q: Question) => isRetired(q) ? 3
    : wrongCount(q.topic, q.qid) ? 0 : neverAnswered(q) ? 2 : 1;
  const pool = shuffle(picked.flatMap(topic => bank.byTopic[topic])).sort((a, b) => priority(a) - priority(b));
  initializeRun('review', MODE_BY_ID.review.powers.slice(), picked, activeBankId(),
    { rows: Math.min(7, Math.max(4, Math.ceil(pool.length / 9) + 3)) });
  useQuestionSnapshot(pool);
  G.practice = { battle: 0, lastAsked: {} };
  G.stageTopic = runLabel(picked.map(topic => bankTopicTitle(bank, topic)));
  saveRun();
  return true;
}

const TEST_BAND_SIZE = 8;

/** 选中的主题全量入池（包含已掌握题），开局后题目和牌组都固定。 */
export function startEndlessTest(topics: readonly string[], deck: readonly CardId[] = basicDeck()): boolean {
  if (!validTestDeck(deck)) return false;
  const bank = sourceBank();
  const picked = [...new Set(topics)].filter(topic => bank.byTopic[topic]?.length).slice(0, BAL.topicsMax);
  if (!picked.length) return false;
  const questions = new Map<string, Question>();
  for (const topic of picked) for (const q of shuffle(bank.byTopic[topic])) questions.set(q.qid, q);
  initializeRun('test', [], picked, activeBankId(), { testDeck: deck });
  G.endless = { kills: 0, firstCorrect: 0 };
  G.stageTopic = runLabel(picked.map(topic => bankTopicTitle(bank, topic)));
  useQuestionSnapshot([...questions.values()]);
  nextTestEnemy(0);
  return true;
}

function nextTestEnemy(kills: number) {
  const band = Math.floor(kills / TEST_BAND_SIZE);
  const slot = kills % TEST_BAND_SIZE;
  G.stage = Math.min(STAGES.length, band + 1);
  const type = slot === TEST_BAND_SIZE - 1 ? 'boss' : slot === 3 ? 'elite' : 'fight';
  const pool = FOES.filter(f => f.stage === G.stage && f.type === type && f.key !== G.enemy?.key);
  const row = type === 'boss' ? STAGE_ROWS - 1 : Math.floor(slot * STAGE_ROWS / TEST_BAND_SIZE);
  const enemy = makeFoe(pick(pool), floorOf(G.stage, row));
  // 过完五套敌人仍继续使用最后一幕的物种，强度按轮增加。
  const extra = Math.max(0, band + 1 - STAGES.length);
  enemy.hp = enemy.maxHp += extra * 12;
  enemy.dmg = enemy.baseDmg += extra * 2;
  beginBattle(enemy);
}

export function canEndTest() {
  return G.screen === 'battle' && !!G.endless && !G.busy && !G.pending
    && (G.panel.k === 'none' || G.panel.k === 'question');
}

export function requestEndTest() {
  const from = G.panel;
  if (canEndTest() && (from.k === 'none' || from.k === 'question')) G.panel = { k: 'test-end', from };
}

export function confirmEndTest() {
  if (G.screen !== 'battle' || !G.endless || G.panel.k !== 'test-end' || G.busy || G.pending) return;
  settleBattleGrowth('dead');
  endRun(false, { testReason: 'quit' });
}

export function enterNode(key: string): boolean {
  if (G.busy || G.screen !== 'map' || G.panel.k !== 'none' || !availableNodes().includes(key)) return false;
  const [r, i] = key.split(':').map(Number);
  const nd = G.map[r][i];
  G.node = nd;
  G.seen[key] = true;
  if (nd.type === 'rest') G.panel = { k: 'rest' };
  else if (nd.type === 'event') G.panel = { k: 'event', ev: drawEvent() };
  else if (nd.type === 'shop') openShop();
  else startBattle(nd);
  return true;
}

/** 把待处理的胜负推进一步，所有战斗结束路径都必须走这里 */
export function settlePending() {
  // 普通战斗的 pending 会保留到离开奖励；已打开的奖励面板不能再结算。
  if (G.panel.k !== 'none') return;
  if (G.endless) {
    const result = G.pending;
    if (G.screen !== 'battle' || !result) return;
    settleBattleGrowth(result);
    if (result !== 'dead' || (G.enemy && G.enemy.hp <= 0)) G.endless.kills += 1;
    if (result === 'dead') endRun(false);
    else nextTestEnemy(G.endless.kills);
    return;
  }
  if (G.pending === 'clear') {
    settleBattleGrowth('clear');
    const gold = grantGold(G.node?.type === 'elite' ? BAL.economy.elite : BAL.economy.fight);
    openReward(gold);
  }
  else if (G.pending === 'win') {
    settleBattleGrowth('win');
    // 最终首领之后不再有商店，不发无法使用的金币。
    if ((!G.practice || G.practice.study) && G.stage < STAGES.length) nextStage(grantGold(BAL.economy.boss));
    else endRun(true);
  } else if (G.pending === 'dead') {
    settleBattleGrowth('dead');
    endRun(false);
  }
}

/** 过幕三件事：换图并清走过的标记；上限 +stageMaxHp 且回满；再掉落一件宝物。 */
/** 层号跨幕连续，玩家看到的是 41 → 42。 */
function nextStage(gold: number) {
  const next = G.stage + 1;
  G.stage = next;
  // 新的一幕重置本幕统计，学习章节和整局统计不动。
  G.stageOk = 0;
  G.stageBad = 0;
  G.pos = null;
  G.node = null;
  G.seen = {};
  G.map = genStage(next);
  resetBattleFields();
  G.carryBlock = 0;
  clearStageOnce();
  const grown = rulesOf().stageMaxHp;
  raiseMaxHp(grown);
  refillHp();
  G.panel = { k: 'none' };
  G.screen = 'map';
  G.busy = false;

  openPowerDrop(gold);
  // 宝物池已经取空时没有确认面板，可直接保存过幕断点。
  saveRun();
}

/** 再来一局回到开局选模式 */
export function restart() {
  backToTitle();
  G.panel = { k: 'boon' };
}

export function backToTitle() {
  Object.assign(G, newRunState());
}
