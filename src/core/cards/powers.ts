import { BAL, LINK_POWER } from '../model/data';
import type { EffOut } from '../model/effects';
import type { CardId, PowerId } from '../model/types';
import { G, setDeathGuard } from '../infra/state';
import { healHp, raiseMaxHp, reviveHp } from '../infra/write';
import { shuffle } from '../infra/util';
import { availableRewardCards } from './pack';
import { baseIdOf, deckCopies, defOf, hasPower, isUpgraded, upgradedId } from './registry';

/**
 * 宝物规则的读取入口：always 由 `rulesOf()` 折成数字，fight / stage / run
 * 由 `onceThisFight` / `onceThisStage` / `onceThisRun` 兑现，instant 由 `applyInstant` 兑现。
 */

/** 结算层只读数字，不读牌名；字段名都是结算层要问的问题。 */
export interface Rules {
  draw: number;
  turnBlock: number;
  startBlock: number;
  answerDraw: number;
  rewardPicks: number;
  /** 复习点的起始回复量，已计修书胶，未计楼层与地图册。 */
  restHp: number;
  atkBonus: number;
  blkBonus: number;
  dmgCut: number;
  carryBlock: number;
  endBlock: number;
  drawBlock: number;
  selfHpCut: number;
  guardAdd: number;
  extraHits: number;
  reshuffleBlock: number;
  healOnKill: number;
  stageMaxHp: number;
  maxCopies: number;
}

/** 回合开始时的上一手牌数；默认读当前手牌，那个时机不准。 */
interface RulesCtx {
  handLeft?: number;
  hard?: boolean;
}

/**
 * **常驻规则**：只按持有的宝物算，不看回合数、手牌数、敌人类型。
 *
 * 为什么单独一层：`rulesOf()` 会读 `G.turn` / `G.hand` / `G.enemy`，在战斗之外
 * 调用（帮助页、结算报告、战后统计）会带出那里没有的瞬时修正 —— 于是这些界面
 * 只好改成直读 `BAL` 声明值，界面上的数字和实际生效的数字就成了两套。
 * 静态层任何时刻调用都是同一个值，界面文案从这里派生，不会再出现第二份真值。
 *
 * 静态层回答的是「这条规则是什么」，不是「此刻生不生效」——例如 `startBlock`
 * 在非首回合也是满值，要不要清零由 `rulesOf()` 决定。
 */
export function rulesStatic(powers: readonly PowerId[] = G.powers): Rules {
  const hasPower = (id: PowerId) => powers.includes(id);
  return {
    draw: BAL.drawPerTurn + (hasPower('board') ? BAL.boardDraw : 0),
    turnBlock: hasPower('lamp') ? BAL.lampBlock : 0,
    startBlock: BAL.startBlock + (hasPower('paperweight') ? BAL.paperweightBlock : 0),
    answerDraw: hasPower('mirrorcard') ? BAL.answerDrawCap : 0,
    rewardPicks: BAL.rewardPicks + (hasPower('sticky') ? BAL.stickyChoice : 0),
    restHp: BAL.restHp + (hasPower('mend') ? BAL.mendRest : 0),
    atkBonus: hasPower('press') ? BAL.pressAtk : 0,
    blkBonus: hasPower('code') ? BAL.codeBlk : 0,
    dmgCut: hasPower('nightlight') ? BAL.nightCut : 0,
    carryBlock: hasPower('tab') ? BAL.tabCarry : 0,
    endBlock: hasPower('feather') ? BAL.featherBlock : 0,
    drawBlock: hasPower('syllabus') ? LINK_POWER.drawBlock : 0,
    selfHpCut: hasPower('ink') ? LINK_POWER.selfHpCut : 0,
    guardAdd: hasPower('seed') ? LINK_POWER.guardAdd : 0,
    extraHits: hasPower('ribbon') ? LINK_POWER.extraHits : 0,
    reshuffleBlock: hasPower('archive') ? BAL.archiveBlock : 0,
    healOnKill: hasPower('stamp') ? BAL.stampHeal : 0,
    stageMaxHp: BAL.stageMaxHp + (hasPower('tea') ? BAL.teaMaxHp : 0),
    maxCopies: BAL.maxCopies + (hasPower('shelf') ? BAL.shelfCopies : 0),
  };
}

/** 把 `G.powers` 折成一组数字。纯读，不写 G。 */
export function rulesOf(ctx: RulesCtx = {}): Rules {
  const base = rulesStatic();
  const first = G.turn === 1;
  const handLeft = ctx.handLeft ?? G.hand.length;
  const hard = ctx.hard ?? (!!G.enemy && G.enemy.type !== 'fight');

  // 只在静态层上叠加「此刻」才成立的三项；其余字段原样透传。
  return {
    ...base,
    draw: base.draw
      + (hasPower('index') && handLeft <= BAL.indexHand ? BAL.indexDraw : 0)
      + (first && hasPower('dogear') ? BAL.dogearDraw : 0),
    startBlock: first ? base.startBlock + (hard && hasPower('corner') ? BAL.cornerBlock : 0) : 0,
  };
}

/** 卡面与结算共用；加在结算结果上，避免倍率把 +1 缩放成 0 或 1。 */
export function applyCardBonus(out: EffOut, R: Rules = rulesOf()): EffOut {
  if (!R.atkBonus && !R.blkBonus && !R.selfHpCut) return out;
  return {
    ...out,
    hits: R.atkBonus ? out.hits.map((h) => (h > 0 ? h + R.atkBonus : h)) : out.hits,
    blk: R.blkBonus && out.blk > 0 ? out.blk + R.blkBonus : out.blk,
    selfHp: Math.max(0, out.selfHp - R.selfHpCut),
  };
}

/** 答对时附带的宝物效果。这里只读，不花名额。 */
export function correctExtras(used: Readonly<Partial<Record<PowerId, boolean>>>, drawn: number) {
  const fresh = (id: PowerId) => hasPower(id) && !used[id];
  return {
    brush: fresh('brush') ? BAL.brushRepeat : 0,
    bookmark: fresh('bookmark') ? BAL.bookmarkBlock : 0,
    margin: fresh('margin') ? BAL.marginDraw : 0,
    mirror: hasPower('mirrorcard') && drawn < BAL.answerDrawCap ? BAL.answerDraw : 0,
  };
}

/** fight / stage / run 共用的记账。`table` 是 G 上那三张表里的一张。 */
function spend(
  table: Partial<Record<PowerId, boolean>>, id: PowerId,
): boolean {
  if (!hasPower(id)) return false;
  if (table[id]) return false;
  table[id] = true;
  return true;
}

/** 调用即消耗，不是查询；由 `startBattle` 清账。 */
export function onceThisFight(id: PowerId): boolean {
  return spend(G.onceUsed, id);
}

/** 每幕一次（账本 / 地图册）。由 `nextStage` 清账。 */
export function onceThisStage(id: PowerId): boolean {
  return spend(G.onceStage, id);
}

/**
 * 只问「这次还用不用得上」，**不消费账**。界面预估专用：
 * 面板要显示「这一下真能回多少」，就不能调 `onceThisStage()` —— 渲染一帧
 * 就把名额花掉了。查询和消费是两个动作，别合成一个。
 *
 * 判断条件和 `onceThisStage()` 必须一致：`spend()` 会先看 `hasPower`，这里漏掉
 * 就是「没拿地图册也白给 15 点」—— 探针一跑就会发现。
 */
export function canOnceStage(id: PowerId): boolean {
  return hasPower(id) && !G.onceStage[id];
}

/** 整局一次（许愿条）。由 `startRun` 清账。 */
export function onceThisRun(id: PowerId): boolean {
  return spend(G.onceRun, id);
}

/** 清空本场的"一次"账。由 `startBattle` 调，别处不要碰。 */
export function clearOnceUsed() {
  G.onceUsed = {};
}

/** 清空本幕的"一次"账。由 `nextStage` 调。 */
export function clearStageOnce() {
  G.onceStage = {};
}

/** 清空整局的"一次"账。由 `startRun` 调。 */
export function clearRunOnce() {
  G.onceRun = {};
}

/**
 * 拾取即结算的结果。
 *
 * `cards` 是「这一下往牌组里塞了哪些牌」—— 表现层要把它们的牌面摆出来，
 * 只报一句名字玩家仍然不知道那张牌打出来是几点。`note` 是给人看的一句话。
 */
interface InstantOut {
  note: string;
  cards?: CardId[];
}

/** 拾取即结算：拿到时把效果落到这一局，之后不挂时机。 */
export function applyInstant(id: PowerId): InstantOut {
  if (!hasPower(id)) return { note: '' };
  switch (id) {
    case 'spine': {
      // 上限和当前值一起抬，只加上限要等回血才看得见。
      raiseMaxHp(BAL.spineHp);
      const got = healHp(BAL.spineHp);
      return { note: `最大生命 +${BAL.spineHp}，回复 ${got} 点（现在 ${G.hp}/${G.maxHp}）` };
    }
    case 'exlibris': {
      const got = grantKnowledge(BAL.exlibrisCards);
      return got.length
        ? { note: `「${got.map((c) => defOf(c).name).join('、')}」进了牌组`, cards: got }
        : { note: '牌组里每种卡都到上限了，没有新的可加' };
    }
    case 'slim': {
      const removed = removeDuplicates(BAL.slimRemove);
      return { note: removed.length
        ? `移除 ${removed.length} 张：${removed.map((card) => defOf(card).name).join('、')}`
        : G.deck.length <= 5 ? '牌组已只剩 5 张或更少' : '牌组没有重复卡牌' };
    }
    case 'resin': {
      let refined = 0;
      G.deck = G.deck.map((id) => {
        if (isUpgraded(id)) return id;
        refined += 1;
        return upgradedId(id);
      });
      return { note: refined ? `已精炼 ${refined} 张牌` : '牌组里的牌已全部精炼' };
    }
    case 'polish': {
      // 抛光布抬的是「每张牌已经声明要加的那几格」：声明了 atk 就 atk 多给，
      // 声明了 blk 就 blk 多给。`applyUp()` 读 `G.upGrade` 折进去。
      G.upGrade = BAL.polishUp;
      return { note: `已精炼和后来精炼的牌，精炼提高的伤害和格挡各再 +${BAL.polishUp}` };
    }
    default:
      return { note: '' };
  }
}

/** 塞 n 张不重复的随机知识卡，每种受 `rulesOf().maxCopies` 限制。 */
function grantKnowledge(n: number): CardId[] {
  const cap = rulesOf().maxCopies;
  const copies = deckCopies();
  const pool = shuffle(availableRewardCards().filter((c) => (copies[c.id] || 0) < cap));
  const got: CardId[] = [];
  for (const c of pool) {
    if (got.length >= n) break;
    G.deck.push(c.id);
    got.push(c.id);
  }
  return got;
}

/** 同名牌至少保留一张，牌组至少保留五张。 */
function removeDuplicates(n: number): CardId[] {
  const copies = deckCopies();
  const removed: CardId[] = [];
  while (removed.length < n && G.deck.length > 5) {
    const repeated = (id: CardId) => copies[baseIdOf(id)] > 1;
    const unrefined = G.deck.findIndex((id) => repeated(id) && !isUpgraded(id));
    const index = unrefined >= 0 ? unrefined : G.deck.findIndex(repeated);
    if (index < 0) break;
    const [id] = G.deck.splice(index, 1);
    copies[baseIdOf(id)]--;
    removed.push(id);
  }
  return removed;
}

/** 致死的那一下把它接住，返回 true 表示这一下没死。
 * 由 `checkPending` 通过 `setDeathGuard` 调用；判定点只有一个。 */
function wishGuard(): boolean {
  if (!onceThisRun('wish')) return false;
  G.pending = null;
  // 是固定点数而不是比例：一个"以 30 点活下来"的承诺，玩家一眼能算清够挨几下。
  reviveHp(BAL.wishHp);
  return true;
}

// 注册免死钩子：这张牌的规则属于这个文件，注册即生效。
setDeathGuard(wishGuard);
