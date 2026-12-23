import { BAL, FOES, MODE_BY_ID, STAGES, STAGE_ROWS } from '../model/data';
import type { CardId, HomeReturnPanel, ModeId, PowerId, Question, QuestionBank } from '../model/types';
import { G, newRunState, resetBattleFields, clearStageOnce } from '../infra/state';
import { pick, shuffle } from '../infra/util';
import { grantGold, raiseMaxHp, refillHp } from '../infra/write';
import { basicDeck } from '../cards/basics';
import { validTestDeck } from '../cards/test-deck';
import { applyInstant, rulesOf } from '../cards/powers';
import { activeBankId, bankSnapshot, sourceBank } from '../library/bank';
import { newChapterQuestions } from '../library/pool';
import { buildRunPool, isRetired, neverAnswered, reviewNeedsQuestions, runLabel, studyTopicLabel } from '../library/stage';
import { wrongCount } from '../library/stagemem';
import { availableNodes, floorOf, genStage } from '../map/gen';
import { beginBattle, makeFoe, setSettleHandler, startBattle } from '../combat';
import { drawEvent } from './events';
import { openReward, openPowerDrop } from './rewards';
import { openShop } from './shop';
import { endRun } from './report';
import { settleBattleGrowth } from './growth';
import { clearRun, saveRun } from './save';
import { chapterQuestions, orderedStudyTopics, randomChapters, selectedChapters } from './chapters';

// combat 只标出 G.pending，结算由这里接管
// 注册发生在 journey 加载时，战斗代码不再反向 import journey。
setSettleHandler(settlePending);

function newRunId() {
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function initializeGame(rows?: number, testDeck?: readonly CardId[]) {
  Object.assign(G, newRunState(), {
    screen: 'map', deck: testDeck ? [...testDeck] : basicDeck(),
    map: testDeck ? [] : genStage(1, rows), runId: newRunId(),
  });
}

/** 内部纯游戏入口。独立于题库，不覆盖正在学习的断点。 */
export function startGameOnlyRun() {
  initializeGame();
  G.cardPlay = 'direct';
}

function initializeQuizRun(mode: ModeId | null, startPowers: PowerId[], topics: string[], bankId: string,
  { rows, testDeck, stageTopic = runLabel(topics) }: { rows?: number; testDeck?: readonly CardId[]; stageTopic?: string } = {}) {
  initializeGame(rows, testDeck);
  Object.assign(G, { mode, powers: startPowers, topics, stageTopic, runBankId: bankId });
  for (const id of startPowers) applyInstant(id);
}

let scannedStudyBank: { bank: QuestionBank; pool: Question[] } | undefined;

/** 保留完整塔通用入口，供旧挑战、模拟和调试使用。 */
export function startRun(mode: ModeId | null = null, extraPowers: PowerId[] = [], topics?: string[], pool?: Question[], bankId = activeBankId()) {
  const powers = [...new Set([...(mode ? MODE_BY_ID[mode].powers : []), ...extraPowers])];
  const picked = (topics?.length ? topics : randomChapters(sourceBank())).slice(0, BAL.topicsMax);
  clearRun();
  initializeQuizRun(mode, powers, picked, bankId);
  if (pool) {
    G.runQuestions = pool;
  } else buildRunPool(picked);
}

/** 五幕地图固定；题库整本入池，首轮按章节推进。 */
export function startStudy(bankId = activeBankId()): boolean {
  const bank = bankSnapshot(bankId);
  if (!bank) return false;
  const topics = orderedStudyTopics(bank);
  const pool = topics.flatMap(topic => shuffle(chapterQuestions(bank, topic)));
  if (!pool.length) return false;
  initializeQuizRun('study', MODE_BY_ID.study.powers.slice(), topics, bankId);
  G.runQuestions = pool;
  G.practice = { study: true, battle: 0, lastAsked: {} };
  scannedStudyBank = { bank, pool };
  G.stageTopic = studyTopicLabel();
  saveRun();
  return true;
}

/** 在连招结算后移除停用题。学习局也可追加已选章节的新题。 */
export function syncStudyQuestions(): number {
  if ((!G.practice && !G.endless) || (G.screen !== 'map' && G.screen !== 'battle')
    || G.combo || G.busy || G.pending || G.panel.k === 'question') return 0;
  const bank = bankSnapshot(G.runBankId);
  if (!bank) return 0;
  const pool = G.runQuestions;
  const added = scannedStudyBank?.bank === bank && scannedStudyBank.pool === pool ? 0 : syncQuestionPool(bank, pool);
  if (G.practice?.study) G.stageTopic = studyTopicLabel();
  return added;
}

/** 冷却到期只改变可用性。只有题库或断点变化才重新合并题池。 */
function syncQuestionPool(bank: QuestionBank, pool: Question[]): number {
  const disabled = new Set(Object.values(bank.byTopic).flatMap(questions => questions.filter(q => q.disabled).map(q => q.qid)));
  const retained = pool.filter(q => !disabled.has(q.qid));
  // 编辑会停用旧 ID 并发布新 ID。复习只补空掉的已选章，不让普通补题改变其余快照。
  let refill: string[] = [];
  if (G.practice?.study) refill = G.topics;
  else if (G.practice) {
    const remaining = new Set(retained.map(q => q.topic));
    refill = G.topics.filter(t => !remaining.has(t));
  }
  const added = refill.length ? newChapterQuestions(retained, refill, bank.byTopic) : [];
  if (G.practice && !G.practice.study && !retained.length && !added.length) {
    // 保留最后一个可用断点，允许用户恢复题目后再继续。
    backToTitle();
    G.panel = { k: 'boon', msg: '所选章节已无可用题目，请恢复题目或重新选择章节。' };
    return 0;
  }
  if (added.length || retained.length !== pool.length) {
    // 排到已有的新题之后。补完早期章节也不会抢占尚未开始的章节。
    G.runQuestions = [...retained, ...added];
    G.runCursor = pool.slice(0, G.runCursor).filter(q => !disabled.has(q.qid)).length;
    if (G.screen === 'map') saveRun();
  }
  scannedStudyBank = { bank, pool: G.runQuestions };
  return added.length;
}

export function startReview(topics: readonly string[]): boolean {
  const bank = sourceBank();
  const bankId = activeBankId();
  const { picked, label } = selectedChapters(bank, topics);
  if (!picked.length) return false;
  const priority = (q: Question) => isRetired(q, bankId) ? 3
    : wrongCount(q.topic, q.qid, bankId) ? 0 : neverAnswered(q, bankId) ? 2 : 1;
  const pool = shuffle(picked.flatMap(topic => chapterQuestions(bank, topic))).sort((a, b) => priority(a) - priority(b));
  initializeQuizRun('review', MODE_BY_ID.review.powers.slice(), picked, bankId,
    { stageTopic: label, rows: Math.min(7, Math.max(4, Math.ceil(pool.length / 9) + 3)) });
  G.runQuestions = pool;
  G.practice = { battle: 0, lastAsked: {} };
  saveRun();
  return true;
}

const TEST_BAND_SIZE = 8;

/** 选中的主题全量入池（包含已掌握题），开局后题目和牌组都固定。 */
export function startEndlessTest(topics: readonly string[], deck: readonly CardId[] = basicDeck()): boolean {
  if (!validTestDeck(deck)) return false;
  const bank = sourceBank();
  const { picked, label } = selectedChapters(bank, topics);
  if (!picked.length) return false;
  const questions = new Map<string, Question>();
  for (const topic of picked) for (const q of shuffle(chapterQuestions(bank, topic))) questions.set(q.qid, q);
  initializeQuizRun('test', [], picked, activeBankId(), { stageTopic: label, testDeck: deck });
  G.endless = { kills: 0, firstCorrect: 0 };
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
  if (G.busy || G.screen !== 'map' || G.panel.k !== 'none' || reviewNeedsQuestions() || !availableNodes().includes(key)) return false;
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
function nextStage() {
  const next = G.stage + 1;
  G.stage = next;
  G.pos = null;
  G.node = null;
  G.seen = {};
  G.map = genStage(next);
  resetBattleFields();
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
