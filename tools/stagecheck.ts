/** 过幕与新机制的结构检查：`npm run stage`。 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { BAL, FOES, LINK_POWER, MODES, POWERS, STAGES, STAGE_ROWS, effSummaryOf } from '../src/core/model';
import type { MapNode, NodeType, PowerId, Question } from '../src/core/model';
import {
  EVENTS, G, answer, askCard, canAsk, canPayHp, cancelPanel, ackCardGet, acknowledgeStageReward, chooseEventOption, clearRun, defOf,
  endTurn, forgetCard, intentText, requestSettle, submitCombo, toggleCard,
  runSaveFailed, runSaveInfo, saveRun, skipReward, takeCard, startBattle, startTurn, upgradeCard, openReward, openPowerDrop,
  loadQuestionBank, PACK, startRun, ackPower, mergePacks, genStage, floorOf,
  allQuestions, stageMemOf, resetStageMemory, recordAnswer, studySnapshot, STUDY_SNAPSHOT_V,
  groupRunAnswers, rightCount, runPool, runQuestionProgress, isRetired, buildRunPool, nextQuestions, sourceBank,
  cardKind, BASICS, drawBattleQuestions, battleQuestionCount, takeQuestion, MAX_PICK_PER_RUN,
  openCardPick, statOf, isUpgraded, makeFoe, resumeRun, onceThisFight, restHeal,
  rulesOf, onceThisStage, onceThisRun, applyInstant, clearStageOnce, clearRunOnce,
  grantBlock, setBlock, loseHp, healHp, drawCards, JUNK_ID,
  lastFeedback, onFx, effFace, planStrike, setScheduler, panelOf, buildSettlement,
  parseQuestionBank, questionId, shuffleOptions, SNAP_V, SAVE_KEY, drawEvent, MAP_COLS,
  isBasicId, baseIdOf, mechAmt, mechNote, endRun, takeAnswerUpload, finishAnswerUpload,
  answerHistory, cardPickSlots, copyPickedCard, eventOptionBlocker, restWanted,
  availableNodes, buyShopOffer, enterNode, grantGold, leaveShop, openShop, shopOfferBlocker, spendGold,
  backToTitle, startReview, startStudy, startEndlessTest, requestEndTest, confirmEndTest,
  syncStudyQuestions,
  currentStudyChapter, studyIsComplete, studyTopicLabel, curFloor, FLOOR_MAX,
  basicDeck, beginBattle, testCardPool, validTestDeck, checkPending,
  judgeAnswer, advanceAnswer, COMBO_STAMP_MS, COMBO_SWEEP_MS, comboSweepGap,
} from '../src/core';
import { cardRuleOf } from '../src/core/cards/synergy';
import { growthXp } from '../src/core/infra/progress';

// 结构检查用同步调度，core 的演出延时不会真的挂住测试。
setScheduler((_, fn) => fn());
const here = dirname(fileURLToPath(import.meta.url));
loadQuestionBank(mergePacks(
  [readFileSync(join(here, '..', 'packs', 'words.md'), 'utf8')],
  '英语单词表 · 临时题库',
));

let fails = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) fails += 1;
};

{
  const rows = ['错错', '错对', '对错', '对对'].flatMap(qid => [...qid].map((result, i) => ({
    qid, type: 'answer' as const, right: result === '对', optionOrder: i ? [1, 0] : [0, 1],
  })));
  const { wrong, right, reset } = groupRunAnswers([...rows, { qid: '错对', type: 'reset' as const }]);
  ok(wrong.length === 2 && right.length === 2 && reset.length === 1
    && [...wrong, ...right].map(row => row.attempts[0].qid + row.misses).join() === '对错1,错错2,对对0,错对1'
    && right[1].attempts[0] === rows[3] && right[1].attempts[1] === rows[2],
    '重答按末次结果归类，累计错次、逐次选项顺序和重置事件独立保留');
}
const panelKind = () => G.panel.k;
function playCorrectAt(idx: number) {
  askCard(idx);
  const q = panelOf('question');
  if (!q) throw new Error('测试牌没有出题');
  answer(q.view.answer);
}

// ── 1. 怪物 ──
for (const s of STAGES) {
  const mine = FOES.filter((f) => f.stage === s.i);
  const n = mine.filter((f) => f.type === 'fight').length;
  const e = mine.filter((f) => f.type === 'elite').length;
  const b = mine.filter((f) => f.type === 'boss').length;
  ok(n >= 6 && e >= 3 && b === 1, `第 ${s.i} 幕 ${s.name}：${n} 普通 / ${e} 精英 / ${b} Boss`);
}
ok(new Set(FOES.map((f) => f.key)).size === FOES.length, `敌人 key 不重复（共 ${FOES.length} 种）`);
{
  startRun();
  const realRandom = Math.random;
  try {
    for (const s of STAGES) {
      G.stage = s.i;
      const map = genStage(s.i);
      for (const type of ['fight', 'elite', 'boss'] as const) {
        const nd = map.flat().find((node) => node.type === type)!;
        const expected = FOES.filter((f) => f.stage === s.i && f.type === type);
        const drawn = new Set<string | undefined>();
        // 落在每个抽样区间的正中，避免随机覆盖把漏掉的怪藏起来。
        for (let i = 0; i < expected.length; i++) {
          Math.random = () => (i + 0.5) / expected.length;
          startBattle(nd);
          drawn.add(G.enemy?.key);
        }
        Math.random = realRandom;
        ok(expected.every((f) => drawn.has(f.key)), `第 ${s.i} 幕 ${type} 节点能抽到全部 ${expected.length} 种对应敌人`);
      }
    }
  } finally {
    Math.random = realRandom;
  }
}

// ── 2. 地图 ──
ok(STAGE_ROWS === 15 && floorOf(3, 0) === 31 && floorOf(5, 14) === 75 && FLOOR_MAX === 75,
  '每幕 15 层：第 3 幕第 1 层 = 31，第 5 幕末 = 75');

{
  const types: NodeType[] = ['fight', 'elite', 'event', 'rest', 'shop', 'boss'];
  const cases = [...STAGES.map(s => [s.i, STAGE_ROWS]), ...[4, 5, 6, 7].map(n => [1, n])];
  const realRandom = Math.random;
  const samples = 100;
  let seed = 42;
  Math.random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  try {
    for (const [stage, size] of cases) {
      const full = size === STAGE_ROWS;
      const { start, fight, elite, growthPrice } = BAL.economy;
      const avg = Object.fromEntries(types.map(t => [t, 0])) as Record<NodeType, number>;
      const shapes = new Set<string>();
      const startSizes = new Set<number>();
      let topology = true, layout = true, pace = true, choices = true, affordable = true, planar = true;
      let noBottlenecks = true;
      let maxStreak = 0, maxEventStreak = 0;
      for (let i = 0; i < samples; i++) {
        const g = genStage(stage, size);
        const shops = g.flat().filter(nd => nd.type === 'shop');
        const elites = g.flat().filter(nd => nd.type === 'elite');
        const collapse = (type: NodeType) => g.filter(row => row.every(nd => nd.type === type)).length;
        const [boss] = g.at(-1)!;
        layout &&= g.length === size && g[0].every(nd => nd.type === 'fight')
          && g.at(-2)!.every(nd => nd.type === 'rest') && g.at(-1)!.length === 1
          && boss.type === 'boss' && boss.col === Math.floor(MAP_COLS / 2);
        startSizes.add(g[0].length);
        noBottlenecks &&= g.slice(0, -1).every(row => row.length >= 2 && row.length <= 4);
        pace &&= full
          ? collapse('rest') === 2 && collapse('event') === 1 && shops.length === 2 && elites.length === (stage >= 3 ? 3 : 2)
            && shops[0].r >= 4 && shops[0].r <= 5 && shops[1].r === 11
            && elites.every(nd => nd.r >= 6 && nd.r <= 12)
          : collapse('rest') === 1 && shops.length === (size >= 6 ? 1 : 0) && elites.length === 0;
        shapes.add(g.map(row => row.map(nd => nd.col).join('')).join('/'));

        // DAG：同等随机选择每条出边求平均值，同时检查最坏路线。
        let previous: { odds: number; gold: number; streak: number; eventStreak: number }[] = [];
        g.forEach((row, r) => {
          const parents = g[r - 1] ?? [];
          let rightmostExit = -1;
          for (const parent of parents) {
            planar &&= parent.next.every(j => j >= rightmostExit);
            rightmostExit = Math.max(rightmostExit, ...parent.next);
          }
          topology &&= row.length >= 1 && row.length <= MAP_COLS && row.every((nd, j) =>
            nd.col >= 0 && nd.col < MAP_COLS && (j === 0 || nd.col > row[j - 1].col)
            && (r === size - 1 || (nd.next.length > 0 && new Set(nd.next).size === nd.next.length
              && nd.next.every(k => !!g[r + 1][k]))));
          previous = row.map((nd, j) => {
            const incoming = parents.filter(p => p.next.includes(j));
            topology &&= r === 0 || incoming.length > 0
              && (r === size - 1 || parents.some(p => Math.abs(p.col - nd.col) <= 1));
            const odds = r === 0 ? 1 / row.length : incoming.reduce((acc, p) => acc + previous[p.i].odds / p.next.length, 0);
            const gold = r === 0 ? start : Math.min(...incoming.map(p => previous[p.i].gold));
            const streak = ['fight', 'elite', 'boss'].includes(nd.type)
              ? 1 + Math.max(0, ...incoming.map(p => previous[p.i].streak)) : 0;
            const eventStreak = nd.type === 'event'
              ? 1 + Math.max(0, ...incoming.map(p => previous[p.i].eventStreak)) : 0;
            if (nd.type === 'shop' || nd.type === 'elite') {
              const alternate = nd.type === 'shop' && full ? 'event' : 'fight';
              choices &&= incoming.length > 0 && incoming.every(p => p.next.some(k => row[k].type === alternate));
            }
            if (nd.type === 'shop') affordable &&= gold >= growthPrice;
            maxStreak = Math.max(maxStreak, streak);
            maxEventStreak = Math.max(maxEventStreak, eventStreak);
            avg[nd.type] += odds / samples;
            return { odds, gold: gold + (nd.type === 'fight' ? fight : nd.type === 'elite' ? elite : 0), streak, eventStreak };
          });
        });
      }
      const label = full ? `第 ${stage} 幕` : `复习 ${size} 层`;
      ok(topology && layout && shapes.size > 1, `${label}：${samples} 张地图均连通，首领在顶层中央，列形不同`);
      ok(planar, `${label}：相邻楼层的连线保持左右顺序`);
      ok(noBottlenecks && startSizes.size === 3, `${label}：起点和中间层均为 2–4 个节点，起点数量随机`);
      ok(pace && choices && affordable && maxStreak <= 4 && maxEventStreak <= 2,
        `${label}：精英与商店可绕开，靠战斗能挣够卡牌钱；最多连战 ${maxStreak} 场、连续事件 ${maxEventStreak} 个`);
      if (full) {
        ok(avg.fight >= 6 && avg.fight <= 7.2 && avg.fight + avg.elite + avg.boss <= 9
          && avg.elite >= 0.5 && avg.elite <= 2
          && avg.shop >= 0.5 && avg.shop <= 1.5 && avg.rest >= 2 && avg.rest <= 3,
        `${label}单线均值（普通／精英／事件／复习／商店／首领）：${types.map(t => avg[t].toFixed(2)).join('／')}`);
      }
    }
  } finally {
    Math.random = realRandom;
  }
}

// 事件池：一局十几个事件节点，四个模板轮着来会变成补给站。
// 池子抽空之前不重复；模板数量本身也要够一局用。
{
  const kept = G.eventsSeen;
  const keptStage = G.stage;
  G.stage = 1;
  G.eventsSeen = [];
  for (let stage = 1; stage <= STAGES.length; stage++) {
    G.stage = stage;
    const newlyEligible = EVENTS.filter(ev => (ev.minStage ?? 1) === stage);
    const drawn = newlyEligible.map(() => drawEvent());
    ok(drawn.every(ev => newlyEligible.includes(ev)) && new Set(drawn).size === drawn.length,
      `第 ${stage} 幕事件：不提前抽高幕事件，已出现的事件让位给未出现的（新增 ${drawn.length} 个）`);
  }
  ok(new Set(EVENTS.map(ev => ev.id)).size === EVENTS.length && G.eventsSeen.length === EVENTS.length,
    `${EVENTS.length} 个事件模板，编号唯一，抽空前不重复`);
  ok(EVENTS.includes(drawEvent()), '合格的事件都遇过后，可以再次抽取');
  G.eventsSeen = kept;
  G.stage = keptStage;
}

// 新事件：定向发牌、定点复制、等量替换、批量精炼与折损上限。
{
  function showEvent(id: string) {
    const ev = EVENTS.find(e => e.id === id)!;
    G.panel = { k: 'event', ev };
    return ev;
  }

  for (const i of [0, 1]) {
    startRun();
    const ev = showEvent('section-index');
    const hp = G.hp;
    chooseEventOption(i);
    const card = defOf(panelOf('cardget')?.ids[0]);
    ok(card.kind === 'knowledge' && !!card.effects.attack === (i === 0)
      && (i === 0 || card.effects.block !== undefined || (card.effects.prepare?.blockMultiplier ?? 1) > 1)
      && hp - G.hp === ev.opts[i].payHp, `分卷索引：选第 ${i + 1} 卷只发对应类别，成功才付代价`);
  }

  startRun();
  const copy = showEvent('tracing-table');
  const oldHp = G.hp;
  const copies = BAL.maxCopies;
  G.deck = [...Array<string>(copies).fill('c33'), 'c85+', 'base:guard'];
  const size = G.deck.length;
  chooseEventOption(0);
  ok(panelOf('cardpick')?.mode === 'copy' && cardPickSlots('copy').join() === String(copies)
    && !copyPickedCard(0), '描影台：只能点选未达到上限的知识卡');
  cancelPanel();
  ok(panelOf('event')?.ev === copy && G.pendingCost === 0 && G.hp === oldHp && G.deck.length === size,
    '描影台：取消回到原事件，不消耗生命也不改变牌组');
  chooseEventOption(0);
  ok(copyPickedCard(copies) && panelOf('cardget')?.ids[0] === 'c85+' && G.deck.at(-1) === 'c85+'
    && G.hp === oldHp - copy.opts[0].payHp! && G.pendingCost === 0 && !copyPickedCard(copies),
    '描影台：复制精炼状态，只结算一次代价，看牌后才结算节点');
  ackCardGet();
  ok(panelKind() === 'none', '描影台：确认后回到地图');

  startRun();
  const swap = showEvent('palimpsest');
  G.deck = ['base:strike+', 'base:guard', 'c33', 'c85', 'c97'];
  const hpBeforeSwap = G.hp;
  chooseEventOption(0);
  ok(G.deck.length === 5 && G.deck[0] === 'base:strike+' && defOf(G.deck[1]).kind === 'knowledge'
    && panelOf('cardget')?.ids[0] === G.deck[1] && G.hp === hpBeforeSwap - swap.opts[0].payHp!,
    '重写的旧稿：只替换未精炼的基础牌，不增加牌组张数');

  startRun();
  const proof = showEvent('proof-sheets');
  G.deck = ['base:guard', 'c33', 'c85+'];
  const hpBeforeProof = G.hp;
  chooseEventOption(0);
  ok(eventOptionBlocker(proof.opts[0]) !== null && panelOf('event')?.ev === proof && G.hp === hpBeforeProof,
    '夜班校样：合格牌不足时不开放批量精炼，也不扣血');
  G.deck.push('c97');
  chooseEventOption(0);
  ok(G.deck.join() === 'base:guard,c33+,c85+,c97+' && panelOf('cardget')?.ids.length === 2
    && hpBeforeProof - G.hp === proof.opts[0].payHp, '夜班校样：批量精炼两张不同的牌位，保留已经精炼的牌');

  startRun();
  const scale = showEvent('margin-scale');
  const full = G.maxHp;
  chooseEventOption(0);
  ok(eventOptionBlocker(scale.opts[0]) !== null && G.maxHp === full && panelOf('event')?.ev === scale,
    '页边秤：当前生命过高、换不到血时不损失上限');
  G.hp -= 18;
  chooseEventOption(0);
  ok(G.maxHp === full - 6 && G.hp === G.maxHp && panelKind() === 'none',
    '页边秤：永久降低本局上限，治疗不会超过新上限');
}

// 复习点用玩家当前踏上的节点楼层，不用上一个位置或幕内楼层。
{
  function atRest(stage: number, row: number) {
    startRun('test');
    G.stage = stage;
    G.pos = row > 0 ? { r: row - 1, i: 0 } : null;
    G.node = { r: row, i: 0, key: `${row}:0`, col: 0, type: 'rest', next: [] };
    G.panel = { k: 'rest' };
    G.maxHp = 140;
    G.hp = 1;
  }
  atRest(1, 4);
  const atFive = restWanted();
  atRest(1, 5);
  const atSix = restWanted();
  ok(atFive === BAL.restHp && atSix === atFive + 1, '复习：第 5 层到第 6 层增加 1 点，读取新节点位置');
  atRest(5, STAGE_ROWS - 2);
  G.powers = ['mend', 'atlas'];
  const first = restWanted();
  ok(restWanted() === first && !G.onceStage.atlas && first === BAL.restHp + 14 + BAL.mendRest + BAL.atlasHeal,
    '复习：第 74 层叠加楼层、修书胶和地图册，查看不消耗地图册');
  restHeal();
  ok(G.hp - 1 === first && !!G.onceStage.atlas && restWanted() === first - BAL.atlasHeal,
    '复习：实际回复与预览一致，地图册一幕只触发一次');
  G.hp = G.maxHp - 2;
  restHeal();
  ok(G.hp === G.maxHp, '复习：回复仍封顶于生命上限');
}

/**
 * 过幕掉落里会**当场**加生命上限的增益 —— 只有书脊（`applyInstant` 里调 `raiseMaxHp`）。
 *
 * 茶**不在**这里：它改的是 `stageMaxHp`，下一次过幕才兑现。把它算成"当场"，
 * 等于要求"这一屏别掉出茶来"，而掉落是随机的 —— 每隔几十次红一次，
 * 读数（40 → 54）看着像"上限加少了"，其实是断言把两件事混成了一件。
 */
const DROP_HP: Record<string, number> = { spine: BAL.spineHp };

/** 过幕后新拿到的增益里，有多少点是直接加在生命上限上的。 */
function DROP_HP_GAINED(had: readonly string[]): number {
  return G.powers.filter((p) => !had.includes(p)).reduce((n, p) => n + (DROP_HP[p] ?? 0), 0);
}

// ── 3. 过幕 ──
startRun();
const before = { maxHp: G.maxHp, stage: G.stage, powers: [...G.powers] };
G.maxHp = 40;
G.hp = 9;

const bossNode: MapNode = { r: STAGE_ROWS - 1, i: 0, key: `${STAGE_ROWS - 1}:0`, col: 1, type: 'boss', next: [] };
G.node = bossNode;
G.enemy = {
  ...makeFoe(FOES.find((f) => f.stage === 1 && f.type === 'boss')!, STAGE_ROWS),
  maxHp: 10, hp: 1, block: 0, mv: 0, stage: 1,
};
G.enemy.hp = 0;
G.pending = 'win';
// 过幕那一笔是"过幕那一刻"的 `rulesOf().stageMaxHp` —— 手上已有的茶算在里面。
// 拿 `BAL.stageMaxHp` 去比等于假设"这局没有茶"，那是另一件事。
const bump = rulesOf().stageMaxHp;
requestSettle();

ok(G.stage === 1 && (!!panelOf('powerdrop') || !!panelOf('cardget')),
  '首领奖励先在战斗界面展示，确认后才过幕');
ok(G.gold === BAL.economy.start + BAL.economy.boss
  && (panelOf('powerdrop')?.gold === BAL.economy.boss || !!panelOf('cardget')),
  '击败过幕首领后金币与宝物奖励先展示');
if (panelOf('powerdrop') || panelOf('cardget')) acknowledgeStageReward();
if (panelOf('cardget')) acknowledgeStageReward();

ok(G.stage === 2, `过幕后进入第 ${G.stage} 幕`);
ok(G.hp === G.maxHp, `过幕回满血（${G.hp}/${G.maxHp}）`);
// 过幕这一屏还会随机掉一个增益，其中只有书脊是当场加上限的（见 DROP_HP）。
// 所以总量 = 过幕那一笔 + 掉落里当场生效的那部分，两件事分开算。
const dropHp = DROP_HP_GAINED(before.powers);
ok(G.maxHp === 40 + bump + dropHp,
  `生命上限 +${bump}${dropHp ? ` +${dropHp}（当场掉落的书脊）` : ''}（40 → ${G.maxHp}）`);

// 上面那条之所以能只算书脊，是因为茶根本不在这时候结算 —— 这条把那个前提钉住。
// 少了它，"茶被误当成即时增益"会以"每隔几十次红一次"的形式重新长回来。
{
  const saved = [...G.powers];
  const mh = G.maxHp;
  if (!G.powers.includes('tea')) G.powers.push('tea');
  ok(G.maxHp === mh, '拿到茶不当场加上限');
  ok(rulesOf().stageMaxHp === BAL.stageMaxHp + BAL.teaMaxHp,
    `茶让下一次过幕多给 ${BAL.teaMaxHp}（过幕那一笔 ${rulesOf().stageMaxHp}）`);
  G.powers = saved;
}
ok(G.map.length === STAGE_ROWS && G.pos === null, '换了一张新图，位置在入口');
ok(G.screen === 'map', '过幕后回到地图而不是结算页');
ok(G.panel.k === 'none', '确认幕间奖励后关闭面板');
ok(G.seen && Object.keys(G.seen).length === 0, '走过标记按幕清空');
const gotPower = G.powers.length;
ok(G.gold === BAL.economy.start + BAL.economy.boss, '过幕后金币余额保留');
ok(gotPower === 1, `过幕真的拿到一个增益（${gotPower} 个）`);

// ── 4. 终局 ──
G.stage = STAGES.length;
G.node = { ...bossNode, r: STAGE_ROWS - 1 };
G.enemy = { ...makeFoe(FOES.find((f) => f.type === 'boss')!, STAGE_ROWS), maxHp: 10, hp: 0 };
G.pending = 'win';
requestSettle();
ok(G.screen === 'report' && G.panel.k === 'report' && G.panel.data.win, '第五幕 Boss → 结算胜利');
ok(G.gold === BAL.economy.start + BAL.economy.boss, '最终首领后没有商店，不额外发放金币');

// 普通战与精英：奖励可跳过，金币独立入账；重复请求不能重复领取。
for (const type of ['fight', 'elite'] as const) {
  startRun();
  const node = G.map.flat().find((nd) => nd.type === type)!;
  G.node = node;
  startBattle(node);
  G.enemy!.hp = 0;
  G.pending = 'clear';
  requestSettle();
  requestSettle();
  ok(panelOf('reward')?.gold === BAL.economy[type] && G.gold === BAL.economy.start + BAL.economy[type],
    `${type} 胜利：同一场只发一次金币`);
  skipReward();
  ackPower();
  ackCardGet();
  ok(G.gold === BAL.economy.start + BAL.economy[type], `${type} 跳过选牌也保留金币`);
}
startRun();
enterNode(G.map[0][0].key);
G.hp = 0;
G.pending = 'dead';
requestSettle();
ok(panelOf('report')?.data.win === false && G.gold === BAL.economy.start, '失败不发金币；新局余额重置');

// ── 5. 敌人机制 ──
function battle(stage: number, key: string) {
  startRun();
  G.stage = stage;
  G.map = genStage(stage);
  const nd: MapNode = { r: 3, i: 0, key: '3:0', col: 1, type: 'fight', next: [] };
  G.node = nd;
  startBattle(nd);
  const tpl = FOES.find((f) => f.key === key)!;
  // 机制可能为空，不能让测试怪继承随机原型的吸血等效果。
  Object.assign(G.enemy!, { ...tpl, maxHp: 999, hp: 999, block: 0, mv: 0, mech: tpl.mech, mechV: tpl.mechV });
  // drawCut 要按换过的敌人重算，否则 fog 断言靠抽卡运气。
  const e = G.enemy!;
  G.drawCut = e.mech === 'fog' ? mechAmt(e) : 0;
  // 保证手里至少有一张能答的牌。
  if (!G.hand.some((c) => canAsk(c))) {
    const k = PACK.cards.find((c) => c.kind === 'knowledge')!;
    G.hand[0] = k.id;
  }
  return e;
}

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

// ── 6. 答错
// 答错即作废：不补格挡、不补抽，牌进弃牌堆。
function missGain(eff: string) {
  battle(1, 'examiner');
  const card = PACK.cards.find((c) => c.kind === 'knowledge' && c.eff === eff)!;
  G.hand[0] = card.id;
  const before = G.block;
  askCard(0);
  if (G.panel.k !== 'question') throw new Error(`「${eff}」那张牌没有弹题`);
  answer((G.panel.view.answer + 1) % G.panel.view.options.length);
  const gain = G.block - before;
  return gain;
}
{
  const noBlk = missGain('pierce');
  ok(noBlk === 0, `卡面没有格挡的牌答错不给格挡（实得 ${noBlk} 点）`);
  const hasBlk = missGain('guard');
  ok(hasBlk === 0, `本身有格挡的牌答错也不补（${hasBlk} 点）—— 垫子整个没了`);
}

// ── 6b. 答错代价
// 不补格挡、不补抽、错牌进弃牌堆。
{
  battle(1, 'examiner');
  const card = PACK.cards.find((c) => c.kind === 'knowledge' && c.eff === 'guard')!;
  G.hand[0] = card.id;
  const blocked = G.block;
  const handBefore = G.hand.length;
  const pileBefore = G.spentCards.length;
  askCard(0);
  if (G.panel.k !== 'question') throw new Error('那张牌没有弹题');
  answer((G.panel.view.answer + 1) % G.panel.view.options.length);
  const note = lastFeedback()?.note ?? '';
  ok(G.block === blocked, `答错一格挡也不补（${blocked} → ${G.block}）`);
  ok(G.hand.length === handBefore - 1, `答错不补抽（手牌 ${handBefore} → ${G.hand.length}）`);
  ok(G.spentCards.length === pileBefore + 1, '答错的牌本回合不再参与抽牌');
  ok(!G.draw.includes(card.id), '答错的牌不会回到抽牌堆');
  ok(note.includes('不再参与抽牌'), `说明写了牌的去向（${note}）`);
}

// ── 8. 多段反馈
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

// ── 9. 增益上限 ──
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

// ── 9b. 增益叠加 ──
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

// ── 10. 事件 ──
{
  // 长明灯廊：没有新卡可给时不扣血。
  startRun();
  PACK.cards.forEach((c) => { for (let i = 0; i < BAL.maxCopies; i++) G.deck.push(c.id); });
  const deckBefore = G.deck.length;
  G.hp = 50;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'lamp-hall')! };
  chooseEventOption(1);
  ok(G.hp === 50, `长明灯廊：没有新卡可给时不扣血（${G.hp}）`);
  ok(G.deck.length === deckBefore, `长明灯廊：也没多出牌（${G.deck.length} 张）`);
}

{
  // 索引卡：拿卡先付 8 点生命
  startRun();
  G.hp = 50;
  const before = G.deck.length;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'index-cards')! };
  chooseEventOption(0);
  ok(G.hp === 42, `索引卡：拿卡付 8 点生命（${G.hp}）`);
  ok(G.deck.length === before + 1 && isUpgraded(G.deck[G.deck.length - 1]),
    '索引卡：多一张已精炼的知识卡');
}

{
  // 6y. 事件白送的卡要看得见：只报一个名字，玩家仍然不知道它打出来是几点。
  // 断言按消费者写 —— 验面板里摆的**就是刚进牌组的那一张**，不是验某个字段被赋过值。
  startRun();
  G.hp = 50;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'index-cards')! };
  chooseEventOption(0);
  const got = G.deck[G.deck.length - 1];
  // 走 `panelOf()` 读：直接比 `G.panel.k` 会被上面那次赋值的 narrowing 判成"还是 event"。
  const cp = panelOf('cardget');
  ok(cp !== null, `拿卡后先把牌面摆出来（面板 ${G.panel.k}）`);
  ok(cp !== null && cp.ids.length === 1 && cp.ids[0] === got,
    `摆出来的正是刚进牌组的那一张（${got}）`);
  ok(cp !== null && !!cp.note && cp.note.includes(defOf(got).name),
    '结算话术挂在面板里，不飘在卡上面');
  // 卡在这一步已经进牌组了：这一屏只是让人看清，不是"要不要"。
  ackCardGet();
  ok(panelOf('none') !== null, `看过之后面板收起（${G.panel.k}）`);

  // 复印机挑的是牌组里已有的某一张，玩家同样不知道挑中了谁。
  startRun();
  G.hp = 50;
  const deckBefore = G.deck.length;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'copier')! };
  chooseEventOption(0);
  ok(G.deck.length === deckBefore + 1 && panelOf('cardget') !== null,
    `复印机：多一张并把牌面摆出来（牌组 ${G.deck.length} 张）`);
  ackCardGet();
  ok(panelOf('none') !== null, '复印机：看过之后面板收起');

  // 藏书：一次塞几张，玩家同样只被告知「藏书 生效」。
  // 走真实的幕间掉落入口（它会自己把面板摆上）。
  startRun();
  G.hp = 50;
  G.powers = POWERS.filter((p) => p.id !== 'exlibris').map((p) => p.id);
  const deck0 = G.deck.length;
  openPowerDrop();
  const dp = panelOf('powerdrop');
  ok(dp?.id === 'exlibris', `掉落只剩藏书时抽到的就是它（${dp?.id}）`);
  ok((dp?.cards?.length ?? 0) === BAL.exlibrisCards,
    `藏书：掉面板上带着 ${BAL.exlibrisCards} 张卡的账（${dp?.cards?.length ?? 0} 张）`);
  ok(G.deck.length === deck0 + BAL.exlibrisCards,
    `藏书：牌真的进了牌组（${deck0} → ${G.deck.length}）`);
  // 关掉增益面板之后才轮到牌面：玩家得先看见"掉了什么"，再看"拿到什么"。
  ackPower();
  const cg = panelOf('cardget');
  ok(cg !== null && cg.ids.length === BAL.exlibrisCards,
    `藏书：关掉增益后摆出这 ${BAL.exlibrisCards} 张卡（${cg?.ids.length ?? 0} 张）`);
  ok(cg !== null && cg.ids.every((id) => G.deck.includes(id)),
    '藏书：摆出来的每一张都真的在牌组里');
  ackCardGet();
  ok(panelOf('none') !== null, '藏书：看过之后面板收起');
}

// ── 6z. 付不起的代价不许变成免费 ──
//
// 事件扣血有下限 1（随机事件不该终结一局）。于是「失去 8 点生命」在 1 血时
// 只扣 0 点，而卡照给 —— 承诺的代价消失了，选项却仍然兑现。
// 判据不是「血扣得对不对」，而是**付不起的时候那张卡到底有没有进牌组**：
// 早先它是进了的。
{
  const payFoes = EVENTS.filter((e) => e.opts.some((o) => o.payHp));

  // 每一处 hurtBy 都必须有对应的 payHp 声明，否则拦截就漏掉那一条。
  const undeclared = EVENTS.filter((e) => e.opts.some(
    (o) => !o.payHp && /\d+ 点生命/.test(o.sub()) && /失去|掉|付出/.test(o.sub()),
  ));
  ok(undeclared.length === 0,
    `写了「失去 N 点生命」的选项都声明了 payHp（漏：${undeclared.map((e) => e.id).join('、') || '无'}）`);

  // 1 血：每一个付血选项都必须点不动，牌组与血量都不许变。
  for (const ev of payFoes) {
    ev.opts.forEach((o, i) => {
      if (!o.payHp) return;
      startRun();
      G.hp = 1;
      const deck0 = G.deck.length;
      const maxHp0 = G.maxHp;
      G.panel = { k: 'event', ev };
      chooseEventOption(i);
      ok(G.hp === 1 && G.deck.length === deck0 && G.maxHp === maxHp0,
        `${ev.id} 选项 ${i}：1 血时付不起 ${o.payHp} 点 → 卡没给、血没掉（${G.hp} 血 / ${G.deck.length} 张）`);
      ok(G.panel.k === 'event',
        `${ev.id} 选项 ${i}：付不起时面板留在原地，不是静默关闭（${G.panel.k}）`);
    });
  }

  // 刚好够：血比代价多 1 时能付，且付完还剩 1 点（和 hurtBy 的下限对齐）。
  {
    const ev = EVENTS.find((e) => e.id === 'index-cards')!;
    const cost = ev.opts[0].payHp!;
    startRun();
    G.hp = cost + 1;
    const deck0 = G.deck.length;
    G.panel = { k: 'event', ev };
    chooseEventOption(0);
    ok(G.hp === 1, `刚好付得起：${cost + 1} 血付 ${cost} 点后剩 ${G.hp}（应 1）`);
    ok(G.deck.length === deck0 + 1, `刚好付得起：卡照给（${deck0} → ${G.deck.length}）`);

    // 少 1 点就付不起：边界必须紧贴，不能"差不多"。
    startRun();
    G.hp = cost;
    G.panel = { k: 'event', ev };
    chooseEventOption(0);
    ok(G.hp === cost && G.deck.length === deck0, `差 1 点：付不起就不给卡（${G.hp} 血 / ${G.deck.length} 张）`);
  }

  // canPayHp 是唯一判断点：面板和 chooseEventOption 读它，别处不许自己比 G.hp。
  startRun();
  G.hp = 5;
  ok(canPayHp(0) && canPayHp(4) && !canPayHp(5) && !canPayHp(6),
    `canPayHp：5 血下 0/4 付得起，5/6 付不起（扣完要剩 >= 1）`);
}

{
  // 旧笔记本：选牌时才扣血，取消不付。
  startRun();
  G.hp = 50;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'notebook')! };
  chooseEventOption(0);
  const p = panelOf('cardpick')!;
  ok(p.k === 'cardpick' && p.mode === 'up', `旧笔记本：打开精炼选牌（${p.k}/${p.mode}）`);
  ok(G.hp === 50, `旧笔记本：打开面板时还没扣血（${G.hp}）`);
  ok(G.pendingCost === 10, `旧笔记本：待付 10 点生命挂在面板上（${G.pendingCost}）`);
  if (p.k === 'cardpick') {
    const i = G.deck.findIndex((id) => !isUpgraded(id));
    if (i < 0) throw new Error('旧笔记本：没有可精炼的牌');
    upgradeCard(i);
    ok(isUpgraded(G.deck[i]), `旧笔记本：选中的那一张被精炼（${G.deck[i]}）`);
    ok(G.hp === 40, `旧笔记本：选完才付 10 点生命（${G.hp}）`);
    ok(G.pendingCost === 0, '旧笔记本：付完清账，不会重复扣');
  }
}

{
  // 取消 = 不付钱，并且回到事件本身；不能把节点空丢在半路。
  startRun();
  G.hp = 50;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'notebook')! };
  chooseEventOption(0);
  ok(G.pendingCost === 10, '取消测试：打开面板时挂着 10 点待付');
  cancelPanel();
  ok(panelKind() === 'event' && G.pendingCost === 0,
    `取消测试：回到事件、账也清了（${panelKind()} / ${G.pendingCost}）`);
  ok(G.hp === 50, `取消测试：一分血没扣（${G.hp}）`);
}

{
  // 旧笔记本的回血要等真的删掉一张才结算；取消不能白拿 10 点生命。
  startRun();
  G.hp = 50;
  G.node = { r: 1, i: 0, key: '1:0', col: 0, type: 'event', next: [] };
  G.pos = { r: 0, i: 0 };
  const floors0 = G.floors;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'notebook')! };
  chooseEventOption(1);
  ok(G.pendingHeal === 10, `旧笔记本取消测试：待回 10 点生命挂在面板上（${G.pendingHeal}）`);
  cancelPanel();
  ok(panelKind() === 'event' && G.pendingHeal === 0,
    `旧笔记本取消测试：回到事件、收益也清了（${panelKind()} / ${G.pendingHeal}）`);
  ok(G.hp === 50 && G.floors === floors0,
    `旧笔记本取消测试：没有白回血、没有推进层数（${G.hp} / ${G.floors}）`);

  chooseEventOption(1);
  const before = G.deck.length;
  forgetCard(0);
  ok(G.deck.length === before - 1, `旧笔记本：真的删掉一张（${before} → ${G.deck.length}）`);
  ok(G.hp === 60, `旧笔记本：删完才回 10 点生命（${G.hp}）`);
  ok(G.floors === floors0 + 1, `旧笔记本：节点收尾推进一层（${G.floors}）`);
}

// ── 10a. 基础牌
// 基础牌同样可以精炼与遗忘。
{
  startRun();
  const bi = G.deck.indexOf('base:strike');
  ok(bi >= 0, '牌组里有基础斩击');
  const atkBefore = statOf(G.deck[bi]).atk;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'notebook')! };
  chooseEventOption(0);
  const p = panelOf('cardpick')!;
  ok(p.k === 'cardpick' && p.mode === 'up', `基础牌可精炼：打开选牌（${p.k}/${p.mode}）`);
  upgradeCard(bi);
  // 精炼量由这张牌自己的 `up` 决定，不在断言里写死 +3 ——
  // 写死过一次，改精炼方向时这条断言就变成了"证明旧数值还对"。
  const expectStrike = planStrike('base:strike+', { noBoost: true });
  const expectAtk = expectStrike.hits.reduce((n, v) => n + v, 0);
  ok(isUpgraded(G.deck[bi]) && statOf(G.deck[bi]).atk === statOf('base:strike+').atk,
    `基础斩击精炼后 ${atkBefore} → ${statOf(G.deck[bi]).atk} 伤（预期 ${expectAtk}）`);

  startRun();
  const gi = G.deck.indexOf('base:guard');
  const deckBefore = G.deck.length;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'keeper')! };
  chooseEventOption(0);
  forgetCard(gi);
  ok(G.deck.length === deckBefore - 1, `基础格挡可以被遗忘（${deckBefore} → ${G.deck.length}）`);

  // 牌组删到 4 张为止。
  const deep = G.deck.length;
  G.deck = G.deck.slice(0, 4);
  ok(!openCardPick('rm'), `牌组 4 张时拒绝删牌（现在 ${G.deck.length}，删前 ${deep}）`);
}

{
  // 没牌可交时留在事件面板。
  startRun();
  G.deck = G.deck.slice(0, 4);
  G.hp = 50;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'keeper')! };
  chooseEventOption(0);
  ok(panelKind() === 'event' && G.hp === 50,
    `守夜人：没牌可交时留在事件面板（${panelKind()} / ${G.hp}）`);
}

{
  // 有牌可交时交给玩家选。
  startRun();
  const extra = PACK.cards.filter((c) => c.kind === 'knowledge').slice(0, 4);
  extra.forEach((c) => G.deck.push(c.id));
  G.hp = 50;
  const before = G.deck.length;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'keeper')! };
  chooseEventOption(0);
  const p = panelOf('cardpick')!;
  ok(p.k === 'cardpick' && p.mode === 'rm', `守夜人：打开移除选牌（${p.k}/${p.mode}）`);
  if (p.k === 'cardpick') {
    const i = G.deck.findIndex((e) => defOf(e).kind !== 'basic');
    forgetCard(i);
  }
  ok(G.deck.length === before - 1, `守夜人：玩家选的那张被移除（${before} → ${G.deck.length}）`);
  ok(G.hp === 50, '守夜人：不再随机抽卡，也不额外回血');
}

// 新事件的机制各不相同，每一条都要真的落到状态上。
// "写了选项但 run() 没接线"是这一块最容易出的错：面板照常关掉、日志照常有字，
// 只有状态没变，而测试里没有任何断言读 UI。
{
  // 复印机：复制手里的一张牌（同一份再来一张），付 6 点生命
  startRun();
  G.hp = 50;
  const before = G.deck.length;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'copier')! };
  chooseEventOption(0);
  ok(G.deck.length === before + 1, `复印机：牌组 +1（${before} → ${G.deck.length}）`);
  ok(G.hp === 44, `复印机：付 6 点生命（${G.hp}）`);
  const copies = new Map<string, number>();
  G.deck.forEach((id) => copies.set(id, (copies.get(id) ?? 0) + 1));
  ok([...copies.values()].some((n) => n >= 2), '复印机：真的有同一张牌的第二份');
}

{
  // 灯油：生命上限 +4，当前生命不动（不是"回满"）
  startRun();
  G.hp = 50;
  const maxBefore = G.maxHp;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'lamp-oil')! };
  chooseEventOption(0);
  ok(G.maxHp === maxBefore + 4, `灯油：生命上限 +4（${maxBefore} → ${G.maxHp}）`);
  ok(G.hp === 38, `灯油：失去 12 点生命、不会被回满（${G.hp}）`);
}

{
  // 错页：一半概率拿卡、一半概率掉血。把随机钉死，两边都要验 ——
  // 只验好的一边，"坏运分支写错了"会一直藏着。
  const real = Math.random;
  try {
    startRun();
    G.hp = 50;
    const n0 = G.deck.length;
    Math.random = () => 0.1;
    G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'wrong-page')! };
    chooseEventOption(0);
    ok(G.deck.length === n0 + 1 && G.hp === 50,
      `错页（好运）：拿卡不掉血（${n0} → ${G.deck.length} / ${G.hp}）`);

    startRun();
    G.hp = 50;
    const n1 = G.deck.length;
    Math.random = () => 0.9;
    G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'wrong-page')! };
    chooseEventOption(0);
    ok(G.deck.length === n1 && G.hp === 40,
      `错页（坏运）：掉 10 点血、不给卡（${G.hp} / ${G.deck.length}）`);
  } finally {
    Math.random = real;
  }
}

// ── 10b. 开局牌组 ──
{
  startRun();
  startRun();
  ok(Object.keys(G.cardPlays).length === 0 && G.nextBoost === null
    && G.qLeft.length === 0 && G.enemy === null,
    '开局把战斗瞬时字段清空（cardPlays / nextBoost / qLeft）');
  for (const mode of MODES) {
    startRun(mode.id);
    ok(G.deck.length === 10 && G.deck.filter(id => id === 'base:strike').length === 4
      && G.deck.filter(id => id === 'base:guard').length === 4 && G.deck.filter(id => id === 'base:heavy').length === 2,
    `${mode.name}：开局 4 张活塞冲拳、4 张展开护板、2 张双联脉冲`);
    startBattle(G.map[0][0]);
    ok(G.hand.length === BAL.drawPerTurn && G.hand.every(isBasicId), `${mode.name}：首战不发固定联动牌，正常抽牌`);
  }
  // 基础牌不在 PACK，奖励与事件不会产出。
  ok(!PACK.cards.some((c) => isBasicId(c.id)), '基础牌不进随机知识卡池');

  const enemy = battle(1, 'shard');
  G.hand = ['base:heavy', 'base:heavy'];
  const before = enemy.hp;
  const stamina = G.stamina;
  ok(planStrike('base:heavy').hits.join() === '4,4', '旧重击 ID 读取双联脉冲，两段各 4 点伤害');
  playCorrectAt(0);
  ok(enemy.hp === before - 8 && G.stamina === stamina, '双联脉冲答对造成 8 点伤害，不消耗体力');
  askCard(0);
  const q = panelOf('question')!;
  answer((q.view.answer + 1) % q.view.options.length);
  ok(enemy.hp === before - 8 && G.stamina === stamina - 1, '双联脉冲答错不造成伤害，扣 1 点体力');
}

// ── 10c. 精炼
// 牌组是一串 id，精炼只换挑中的那个 id。
{
  startRun();
  const strikes = G.deck.filter((id) => id === 'base:strike');
  ok(strikes.length === 4, `牌组里有 4 张活塞冲拳（${strikes.length}）`);
  // 同名副本是同一个 id。
  ok(new Set(strikes).size === 1, '四张活塞冲拳共用同一个卡牌 ID');

  // 精炼只改挑中的一张。
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'notebook')! };
  chooseEventOption(0);
  const idx = G.deck.indexOf('base:strike');
  upgradeCard(idx);
  ok(G.deck[idx] === 'base:strike+', `挑中的那一张换成精炼 id（${G.deck[idx]}）`);
  ok(statOf('base:strike+').atk === 9,
    `精炼后 ${statOf('base:strike+').atk} 伤（按这张牌的 up 算）`);
  ok(statOf('base:strike').atk === 4, `同名的另一张仍是 4 伤（${statOf('base:strike').atk}）`);
  const plain = G.deck.filter((id) => id === 'base:strike').length;
  ok(plain === 3, `另外三张基础斩击没被强化（${plain}/3 仍是白板）`);
  ok(defOf('base:strike+').name === '活塞冲拳', '精炼版仍能还原出同一张卡面');

  // 两张精炼版可以共存，不会叠成 ++。
  upgradeCard(G.deck.indexOf('base:strike'));
  ok(G.deck.filter((id) => id === 'base:strike+').length === 2, '第二张也能单独精炼');
  ok(!G.deck.some((id) => id.endsWith('++')), '精炼不会叠成 ++');

  G.deck.push('base:strike');
  ok(statOf('base:strike').atk === 4, '新增的同名卡是白板（精炼不按牌名传染）');

  G.deck = ['c107', 'c107+'];
  G.powers = ['press'];
  ok(cardPickSlots('up').join() === '0'
    && planStrike('c107', { noBoost: true }).hits.join() === '6,6,6'
    && planStrike('c107+', { noBoost: true }).hits.join() === '8,8,8'
    && defOf('c107+').effects.prepare?.extraHits === 2,
    '回锋连缀可精炼；压书石加成下，已经精炼的 8×3 副本不会再次入选');
}

// ── 10d. 敌人成长：幕内每 5 层上一个台阶
// 血量成长是"每档 +hpStep 点"，不是比例。台阶写死成查表，玩家能算出
// "再走两层它会变厚"，也能自己核对厚了多少。
{
  const shard = FOES.find((f) => f.key === 'shard')!;
  const hpAt = (r: number) => {
    G.stage = 1;
    G.node = { r, i: 0, key: `${r}:0`, col: 1, type: 'fight', next: [] };
    return makeFoe(shard, floorOf(1, r)).maxHp;
  };
  let mono = true;
  for (let r = 1; r < STAGE_ROWS; r++) if (hpAt(r) < hpAt(r - 1)) mono = false;
  ok(mono, `幕内血量只增不减（第 1 层 ${hpAt(0)} → 第 ${STAGE_ROWS} 层 ${hpAt(STAGE_ROWS - 1)}）`);
  ok(hpAt(STAGE_ROWS - 1) > hpAt(0),
    `幕末比幕初厚 ${hpAt(STAGE_ROWS - 1) - hpAt(0)} 点（每档 +${shard.hpStep}）`);
  ok(hpAt(5) - hpAt(4) === shard.hpStep, `第 6 层跳一档（+${hpAt(5) - hpAt(4)} 点）`);
  ok(hpAt(4) === hpAt(0) && hpAt(9) === hpAt(5), '同一个台阶内血量不变');

  // 伤害不随层数变：轻击 / 重击的差值是固定的几点，不是"后期连轻击都变重"。
  const d0 = makeFoe(shard, floorOf(1, 0)).dmg;
  const lastDmg = makeFoe(shard, floorOf(1, STAGE_ROWS - 1)).dmg;
  ok(d0 === lastDmg && d0 === shard.dmg, `伤害就是招式表上的数（${d0} 点，不随层数变）`);

  // 幕与幕之间：越靠后的幕，怪越厚。
  const thickest = (stage: number) => Math.max(
    ...FOES.filter((f) => f.stage === stage && f.type === 'fight').map((f) => f.hp),
  );
  ok(thickest(5) > thickest(1) * 2,
    `第五幕杂兵 ${thickest(5)} 血，是第一幕 ${thickest(1)} 的两倍以上`);

  const bossHp = (stage: number) => makeFoe(
    FOES.find((f) => f.stage === stage && f.type === 'boss')!,
    floorOf(stage, STAGE_ROWS - 1),
  ).maxHp;
  ok(bossHp(5) > bossHp(1) * 3, `第 5 幕 Boss ${bossHp(5)} 血，第一幕 ${bossHp(1)} 的三倍以上`);
}

// ── 10d2. 精英 / Boss 比同幕杂兵厚
// 厚度直接写在 `FOES.hp` 上（不再乘倍率），所以这里验的是数据：
// 每一幕里最厚的杂兵，都比最薄的精英薄。
{
  for (const s of STAGES) {
    const mine = FOES.filter((f) => f.stage === s.i);
    const maxFight = Math.max(...mine.filter((f) => f.type === 'fight').map((f) => f.hp));
    const minHard = Math.min(...mine.filter((f) => f.type !== 'fight').map((f) => f.hp));
    ok(minHard > maxFight, `第 ${s.i} 幕：精英最低 ${minHard} 血 > 杂兵最高 ${maxFight} 血`);
  }
}

// ── 10e. 增益文案
// 说明不能写成一张牌，也不能有恒真描述。
{
  const cards = POWERS.map((p) => p.card);
  ok(new Set(cards).size === cards.length, `${POWERS.length} 个增益的规则两两不同（${cards.length} 条）`);
  ok(!POWERS.some((p) => /锁卡/.test(p.card + p.desc)),
    '没有增益还在提"锁卡"（那条规则已删）');
  // 增益不进牌组，说明里不指向自身。
  ok(!POWERS.some((p) => /打出这张|打出本张|牌位|牌组里/.test(p.card)),
    '增益的说明不再把它写成一张要打出的牌');
  // desc 只说 card 装不下的边界。逐字复述 card 的第二遍没有内容可装，
  // 最后一定长成"替设计解释理由"。
  const echo = POWERS.filter((p) => {
    if (!p.desc) return false;
    const norm = (s: string) => s.replace(/[。，、；：\s]/g, '');
    return norm(p.card).startsWith(norm(p.desc)) || norm(p.desc).startsWith(norm(p.card));
  });
  ok(!echo.length, `增益的 desc 不复述 card（${echo.length ? `复述：${echo.map((p) => p.name).join('、')}` : '全部是边界' }）`);
}

// ── 10e2. 卡面的数字跟着数值表走
//
// 增益文案里的数字全是手抄的：`BAL` 里改了数值，`card` 上那一句不会跟着变，
// 于是卡面长期在骗人 —— 不报错、断言看不见，只有玩家对不上账时才发现。
// 这里把「哪个数该出现在哪句话里」写成断言，模板串从 `BAL` 取，改数值即红。
// 中文数字（一半 / 三张变四张）没法从数值派生，单独走 `SEAL` 一条。
{
  const face: [string, string][] = [
    ['index', `多抽 ${BAL.indexDraw} 张`],
    ['mirrorcard', `抽 ${BAL.answerDraw} 张`],
    ['lamp', `获得 ${BAL.lampBlock} 点格挡`],
    ['paperweight', `多 ${BAL.paperweightBlock} 点格挡`],
    ['dogear', `多抽 ${BAL.dogearDraw} 张`],
    ['bookmark', `获得 ${BAL.bookmarkBlock} 点格挡`],
    ['eraser', `补 ${BAL.eraserBlock} 点格挡`],
    ['syllabus', `获得 ${LINK_POWER.drawBlock} 点格挡`],
    ['scratch', `补抽 ${BAL.scratchDraw} 张`],
    ['margin', `额外抽 ${BAL.marginDraw} 张牌`],
    ['corner', `多 ${BAL.cornerBlock} 点格挡`],
    ['mend', `${BAL.mendRest} 点生命`],
    ['press', `伤害 +${BAL.pressAtk}`],
    ['code', `格挡 +${BAL.codeBlk}`],
    ['nightlight', `伤害 -${BAL.nightCut}`],
    ['board', `多抽 ${BAL.boardDraw} 张`],
    ['tab', `保留 ${BAL.tabCarry} 点剩余格挡`],
    ['stamp', `回复 ${BAL.stampHeal} 点生命`],
    ['tea', `额外 +${BAL.teaMaxHp}`],
    ['shelf', `上限 +${BAL.shelfCopies}`],
    ['polish', `+${BAL.polishUp}`],
    ['felt', `${BAL.feltJunk} 张杂念`],
    ['atlas', `额外回复 ${BAL.atlasHeal} 点生命`],
    ['wish', `${BAL.wishHp} 点生命`],
    ['spine', `最大生命 +${BAL.spineHp}`],
    ['exlibris', `获得 ${BAL.exlibrisCards} 张`],
    ['slim', `移除至多 ${BAL.slimRemove} 张`],
    ['feather', `获得 ${BAL.featherBlock} 点格挡`],
    ['ink', `自伤减少 ${LINK_POWER.selfHpCut} 点`],
    ['archive', `获得 ${BAL.archiveBlock} 点格挡`],
    ['seed', `每段 +${LINK_POWER.guardAdd} 伤`],
    ['ribbon', `额外 +${LINK_POWER.extraHits} 次`],
    ['gluepot', '留在手里'],
    ['sticky', `三张变${['', '一', '二', '三', '四', '五'][BAL.rewardPicks + BAL.stickyChoice]}张`],
  ];
  const miss = face.filter(([id, phrase]) => {
    const p = POWERS.find((x) => x.id === id);
    if (!p) return true;
    return !`${p.card}${p.desc ?? ''}`.includes(phrase);
  });
  ok(!miss.length,
    `增益卡面的数字跟数值表一致（${miss.length ? `对不上：${miss.map(([id]) => id).join('、')}` : `${face.length} 条`}）`);

  // 封蜡的数值也走模板派生：卡面写 -8，代码里就得减 8。
  const seal = POWERS.find((p) => p.id === 'seal')!;
  ok(seal.card.includes(`-${BAL.sealCut}`),
    `封蜡是减 ${BAL.sealCut} 点，卡面与代码一致`);

}

// ── 10e3. 打出来的数全是整数
//
// 源码层的守卫（`numeric/integer-only`）拦的是**字面量**里的小数，这里拦
// **算出来的**小数：某个 `Math.round` 被顺手删掉、某个系数被改回 0.5，
// 卡面就会出现「4.5 伤害」这种打不出去也读不懂的数。
// 覆盖面是玩家真正看得见的三个地方：全部卡面的每段伤害 / 格挡 / 回血、
// 每一只怪的血量与伤害、数值表里每一个标量。
{
  const frac: string[] = [];
  const int = (where: string, v: number) => {
    if (!Number.isInteger(v)) frac.push(`${where}=${v}`);
  };

  for (const c of [...PACK.cards, ...BASICS]) {
    const f = effFace(planStrike(c.id, { noBoost: true }));
    int(`${c.name}.每段`, f.per);
    int(`${c.name}.段数`, f.hits);
    int(`${c.name}.格挡`, f.blk);
    int(`${c.name}.回血`, f.healMax);
    int(`${c.name}.抽牌`, f.drawMax);
    int(`${c.name}.自伤`, f.selfHp);
    planStrike(c.id, { noBoost: true, repeat: 3 }).hits.forEach((h, i) =>
      int(`${c.name}.重复结算第${i + 1}段`, h));
  }
  for (const t of FOES) {
    int(`${t.key}.血`, t.hp);
    int(`${t.key}.每档`, t.hpStep);
    int(`${t.key}.伤害`, t.dmg);
  }
  for (const [k, v] of Object.entries(BAL)) {
    if (typeof v === 'number') int(`BAL.${k}`, v);
  }
  ok(!frac.length, `打出来的数全是整数（${frac.length ? `有小数：${frac.slice(0, 6).join('、')}` : `${PACK.cards.length + BASICS.length} 张牌 / ${FOES.length} 只怪`}）`);
}

// ── 10f. 增益通道
// 每条增益都必须被结算层真的消费。
{
  const before = G.powers.slice();
  const turnBefore = G.turn;
  const deckBefore = G.deck.slice();
  const maxHpBefore = G.maxHp;
  const hpBefore = G.hp;
  G.turn = 1;

  // always：rulesOf() 至少一项与没有它时不同。
  G.powers = [];
  const base = JSON.stringify(rulesOf({ handLeft: 0, hard: true }));
  const silent: string[] = [];
  POWERS.filter((p) => p.scope === 'always').forEach((p) => {
    G.powers = [p.id];
    if (JSON.stringify(rulesOf({ handLeft: 0, hard: true })) === base) silent.push(p.name);
  });
  ok(!silent.length, `每张常驻牌都改了规则表的一项（${silent.length ? `没生效：${silent.join('、')}` : `${POWERS.filter((p) => p.scope === 'always').length} 张全部命中`}）`);

  // fight / stage / run：第一次 true，第二次 false。
  const miss: string[] = [];
  const check = (p: typeof POWERS[number], call: (id: typeof p.id) => boolean, reset: () => void) => {
    G.powers = [p.id];
    reset();
    const first = call(p.id);
    const second = call(p.id);
    if (!first || second) miss.push(p.name);
  };
  POWERS.filter((p) => p.scope === 'fight').forEach((p) => {
    check(p, onceThisFight, () => { G.onceUsed = {}; });
  });
  POWERS.filter((p) => p.scope === 'stage').forEach((p) => {
    check(p, onceThisStage, () => { clearStageOnce(); });
  });
  POWERS.filter((p) => p.scope === 'run').forEach((p) => {
    check(p, onceThisRun, () => { clearRunOnce(); });
  });
  ok(!miss.length, `一次性牌都是一次（${miss.length ? `账没接上：${miss.join('、')}` : '第一次 true / 第二次 false'}）`);

  // instant：拿到那一刻必须改底盘。
  const instantBad: string[] = [];
  POWERS.filter((p) => p.scope === 'instant').forEach((p) => {
    G.deck = BASICS.map((c) => c.id);
    G.maxHp = BAL.baseHp;
    G.hp = BAL.baseHp;
    G.upGrade = 0;
    G.powers = [p.id];
    const fp = () => JSON.stringify([G.maxHp, G.deck.length, G.deck.filter((id) => isUpgraded(id)).length, G.upGrade]);
    const a = fp();
    applyInstant(p.id);
    if (fp() === a) instantBad.push(p.name);
  });
  ok(!instantBad.length, `每张「拾取即结算」的牌都改了底盘（${instantBad.length ? `没生效：${instantBad.join('、')}` : '5 张全部命中'}）`);

  G.powers = before;
  G.turn = turnBefore;
  G.deck = deckBefore;
  G.maxHp = maxHpBefore;
  G.hp = hpBefore;
  G.upGrade = 0;
  G.onceUsed = {};
  clearStageOnce();
  clearRunOnce();
}

{
  // 复习点的选牌取消后回到复习面板，不能把节点空丢在半路。
  startRun();
  G.node = { r: 1, i: 0, key: '1:0', col: 0, type: 'rest', next: [] };
  G.panel = { k: 'rest' };
  openCardPick('up', { k: 'rest' });
  ok(panelKind() === 'cardpick', `复习点：打开选牌（${panelKind()}）`);
  cancelPanel();
  ok(panelKind() === 'rest', `复习点：取消回到复习面板（${panelKind()}）`);
}

{
  // 0 伤害的知识卡（纯防御）答对不发光刃，也不该演成答错。
  const e = battle(1, 'examiner');
  const zero = PACK.cards.find((c) => c.id === 'c96')!;
  G.powers = [];

  G.hand[0] = zero.id;
  e.hp = 999;
  e.block = 0;
  const seen: string[] = [];
  const off = onFx((ev) => {
    if (ev.t === 'dmg') seen.push(ev.t);
    if (ev.t === 'cardCommit' && ev.wrong) seen.push('wrong');
  });
  askCard(0);
  if (panelKind() !== 'question') throw new Error('0 伤害测试：没弹题');
  answer((panelOf('question')!).view.answer);
  off();
  ok(!seen.length,
    `纯防御知识卡：0 伤害不发光刃、不焰灭（${seen.join('/') || '无事件'}）`);
}

{
  // 压书石必须进答题面板文案。裸/带加成两次都走同一个 planStrike，
  // 只是 G.powers 不同：不存在「裸卡面」这个独立数值入口。
  const c = PACK.cards.find((x) => x.kind === 'knowledge' && x.eff === 'strike' && typeof x.effects.attack?.damage === 'number' && !x.effects.selfHp)!;
  G.powers = [];
  const plainOut = planStrike(c.id, { noBoost: true });
  const plain = effSummaryOf(plainOut, c.eff);
  G.powers = ['press'];
  const out = planStrike(c.id, { noBoost: true });
  const buffed = effSummaryOf(out, c.eff);
  ok(buffed !== plain && effFace(out).per === effFace(plainOut).per + BAL.pressAtk,
    `压书石：答题面板文案 +${BAL.pressAtk}（${effFace(plainOut).per} → ${effFace(out).per}）`);
  G.powers = [];
}

{
  // 「续火 ×2」必须作用在这一手已经算好的每段伤害上。以前它乘在攻击底数里，
  // 串联原型再乘 0.52 并取整，atk 7 的串联牌只能从 4 变 7，翻倍名不副实。
  const c = PACK.cards.find((x) => x.eff === 'chain' && x.effects.attack?.damage === 7)!;
  const plain = effFace(planStrike(c.id, { noBoost: true })).per;
  G.nextBoost = { mul: 2, add: 0, hits: 0 };
  const doubled = effFace(planStrike(c.id)).per;
  ok(doubled === plain * 2,
    `续火 ×2 落在结果层：串联 ${plain} → ${doubled}（应 ${plain * 2}）`);
  G.nextBoost = null;
}

{
  // 「续火」留的 ×2 只被**打得出伤害**的牌兑现。0 伤害的牌（合页 / 归零点 /
  // 没甲的铸甲为刃）以前会把加成悄悄吃掉，说明里还写着"已兑现"。
  battle(1, 'examiner');
  G.powers = [];
  G.nextBoost = null;
  G.cardPlays = {};
  G.cardsThisTurn = 0;
  G.enemy!.hp = 999;
  G.enemy!.block = 0;
  const plainPer = effFace(planStrike('c05', { noBoost: true })).per;

  buildSettlement('c85');
  ok(defOf('c85+').effects.prepare?.damageMultiplier === 3, '精炼续火专注加强倍率，变为 ×3');
  const zero = buildSettlement('c93'); // 合页：0 伤害
  ok(!!G.nextBoost && zero.hits.every((h) => h.raw === 0),
    '续火：0 伤害的牌不消耗 ×2，加成留给下一张');

  const hit = buildSettlement('c05');
  ok(!G.nextBoost && hit.hits[0].raw === plainPer * 2,
    `续火：下一张有伤害的牌才兑现（${plainPer} → ${hit.hits[0].raw}）`);
}

{
  // 段级执行：三段牌要发三次 dmg 事件，每次只写自己那一段，预演与落地一致。
  // 同步调度器下三段会连续落地，掉血总量仍必须等于 parts 之和。
  battle(1, 'examiner');
  G.powers = [];
  G.nextBoost = null;
  G.hand[0] = 'c08';

  G.enemy!.hp = 999;
  G.enemy!.block = 0;
  const seen: number[] = [];
  const off = onFx((ev) => { if (ev.t === 'dmg') seen.push(ev.n); });
  askCard(0);
  // 和文件里其它答题断言一样走 panelKind()：直接读 G.panel.k 会被 tsc 按
  // 上一个块的赋值窄化成一个不可能的分支。
  if (panelKind() === 'question') {
    answer((panelOf('question')!).view.answer);
  }
  off();
  const fb = lastFeedback();
  const dropped = 999 - G.enemy!.hp;
  ok(!!fb && fb.hits.length === 3 && seen.length === 3
      && seen.join('+') === fb.parts.map((p) => p.d).join('+')
      && dropped === fb.dmg,
    `多段逐段落地：${fb?.hits.join('+')} / 事件 ${seen.join('+')} / 掉血 ${dropped}`);
}

{
  // 位置依赖是数据属性：题库显式写 ! 固定顺序 才不打乱；没声明的题在
  // 解析期就被拦下，而不是等出题时用正则猜「以上都对」。
  const body = '### 位置测试\nA) 甲\nB) 以上都对\n= B\n';
  const flagged = parseQuestionBank(body + '! 固定顺序\n');
  const missing = parseQuestionBank(body);
  const q = flagged.byTopic['未分类']?.[0];
  const normal = parseQuestionBank('### 普通题\nA) 甲\nB) 乙\n= B\n').byTopic['未分类']?.[0];
  ok(flagged.issues.length === 0 && missing.issues.length === 1
      && q?.noShuffle === true && shuffleOptions(q!).answer === 1
      && !normal?.noShuffle,
    `题库自描述：声明 ${flagged.issues.length} 条问题 / 未声明 ${missing.issues.length} 条 / 固定顺序答案 ${q ? shuffleOptions(q).answer : '-'}`);
}

{
  // 逐题题号与知识点 ID 分离：变式题题号不同，知识点相同。
  const a = parseQuestionBank('### 二分最坏情况：问法一\n~ algo/binary-worst\nA) 甲\nB) 乙\n= B\n').byTopic['未分类']?.[0];
  const b = parseQuestionBank('### 完全不同的一种问法\n~ algo/binary-worst\nA) 甲\nB) 乙\n= B\n').byTopic['未分类']?.[0];
  ok(!!a && !!b && a.qid !== b.qid && a.knowledgeId === b.knowledgeId,
    `题号独立、知识点共用（${a?.qid}/${b?.qid}；${a?.knowledgeId}）`);

  const plain = parseQuestionBank('### 普通题\nA) 甲\nB) 乙\n= B\n').byTopic['未分类']?.[0];
  ok(plain?.qid === questionId('未分类', '普通题'), '没写题号时按主题和题干生成独立 qid');

  const loaded = allQuestions();
  ok(loaded.length > 0 && loaded.every((x) => x.qid.startsWith('q_')),
    `当前题库 ${loaded.length} 道题都具有独立题号`);

  const dup = parseQuestionBank('## 池\n### 问法一\n~ k1\nA) 甲\nB) 乙\n= B\n### 问法二\n~ k1\nA) 甲\nB) 乙\n= B\n');
  ok(dup.byTopic['池']?.length === 2 && dup.byTopic['池']?.[0]?.knowledgeId === dup.byTopic['池']?.[1]?.knowledgeId
    && dup.byTopic['池']?.[0]?.qid !== dup.byTopic['池']?.[1]?.qid,
    `同一 knowledgeId 可以挂不同题目（剩 ${dup.byTopic['池']?.length ?? 0} 道）`);
}

{
  // 敌人侧与玩家侧共用同一个执行器：三段攻击发三次 enemyHit，每次事件发出时
  // 只掉了那一段血；回合推进排在所有段之后，不会在动画中途就抽好下一手牌。
  battle(1, 'examiner');
  G.powers = [];
  G.panel = { k: 'none' };
  G.pending = null;
  G.busy = false;
  G.turn = 2;
  G.block = 0;
  G.hp = 100;
  G.maxHp = 100;
  const e = G.enemy!;
  delete e.mech;
  delete e.mechV;
  e.dmg = 20;
  e.mv = 0;
  e.moves = [{ k: 'atk', times: 3 }];
  const seen: { n: number; hp: number }[] = [];
  const off = onFx((ev) => { if (ev.t === 'enemyHit') seen.push({ n: ev.n, hp: G.hp }); });
  endTurn();
  off();
  const per = seen[0]?.n ?? 0;
  ok(seen.length === 3 && per > 0
      && seen.every((x, i) => x.n === per && x.hp === 100 - per * (i + 1))
      && G.hp === 100 - per * 3 && G.turn === 3,
    `敌人三段逐段落地：${seen.map((x) => `${x.n}@${x.hp}`).join(' / ')} / 剩余 ${G.hp} / 回合 ${G.turn}`);
}

{
  // 本章统计只由答题累加。
  battle(1, 'examiner');
  G.powers = [];

  G.hand[0] = 'c05';
  askCard(0);
  if (panelKind() !== 'question') throw new Error('本章统计测试：没弹题');
  answer((panelOf('question')!).view.answer);
  ok(G.runOk === 1, `本局答对计数 +1（${G.runOk}）`);

  G.hand[0] = 'c06';
  askCard(0);
  if (panelKind() !== 'question') throw new Error('本章统计测试：第二次没弹题');
  const v2 = (panelOf('question')!).view;
  answer((v2.answer + 1) % v2.options.length);
  ok(G.runBad === 1, `本局答错计数 +1（${G.runBad}）`);
}

// ── 10g. 一场一次
// 八张牌共用 G.onceUsed，重点是只响一次且换场重来。
{
  const card = PACK.cards.find((c) => c.kind === 'knowledge')!;
  const missAndReadBlock = () => {

    G.hand[0] = card.id;
    G.block = 0;
    askCard(0);
    if (panelKind() !== 'question') throw new Error('一次性的账：没弹题');
    const p = panelOf('question')!;
    answer((p.view.answer + 1) % p.view.options.length);
    const got = G.block;
    return got;
  };

  battle(1, 'examiner');
  G.powers = ['eraser'];
  G.enemy!.hp = 999;
  ok(missAndReadBlock() === BAL.eraserBlock,
    `橡皮：第一次答错补 ${BAL.eraserBlock} 点格挡`);
  ok(missAndReadBlock() === 0,
    '橡皮：同一场第二次答错不再补 —— 一场一次真的只算一次');

  // 换一场后 startBattle 清账，必须重新可用。
  battle(1, 'examiner');
  G.powers = ['eraser'];
  G.enemy!.hp = 999;
  ok(missAndReadBlock() === BAL.eraserBlock,
    '橡皮：换一场之后重新可用（onceUsed 已在 startBattle 清空）');

  // 没这张牌时 onceThisFight 恒 false，且不写账。
  G.powers = [];
  G.onceUsed = {};
  ok(onceThisFight('eraser') === false, '没有橡皮时 onceThisFight 返回 false');
  ok(!G.onceUsed.eraser, '没这张牌时不会写账（以后拿到它仍然有效）');
}

// ── 10h. 书套 / 批注挂在活机制上
// 这两条增益原来挂在「稳固度 / 到期日」上，而那张表只写不读：卡面写着一条规则，
// 验证错题记录与答对抽牌这两条结算路径，
// 所以它们也必须有断言，否则下次重构又只剩文案。
{
  const askMiss = (id: string) => {

    G.hand[0] = id;
    askCard(0);
    if (panelKind() !== 'question') throw new Error('书套测试：没弹题');
    const p = panelOf('question')!;
    answer((p.view.answer + 1) % p.view.options.length);
  };
  const wrongTotal = () => Object.values(G.topicWrong).reduce((n, v) => n + v, 0);
  const oneCost = PACK.cards.find((c) => c.kind === 'knowledge')!;

  battle(1, 'examiner');
  G.powers = ['slipcase'];
  G.topicWrong = {};
  askMiss(oneCost.id);
  ok(wrongTotal() === 0, `书套：这一场第一次答错不进错题簿（记了 ${wrongTotal()} 条）`);
  askMiss(oneCost.id);
  ok(wrongTotal() === 1, `书套：同一场第二次答错照记（记了 ${wrongTotal()} 条）`);

  battle(1, 'examiner');
  G.powers = [];
  G.topicWrong = {};
  askMiss(oneCost.id);
  ok(wrongTotal() === 1, `没有书套时第一次答错就记（记了 ${wrongTotal()} 条）`);

  const askRight = (id: string) => {

    G.hand[0] = id;
    askCard(0);
    if (panelKind() !== 'question') throw new Error('批注测试：没弹题');
    answer(panelOf('question')!.view.answer);
  };
  battle(1, 'examiner');
  G.powers = ['margin'];
  G.hand = [oneCost.id, oneCost.id];
  G.draw = [BASICS[0].id, BASICS[0].id];
  askRight(oneCost.id);
  ok(G.hand.length === 1 + BAL.marginDraw, '批注：第一道答对额外抽牌');
  askRight(oneCost.id);
  ok(G.hand.length === BAL.marginDraw, '批注：一场只额外抽一次');
}

// ── 10i. 机制结算
// 规则表有改动不等于结算生效，每条通道跑一次真实结算。
{
  const plain = PACK.cards.find((c) => c.kind === 'knowledge' && c.eff === 'strike')!;
  const panelAns = () => (panelOf('question')!).view;

  const hit = (powers: string[]) => {
    battle(1, 'examiner');
    G.powers = powers as never;
    const e = G.enemy!;
    e.hp = 999;
    e.block = 0;

    G.hand[0] = plain.id;
    const before = e.hp;
    askCard(0);
    if (panelKind() !== 'question') throw new Error('压书石测试：没弹题');
    answer(panelAns().answer);
    const dealt = before - e.hp;
    return dealt;
  };
  const plainHit = hit([]);
  ok(hit(['press']) === plainHit + BAL.pressAtk,
    `压书石：同一张牌多打 ${BAL.pressAtk} 点（${plainHit} → ${plainHit + BAL.pressAtk}）`);

  const strikeBy = (powers: string[], dmg: number, turns = 1) => {
    battle(1, 'examiner');
    G.powers = powers as never;
    G.maxHp = 200;
    G.hp = 200;
    const e = G.enemy!;
    e.moves = [{ k: 'atk' }];
    e.mv = 0;
    e.dmg = dmg;
    e.mechV = 0;
    for (let i = 0; i < turns; i++) {
      G.block = 0;
      endTurn();
    }
    return 200 - G.hp;
  };
  ok(strikeBy(['nightlight'], 5) === strikeBy([], 5) - BAL.nightCut,
    `夜灯：5 点攻击少受 ${BAL.nightCut} 点`);

  {
    // 夜灯减的是**这一次攻击**，不是每一段：卡面写「每次受到攻击，伤害 -1」。
    // 原来那条 desc 写着"多段攻击的每一下都减"，代码和卡面都没这条规则 ——
    // 句子里编出来的规则比代码宽松，玩家会照着它算血。
    const multi = (powers: string[]) => {
      battle(1, 'examiner');
      G.powers = powers as never;
      G.maxHp = 200;
      G.hp = 200;
      const e = G.enemy!;
      e.moves = [{ k: 'atk', add: -6, times: 3 }];
      e.mv = 0;
      e.dmg = 12; // 每段 6，三段 18
      e.mechV = 0;
      G.block = 0;
      endTurn();
      return 200 - G.hp;
    };
    const plain = multi([]);
    const cut = multi(['nightlight']);
    ok(plain === 18 && cut === plain - BAL.nightCut,
      `夜灯：一次攻击只减 ${BAL.nightCut} 点，多段不叠加（${plain} → ${cut}）`);
  }

  // 封蜡只减第一次。
  const sealTwice = strikeBy(['seal'], 10, 2);
  ok(sealTwice === Math.max(0, 10 - BAL.sealCut) + 10,
    `封蜡：第一次 ${Math.max(0, 10 - BAL.sealCut)} 点，第二次 10 点（合计 ${sealTwice}）`);

  // 胶水壶：答错之后那张牌留在手里。
  const missAndCount = (powers: string[]) => {
    battle(1, 'examiner');
    G.powers = powers as never;
    G.enemy!.hp = 999;

    G.hand[0] = plain.id;
    const before = G.hand.length;
    askCard(0);
    if (panelKind() !== 'question') throw new Error('胶水壶测试：没弹题');
    answer((panelAns().answer + 1) % panelAns().options.length);
    const after = G.hand.length;
    return { before, after };
  };
  const glued = missAndCount(['gluepot']);
  ok(glued.after === glued.before, `胶水壶：答错后还是 ${glued.after} 张（牌没有离开）`);
  const unglued = missAndCount([]);
  ok(unglued.after === unglued.before - 1, `没有胶水壶时会少一张（${unglued.before} → ${unglued.after}）`);

  // 许愿条：整局一次，第二次真的会死。
  battle(1, 'examiner');
  G.powers = ['wish'] as never;
  clearRunOnce();
  G.maxHp = 100;
  G.hp = 1;
  const e = G.enemy!;
  e.moves = [{ k: 'atk' }];
  e.mv = 0;
  e.dmg = 99;
  e.mechV = 0;
  endTurn();
  ok(G.hp > 0 && G.pending === null, `许愿条：致死的那一下活下来了（${G.hp}/${G.maxHp}）`);
  G.block = 0;
  endTurn();
  const second: string | null = G.pending;
  ok(second === 'dead', '许愿条：整局只有一次 —— 第二次真的死了');
  G.pending = null;
  G.screen = 'title';
  G.powers = [];
  clearRunOnce();
}

// ── 10j. 增益落地：卡面写着的那件事真的会发生
//
// `10f 增益通道`只证明「这条增益被结算层看见过」：常驻的让 `rulesOf()` 变了一项，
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

  // 茶：过幕时上限多长 10 点，和 `BAL.stageMaxHp` 叠在同一个数上。
  startRun('test');
  G.powers = ['tea'];
  G.stage = 1;
  G.maxHp = 40;
  G.hp = 9;
  const bossNode: MapNode = {
    r: STAGE_ROWS - 1, i: 0, key: `${STAGE_ROWS - 1}:0`, col: 1, type: 'boss', next: [],
  };
  G.node = bossNode;
  G.enemy = {
    ...makeFoe(FOES.find((f) => f.stage === 1 && f.type === 'boss')!, STAGE_ROWS),
    maxHp: 10, hp: 0, block: 0, mv: 0, stage: 1,
  };
  G.pending = 'win';
  requestSettle();
  if (panelOf('powerdrop') || panelOf('cardget')) acknowledgeStageReward();
  if (panelOf('cardget')) acknowledgeStageReward();
  ok(G.maxHp === 40 + BAL.stageMaxHp + BAL.teaMaxHp + DROP_HP_GAINED(['tea']),
    `茶：过幕上限 +${BAL.stageMaxHp} +${BAL.teaMaxHp}`
    + `${DROP_HP_GAINED(['tea']) ? ` +${DROP_HP_GAINED(['tea'])}（掉落）` : ''}（40 → ${G.maxHp}）`);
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
  loadQuestionBank(mergePacks(
    [readFileSync(join(here, '..', 'packs', 'words.md'), 'utf8')],
    '英语单词表 · 临时题库',
  ));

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

// ── 11. mechV ──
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

// ── 11c. 机制的数字：玩家读到的那句话必须就是结算真正扣的那个数 ──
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

// ── 12. 吸血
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

// ── 13. 反伤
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

// ── 14. 意图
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

// ── 15. 卡 id
// 记忆表（稳固度 / 到期）已经删掉：它只写不读，`npm run sim` 连跑都不受影响。
// 留下的是 id 本身 —— 存档和牌组都按它认牌，所以它必须是稳定短键。
{
  const ids = PACK.cards.map((c) => c.id);
  ok(ids.every((id) => /^c\d{2,3}$/.test(id)), 'card id 是稳定短键，不含题干');
  ok(new Set(ids).size === ids.length, 'card id 不重复');
}

// ── 16. 存档
// 版本或形状对不上就当没有存档。
{
  const store = new Map<string, string>();
  let rejectSave = false;
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (rejectSave && k === SAVE_KEY) throw new DOMException('Storage full', 'QuotaExceededError');
      store.set(k, String(v));
    },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;

  const base = {
    v: SNAP_V, stage: 1, mode: null, hp: 50, maxHp: 70,
    deck: ['base:strike'], powers: [],
    map: genStage(1), pos: null, seen: {}, eventsSeen: [], topicWrong: {},
    floors: 0, runOk: 0, runBad: 0, answerDraws: 0,
    qPicked: {}, onceStage: [], onceRun: [], upGrade: 0,
    // 一局的主题与临时题库也要在断点里；缺了它们读档后题目会对不上
    topics: [Object.keys(sourceBank().byTopic)[0] ?? '未分类'],
    runQuestions: [], runBankId: 'words', runId: 'run-stagecheck', runCursor: 0, qSolved: {},
  };
  const put = (snap: unknown) => {
    clearRun();
    store.set(SAVE_KEY, JSON.stringify(snap));
  };

  put(base);
  const startKeys = base.map[0].map(nd => nd.key);
  ok(runSaveInfo()?.stage === 1 && resumeRun() && availableNodes().join() === startKeys.join()
    && enterNode(startKeys[1]) && G.node?.key === startKeys[1], '多起点地图可续档，所有起点可选，可从第二个起点开战');
  const oldMap = base.map.map(row => row.map(node => node.type === 'shop' ? { ...node, type: 'event' } : node));
  oldMap[0] = [{ ...oldMap[0][0], next: oldMap[1].map(nd => nd.i) }];
  put({ ...base, map: oldMap });
  ok(resumeRun() && availableNodes().join() === '0:0' && G.gold === BAL.economy.start
    && !G.map.flat().some(nd => nd.type === 'shop'), '旧断点保留单起点和原路线，缺少钱包时仍可续档');
  const longMap: MapNode[][] = Array.from({ length: 20 }, (_, r) => [{
    r, i: 0, key: `${r}:0`, col: 2, type: r === 19 ? 'boss' : r === 18 ? 'rest' : 'fight', next: r === 19 ? [] : [0],
  }]);
  put({ ...base, map: longMap, stage: 2, pos: { r: 18, i: 0 } });
  ok(runSaveInfo()?.floor === 39 && resumeRun() && curFloor() === 39 && availableNodes().join() === '19:0',
    '20 层旧图保留原出口、位置和全局层号');
  ok(enterNode('19:0') && curFloor() === 40, '旧图首领仍是第 40 层');
  G.enemy!.hp = 0;
  G.pending = 'win';
  requestSettle();
  if (panelOf('powerdrop')) acknowledgeStageReward();
  if (panelOf('cardget')) acknowledgeStageReward();
  ok(G.map.length === 15 && curFloor() === 41 && runSaveInfo()?.floor === 41 && resumeRun() && curFloor() === 41,
    '旧图通关后切换 15 层新图，重新续档仍是第 41 层');
  put({ ...base, map: longMap.slice(0, 18).concat([{ ...longMap[19][0], r: 18, key: '18:0' }]) });
  ok(runSaveInfo() === null, '不接受非标准长度的完整地图');
  const crossingMap = structuredClone(base.map);
  crossingMap[2] = [0, 1].map(i => ({
    ...crossingMap[2][0], i, col: i + 1, key: `2:${i}`, type: 'fight', next: [0],
  }));
  crossingMap[1].forEach((nd, i) => { nd.next = i === 1 ? [0] : [1]; });
  put({ ...base, map: crossingMap, pos: { r: 1, i: 0 }, seen: { '0:0': true, '1:0': true }, floors: 2 });
  ok(resumeRun() && G.pos?.r === 1 && G.pos.i === 0 && G.seen['1:0']
    && G.map[1][0].next.includes(1) && !G.map[1][1].next.includes(0),
    '有交叉的旧断点续档后保留当前位置和原有出口，并修正交叉连线');
  for (const gold of [-1, 2.5, Number.MAX_SAFE_INTEGER + 1, '80', null]) {
    put({ ...base, gold });
    ok(!resumeRun(), `拒绝不合法的断点金币：${gold}`);
  }

  put({ ...base, gold: 0 });
  ok(resumeRun() && G.gold === 0, '零余额不被初始金币覆盖');
  ok(grantGold(-1) === 0 && grantGold(0.5) === 0 && !spendGold(-5) && !spendGold(1) && G.gold === 0,
    '钱包拒绝非正数、小数和超额支出');
  const shop = G.map.flat().find((nd) => nd.type === 'shop')!;
  const parent = G.map[shop.r - 1].find((nd) => nd.next.includes(shop.i))!;
  G.pos = { r: parent.r, i: parent.i };
  saveRun();
  const beforeShop = store.get(SAVE_KEY);
  enterNode(shop.key);
  const offers = panelOf('shop')!.offers.filter(o => o.k === 'card');
  const [offer] = offers;
  ok(offers.length === BAL.economy.stock && new Set(offers.map(o => o.id)).size === offers.length,
    '进店生成四种商品，在店期间不补货');
  ok(shopOfferBlocker(offer) === 'gold' && !buyShopOffer(0) && G.deck.length === 1, '金币不足不扣款、不入牌组');
  grantGold(offer.price);
  G.deck.push(...Array<string>(rulesOf().maxCopies).fill(offer.id + '+'));
  ok(shopOfferBlocker(offer) === 'copies' && !buyShopOffer(0) && G.gold === offer.price,
    '精炼副本也计入同一种牌的购买上限');
  G.deck.length = 1;
  ok(buyShopOffer(0) && G.gold === 0 && shopOfferBlocker(offer) === 'sold' && !buyShopOffer(0)
    && G.deck.length === 2 && G.deck[1] === offer.id && store.get(SAVE_KEY) === beforeShop,
    '购买只扣一次，商品保留为已售，离店前不产生半笔交易存档');
  leaveShop();
  ok(resumeRun() && G.pos?.r === shop.r && G.pos?.i === shop.i && G.gold === 0 && G.deck[1] === offer.id,
    '离店后推进路线，余额与购买的牌一起保存');

  const { relicPrice } = BAL.economy;
  const nonOwnedStock = (ids: PowerId[], gold: number) => {
    put({ ...base, gold, powers: POWERS.filter(p => !ids.includes(p.id)).map(p => p.id) });
    resumeRun();
    G.pos = { r: parent.r, i: parent.i };
    enterNode(shop.key);
    return panelOf('shop')!;
  };
  const poorRelicShop = nonOwnedStock(['board'], relicPrice - 1);
  const poorBoard = poorRelicShop.offers.findIndex(o => o.id === 'board');
  ok(!buyShopOffer(poorBoard) && G.gold === relicPrice - 1 && !G.powers.includes('board'),
    '金币不足时不能购买宝物');
  const relicShop = nonOwnedStock(['board', 'spine'], relicPrice * 2);
  const relicOffers = relicShop.offers.filter(o => o.k === 'relic');
  ok(relicOffers.length === 2 && new Set(relicOffers.map(o => o.id)).size === relicOffers.length
    && relicOffers.every(o => !G.powers.includes(o.id) && o.price === relicPrice),
    '商店陈列全部尚未拥有的宝物，不重复摆货');
  const board = relicShop.offers.findIndex(o => o.id === 'board');
  const other = relicShop.offers.findIndex(o => o.id === 'spine');
  const oldDraw = rulesOf().draw, oldHp = G.hp, oldMax = G.maxHp;
  ok(buyShopOffer(board) && G.powers.includes('board') && rulesOf().draw === oldDraw + BAL.boardDraw
    && G.gold === relicPrice && G.deck.length === base.deck.length,
    '常驻宝物买到立刻改变规则，不加入牌组');
  ok(!buyShopOffer(board) && G.gold === relicPrice, '已售宝物不能重复购买');
  const hpBeforeSpine = G.hp, maxHpBeforeSpine = G.maxHp;
  ok(shopOfferBlocker(relicShop.offers[other]) === null && buyShopOffer(other)
    && G.powers.includes('spine') && G.gold === 0,
    '同一家商店可以连续购买多件宝物');
  ok(G.hp === hpBeforeSpine + BAL.spineHp && G.maxHp === maxHpBeforeSpine + BAL.spineHp,
    '第二件拾取型宝物只执行一次效果');
  const spineShop = nonOwnedStock(['spine'], relicPrice);
  const spine = spineShop.offers.findIndex(o => o.id === 'spine');
  ok(buyShopOffer(spine) && G.hp === oldHp + BAL.spineHp && G.maxHp === oldMax + BAL.spineHp && G.gold === 0,
    '拾取型宝物购买时只执行一次效果');
  leaveShop();
  ok(resumeRun() && G.powers.includes('board') && G.powers.includes('spine') && G.gold === 0
    && G.hp === oldHp + BAL.spineHp && G.maxHp === oldMax + BAL.spineHp,
    '续档保留宝物与金币，不会重新结算拾取效果');
  openPowerDrop();
  ok(panelKind() === 'none', '买过的宝物也不会再掉落');
  openShop();
  ok(panelOf('shop')!.offers.every(o => o.k === 'card'), '宝物池空时保留知识卡货架');

  const exShop = nonOwnedStock(['exlibris'], relicPrice * 2);
  const exIndex = exShop.offers.findIndex(o => o.id === 'exlibris');
  ok(buyShopOffer(exIndex) && panelOf('cardget')?.ids.length === BAL.exlibrisCards
    && G.deck.length === base.deck.length + BAL.exlibrisCards && G.gold === relicPrice,
    '购买藏书票后展示已获得的牌');
  ackCardGet();
  ok(panelOf('shop') === exShop && G.node?.key === shop.key && G.pos?.r === parent.r
    && !buyShopOffer(exIndex) && G.gold === relicPrice,
    '确认赠牌回到原商店，而不是结束节点或刷新库存');
  leaveShop();

  const resinShop = nonOwnedStock(['resin'], relicPrice);
  const resinIndex = resinShop.offers.findIndex(o => o.id === 'resin');
  G.deck.push('c04', 'base:guard+');
  ok(buyShopOffer(resinIndex) && G.deck.join() === 'base:strike+,c04+,base:guard+'
    && resinShop.notice === '已精炼 2 张牌', '商店购买树脂时立即精炼现有牌组，并显示实际精炼张数');
  const laterIndex = resinShop.offers.findIndex(o => o.k === 'card' && o.id !== 'c04');
  const later = resinShop.offers[laterIndex];
  grantGold(later.price);
  const boughtLater = buyShopOffer(laterIndex);
  leaveShop();
  ok(boughtLater && resumeRun() && G.deck.join() === `base:strike+,c04+,base:guard+,${later.id}`,
    '树脂：离店续档保留已精炼的牌，后来购入的牌保持普通版本');

  const savedQuestion = allQuestions()[0] as Question;
  const questionState = { ...base, runQueue: [savedQuestion.qid], runQuestions: [savedQuestion], runBankId: 'test-doc' };
  put(questionState);
  resumeRun();
  ok(G.runQuestions[0]?.qid === savedQuestion.qid, '服务端题目快照随断点恢复');
  ok(runQuestionProgress().unanswered === 1, '本局未作答的题随断点恢复');
  recordAnswer({ stageTopic: savedQuestion.topic, qid: savedQuestion.qid, right: false, choice: 2 });
  ok(answerHistory().at(-1)?.bankId === 'test-doc', '续档作答归到原题库，而非当前题库');
  G.qAnswered[savedQuestion.qid] = true;
  G.runAnswers = [
    { type: 'answer', qid: savedQuestion.qid, right: false, choice: 2 },
    { type: 'answer', qid: savedQuestion.qid, right: true, choice: savedQuestion.answer + 1 },
  ];
  const beforeResume = JSON.stringify(G.runAnswers);
  saveRun();
  const compact = JSON.parse(store.get(SAVE_KEY)!);
  ok(!('runQueue' in compact) && !('stageOk' in compact), '新档只保存一份题目顺序，不写重复统计');
  G.qAnswered = {};
  G.runAnswers = [];
  resumeRun();
  ok(runQuestionProgress().answered === 1, '本局已作答集合能保存和恢复');
  ok(JSON.stringify(G.runAnswers) === beforeResume, '续档保留逐次作答的原始选项和提交顺序');
  const lastSaved = store.get(SAVE_KEY);
  rejectSave = true;
  G.hp -= 5;
  ok(!saveRun() && runSaveFailed() && store.get(SAVE_KEY) === lastSaved, '配额不足时显示未保存，并保留上一节点断点');
  rejectSave = false;
  ok(saveRun() && !runSaveFailed() && runSaveInfo()?.hp === G.hp, '下一节点成功写入后清除未保存提示');
  const previousRun = store.get(SAVE_KEY);
  rejectSave = true;
  ok(startReview([savedQuestion.topic]) && runSaveFailed() && store.get(SAVE_KEY) === previousRun,
    '新局首次写入失败不覆盖旧局，且明确提示');
  endRun(false);
  ok(store.get(SAVE_KEY) === previousRun, '未保存的新局结算不删除旧局断点');
  rejectSave = false;
  put({ ...questionState, qPicked: { [savedQuestion.qid]: 2 } });
  resumeRun();
  ok(runQuestionProgress().answered === 1 && !G.runAnswers.length, '无明细的旧断点仍可恢复覆盖进度');
  put({ ...questionState, qAnswered: { [savedQuestion.qid]: false } });
  ok(runSaveInfo() === null, '拒绝作答集合形状错误的存档');
  put({ ...base, runBankId: '' });
  ok(runSaveInfo() === null, '缺少来源题库的存档被拒绝');
  put({ ...base, v: SNAP_V - 1 });
  ok(runSaveInfo() === null, '旧版本号存档被拒绝');
  put({ ...base, qPicked: { q_demo: -1 } });
  ok(runSaveInfo() === null, '题目曝光计数为负的存档被拒绝');

  put({ ...base, mode: 'study' });
  ok(runSaveInfo()?.stage === 1, '带模式的存档可读');
  resumeRun();
  ok(G.mode === 'study', 'mode 随断点存回来');
  ok(Object.keys(G.cardPlays).length === 0 && G.nextBoost === null && G.hand.length === 0,
    '续档把战斗瞬时字段清空（cardPlays / nextBoost / hand）');

  put({ ...base, qPicked: { q_demo: 2 }, runOk: 3, runBad: 1 });
  resumeRun();
  ok(G.qPicked.q_demo === 2, `题目曝光计数随断点存回来（${G.qPicked.q_demo}）`);
  ok(G.runOk === 3 && G.runBad === 1,
    `本局答题计数随断点存回来（${G.runOk} / ${G.runBad}）`);

  const oldId = 'legacy-card-id';
  put({ ...base, deck: [oldId] });
  ok(runSaveInfo() === null, '旧卡 id 存档被当前版本拒绝');

  // 精炼后缀要能原样读回。
  put({ ...base, deck: ['base:strike+', 'base:strike'] });
  ok(runSaveInfo() !== null, '带精炼后缀的牌组可读');
  resumeRun();
  ok(G.deck[0] === 'base:strike+' && G.deck[1] === 'base:strike',
    `精炼状态随 id 存回来（${G.deck.join(' / ')}）`);
  ok(statOf(G.deck[0]).atk === statOf('base:strike+').atk && statOf(G.deck[1]).atk === 4,
    `读档后只有精炼的那一张变强（${statOf(G.deck[0]).atk} / ${statOf(G.deck[1]).atk}）`);

  // 牌组里出现 pow: 是坏档。
  put({ ...base, deck: ['pow:paperweight+'] });
  ok(runSaveInfo() === null, '牌组里的 pow: 被拒绝');

  // 增益随断点存回来。
  put({ ...base, powers: ['paperweight', 'lamp'] });
  ok(runSaveInfo() !== null, '带增益的存档可读');
  resumeRun();
  ok(G.powers.length === 2 && G.powers[0] === 'paperweight' && G.powers[1] === 'lamp',
    `增益随断点存回来（${G.powers.join(' / ')}）`);
  put({ ...base, powers: ['paperweight', 'paperweight'] });
  ok(runSaveInfo() === null, '重复的增益被拒绝（每种只有一个）');
  put({ ...base, powers: ['nope'] });
  ok(runSaveInfo() === null, '未知增益 id 被拒绝');
  put({ ...base, powers: undefined });
  ok(runSaveInfo() === null, '缺 powers 字段的存档被拒绝（v5 形状）');

  // v7 的三个字段缺一即坏档。
  for (const key of ['onceStage', 'onceRun'] as const) {
    const bad: Record<string, unknown> = { ...base };
    delete bad[key];
    put(bad);
    ok(runSaveInfo() === null, `缺 ${key} 字段的存档被拒绝（v6 形状）`);
  }
  put({ ...base, onceRun: ['nope'] });
  ok(runSaveInfo() === null, '未知 id 的 onceRun 账被拒绝');
  put({ ...base, onceRun: ['wish'], upGrade: 2 });
  ok(runSaveInfo() !== null, '带「整局一次」账与精炼加成的存档可读');
  resumeRun();
  ok(G.onceRun.wish === true, '读档后许愿条仍然是"已经用掉"的状态');
  // 断点里那个 upGrade=2 必须真的参与折算，不只是被存回来。
  {
    const raw = defOf('base:strike');
    const expect = statOf(raw.id).atk + (raw.up?.damage ?? 0) + 2;
    ok(statOf('base:strike+').atk === expect,
      `抛光布那一档随断点存回来并参与折算（${statOf(raw.id).atk} → ${statOf('base:strike+').atk}）`);
  }

  // 旧版本整份作废。
  put({ ...base, v: 2, upgraded: {} });
  ok(runSaveInfo() === null, 'v2 格式的存档被拒绝（格式变了就抬版本号）');
  put({ ...base, v: 1, deck: [{ id: 'base:strike', up: 0 }] });
  ok(runSaveInfo() === null, 'v1 格式的存档被拒绝');

  put({ ...base, stage: 2.5 });
  ok(runSaveInfo() === null, '小数 stage 被拒绝');

  put({ ...base, mode: 'foo' });
  ok(runSaveInfo() === null, '非法 mode 被拒绝');

  put({ ...base, map: [[{}]] });
  ok(runSaveInfo() === null, '坏地图被拒绝');

  const badLink = genStage(1);
  badLink[0][0].next = [99];
  put({ ...base, map: badLink });
  ok(runSaveInfo() === null, '越界的 map.next 被拒绝');

  put({ ...base, deck: ['__nope'] });
  ok(runSaveInfo() === null, '未知卡 id 被拒绝');

  // 牌组里出现杂念 id 一定是坏档：`defOf` 会把它解析成打不出去的牌。
  put({ ...base, deck: ['__junk'] });
  ok(runSaveInfo() === null, '牌组里的杂念被拒绝');

  put({ ...base, deck: ['pow:log', 'base:strike'] });
  ok(runSaveInfo() === null, '已删除的卡牌 id 使存档被拒绝');

  const badKey = genStage(1);
  badKey[0][0].key = '9:9';
  put({ ...base, map: badKey });
  ok(runSaveInfo() === null, 'key 与坐标对不上的节点被拒绝');

  const badR = genStage(1);
  badR[0][0].r = 3;
  put({ ...base, map: badR });
  ok(runSaveInfo() === null, 'r 与行号对不上的节点被拒绝');

  const badCol = genStage(1);
  badCol[0][0].col = 9;
  put({ ...base, map: badCol });
  ok(runSaveInfo() === null, '越界的 col 被拒绝');
}

// ── 17. 阶段题库：每一幕切自己那一章，卡与题解耦 ─────────────
// 这条是给"每 stage 一个 bank"的契约：点开哪张牌不重要，重要的是当前幕。
{
  resetStageMemory();
  loadQuestionBank(mergePacks(
    [readFileSync(join(here, '..', 'packs', 'words.md'), 'utf8')],
    '阶段题库测试',
  ));
  startRun(null, [], ['基础动词', '生活名词']);
  ok(allQuestions().every((q) => q.qid.startsWith('q_')), '每道题都有稳定题号');

  // 一局只建一次临时题库：按主题连续排，五幕共用，不随换幕重切。
  const order = G.runQuestions.map(q => q.topic);
  const cut = order.findIndex((t) => t !== '基础动词');
  ok(cut > 0 && order.slice(cut).every((t) => t === '生活名词'),
    `临时题库按主题连续：${cut} 道「基础动词」+ ${order.length - cut} 道「生活名词」`);

  G.node = G.map[0][0];
  startBattle(G.node);


  // 卡和题解耦：随便一张知识卡，抽的都是本局主题里的题。
  const other = PACK.cards.find((c) => c.kind === 'knowledge')!;
  G.hand[0] = other.id;
  askCard(0);
  const p1 = panelOf('question')!;
  ok(p1.k === 'question' && G.topics.includes(p1.topic),
    `卡「${other.name}」抽的是本局主题的题（题「${p1.topic}」）`);
  ok(!!p1.qid && G.runQuestions.some(q => q.qid === p1.qid), '题号来自本局临时题库');
  answer(p1.view.answer);
  ok(stageMemOf(p1.topic).ok > 0, '答题记进题目自己的主题（不按幕、不按卡）');

  // 换幕不换题库：第 2 幕仍从同一份临时题库往前走
  const cursor = G.runCursor;
  G.stage = 2;
  G.map = genStage(2);
  G.node = G.map[0][0];
  drawBattleQuestions();
  ok(G.runCursor > cursor, `换幕后继续沿同一份题库走（游标 ${cursor} → ${G.runCursor}）`);
  ok(G.qLeft.every((q) => G.topics.includes(q.topic)), '换幕后抽到的仍是本局主题里的题');
}

// ── 18. 题库可替换，卡牌和 card id 不动 ─────────────────────
// 这是给后面 agent 动态更新题库留的边界：BANK 是 let，PACK/CATALOG 是常量。
{
  const custom = `# Agent 题库

## 自定义主题

### 1+1=?
A) 1
B) 2
C) 3
= B
+ 二
`;
  const cards = JSON.stringify(PACK.cards);
  const loaded = loadQuestionBank(custom);
  ok(loaded.ok, `外部题库可载入（${loaded.msg}）`);

  startRun();
  G.node = G.map[0][0];
  startBattle(G.node);

  const before = G.deck.join('|');
  // 固定一张知识卡，让起手测试不依赖洗牌。
  const bCard = PACK.cards[0];
  G.hand[0] = bCard.id;
  const i = G.hand.findIndex((e) => canAsk(e));
  if (i < 0) throw new Error('题库替换测试：没有可问的牌');
  askCard(i);
  const p = panelOf('question')!;
  ok(p.k === 'question' && p.q?.q === '1+1=?', '题目来自新题库');
  ok(G.deck.join('|') === before, '换题库不改变牌组/card id');
  ok(JSON.stringify(PACK.cards) === cards, 'PACK 不受题库内容影响');
}

// ── 19. 战斗题池 ──────────────────────────────────────────
// 验开战题量、题目上限与兜底复用。
{
  loadQuestionBank(mergePacks(
    [readFileSync(join(here, '..', 'packs', 'words.md'), 'utf8')],
    'v05',
  ));
  startRun();
  G.node = G.map[0][0];
  startBattle(G.node);


  // (a) 开战预抽题：题量按牌组算，且不超过本局配额
  const want = battleQuestionCount(G.deck);
  ok(G.qLeft.length === want, `开战预抽 ${G.qLeft.length} 道题（应 ${want}）`);
  const picked = G.qLeft.map((q) => q.qid);
  ok(new Set(picked).size === picked.length, '预抽的题不重复');
  const cb = 'c93';

  G.node = G.map[0][0];
  startBattle(G.node);
  ok(G.qLeft.length === battleQuestionCount(G.deck), '新一场战斗重新预抽题目');

  // (e) 一道题本局最多被抽到 3 次
  G.qPicked = {};
  G.qLeft = [];
  const one = allQuestions()[0];
  for (let i = 0; i < 3; i++) { G.qLeft = [one]; takeQuestion(); }
  ok(G.qPicked[one.qid] === MAX_PICK_PER_RUN, `同一道题被抽到 ${G.qPicked[one.qid]} 次（上限 ${MAX_PICK_PER_RUN}）`);
  G.qLeft = [one];
  const over = takeQuestion();
  ok(over === null || over.qid !== one.qid, '第 4 次不再给出这道题');

  // (f) 新题用完之后不锁牌：池空时进入复用路径，知识卡仍然能点
  G.qLeft = [];
  const reuse = takeQuestion();
  ok(reuse !== null, '新题用完仍然能出题（复用本章问得最少的题）');
  ok(canAsk(cb), '新题用完，知识卡仍能从题库复用题目');

  const cDeck = [...Array(10).fill(BASICS[0].id), ...Array(10).fill(cb)];
  ok(battleQuestionCount(cDeck) === battleQuestionCount(Array(20).fill(cb)), '基础牌与知识卡都计入预抽题量');
}

// ── 19b. 连招顺序、抽牌和体力耗尽 ──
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
  const scheduled: { at: number; fn: () => void }[] = [];
  let clock = 0;
  setScheduler((ms, fn) => { scheduled.push({ at: clock + ms, fn }); });
  const tick = () => {
    scheduled.sort((a, b) => a.at - b.at);
    const { at, fn } = scheduled.shift()!;
    clock = at;
    fn();
  };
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
      && G.combo?.cards[1].result === 'wrong' && !scheduled.length && !acted.length,
      '错题停留，不能重复作答、重复扣体力或自动推进');
    advanceAnswer();
    advanceAnswer();
    playCorrectAt(1);
    const line = G.combo!;
    const verdicts = [];
    let untouched = true;
    while (line.phase === 'stamp' && scheduled.length) {
      verdicts.push(line.cards[line.at].result);
      untouched &&= e.hp === 999 && !e.block && !G.block && G.stamina === 4 && !acted.length;
      tick();
    }
    ok(verdicts.join() === 'right,wrong,right' && untouched && line.phase === 'filter' && !acted.length,
      '整组依次盖章再筛掉错牌，期间不重复扣体力、不提前发动牌效');
    while (scheduled.length) tick();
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
  const scheduled: { at: number; fn: () => void }[] = [];
  let clock = 0;
  setScheduler((ms, fn) => { scheduled.push({ at: clock + ms, fn }); });
  const tick = () => {
    scheduled.sort((a, b) => a.at - b.at);
    const { at, fn } = scheduled.shift()!;
    clock = at;
    fn();
  };
  try {
    if (!G.hand.every((_, i) => toggleCard(i)) || !submitCombo()) throw new Error('全错连招无法提交');
    for (let i = 0; i < count; i += 1) {
      const { view } = panelOf('question')!;
      answer((view.answer + 1) % view.options.length);
    }
    const line = G.combo!;
    while (line.phase === 'stamp' && scheduled.length) tick();
    ok(line.phase === 'filter' && clock === count * COMBO_STAMP_MS && G.busy && G.stamina === 0,
      '全错连招按顺序盖章后错牌离场，体力在答题时已扣完');
    endTurn();
    ok(G.turn === turn && e.mv === move && G.busy, '错牌离场时的结束回合点击不生效');

    const filterStarted = clock;
    while (line.phase === 'filter' && scheduled.length) tick();
    const flight = COMBO_SWEEP_MS + comboSweepGap(count) * (count - 1);
    ok(line.phase === 'discard' && clock - filterStarted >= flight && clock - filterStarted <= flight + 80,
      '错牌飞完后进入按槽位收牌，不为每张普通失误排队等待');
    while (scheduled.length) tick();
    ok(!G.combo && !G.busy && clock - filterStarted <= flight + 150
      && G.stamina === 0 && G.runBad === count && G.cardsThisTurn === 0 && G.hp === hp && e.hp === 999
      && G.hand.length === 0 && G.spentCards.length === count && G.turn === turn && e.mv === move,
      '全错且空手也在离场后及时解锁，并留在当前回合等待手动结束');
    endTurn();
    while (scheduled.length) tick();
    ok(G.turn === turn + 1 && e.mv === move + 1, '点结束回合后才触发敌方行动');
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

// ── 19c. 资源联动：加算、乘算、段数，以及换序 ──────────────────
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
  onceThisFight('brush');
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
  setup(['c86', 'c86']);
  play([0]);
  play([0]);
  ok(expectHits(7, 1) && G.cardPlays.c86 === 2, '叠章按本场已经打出的同名卡数成长');

  // 机制覆盖：heal, attack.drain
  e = setup(['c12', 'c60']);
  G.hp = 40;
  e.block = 9;
  play([0]);
  ok(G.hp === 45 && e.hp === 999, '绷带直接治疗，不依赖攻击');
  play([0]);
  ok(G.hp === 48 && e.hp === 994, '吸血只按打进生命的那一段结算');
}

// ── 20. 资源写入的不变量 ──────────────────────────────────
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

// ── 21. 三个模式：初始能力 2 / 1 / 0 ─────────────────────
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

// ── 21b. 自伤卡与第四批节奏增益 ─────────────────────────────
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

// ── 23. 回合结束：手牌一张不留，洗牌只发生在抽牌堆见底 ──────────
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

// ── 答题记录即时持久化并独立同步 ──
{
  const [same] = allQuestions();
  const duplicateOptions = { ...same, options: ['same', 'same'], answer: 1 };
  for (const noShuffle of [true, false]) {
    const view = shuffleOptions({ ...duplicateOptions, noShuffle });
    ok(view.originalIndices[view.answer] === 1 && new Set(view.originalIndices).size === 2,
      '同文案选项的原始序号不会混淆');
  }
  let oldUpload = takeAnswerUpload();
  while (oldUpload) {
    finishAnswerUpload(oldUpload, true);
    oldUpload = takeAnswerUpload();
  }
  const before = answerHistory().length;
  startRun(null, [], [Object.keys(sourceBank().byTopic)[0]]);
  const topic = G.topics[0];
  const qs = sourceBank().byTopic[topic];
  recordAnswer({ stageTopic: topic, qid: qs[0].qid, right: true, choice: 1 });
  recordAnswer({ stageTopic: topic, qid: qs[1].qid, right: false, choice: 2 });
  recordAnswer({ stageTopic: topic, qid: qs[0].qid, right: true, choice: 1 });
  G.runOk = 2;
  G.runBad = 1;
  const recent = answerHistory().slice(before);
  ok(recent.length === 3 && recent.every((row) => row.type === 'answer'), '每次作答立即进入同一份记录日志');

  endRun(false);
  const up = takeAnswerUpload();
  ok(!!up && up.events.some((event) => event.id === recent[0].id), '同步批次直接从未确认记录派生');
  ok(answerHistory().slice(before).every((row) => !row.archived), '结束游戏不会自动归档记录');
  ok(!!up?.events[0].qid.length, '同步事件保留题号');
  finishAnswerUpload(up!, false);
  const afterFailure = takeAnswerUpload(Date.now() + 6000);
  ok(afterFailure?.events[0].id === up?.events[0].id, '同步失败后保留同一批答题事件');
  finishAnswerUpload(afterFailure!, true);
}

// ── 五幕学习 / 自选主题复习 ──
{
  resetStageMemory();
  const a = Object.keys(sourceBank().byTopic)[0];
  ok(startReview([a]), '打开单章复习结算回归场景');
  const [q] = G.runQuestions;
  recordAnswer({ stageTopic: q.topic, qid: q.qid, right: true, choice: q.answer + 1 });
  G.runOk = 1;
  endRun(false);
  const first = panelOf('report')!.data;
  ok(first.runOk === 1 && first.mastery === 0 && first.rows[0].mast === 0,
    '首答正确率 100% 不等于掌握度 100%');
  ok(startReview([a]), '再次进入同一章复习');
  recordAnswer({ stageTopic: q.topic, qid: q.qid, right: false, choice: q.answer === 0 ? 2 : 1 });
  for (let i = 0; i < 3; i++) recordAnswer({ stageTopic: q.topic, qid: q.qid, right: true, choice: q.answer + 1 });
  endRun(false);
  const mastered = panelOf('report')!.data;
  ok(mastered.mastery === 1 / G.runQuestions.length && mastered.rows[0].mast === mastered.mastery,
    '复习总结按实际通过题数计算，四对一错计入');
}
{
  resetStageMemory();
  const chapter = (name: string, count: number) => `## ${name}\n\n` + Array.from({ length: count }, (_, i) =>
    `### ${name}的第${i + 1}题？\nA) 正解\nB) 误解\n= A\n+ 解析。\n`).join('\n');
  const bank = (chapters: string) => loadQuestionBank(`# 课程测试\n\n${chapters}`).ok;
  const mark = (q: Question, ...answers: boolean[]) => answers.forEach(right => recordAnswer({
    stageTopic: q.topic, qid: q.qid, right, choice: right ? q.answer + 1 : 2,
  }));
  const drawAndMark = (right: boolean): Question => {
    const q = takeQuestion();
    if (!q) throw new Error('学习抽题测试意外无题');
    mark(q, right);
    if (right) G.runOk += 1;
    else G.runBad += 1;
    return q;
  };
  const finishBoss = () => {
    G.screen = 'battle';
    G.node = G.map.at(-1)![0];
    G.pending = 'win';
    requestSettle();
    if (panelOf('powerdrop') || panelOf('cardget')) acknowledgeStageReward();
    if (panelOf('cardget')) acknowledgeStageReward(); // 藏书票附赠卡牌确认后才进入下一幕。
    return panelOf('report')?.data;
  };

  ok(bank(Array.from({ length: 5 }, (_, i) => chapter(`第${i + 1}章`, 80)).join('\n')) && startStudy()
    && G.runQuestions.length === 400 && G.map.length === STAGE_ROWS, '400 题全量进入固定五幕学习');
  G.deck.push('c02');
  const route: number[] = [curFloor()];
  for (let i = 1; i < STAGES.length; i++) {
    const midway = finishBoss();
    // 首领可能掉落树脂，保留的牌会在过幕前精炼。
    ok(!midway && G.stage === i + 1 && G.map.length === STAGE_ROWS && G.deck.some(id => baseIdOf(id) === 'c02')
      && currentStudyChapter()?.index === 1, `第 ${i} 幕首领过后续塔，不强制切换章节，保留牌组`);
    route.push(curFloor());
  }
  ok(route.join() === '1,16,31,46,61', '学习楼层跨幕连续');
  backToTitle();
  ok(resumeRun() && G.practice?.study === true && curFloor() === 61 && G.runQuestions.length === 400,
    '五幕学习断点保留楼层和整库快照');
  const final = finishBoss();
  ok(!!final?.win && final.floor === FLOOR_MAX && final.study?.remaining === 400, '第 75 层才结算胜利，未掌握题仍保留');

  ok(startStudy(), '从零开始验证 400 题首轮覆盖');
  startBattle(G.map[0][0]);
  const firstPass = Array.from({ length: 400 }, () => drawAndMark(true));
  ok(new Set(firstPass.map(q => q.qid)).size === 400
    && firstPass.every((q, i) => q.topic === G.topics[Math.floor(i / 80)])
    && !currentStudyChapter() && !studyIsComplete() && studyTopicLabel() === '全库复练',
    '100% 正确率下，前 400 题严格按章且不重题，首轮完成不等于掌握');
  startBattle(G.map[0][0]);
  const firstReview = takeQuestion();
  ok(firstPass.some(q => q.qid === firstReview?.qid), '全库首轮答完，第 401 题才进入复练');

  ok(bank(chapter('10. 末章', 1) + '\n' + chapter('2. 前章', 3)) && startStudy(), '小题库同样进入完整塔');
  const [mastered, tied, fresh] = sourceBank().byTopic['2. 前章'];
  const [last] = sourceBank().byTopic['10. 末章'];
  mark(mastered, true, false, true, true, true);
  mark(tied, true, false, true, true);
  mark(last, true, true);
  ok(isRetired(mastered) && !isRetired(tied) && !isRetired(last), '4 对 1 错已通过，3 对 1 错和 2 对 0 错仍在常规池');
  drawBattleQuestions();
  ok(takeQuestion()?.qid === fresh.qid && currentStudyChapter()?.index === 1, '先按章节编号、再优先抽本章没答过的题');
  mark(fresh, true);
  ok(!currentStudyChapter() && !studyIsComplete() && takeQuestion()?.qid === tied.qid,
    '没有新题时切到全库复练，优先较早的错题，掌握题不复用');
  mark(tied, true);
  ok(isRetired(tied) && studyTopicLabel() === '全库复练', '4 对 1 错通过，其他题还需复练');
  ok(takeQuestion()?.qid === last.qid, '复练可跨章轮换未掌握的不同题');
  ok(takeQuestion() === null, '本回合所有未掌握题均已问过时不重复抽题');
  mark(fresh, true, true);

  enterNode('0:0');
  G.enemy!.hp = G.enemy!.maxHp = 999;
  G.hand = ['base:strike', 'base:strike'];
  const before = answerHistory().length;
  const stamina = G.stamina;
  const hp = G.enemy!.hp;
  ok(toggleCard(0) && toggleCard(1) && submitCombo() && panelOf('question')?.qid === last.qid,
    '最后一道未掌握题仍要求作答');
  const line = G.combo!;
  answer(panelOf('question')!.view.answer);
  ok(isRetired(last) && studyIsComplete() && G.stageTopic === '常规题已通过'
    && takeQuestion() === null && !panelOf('question'), '全部掌握后不再抽到任何一道题');
  ok(G.enemy!.hp === hp - statOf('base:strike').atk * 2 && G.runOk === 1 && G.stamina === stamina
    && line.cards[1].result === 'direct' && !line.cards[1].response && !!line.cards[1].applied
    && answerHistory().length === before + 1, '同组剩余牌直接生效，不伪造答题或耗体力');
  ok(startStudy() && G.map.length === STAGE_ROWS && takeQuestion() === null, '新局继续排除全部已掌握的题');

  const review = sourceBank().byTopic['2. 前章'][0];
  resetStageMemory();
  mark(review, false);
  ok(startReview(['2. 前章']) && !G.practice?.study && G.topics.length === 1 && G.map.length < STAGE_ROWS
    && G.runQuestions.every(q => q.topic === '2. 前章') && G.runQuestions[0].qid === review.qid,
    '复习仍可单选主题、优先错题且使用短关');
  ok(finishBoss()?.practice === true, '复习短关首领直接结算');
  ok(startReview(['10. 末章', '2. 前章']) && G.topics.length === 2, '复习仍可选择多个主题');

  ok(bank(chapter('1. 短章', 1) + '\n' + chapter('2. 新章', 12)) && startStudy(), '建立错题与新题混排场景');
  startBattle(G.map[0][0]);
  const mistake = drawAndMark(false);
  ok(currentStudyChapter()?.index === 2 && !isRetired(mistake), '第一章答错也算首轮已覆盖，下一道新题进入第二章');
  G.turn += 1;
  startTurn();
  const firstBattle = Array.from({ length: 4 }, () => drawAndMark(true));
  ok(firstBattle.every(q => q.topic !== mistake.topic), '第 5 个位置也不会复练本场答错的题');
  startBattle(G.map[0][0]);
  const nextBattle = Array.from({ length: 5 }, () => drawAndMark(true));
  const seenNew = [mistake, ...firstBattle, ...nextBattle.slice(0, 4)];
  ok(new Set(seenNew.map(q => q.qid)).size === 9 && nextBattle[4].qid === mistake.qid
    && currentStudyChapter()?.index === 2, '下一场第 5 个位置复练旧错题，其余位置推进新章');
  const remainder = Array.from({ length: 4 }, () => drawAndMark(true));
  ok(new Set([...seenNew, ...remainder].map(q => q.qid)).size === 13 && !currentStudyChapter() && !studyIsComplete(),
    '错题答对后也不会抢占未覆盖的新题，首轮覆盖后才跨章复练');

  const topicA = 't_' + 'a'.repeat(24), topicB = 't_' + 'b'.repeat(24);
  const withTopicId = (name: string, count: number, id: string) => chapter(name, count).replace('\n', ` <!-- topic: ${id} -->\n`);
  resetStageMemory();
  ok(bank(withTopicId('1. 收尾章', 1, topicA) + '\n' + withTopicId('2. 后续章', 2, topicB)) && startStudy(),
    '建立三道题的文档章节收尾回归场景');
  G.runBankId = 'doc-auto-refresh';
  const [tail, preview1, preview2] = G.runQuestions;
  enterNode('0:0');
  G.enemy!.hp = G.enemy!.maxHp = 999;
  G.hand = Array.from({ length: 5 }, () => 'base:strike');
  const startHp = G.enemy!.hp;
  const startHistory = answerHistory().length;
  const turn = G.turn;
  ok(askCard(0) && panelOf('question')?.qid === tail.qid, '先问当前章节剩余的一道题');
  ok(!answerHistory().length, '只是抽到最后一道题，不标记主题完成');
  answer(1 - panelOf('question')!.view.answer);
  ok(currentStudyChapter()?.index === 2 && G.stageTopic === '2. 后续章'
    && [0, 1, 2, 3].every(toggleCard) && submitCombo() && panelOf('question')?.qid === preview1.qid,
    '本章首轮完成后推进到下一章，不在同回合拆组重问错题');
  answer(panelOf('question')!.view.answer);
  const firstTwo = answerHistory();
  ok(panelOf('question')?.qid === preview2.qid && G.enemy!.hp === startHp, '补题仍按整组先答后出牌');
  ok(firstTwo[0]?.type === 'answer' && !firstTwo[0].right && firstTwo[0].refill === true
    && firstTwo[1]?.type === 'answer' && firstTwo[1].refill === true,
    '文档章节新题见底时，首答无论对错都随作答发出补题信号');
  answer(panelOf('question')!.view.answer);
  ok(!G.combo && !panelOf('question') && G.studyTurnBlocked && G.turn === turn
    && G.hand.length === 2 && G.spentCards.length === 3 && G.stamina === BAL.staminaPerTurn - 1
    && G.enemy!.hp === startHp - statOf('base:strike').atk * 2 && answerHistory().length === startHistory + 3,
    '整库没有其他题时，未配题的牌留在手上，不额外扣体力、触发牌效或结束回合');
  ok(!askCard(0) && !currentStudyChapter() && G.stageTopic === '全库复练' && !studyIsComplete() && !isRetired(tail),
    '首轮结束不是全部掌握，题池耗尽也不能靠继续拆组免费出牌');
  endTurn();
  ok(G.turn === turn + 1 && !G.studyTurnBlocked && askCard(0) && panelOf('question')?.qid === tail.qid,
    '手动结束回合后，未掌握的错题可以再练');
  answer(panelOf('question')!.view.answer);
  const upload = takeAnswerUpload();
  ok(upload?.v === 4 && upload.events.every(e => e.optionOrder?.length), '带选项顺序的作答使用新协议');
  ok(upload?.bankId === 'doc-auto-refresh' && upload.events.length === 4
    && upload.events.filter(e => e.refill).map(e => e.topic).join()
       === `${topicA},${topicB},${topicB}`, '首答信号随作答同步，错题重答不重复通知');
  if (upload) finishAnswerUpload(upload, true);

  for (const mode of ['review', 'test']) {
    resetStageMemory();
    if (mode === 'review') { startReview([topicA]); enterNode('0:0'); }
    else startEndlessTest([topicA]);
    G.hand[0] = 'base:guard';
    playCorrectAt(0);
    ok(answerHistory().every(e => e.type !== 'answer' || !e.refill),
      `${mode} 模式答完文档主题不触发自动补题`);
  }
  backToTitle();
  clearRun();
}

// ── 学习局在线补题：只追加，不抢题、不打断已提交的连招 ──
{
  resetStageMemory();
  const a = 't_' + 'c'.repeat(24), b = 't_' + 'd'.repeat(24), c = 't_' + 'e'.repeat(24);
  const question = (id: string, stem: string) => `### ${stem}\n^ ${id}\nA) 正解\nB) 误解\n= A\n`;
  const topic = (id: string, title: string) => `## ${title} <!-- topic: ${id} -->\n`;
  const bankA = '# 补题回归\n' + topic(a, '1. 第一章');
  const oldA = question('q_old_a', '第一章旧题');
  const newA = question('q_new_a', '第一章补题');
  const bankB = topic(b, '2. 第二章') + question('q_b1', '第二章第一题') + question('q_b2', '第二章第二题');
  const otherTopic = topic(c, '3. 未在本局选择的主题') + question('q_c1', '第三章新题');
  const wrong = () => answer(1 - panelOf('question')!.view.answer);

  ok(loadQuestionBank(bankA + oldA + bankB).ok && startStudy() && enterNode('0:0'), '建立连招补题场景');
  G.hand = Array.from({ length: 4 }, () => 'base:guard');
  const oldPool = G.runQuestions;
  const originalBankId = G.runBankId;
  ok(toggleCard(0) && toggleCard(1) && submitCombo(), '提交连招后打开原题');
  const open = panelOf('question');
  ok(loadQuestionBank(bankA + question('q_old_a', '修改过的旧题') + newA + bankB + otherTopic).ok
    && syncStudyQuestions() === 0 && panelOf('question') === open && G.runQuestions === oldPool,
    '后台题库更新不换当前题，也不进本组待答题池');
  wrong();
  ok(panelOf('question')?.qid === oldPool[1].qid && syncStudyQuestions() === 0, '连招余下的题继续使用旧队列');
  wrong();
  G.runBankId = 'different-bank';
  ok(syncStudyQuestions() === 0 && G.runQuestions === oldPool, '不同题库的新增题不混入本局');
  G.runBankId = originalBankId;
  ok(syncStudyQuestions() === 1 && G.runQuestions[0] === oldPool[0]
    && G.runQuestions.map(q => q.qid).join() === [...oldPool.map(q => q.qid), 'q_new_a'].join()
    && syncStudyQuestions() === 0, '只追加所属主题的新题，保留旧题快照、顺序与唯一题号');
  const turn = G.turn;
  ok(askCard(0) && panelOf('question')?.qid === oldPool[2].qid, '本局后续章节的未答题不被补题抢占');
  wrong();
  ok(askCard(0) && panelOf('question')?.qid === 'q_new_a' && G.turn === turn, '补题在同一局进入实际抽题');
  wrong();

  resetStageMemory();
  ok(loadQuestionBank(bankA + oldA).ok && startStudy() && enterNode('0:0') && askCard(0), '建立题池用尽的补题场景');
  wrong();
  ok(G.studyTurnBlocked && loadQuestionBank(bankA + oldA + newA).ok && syncStudyQuestions() === 1
    && !G.studyTurnBlocked && askCard(0) && panelOf('question')?.qid === 'q_new_a',
    '题池刚用尽时，补题成功立即恢复本回合出牌，无需结束回合');
  const runId = G.runId;
  backToTitle();
  ok(resumeRun() && G.runId === runId && syncStudyQuestions() === 1, '恢复补题前的存档会补同步同一局');
  backToTitle();
  ok(loadQuestionBank(bankA + oldA).ok && resumeRun() && G.runQuestions.some(q => q.qid === 'q_new_a') && syncStudyQuestions() === 0,
    '已入本局题池的新题随存档恢复，题库回退也不删除');
  for (const mode of ['review', 'test']) {
    loadQuestionBank(bankA + oldA);
    ok((mode === 'review' ? startReview([a]) : startEndlessTest([a]))
      && loadQuestionBank(bankA + oldA + newA).ok && syncStudyQuestions() === 0 && G.runQuestions.length === 1,
      `${mode} 的题池不随后台补题改变`);
  }
  backToTitle();
  clearRun();
}

// ── 无尽测试 ──
{
  resetStageMemory();
  const screen = () => G.screen;
  const chapter = (name: string, count: number) => `## ${name}\n\n` + Array.from({ length: count }, (_, i) =>
    `### ${name}的第${i + 1}题？\nA) 正解\nB) 误解\n= A\n+ 解析。\n`).join('\n');
  const topic = '测试章';
  loadQuestionBank(`# 无尽测试题库\n\n${chapter(topic, 23)}\n${chapter('其他章', 1)}`);
  const retired = sourceBank().byTopic[topic][0];
  for (let i = 0; i < BAL.retireAt; i++) {
    recordAnswer({ stageTopic: topic, qid: retired.qid, right: true, choice: retired.answer + 1 });
  }
  const firstXp = growthXp();
  const history = answerHistory().length;
  startReview([topic]);
  const save = runSaveInfo();
  const deck = basicDeck();
  deck[0] = testCardPool().find(card => card.id === 'c02')!.id;
  ok(validTestDeck(deck) && !validTestDeck(deck.slice(1)) && !validTestDeck(deck.map(() => 'c02'))
    && !validTestDeck(deck.map((id, i) => i === 0 ? 'c02+' : id)),
    '测试限固定张数与同名上限，只能用已解锁的未精炼卡');
  ok(!startEndlessTest(['不存在'], deck) && !startEndlessTest([topic], []) && runSaveInfo() === save,
    '无效选题或牌组不会开启新局或影响已有存档');
  ok(startEndlessTest([topic], deck) && G.endless?.kills === 0 && !!G.enemy && screen() === 'battle'
    && G.map.length === 0 && G.deck.join() === deck.join() && G.powers.length === 0,
    '自选牌组直接开始无尽战斗，不生成地图和宝物');
  ok(G.runQuestions.length === 23 && G.runQuestions.every(q => q.topic === topic)
    && G.runQuestions.some(q => q.qid === retired.qid), '测试题池包含该主题所有题（不限 20 题，含已掌握的题）');

  const firstEnemy = G.enemy;
  const gold = G.gold;
  loseHp(7);
  const hp = G.hp;
  grantBlock(9);
  G.enemy!.hp = 1;
  G.hand[0] = 'base:heavy';
  playCorrectAt(0);
  ok(G.enemy !== firstEnemy && G.enemy!.key !== firstEnemy?.key && G.hp === hp && G.block === BAL.startBlock
    && G.gold === gold && G.deck.join() === deck.join() && G.turn === 1 && G.panel.k === 'none'
    && G.endless?.kills === 1 && G.runCursor === 1 && G.hand.length === rulesOf().draw,
    '真实出牌击杀后自动换敌、清格挡、重抽手牌；不回血、不发金币、不跳题');

  // 高血量的测试桩让 23 道首答与一次回访都在同一场完成。
  G.enemy!.hp = G.enemy!.maxHp = 10000;
  let missed = '';
  for (let i = 1; i <= 24; i++) {
    G.hand[0] = 'base:heavy';
    askCard(0);
    const q = panelOf('question')!;
    if (i === 1) missed = q.qid;
    if (i === 23) ok(q.qid === G.runQuestions[0].qid, '覆盖完全部题后回到池首，战斗仍能出牌');
    if (i === 24) ok(q.qid === missed, '先前答错的题会再次进入战斗');
    answer(i === 1 ? (q.view.answer + 1) % q.view.options.length : q.view.answer);
  }
  const progress = runQuestionProgress();
  ok(progress.answered === 23 && progress.unanswered === 0 && G.endless?.firstCorrect === 22
    && G.qSolved[missed] && answerHistory().slice(history).filter(r => r.type === 'answer' && !r.historyOnly).length === 23,
    '错题重答可以生效，但不会抬高首答成绩或重复写入学习记忆');
  const saved = groupRunAnswers(answerHistory().slice(history));
  ok(saved.right.length === 23 && !saved.wrong.length && saved.right[0].attempts.length === 2
    && saved.right[0].attempts[0].qid === missed && saved.right[0].misses === 1,
    '无尽重答保留逐次历史，末次答对后移到答对列表并保留错次');
  const attempts = G.runAnswers.filter(row => row.qid === missed);
  ok(G.runAnswers.length === 25 && attempts.length === 2 && !attempts[0].right && attempts[1].right
    && attempts[1].choice === G.runQuestions.find(q => q.qid === missed)!.answer + 1,
    '本局详情保留无尽重答及洗牌前的选项，且跨场不丢明细');
  G.hand[0] = 'base:heavy';
  ok(askCard(0), '主动结束前可以有尚未提交的题');
  requestEndTest();
  ok(panelOf('test-end')?.from.k === 'question', '作答途中也可以请求主动结束');
  confirmEndTest();
  const result = panelOf('report')?.data;
  ok(result?.test?.reason === 'quit' && result.test.kills === 1 && result.test.answered === 23
    && result.test.firstCorrect === 22 && result.test.total === 23 && G.runAnswers.length === 25 && !G.pending && !G.combo && !G.enemy,
    '主动结束进入结算，未提交的题不计分，并清理战斗状态');
  ok(growthXp() - firstXp === Math.floor(23 / BAL.growthXp.attemptsPerXp) + Math.floor(22 / BAL.growthXp.correctPerXp)
    && result?.growth.exploration === 0, '无尽只发放首答经验，主动结束会结算最后一场');
  ok(runSaveInfo() === save && resumeRun() && !!G.practice && !G.endless, '测试不覆盖或清除已有复习断点');

  startEndlessTest([topic]);
  for (let i = 0; i < 41; i++) {
    G.enemy!.hp = 0;
    G.pending = G.enemy!.type === 'boss' ? 'win' : 'clear';
    requestSettle();
  }
  ok(screen() === 'battle' && G.endless?.kills === 41 && G.stage === 5 && G.enemy!.hp > 0
    && G.enemy!.baseDmg >= FOES.find(foe => foe.key === G.enemy!.key)!.dmg + BAL.foeDmgAdd + 2,
    '打完五套敌人仍能继续应战，新一轮提升敌人强度');
  G.enemy!.moves = [{ k: 'atk' }];
  G.turn = 2;
  loseHp(G.hp - 1);
  endTurn();
  ok(panelOf('report')?.data.test?.reason === 'dead' && panelOf('report')?.data.test?.kills === 41,
    '敌方真实攻击造成阵亡后自动结算，不误记击杀数');
  startEndlessTest([topic]);
  G.enemy!.hp = 0;
  loseHp(G.hp);
  checkPending();
  requestSettle();
  ok(panelOf('report')?.data.test?.reason === 'dead' && panelOf('report')?.data.test?.kills === 1,
    '双方同时归零也自动结算，仍计入这次击杀');
  backToTitle();
  clearRun();
}

console.log(fails ? `\n✗ ${fails} 项失败` : '\n✓ 结构检查通过');
process.exitCode = fails ? 1 : 0;
