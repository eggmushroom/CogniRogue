import { BAL, FOES, MODE_BY_ID, STAGES, STAGE_ROWS } from '../model/data';
import type { CardId, HomeReturnPanel, ModeId, PowerId, Question, QuestionBank } from '../model/types';
import { G, newRunState, resetBattleFields } from '../infra/state';
import { pick, shuffle } from '../infra/util';
import { grantGold, raiseMaxHp, refillHp } from '../infra/write';
import { basicDeck } from '../cards/basics';
import { validTestDeck } from '../cards/test-deck';
import { applyInstant, clearStageOnce, rulesOf } from '../cards/powers';
import { activeBankId, bankSnapshot, bankTopicTitle, sourceBank } from '../library/bank';
import { newStudyQuestions } from '../library/pool';
import { buildRunPool, isRetired, neverAnswered, runLabel, studyTopicLabel } from '../library/stage';
import { wrongCount } from '../library/stagemem';
import { availableNodes, floorOf, genStage } from '../map/gen';
import { beginBattle, makeFoe, refreshStudyTurnAvailability, setSettleHandler, startBattle } from '../combat';
import { drawEvent } from './events';
import { openReward, openPowerDrop } from './rewards';
import { openShop } from './shop';
import { endRun } from './report';
import { settleBattleGrowth } from './growth';
import { clearRun, saveRun } from './save';
import { orderedStudyTopics } from './chapters';

// combat 只标出 G.pending，结算由这里接管
// 注册发生在 journey 加载时，战斗代码不再反向 import journey。
setSettleHandler(settlePending);

/** 没指定主题时随机抽 `BAL.topicsMin`–`BAL.topicsMax` 个：这就是「从所有主题里随机抽」那条路。 */
function pickTopics(): string[] {
  const all = Object.keys(sourceBank().byTopic).filter(topic => sourceBank().byTopic[topic]?.some(q => !q.disabled));
  if (!all.length) return [];
  const want = BAL.topicsMin + Math.floor(Math.random() * (BAL.topicsMax - BAL.topicsMin + 1));
  return shuffle(all).slice(0, Math.min(want, all.length));
}

function newRunId() {
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function initializeRun(mode: ModeId | null, startPowers: PowerId[], topics: string[], bankId: string,
  { rows, testDeck }: { rows?: number; testDeck?: readonly CardId[] } = {}) {
  Object.assign(G, newRunState(), {
    screen: 'map', mode, deck: testDeck ? [...testDeck] : basicDeck(),
    map: testDeck ? [] : genStage(1, rows), powers: startPowers,
    topics, stageTopic: runLabel(topics), runBankId: bankId, runId: newRunId(),
  });
  for (const id of startPowers) applyInstant(id);
}

let scannedStudyBank: { bank: QuestionBank; pool: Question[]; nextReturnAt: number } | undefined;

function scanStudyBank(bank: QuestionBank, pool: Question[], now = Date.now()) {
  let nextReturnAt = Infinity;
  if (G.practice?.study) {
    for (const topic of G.topics) {
      for (const { dueAt } of Object.values(bank.agentQuestions?.[topic] ?? {})) {
        if (dueAt > now) nextReturnAt = Math.min(nextReturnAt, dueAt);
      }
    }
  }
  scannedStudyBank = { bank, pool, nextReturnAt };
}

/** 保留完整塔通用入口，供旧挑战、模拟和调试使用。 */
export function startRun(mode: ModeId | null = null, extraPowers: PowerId[] = [], topics?: string[], pool?: Question[], bankId = activeBankId()) {
  const powers = [...new Set([...(mode ? MODE_BY_ID[mode].powers : []), ...extraPowers])];
  const picked = (topics?.length ? topics : pickTopics()).slice(0, BAL.topicsMax);
  clearRun();
  initializeRun(mode, powers, picked, bankId);
  if (pool) {
    G.runQuestions = pool;
  } else buildRunPool(picked);
}

/** 五幕地图固定；题库整本入池，首轮按章节推进。 */
export function startStudy(bankId = activeBankId()): boolean {
  const bank = bankSnapshot(bankId);
  if (!bank) return false;
  const topics = orderedStudyTopics(bank);
  const pool = topics.flatMap(topic => shuffle(bank.byTopic[topic].filter(q => !q.disabled)));
  if (!pool.length) return false;
  initializeRun('study', MODE_BY_ID.study.powers.slice(), topics, bankId);
  G.runQuestions = pool;
  G.practice = { study: true, battle: 0, lastAsked: {} };
  scanStudyBank(bank, pool);
  G.stageTopic = studyTopicLabel();
  saveRun();
  return true;
}

/** 在连招结算后移除停用题。学习局也可追加已选章节的新题。 */
export function syncStudyQuestions(): number {
  if ((!G.practice && !G.endless) || (G.screen !== 'map' && G.screen !== 'battle')
    || G.combo || G.busy || G.pending || G.panel.k === 'question') return 0;
  const bank = bankSnapshot(G.runBankId);
  const pool = G.runQuestions;
  const now = Date.now();
  // 每帧检查安全时机；只有题库或断点实际变化时才遍历题目。
  if (!bank || (scannedStudyBank?.bank === bank && scannedStudyBank.pool === pool && now < scannedStudyBank.nextReturnAt)) return 0;
  const disabled = new Set(Object.values(bank.byTopic).flatMap(questions => questions.filter(q => q.disabled).map(q => q.qid)));
  const retained = pool.filter(q => !disabled.has(q.qid));
  const added = G.practice?.study ? newStudyQuestions(pool, G.topics, bank.byTopic).filter(q => !q.disabled) : [];
  if (added.length || retained.length !== pool.length) {
    // 排到已有的新题之后。补完早期章节也不会抢占尚未开始的章节。
    G.runQuestions = [...retained, ...added];
    G.runCursor = pool.slice(0, G.runCursor).filter(q => !disabled.has(q.qid)).length;
    if (G.screen === 'map') saveRun();
  }
  if (G.practice?.study) {
    G.stageTopic = studyTopicLabel();
    if (G.screen === 'battle') refreshStudyTurnAvailability();
  }
  scanStudyBank(bank, G.runQuestions, now);
  return added.length;
}

export function startReview(topics: readonly string[]): boolean {
  const bank = sourceBank();
  const bankId = activeBankId();
  const picked = [...new Set(topics)].filter(topic => bank.byTopic[topic]?.some(q => !q.disabled)).slice(0, BAL.topicsMax);
  if (!picked.length) return false;
  const priority = (q: Question) => isRetired(q, bankId) ? 3
    : wrongCount(q.topic, q.qid, bankId) ? 0 : neverAnswered(q, bankId) ? 2 : 1;
  const pool = shuffle(picked.flatMap(topic => bank.byTopic[topic].filter(q => !q.disabled))).sort((a, b) => priority(a) - priority(b));
  initializeRun('review', MODE_BY_ID.review.powers.slice(), picked, bankId,
    { rows: Math.min(7, Math.max(4, Math.ceil(pool.length / 9) + 3)) });
  G.runQuestions = pool;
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
  const picked = [...new Set(topics)].filter(topic => bank.byTopic[topic]?.some(q => !q.disabled)).slice(0, BAL.topicsMax);
  if (!picked.length) return false;
  const questions = new Map<string, Question>();
  for (const topic of picked) for (const q of shuffle(bank.byTopic[topic].filter(q => !q.disabled))) questions.set(q.qid, q);
  initializeRun('test', [], picked, activeBankId(), { testDeck: deck });
  G.endless = { kills: 0, firstCorrect: 0 };
  G.stageTopic = runLabel(picked.map(topic => bankTopicTitle(bank, topic)));
  G.runQuestions = [...questions.values()];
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

export function canReturnHome() {
  const runScene = ['map', 'battle', 'rest', 'shop', 'event'].includes(G.screen);
  const mainScenePanel = (G.screen === 'rest' && G.panel.k === 'rest')
    || (G.screen === 'shop' && G.panel.k === 'shop')
    || (G.screen === 'event' && G.panel.k === 'event');
  return runScene && !G.busy && !G.pending
    && (G.panel.k === 'none' || (G.screen === 'battle' && G.panel.k === 'question') || mainScenePanel);
}

export function requestReturnHome() {
  const from = G.panel as HomeReturnPanel;
  if (canReturnHome()) G.panel = { k: 'run-home', from };
}

export function confirmReturnHome() {
  if (G.panel.k !== 'run-home' || G.busy || G.pending) return;
  // 无尽没有断点；离开等于提前结束，已提交的题照常结算。
  if (G.endless) settleBattleGrowth('dead');
  backToTitle();
}

export function enterNode(key: string): boolean {
  if (G.busy || G.screen !== 'map' || G.panel.k !== 'none' || !availableNodes().includes(key)) return false;
  const [r, i] = key.split(':').map(Number);
  const nd = G.map[r][i];
  G.node = nd;
  G.seen = { ...G.seen, [key]: true };
  if (nd.type === 'rest') { G.screen = 'rest'; G.panel = { k: 'rest' }; }
  else if (nd.type === 'event') { G.screen = 'event'; G.panel = { k: 'event', ev: drawEvent() }; }
  else if (nd.type === 'shop') { G.screen = 'shop'; openShop(); }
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
    if ((!G.practice || G.practice.study) && G.stage < STAGES.length) {
      const gold = grantGold(BAL.economy.boss);
      // 过幕宝物和它带来的新卡先显示，玩家确认后才切换地图并播放过幕动画。
      G.screen = 'battle';
      G.busy = false;
      // 先结束本幕限次效果，再发放宝物，确保宝物从获得时起作用于下一幕。
      clearStageOnce();
      if (!openPowerDrop(gold, gold)) nextStage();
    }
    else endRun(true);
  } else if (G.pending === 'dead') {
    settleBattleGrowth('dead');
    endRun(false);
  }
}

/** 过幕准备：换图并清走过的标记；上限 +stageMaxHp 且回满。宝物已在战斗界面展示。 */
/** 层号跨幕连续，玩家看到的是 41 → 42。 */
function nextStage() {
  const next = G.stage + 1;
  G.stage = next;
  G.pos = null;
  G.node = null;
  G.seen = {};
  G.map = genStage(next);
  resetBattleFields();
  G.carryBlock = 0;
  const grown = rulesOf().stageMaxHp;
  raiseMaxHp(grown);
  refillHp();
  G.panel = { k: 'none' };
  G.screen = 'map';
  G.busy = false;

  // 宝物池为空时，过幕准备完成后可直接保存断点。
  saveRun();
}

export function acknowledgeStageReward() {
  const panel = G.panel;
  if (panel.k === 'powerdrop' && panel.nextStageGold !== undefined) {
    if (panel.cards?.length) {
      G.panel = { k: 'cardget', ids: panel.cards, nextStageGold: panel.nextStageGold };
      return;
    }
    nextStage();
  } else if (panel.k === 'cardget' && panel.nextStageGold !== undefined) {
    nextStage();
  }
}

/** 再来一局回到开局选模式 */
export function restart() {
  backToTitle();
  G.panel = { k: 'boon' };
}

export function backToTitle() {
  scannedStudyBank = undefined;
  Object.assign(G, newRunState());
}
