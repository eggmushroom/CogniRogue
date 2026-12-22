/**
 * 无头模拟：用同一套 core 跑几千局。
 *   npm run tool -- sim --mode=study --accuracy=0.5 --runs=2000
 * 随机的是地图、奖励、抽牌和答题对错；出牌与走图使用固定启发式。
 */
import { readFileSync } from 'node:fs';
import { BAL, MODE_BY_ID, POWER_BY_ID, STAGES } from '../src/core/model';
import type { CardDef, ModeId, PowerId } from '../src/core/model';
import { EMPTY_LINK } from '../src/core/combat/link';
import { planCardStrike } from '../src/core/combat/strike';
import { creditRunXp, resetGrowthCache } from '../src/core/infra/progress';
import { acquireRelic } from '../src/core/journey/relics';
import {
  G, PACK, answer, ackCardGet, availableNodes, bankQuestionCount, canAsk, cardPickSlots, chooseEventOption, defOf,
  acknowledgeStageReward, copyPickedCard, eventOptionBlocker,
  endTurn, enterNode, forgetCard, initBank, openCardPick, restHeal,
  skipReward, startRun, startStudy, takeCard, ackPower, toggleCard, submitCombo, upgradeCard, cardKind,
  resetStageMemory,
  moveOf, rulesStatic, cancelPanel, isUpgraded, setScheduler,
  buyShopOffer, leaveShop, shopOfferBlocker,
} from '../src/core';

// 无头模拟用同步调度：core 的 200ms 输入锁在这里不需要真的等。
setScheduler((_, fn) => fn());
// 即使 Node 启用了 Web Storage，模拟中的作答和成长也不落盘。
Object.defineProperty(globalThis, 'localStorage', { value: undefined, configurable: true });

/**
 * 参数可覆盖，扫参不用改源码：
 *   npm run tool -- sim --hp=1.2 --dmg=1.3 --hand=6
 *   npm run tool -- sim --mode=study --boon=syllabus
 */

/**
 * `SIM_SEED=42` 固定随机序列。每局分开播种玩法与答题，避免游戏随机调用数
 * 变化时连正确/错误序列也跟着变；对照组使用同一组局种子。
 */
const SEED = process.env.SIM_SEED === undefined ? Math.floor(Math.random() * 4294967296) : Number(process.env.SIM_SEED);
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    let x = Math.imul(s ^ (s >>> 16), 0x21f0aaad);
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
    return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
  };
}

/**
 * 每档局数。800 局把单格标准误压到约 1.7 个点，够分辨四档水平；可用 SIM_SEED 固定复测。
 */
let RUNS = 800;
/** 不指定则跑四档；每一局的成长经验从同一数值出发，仍允许在本局解锁。 */
let ACCURACY: number | null = null;
let START_XP = 0;
/** 战后是否拿奖励卡。默认拿；`--take=0` 复现跳过奖励的旧基线。 */
let TAKE = true;
/**
 * 目标牌组上限（知识卡张数）。超过这个数就跳过战后奖励。
 * 增益搬出牌组后，20 会变成"20 张知识卡"，所以这里用 14 保持标尺不变。
 */
let DECK_MAX = 14;
/** 旧路径对照：绕开精英、事件一律离开、跳过战后奖励。 */
let OLD_PATH = false;
/** 复习点：血低于这个比例就休息，否则精炼。 */
let SMART = true;

/** 同种子、同地图 A/B 一次，看增益值多少胜率。 */
let NOPOW = false;

/** 开局模式（`--mode=study|review|test`）。默认不带，保持旧基线。 */
let MODE: ModeId | null = null;

/** 额外塞一张开局增益（`--boon=syllabus`），用于单张 A/B。 */
let BOON: PowerId | null = null;

/**
 * 参数表。**认不出的参数直接退出**，不静默跳过。
 *
 * 早先这里是一条宽松正则 + 一长串 `else if`：正则里列着 `md` / `ht` 两个
 * 没有任何分支处理的键，写上去既不报错也不生效；机制删掉之后 `--ht=1`
 * （那时候叫 `hpType`）照样能写，实验结论就建在一个空参数上。
 * 现在键必须在这里有一个分支，值必须能被那个分支理解。
 */
const ARG_KEYS = [
  'hp', 'dmg', 'hand', 'runs', 'ad', 'cap', 'start', 'calm', 'take',
  'deck', 'path', 'rest', 'sm', 'smart', 'nopow', 'mode', 'boon', 'accuracy', 'xp',
];

for (const arg of process.argv.slice(2)) {
  const m = /^--([a-z]+)=([\w.-]+)$/.exec(arg);
  if (!m) {
    console.error(`参数写法不对：${arg}（形如 --hp=6）`);
    process.exit(2);
  }
  const key = m[1];
  const raw = m[2];
  const v = Number(raw);
  if (!ARG_KEYS.includes(key)) {
    console.error(`不认识的参数：--${key}=（可用：${ARG_KEYS.map((k) => `--${k}=`).join(' ')}）`);
    process.exit(2);
  }
  if (key !== 'path' && key !== 'mode' && key !== 'boon' && !Number.isFinite(v)) {
    throw new Error(`--${key} 需要数值：${raw}`);
  }
  switch (key) {
    case 'mode': MODE = raw as ModeId; break;
    case 'boon': BOON = raw as PowerId; break;
    case 'runs': RUNS = v; break;
    case 'accuracy': ACCURACY = v; break;
    case 'xp': START_XP = v; break;
    case 'take': TAKE = v > 0; break;
    case 'deck': DECK_MAX = Math.max(10, Math.round(v)); break;
    case 'path': OLD_PATH = raw === 'old'; break;
    case 'hp': BAL.foeHpAdd = v; break;
    case 'dmg': BAL.foeDmgAdd = v; break;
    case 'hand': BAL.drawPerTurn = v; break;
    case 'ad': BAL.answerDraw = v; break;
    case 'cap': BAL.answerDrawCap = v; break;
    case 'start': BAL.startBlock = v; break;
    case 'calm': BAL.calmFirstTurn = v > 0; break;
    case 'smart': SMART = v > 0; break;
    case 'nopow': NOPOW = v > 0; break;
    case 'rest': BAL.restHp = v; break;
    case 'sm': BAL.stageMaxHp = v; break;
    default:
      console.error(`参数没有处理分支：--${key}= —— 加进 ARG_KEYS 就要加一个 case`);
      process.exit(2);
  }
}
if (OLD_PATH) TAKE = false;
if (!Number.isSafeInteger(RUNS) || RUNS < 1) throw new Error('--runs 必须为正整数');
if (ACCURACY !== null && (ACCURACY < 0 || ACCURACY > 1)) throw new Error('--accuracy 必须在 0 到 1 之间');
if (!Number.isSafeInteger(START_XP) || START_XP < 0) throw new Error('--xp 必须为非负整数');
if (!Number.isInteger(SEED) || SEED < 0 || SEED >= 4294967296) throw new Error('SIM_SEED 必须是无符号 32 位整数');
if (MODE && !Object.hasOwn(MODE_BY_ID, MODE)) throw new Error(`未知模式：${MODE}`);
if (BOON && !Object.hasOwn(POWER_BY_ID, BOON)) throw new Error(`未知增益：${BOON}`);

initBank('words', readFileSync('packs/words.md', 'utf8'));
const pickSeed = rng(SEED);
const runSeeds = Array.from({ length: RUNS }, () => Math.floor(pickSeed() * 4294967296));

function bestNode(): string | null {
  const opts = availableNodes();
  if (!opts.length) return null;
  // 真实玩家不会永远绕开精英：血线够时精英是增益的主要来源；
  // 血线低了才把复习点排到最前。旧路径对照保留原排序。
  const hp = G.hp / G.maxHp;
  const canShop = (!NOPOW && G.gold >= BAL.economy.relicPrice)
    || (TAKE && G.gold >= BAL.economy.cardPrice && G.deck.length < DECK_MAX);
  const rank: Record<string, number> = OLD_PATH
    ? { rest: 0, fight: 1, event: 2, elite: 8, boss: -1, shop: 9 }
    : {
      boss: -1,
      elite: hp > 0.7 ? 1 : 7,
      rest: hp < 0.55 ? 0 : 5,
      fight: 2,
      event: 3,
      shop: canShop ? 1.5 : 8,
    };
  let best: string | null = null;
  let bestScore = 99;
  for (const key of opts) {
    const [r, i] = key.split(':').map(Number);
    const nd = G.map[r][i];
    const score = rank[nd.type] ?? 5;
    if (score < bestScore) { bestScore = score; best = key; }
  }
  return best;
}

/**
 * 粗略的"这张牌值不值得占一个牌位"：攻/挡是主体，
 * 穿透 / 回血 / 抽牌加分。只用于模拟玩家的取卡选择，不是游戏规则。
 */
function cardScore(c: CardDef): number {
  const { out, grant, edge } = planCardStrike(c, {
    ...EMPTY_LINK, block: 8, drawnThisTurn: 5, drawnThisBattle: 15, selfPaidThisBattle: 4, strikesThisTurn: 3,
  }, rulesStatic());
  return out.hits.reduce((n, h) => n + h, 0) + out.blk * 0.8 + (out.pierce ? 2 : 0)
    + out.heal * 2 + Math.min(3, out.healPer) * out.hits.length + out.draw * 4
    - out.selfHp * 5 + edge * 6
    + (grant ? grant.add * 2 + grant.hits * 5 + (grant.mul - 1) * 8 + ((grant.guardMul ?? 1) - 1) * 5 : 0);
}

function planCombo() {
  if (G.stamina <= 0) return [];
  const move = G.enemy ? moveOf(G.enemy) : null;
  const incoming = move?.k === 'atk' ? Math.max(0, G.enemy!.dmg + (move.add ?? 0)) * (move.times ?? 1) : 0;
  const defend = incoming > G.block;
  const rules = rulesStatic();
  return G.hand.flatMap((id, idx) => {
    if (!canAsk(id)) return [];
    const { out, grant, edge } = planCardStrike(defOf(id), G, rules);
    const damage = out.hits.reduce((total, hit) => total + hit, 0);
    if (out.selfHp >= G.hp && damage < (G.enemy?.hp ?? 0)) return [];
    const setup = Boolean(grant || edge);
    // 铺垫在终结前；有进攻意图时先保证格挡。纯攻击同档时把高伤牌放前面吃蓄势。
    const priority = out.draw && !damage ? 0
      : setup && !damage ? 1
        : out.blk && !damage && defend ? 2
          : damage ? 3 : 4;
    return [{ idx, priority, damage }];
  }).sort((a, b) => a.priority - b.priority || b.damage - a.damage);
}

interface Stat {
  wins: number; floors: number; answers: number; right: number; runs: number;
  reached: number[];
  /** 靠"答对"额外抽到的张数。它和 answers 一起说明"知识有没有真的变成选择" */
  draws: number;
  /** 结束时的牌组张数，看"构筑"到底有没有发生 */
  deck: number;
  /** 一局里见过的不同卡种数 */
  kinds: number;
  /** 战斗场数与总回合数 —— 一场打几个回合，决定"解锁节奏"有没有地方展开 */
  battles: number;
  turns: number;
  /** 一局结束时的增益个数（掉落即生效，不进牌组） */
  powers: number;
  /** 答错了几次。价码固定，所有模式共用 */
  misses: number;
  /** 一局里打出几张基础牌。它衡量"地板"被用得多不多 */
  basics: number;
  shops: number;
  cardPurchases: number;
  relicPurchases: number;
  won: { battles: number; fights: number; answers: number; knowledge: number; refined: number; powers: number };
}

function runOne(p: number, st: Stat, seed: number) {
  Math.random = rng(seed);
  const answerRandom = rng(seed ^ 0x9e3779b9);
  // 固定局与局之间的起跑线，不让前几局解锁卡牌、退役题目影响后续样本。
  resetStageMemory();
  resetGrowthCache();
  if (START_XP) creditRunXp('simulation:start', { attempts: 0, accuracy: 0, exploration: START_XP, victory: 0 });
  if (MODE === 'study') {
    if (!startStudy('words')) throw new Error('无法启动学习模式');
    if (BOON) acquireRelic(BOON);
  } else startRun(MODE, BOON ? [BOON] : []);
  let guard = 0;
  let answers = 0;
  let right = 0;
  let wasBattle = false;
  let battles = 0;
  let fights = 0;
  let turns = 0;
  let basics = 0;

  while (guard++ < 30000) {
    const panel = G.panel;

    if (panel.k === 'question') {
      // 模拟「这个水平的玩家」也必须按本次打乱后的视图作答，
      // 否则读题库里的原始答案会全部判错，技巧曲线就塌了。
      const view = panel.view;
      const ok = answerRandom() < p;
      answers += 1;
      if (ok) {
        right += 1;
        if (cardKind(defOf(G.hand[panel.idx])) === 'basic') basics += 1;
      }
      const wrong = (view.answer + 1) % view.options.length;
      const turn = G.turn;
      const answered = G.runOk + G.runBad;
      answer(ok ? view.answer : wrong);
      if (G.runOk + G.runBad !== answered + 1) throw new Error(`模拟作答未生效（局种子 ${seed}）`);
      if (G.turn > turn) turns += 1;
      continue;
    }
    if (panel.k === 'reward') {
      // 真实玩家会拿牌，但不会每场都拿：拿的时候也不瞎点第一张，
      // 挑一张对当前牌组最划算的。增益不进牌组，所以整副牌都拿来答题用。
      if (TAKE && G.deck.length < DECK_MAX && panel.cards.length) {
        const best = panel.cards.reduce((a, b) => (cardScore(b) > cardScore(a) ? b : a));
        takeCard(panel.cards.indexOf(best));
      } else skipReward();
      continue;
    }
    // 过幕宝物及其附赠卡牌确认后才会切换到下一幕地图。
    if ((panel.k === 'powerdrop' || panel.k === 'cardget') && panel.nextStageGold !== undefined) {
      acknowledgeStageReward();
      continue;
    }
    if (panel.k === 'powerdrop') { ackPower(); continue; }
    if (panel.k === 'shop') {
      const relic = !NOPOW && !OLD_PATH
        ? panel.offers.findIndex(o => o.k === 'relic' && !shopOfferBlocker(o))
        : -1;
      if (relic >= 0) {
        if (!buyShopOffer(relic)) throw new Error(`模拟购买宝物失败（局种子 ${seed}）`);
        st.relicPurchases += 1;
        continue;
      }
      if (TAKE && G.deck.length < DECK_MAX) {
        let best = -1;
        let score = -Infinity;
        panel.offers.forEach((offer, i) => {
          if (offer.k !== 'card' || shopOfferBlocker(offer)) return;
          const value = cardScore(defOf(offer.id));
          if (value > score) { best = i; score = value; }
        });
        if (best >= 0) {
          if (!buyShopOffer(best)) throw new Error(`模拟购买知识卡失败（局种子 ${seed}）`);
          st.cardPurchases += 1;
          continue;
        }
      }
      leaveShop();
      continue;
    }
    // 事件白送的卡：卡已经进牌组了，这一屏只是让玩家看清牌面。
    if (panel.k === 'cardget') { ackCardGet(); continue; }
    if (panel.k === 'rest') {
      // 复习点：血线够且有合适的牌就精炼，不够就休息。
      const upg = G.deck.findIndex((id) => {
        const k = cardKind(defOf(id));
        return k !== 'basic' && !isUpgraded(id);
      });
      if (SMART && G.hp > G.maxHp * 0.55 && upg >= 0) { openCardPick('up'); continue; }
      restHeal();
      continue;
    }
    if (panel.k === 'cardpick') {
      if (panel.mode === 'copy') {
        const best = cardPickSlots('copy').sort((a, b) => cardScore(defOf(G.deck[b])) - cardScore(defOf(G.deck[a])))[0];
        if (!copyPickedCard(best)) throw new Error(`模拟无法复制选中的牌（局种子 ${seed}）`);
        continue;
      }
      // 事件也会把面板交给 cardpick，不能一律当复习点的精炼处理。
      if (panel.mode === 'rm') {
        // 移除时挑当前牌组里评分最低的一张，而不是随便删第一张。
        let rm = -1;
        let worst = Infinity;
        G.deck.forEach((id, i) => {
          const k = cardKind(defOf(id));
          if (k === 'basic') return;
          const s = cardScore(defOf(id));
          if (s < worst) { worst = s; rm = i; }
        });
        if (rm >= 0) { forgetCard(rm); continue; }
        // 没有可删的知识卡（牌组只有基础牌）时取消：取消会把事件挂着的
        // 待付款项一起丢掉，不白扣血（见 combat/play.ts 的 cancelPanel）。
        // 取消后事件面板会恢复；机器人不能立刻再选同一项，否则会在
        // “打开选牌 → 取消 → 再打开”之间空转到 guard 上限，直接走“离开”收尾。
        cancelPanel();
        if (G.panel.k === 'event') chooseEventOption(G.panel.ev.opts.length - 1);
        continue;
      }
      let upg = -1;
      let best = -Infinity;
      G.deck.forEach((id, i) => {
        const k = cardKind(defOf(id));
        if (k === 'basic' || isUpgraded(id)) return;
        const s = cardScore(defOf(id));
        if (s > best) { best = s; upg = i; }
      });
      if (upg >= 0) upgradeCard(upg);
      else {
        cancelPanel();
        // 同 rm：取消恢复事件面板时，机器人直接选“离开”，不空转。
        if (G.panel.k === 'event') chooseEventOption(G.panel.ev.opts.length - 1);
      }
      continue;
    }
    if (panel.k === 'event') {
      if (OLD_PATH) { chooseEventOption(panel.ev.opts.length - 1); continue; }
      // 真实玩家不会永远点"离开"：按血线、牌组厚度和事件 id 选一个收益项。
      // 选项没被消费（返回 null）时，退到最后一个"离开"选项，避免原地死循环。
      const ev = panel.ev;
      const low = G.hp < G.maxHp * 0.6;
      let idx = low ? ev.opts.length - 1 : 0;
      if (ev.id === 'index-cards') idx = low || G.deck.length >= DECK_MAX ? 1 : 0;
      else if (ev.id === 'notebook') idx = low ? 1 : 0;
      else if (ev.id === 'keeper') idx = 0;
      else if (ev.id === 'lamp-hall') idx = G.hp < G.maxHp * 0.8 ? 0 : 1;
      else if (ev.id === 'section-index' && G.deck.length >= DECK_MAX) idx = ev.opts.length - 1;
      else if (ev.id === 'tracing-table' && !low) idx = G.deck.length < DECK_MAX && !eventOptionBlocker(ev.opts[0]) ? 0 : 1;
      else if (ev.id === 'proof-sheets' && !low) idx = eventOptionBlocker(ev.opts[0]) ? 1 : 0;
      else if (ev.id === 'margin-scale') idx = low ? 0 : ev.opts.length - 1;
      chooseEventOption(idx);
      if (G.panel.k === 'event') chooseEventOption(G.panel.ev.opts.length - 1);
      continue;
    }
    if (panel.k === 'report') break;

    // 进入战斗的那一帧记一场（必须放在 map 分支之前：那个分支会 continue）
    if (!wasBattle && G.screen === 'battle') {
      battles += 1;
      if (G.node?.type === 'fight') fights += 1;
    }
    wasBattle = G.screen === 'battle';

    if (G.screen === 'map') {
      const key = bestNode();
      if (!key) break;
      // 平衡 A/B：进节点前抹掉增益，等同于"这一局从没掉过东西"
      if (NOPOW) G.powers = [];
      enterNode(key);
      if (G.node?.type === 'shop') st.shops += 1;
      continue;
    }

    if (G.screen === 'battle') {
      const combo = planCombo();
      if (combo.length) {
        for (const { idx } of combo) {
          if (!toggleCard(idx)) throw new Error(`模拟无法选牌（局种子 ${seed}，牌位 ${idx}）`);
        }
        if (!submitCombo()) throw new Error(`模拟无法提交连招（局种子 ${seed}）`);
        continue;
      }
      endTurn();
      turns += 1;
      continue;
    }
    break;
  }

  const rep = G.panel.k === 'report' ? G.panel.data : null;
  if (!rep) throw new Error(`模拟未结算（局种子 ${seed}，第 ${G.stage} 幕，${G.screen}/${G.panel.k}，${answers} 答，${guard} 步；${G.enemy?.name ?? '无敌人'}，第 ${G.turn} 回合）`);
  st.runs += 1;
  if (rep.win) {
    st.wins += 1;
    st.won.battles += battles;
    st.won.fights += fights;
    st.won.answers += answers;
    st.won.knowledge += G.deck.filter(id => cardKind(defOf(id)) === 'knowledge').length;
    st.won.refined += G.deck.filter(isUpgraded).length;
    st.won.powers += G.powers.length;
  }
  st.floors += rep.floor;
  for (let i = 0; i < rep.stage; i++) st.reached[i] += 1;
  st.answers += answers;
  st.right += right;
  st.draws += G.answerDraws;
  st.deck += G.deck.length;
  st.kinds += new Set(G.deck).size;
  st.battles += battles;
  st.turns += turns;
  st.powers += G.powers.length;
  st.basics += basics;
  st.misses += G.runBad;
}

const LEVELS = ACCURACY !== null ? [{ name: '指定', p: ACCURACY }] : [
  { name: '新手', p: 0.35 },
  { name: '入门', p: 0.50 },
  { name: '熟练', p: 0.72 },
  { name: '精通', p: 0.88 },
];

console.log(`\nCogniRogue 五幕塔模拟 · 每组 ${RUNS} 局 · 随机种子 ${SEED} · 初始经验 ${START_XP} · 内置 ${PACK.cards.length} 张卡 / 题库 ${bankQuestionCount()} 道题`
  + `${MODE ? ` · ${MODE_BY_ID[MODE].name}模式` : ''}`
  + `${BOON ? ` · 额外「${POWER_BY_ID[BOON]?.name ?? BOON}」` : ''}\n`);

const header = ['水平', '基础正确率', '通关率', '平均到层', '答题/局', '实际正确率', '答对抽牌/局', '答错/局'];
const widths = [8, 12, 9, 11, 10, 12, 14, 13];
const fmt = (row: string[]) => row.map((c, i) => pad(c, widths[i])).join(' ');

function pad(s: string, w: number) {
  // 中文字符占两格，终端里才对得齐
  let n = 0;
  for (const ch of s) n += /[\u4e00-\u9fa5]/.test(ch) ? 2 : 1;
  return s + ' '.repeat(Math.max(0, w - n));
}

console.log(fmt(header));
console.log(widths.map((w) => '─'.repeat(w)).join(' '));

const summary: Array<{
  level: string; p: number; win: number; deck: number; kinds: number;
  turns: number; battles: number; powers: number;
  misses: number; basics: number;
}> = [];

for (const lv of LEVELS) {
  const st: Stat = {
    wins: 0, floors: 0, answers: 0, right: 0, runs: 0, draws: 0, reached: STAGES.map(() => 0),
    deck: 0, kinds: 0, battles: 0, turns: 0, powers: 0,
    misses: 0, basics: 0, shops: 0, cardPurchases: 0, relicPurchases: 0,
    won: { battles: 0, fights: 0, answers: 0, knowledge: 0, refined: 0, powers: 0 },
  };
  for (const seed of runSeeds) runOne(lv.p, st, seed);
  const win = (st.wins / st.runs) * 100;
  const acc = st.answers ? (st.right / st.answers) * 100 : 0;
  summary.push({
    level: lv.name, p: lv.p, win,
    deck: st.deck / st.runs, kinds: st.kinds / st.runs,
    turns: st.turns / Math.max(1, st.battles), battles: st.battles / st.runs,
    powers: st.powers / st.runs,
    misses: st.misses / st.runs, basics: st.basics / st.runs,
  });
  console.log(fmt([
    lv.name,
    `${(lv.p * 100).toFixed(1)}%`,
    `${win.toFixed(2)}%`,
    (st.floors / st.runs).toFixed(2),
    (st.answers / st.runs).toFixed(1),
    `${acc.toFixed(2)}%`,
    (st.draws / st.runs).toFixed(1),
    (st.misses / st.runs).toFixed(1),
  ]));
  if (lv.p === 0.5 || ACCURACY !== null) {
    console.log(`  各幕到达（含第一幕）：${st.reached.map(n => `${(100 * n / st.runs).toFixed(1)}%`).join(' → ')}`);
    console.log(`  商店：进入 ${st.shops} 次，购买知识卡 ${st.cardPurchases} 张、宝物 ${st.relicPurchases} 件`);
    if (st.wins) {
      const mean = (total: number) => (total / st.wins).toFixed(1);
      const { battles, fights, answers, knowledge, refined, powers } = st.won;
      console.log(`  通关局均值：${mean(battles)} 场（普通 ${mean(fights)}）、${mean(answers)} 题；结束时 ${mean(knowledge)} 张知识卡、${mean(refined)} 张精炼卡、${mean(powers)} 件宝物`);
    }
    if (lv.p === 0.5) {
      // 单侧 95% Wilson 上界：实测不到 10% 但上界仍超线时，不能算已验证。
      const z = 1.6448536269514722;
      const p = st.wins / st.runs;
      const adj = z ** 2 / st.runs;
      const upper = (p + adj / 2 + z * Math.sqrt((p * (1 - p) + adj / 4) / st.runs)) / (1 + adj);
      const maxWin = 0.10;
      const passes = upper <= maxWin;
      console.log(`  ${passes ? '✓ 达标' : p > maxWin ? '✗ 实测超标' : '△ 未能确认达标'}：`
        + `完整五幕通关 ${st.wins}/${st.runs}，单侧 95% 上界 ${(upper * 100).toFixed(2)}%（目标 ≤10%）`);
      if (!passes) process.exitCode = 1;
    }
  }
}

const mid = summary.find((r) => r.level === '熟练');
if (mid) {
  console.log('');
  console.log(`构筑：熟练结局 ${mid.deck.toFixed(1)} 张 / ${mid.kinds.toFixed(1)} 种`);
  console.log(`节奏：${mid.battles.toFixed(1)} 场 × ${mid.turns.toFixed(1)} 回合`);
  console.log(`初始牌组：一局打出 ${mid.basics.toFixed(1)} 张基础牌`
    + `　·　一局拿到 ${mid.powers.toFixed(1)} 件宝物`);
  console.log(`答错：${mid.misses.toFixed(1)} 次/局（扣 1 体力，对应卡牌不生效）`);
  console.log(`路径：${OLD_PATH ? '旧基线' : '真实'} · 取卡：${TAKE ? `战后拿卡（目标 ≤${DECK_MAX} 张）` : '战后跳过'}`);
}

if (summary.length < 2) process.exit(process.exitCode ?? 0);

// 多档对照：允许采样波动，但水平越高，通关率不应反向下降。
const sePct = 48 / Math.sqrt(RUNS);
const TOL = sePct * 2;
let violated = false;
for (let i = 1; i < summary.length; i++) {
  if (summary[i].win < summary[i - 1].win - TOL) {
    violated = true;
    console.log(`✗ ${summary[i - 1].level} 胜率反而高于 ${summary[i].level}`
      + `（${summary[i - 1].win.toFixed(1)}% → ${summary[i].win.toFixed(1)}%，容差 ${TOL.toFixed(1)}）`);
  }
}
// 相邻档可以相近，但上半组必须整体高于下半组。
const nTop = Math.max(1, Math.floor(summary.length / 2));
const lo = summary.slice(0, nTop);
const hi = summary.slice(summary.length - nTop);
const avg = (xs: typeof summary) => xs.reduce((s, r) => s + r.win, 0) / xs.length;
const gap = avg(hi) - avg(lo);
const gapSe = (48 / Math.sqrt(RUNS * nTop)) * Math.SQRT2;
const gapNeed = gapSe * 1.5;
if (gap < gapNeed) {
  violated = true;
  console.log(`✗ 上两档（${avg(hi).toFixed(1)}%）相对下两档（${avg(lo).toFixed(1)}%）`
    + `只高 ${gap.toFixed(1)} 个点（要求 ≥${gapNeed.toFixed(1)} = ${RUNS}×2 局下的 1.5 倍噪声）`
    + ' —— 先用 --runs=2000 复跑再判断是不是真的塌了');
}
if (RUNS < 800) {
  console.log(`· ${RUNS} 局只够分辨"有没有变好"，不足以分辨具体差几个点；`
    + '验收断言是按默认 800 局标定的');
}
console.log(violated
  ? '✗ 验收失败：水平更高没有赢更多'
  : '✓ 验收通过：水平更高，胜率更高');
if (violated) process.exitCode = 1;
