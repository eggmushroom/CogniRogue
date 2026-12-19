import { BAL, FOES, STAGES, STAGE_ROWS } from '../../src/core/model';
import type { NodeType } from '../../src/core/model';
import {
  EVENTS, G, cancelPanel, ackCardGet, acknowledgeStageReward, chooseEventOption, defOf, requestSettle,
  skipReward, startBattle, startRun, ackPower, genStage, floorOf, makeFoe, restHeal, panelOf, drawEvent,
  MAP_COLS, cardPickSlots, copyPickedCard, eventOptionBlocker, restWanted, enterNode, FLOOR_MAX,
} from '../../src/core';
import { ok, panelKind, bossNode } from './fixture';

// 怪物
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

// 地图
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

// 过幕
startRun();
G.maxHp = 40;
G.hp = 9;

G.node = bossNode;
G.enemy = {
  ...makeFoe(FOES.find((f) => f.stage === 1 && f.type === 'boss')!, STAGE_ROWS),
  maxHp: 10, hp: 1, block: 0, mv: 0, stage: 1,
};
G.enemy.hp = 0;
G.pending = 'win';
requestSettle();

ok(G.stage === 1 && (!!panelOf('powerdrop') || !!panelOf('cardget')),
  '首领奖励先在战斗界面展示，确认后才过幕');
ok(G.gold === BAL.economy.start + BAL.economy.boss
  && (panelOf('powerdrop')?.gold === BAL.economy.boss || !!panelOf('cardget')),
  '击败过幕首领后金币与宝物奖励先展示');
// 首领奖励已发放但还未过幕。只计算立即生效的书脊；新掉落的茶也参与接下来的过幕。
const dropHp = panelOf('powerdrop')?.id === 'spine' ? BAL.spineHp : 0;
ok(G.maxHp === 40 + dropHp, `确认奖励前只结算即时上限增益（40 → ${G.maxHp}）`);
const bump = BAL.stageMaxHp + (G.powers.includes('tea') ? BAL.teaMaxHp : 0);
if (panelOf('powerdrop') || panelOf('cardget')) acknowledgeStageReward();
if (panelOf('cardget')) acknowledgeStageReward();

ok(G.stage === 2, `过幕后进入第 ${G.stage} 幕`);
ok(G.hp === G.maxHp, `过幕回满血（${G.hp}/${G.maxHp}）`);
ok(G.maxHp === 40 + bump + dropHp,
  `生命上限 +${bump}${dropHp ? ` +${dropHp}（当场掉落的书脊）` : ''}（40 → ${G.maxHp}）`);

ok(G.map.length === STAGE_ROWS && G.pos === null, '换了一张新图，位置在入口');
ok(G.screen === 'map', '过幕后回到地图而不是结算页');
ok(G.panel.k === 'none', '确认幕间奖励后关闭面板');
ok(G.seen && Object.keys(G.seen).length === 0, '走过标记按幕清空');
const gotPower = G.powers.length;
ok(G.gold === BAL.economy.start + BAL.economy.boss, '过幕后金币余额保留');
ok(gotPower === 1, `过幕真的拿到一个增益（${gotPower} 个）`);

// 终局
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
