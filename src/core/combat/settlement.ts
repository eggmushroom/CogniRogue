import { mechAmt } from '../model/data';
import type { EffOut } from '../model/effects';
import type { CardId, Eff, Foe } from '../model/types';
import { G, checkPending } from '../infra/state';
import { after } from '../infra/schedule';
import { emit } from '../infra/events';
import type { CardCommit, GameEvent } from '../infra/events';
import { grantBlock, healHp, loseHp, setBlock } from '../infra/write';
import { defOf } from '../cards/registry';
import { rulesOf } from '../cards/powers';
import { commitLink } from './link';
import { cardDrawBlock, planCardStrike } from './strike';
import type { StrikeOpts } from './strike';
import { drawCards } from './deck';
import { FOE_IMPACT_MS, FOE_RECOVERY_MS, FOE_STRIKE_GAP_MS } from './foe-timing';
import { heroStrikeTiming } from './hero-timing';
import { attackForCard } from './hero-moves';

/**
 * 一次出手 = 一份 Settlement（计划）+ 一个执行器（settle）。
 *
 * 以前「一手牌」有三种写法：strikeWith 同步把状态写进 G，publishStrike 再把
 * 飘字错开补播，answer.ts 又手工把结果逐字段拷进 AnswerCtx。状态有两套时相、
 * 结果有两份读数，漏拷 selfHp 这种 bug 就不可避免。
 *
 * 现在业务函数只**构造**计划：hits 是逐段的伤害，budget 是这一手要写的资源，
 * instant 是必须在本帧跑完的账本与答题流水。所有可见写入（敌人 hp/block、
 * 玩家 hp/block、抽牌、事件）只在 settle 里发生，段与它的 dmg 事件落在
 * 同一个调度点 —— 血条因此跟着飘字逐段掉，而反馈面板读的
 * 都是同一份计划派生出来的 view。
 *
 * 账本类写入（cardsThisTurn / cardPlays / nextBoost / 记忆 / 统计）在构造期
 * 同步完成：它们只影响**下一手**，不产生可见时序，也不需要第二份读数。
 * 分界线是「玩家能不能在画面上看到它变化」，不是「是不是写了 G」。
 *
 * 执行器走 infra/schedule.ts：浏览器按毫秒排队，无头模拟换同步调度器，
 * 所以「core 同步可跑」和「逐段可见」不冲突，不需要为测试留后门。
 */

/** 一段伤害的预演结果：raw 是卡面段值，dealt 是真正打进去的血。 */
export interface Hit {
  raw: number;
  dealt: number;
  absorbed: number;
}

/** 这一手要写入的资源总量。`draw` 先记请求数，执行器抽完写回实际数。 */
export interface Budget {
  blk: number;
  /** 必须在**第一段之前**就生效的格挡（羽毛在敌人出招前补甲）；其余格挡跟飘字一起落地。 */
  blkEarly: number;
  heal: number;
  /** 玩家实际要掉的血：卡面自伤 + 反伤。 */
  hurt: number;
  draw: number;
  /** 卡牌自己的抽牌请求。课表只计这部分的实际抽牌，不计答题增益。 */
  cardDraw: number;
  /** 卡面自伤，只用于反馈文案；实际扣血走 hurt。 */
  selfHp: number;
}

export interface Settlement {
  gain?: CardCommit['gain'];
  /** 敌人回合没有出牌者，用 null 表示；计划的身份由 target 决定。 */
  id: CardId | null;
  eff: Eff;
  /** 段打在谁身上：玩家出牌打敌人，敌人回合打玩家。两者走同一个执行器。 */
  target: 'enemy' | 'hero';
  hits: Hit[];
  pierce: boolean;
  /** hero 段整手最多能吸收多少格挡；敌人「穿透」机制在构造时把它减去一个固定点数。 */
  guardCap?: number;
  budget: Budget;
  /** 本帧必须完成的写入，按加入顺序由执行器同步跑完。 */
  instant: (() => void)[];
  /** 非段级的即时事件（举盾 / 塞牌 / 强化 / 观察），由执行器统一发出。 */
  events: GameEvent[];
  /** 判定面板的说明文字：由各处直接追加，不再在收尾时拼第二份。 */
  notes: string[];
  foeAlive: boolean;
  /** 答错的补救资源不另播卡牌主音。 */
  wrong: boolean;
}

/** 反馈面板 / 界面共用的只读视图；只有这一处把计划翻译成数字。 */
export interface StrikeView {
  hits: number[];
  parts: { d: number; a: number }[];
  dmg: number;
  absorbed: number;
  blk: number;
  heal: number;
  drawn: number;
  selfHp: number;
  foeAlive: boolean;
}

export function viewOf(s: Settlement): StrikeView {
  return {
    hits: s.hits.map((h) => h.raw),
    parts: s.hits.map((h) => ({ d: h.dealt, a: h.absorbed })),
    dmg: s.hits.reduce((n, h) => n + h.dealt, 0),
    absorbed: s.hits.reduce((n, h) => n + h.absorbed, 0),
    blk: s.budget.blk + s.budget.blkEarly,
    heal: s.budget.heal,
    drawn: s.budget.draw,
    selfHp: s.budget.selfHp,
    foeAlive: s.foeAlive,
  };
}

/** 牌面显示结算用的每段原伤害；扣血与被格挡的部分由命中反馈显示。 */
export function appliedCardFace(s: Settlement, beforeHits = false): EffOut {
  const b = s.budget;
  const killHeal = beforeHits && !s.foeAlive && (G.enemy?.hp ?? 0) > 0 ? rulesOf().healOnKill : 0;
  const hpAfterKill = Math.min(G.maxHp, G.hp + killHeal);
  const heal = beforeHits ? Math.min(b.heal, Math.max(0, G.maxHp - hpAfterKill)) : b.heal;
  const selfHp = beforeHits ? Math.min(b.selfHp, hpAfterKill + heal) : b.selfHp;
  return {
    key: s.eff, hits: s.hits.map((h) => h.raw), blk: b.blk + b.blkEarly,
    heal, healPer: 0, draw: b.draw, selfHp, pierce: s.pierce,
  };
}

/**
 * 一段伤害对敌人状态的唯一规则。计划阶段在敌人副本上预演，执行阶段传真实的
 * G.enemy 落地，两边走同一个函数，不会出现「预演一套、实战一套」。
 */
function applyHit(e: Foe, raw: number, pierce: boolean) {
  let n = raw;
  let absorbed = 0;
  if (!pierce && e.block > 0) { absorbed = Math.min(e.block, n); e.block -= absorbed; n -= absorbed; }
  const alive = e.hp > 0;
  e.hp -= n;
  // 藏书印只认「这一下打死的」：多段牌的第二段会让 e.hp 已经是负数。
  return { dealt: n, absorbed, killed: alive && e.hp <= 0 };
}

function emptyBudget(): Budget {
  return { blk: 0, blkEarly: 0, heal: 0, hurt: 0, draw: 0, cardDraw: 0, selfHp: 0 };
}

/** 答错（或纯粹记账）时的空计划：没有段、没有资源，只保留这张牌的身份。 */
export function emptySettlement(id: CardId): Settlement {
  return {
    id, eff: defOf(id).eff, target: 'enemy', hits: [], pierce: false, budget: emptyBudget(),
    instant: [], events: [], notes: [],
    foeAlive: G.enemy ? G.enemy.hp > 0 : true, wrong: true,
  };
}

/** 敌人回合的计划：段打在玩家身上，没有卡面、没有反馈面板。 */
export function foeSettlement(): Settlement {
  return {
    id: null, eff: 'strike', target: 'hero', hits: [], pierce: false, budget: emptyBudget(),
    instant: [], events: [], notes: [],
    foeAlive: true, wrong: false,
  };
}

/**
 * 一手牌的**决定**：算出每段伤害、整手资源预算和这一手的记账结果。
 * 不写任何可见状态 —— 敌人 hp/block、玩家 hp/block、抽牌、事件都留给 settle。
 *
 * 卡面、答题面板和结算共用 planStrike。
 */
export function buildSettlement(
  id: CardId, opts: Omit<StrikeOpts, 'noBoost'> = {},
): Settlement {
  const card = defOf(id);
  // 答错不构造这份计划，也不推进成功牌计数。
  G.cardsThisTurn += 1;
  const { out, next, edge, grant } = planCardStrike(id, opts);

  const ghost: Foe | null = G.enemy ? { ...G.enemy } : null;
  const hits: Hit[] = out.hits.map((raw) => {
    const r = ghost
      ? applyHit(ghost, raw, out.pierce)
      : { dealt: 0, absorbed: 0, killed: false };
    return { raw, dealt: r.dealt, absorbed: r.absorbed };
  });

  const s: Settlement = {
    id, eff: card.eff, target: 'enemy', hits, pierce: out.pierce,
    budget: emptyBudget(), instant: [], events: [], notes: [],
    foeAlive: ghost ? ghost.hp > 0 : true, wrong: false,
  };
  const b = s.budget;
  b.blk = out.blk;
  b.draw = b.cardDraw = out.draw;
  b.selfHp = out.selfHp;
  b.hurt = out.selfHp;
  // 内化：每段最多回 healPer 点，实际回多少看这一段真打进去多少 ——
  // 被格挡吃掉的部分不回血。只数"有没有命中"会让 1 点伤害也回满一份，
  // 一张内化牌顶着敌人 14 点护甲还照样回满，比按伤害折算强得多。
  const healed = hits.reduce((n, h) => n + Math.min(out.healPer, h.dealt), out.heal);
  if (healed > 0) b.heal = Math.max(0, Math.min(G.maxHp - G.hp, healed));
  commitLink(id, next, out.hits.length, edge);
  if (grant || edge) s.gain = { grant, edge };

  return s;
}

/**
 * 敌人多段攻击的预演：格挡按整手一个上限逐段吃，和意图公示的总吸收同源。
 * 段值只是数据，真正扣血由执行器在每段落地时写。
 */
export function planHeroHits(s: Settlement, raws: number[], guardCap: number): void {
  let left = guardCap;
  s.guardCap = guardCap;
  s.hits = raws.map((raw) => {
    const absorbed = Math.max(0, Math.min(left, raw));
    left -= absorbed;
    return { raw, dealt: raw - absorbed, absorbed };
  });
}

/**
 * 反伤：打出有攻击段的牌就挨一下，格挡挡不住。数的是打出几张，不是打中几段。
 * 只把伤害记进计划，击杀的那一下不反伤（读预演结果，不必等血真的扣完）。
 */
export function planThorns(s: Settlement): number {
  const e = G.enemy;
  if (!s.foeAlive || !e || e.mech !== 'thorns' || e.hp <= 0 || !s.hits.some((h) => h.raw > 0)) return 0;
  const n = mechAmt(e);
  if (n <= 0) return 0;
  s.budget.hurt += n;
  return n;
}

export function addNote(s: Settlement, msg: string) {
  s.notes.push(msg);
}

interface SettleOpts {
  /** 抽牌等即时预算已确定，在第一段命中前公开本次牌面。 */
  onCommit?: () => void;
  /** 全部段与尾部资源都落地之后才调用（解锁输入、推进胜负）。 */
  onDone?: () => void;
  finishDelay?: number;
}

/**
 * 唯一执行器：答题出牌与敌人攻击共用。
 * 每段先发出手事件，在命中时写入 hp / block 并发命中事件；
 * instant 在本帧同步跑完，尾部资源在最后一段的飘字之后落地。
 */
export function settle(s: Settlement, opts: SettleOpts = {}) {
  // 尾部资源（抽牌）由执行器落地，不由构造器注册闭包。
  // 构造器只在「这一手真的打出去」时跑；答错那一手是 `emptySettlement`，
  // 挂在它 `budget` 上的抽牌没有任何人执行 —— 草稿纸因此整条都是死的，
  // 而所有断言（包括卡面文案）全是绿的。任何 Settlement 都该兑现自己的预算。
  s.instant.unshift(() => {
    s.budget.draw = drawCards(s.budget.draw);
    const block = cardDrawBlock(s.budget.cardDraw, s.budget.draw, rulesOf());
    if (block) {
      s.budget.blk += block;
      s.notes.push(`课表：抽牌获得 ${block} 点格挡。`);
    }
  });
  for (const run of s.instant) run();
  opts.onCommit?.();
  const hasHits = s.hits.some((h) => h.raw > 0);
  const fromCard = s.id !== null;
  const card: CardCommit | undefined = fromCard ? {
    t: 'cardCommit', attack: G.enemy !== null && hasHits, wrong: s.wrong && !hasHits,
    block: s.budget.blkEarly + s.budget.blk,
    heal: Math.min(s.budget.heal, Math.max(0, G.maxHp - G.hp)),
    hurt: s.budget.hurt, draw: s.budget.draw, gain: s.gain,
  } : undefined;
  if (card) emit(card);
  if (s.budget.blkEarly > 0) {
    grantBlock(s.budget.blkEarly);
    emit({ t: 'blk', n: s.budget.blkEarly, card });
  }
  for (const ev of s.events) emit(ev);

  const last = s.hits.length - 1;
  const foeAttack = s.target === 'hero' && s.hits.length > 0;
  let lastImpact = 0;
  if (hasHits || foeAttack) {
    const { move } = attackForCard(s.id, s.eff);
    let nextStart = 0;
    let guardLeft = s.guardCap ?? G.block;
    const totalAbsorbed = s.hits.reduce((n, h) => n + h.absorbed, 0);
    s.hits.forEach((h, i) => {
      const land = () => {
        if (s.target === 'enemy') {
          const e = G.enemy;
          if (!e) return;
          const r = applyHit(e, h.raw, s.pierce);
          emit({ t: 'dmg', n: r.dealt, absorbed: r.absorbed, seq: i });
          if (r.killed) {
            const got = healHp(rulesOf().healOnKill);
            if (got) {
              emit({ t: 'heal', n: got, fromCard });
            }
          }
        } else {
          const absorbed = Math.max(0, Math.min(guardLeft, h.raw));
          guardLeft -= absorbed;
          if (hasHits) {
            setBlock(guardLeft);
            loseHp(h.raw - absorbed);
          }
          emit({
            t: 'enemyHit', n: h.raw - absorbed, absorbed,
            seq: i, times: s.hits.length, totalAbsorbed,
          });
        }
        if (i === last) checkPending();
      };
      const delay = nextStart;
      const beat = foeAttack ? { gap: FOE_STRIKE_GAP_MS, impact: FOE_IMPACT_MS } : heroStrikeTiming(move, s.hits.length, i);
      nextStart += beat.gap;
      lastImpact = delay + beat.impact;
      const windup = () => {
        if (foeAttack) {
          emit({ t: 'enemyWindup', n: h.dealt, absorbed: h.absorbed,
            seq: i, breaksWard: h.absorbed > 0 && h.absorbed === guardLeft });
        } else {
          emit({ t: 'heroWindup', card: s.id, raw: h.raw, n: h.dealt, absorbed: h.absorbed,
            eff: s.eff, seq: i, hits: s.hits.length });
        }
      };
      if (delay) after(delay, windup); else windup();
      after(lastImpact, land);
    });
  }

  const finish = () => {
    if (s.budget.blk > 0) {
      grantBlock(s.budget.blk);
      emit({ t: 'blk', n: s.budget.blk, card });
    }
    if (s.budget.heal > 0) {
      const got = healHp(s.budget.heal);
      s.budget.heal = got;
      if (got) emit({ t: 'heal', n: got, fromCard });
    }
    if (s.budget.hurt > 0) {
      const lost = loseHp(s.budget.hurt);
      s.budget.selfHp = Math.min(s.budget.selfHp, lost);
      G.selfPaidThisTurn += s.budget.selfHp;
      G.selfPaidThisBattle += s.budget.selfHp;
      emit({ t: 'hurt', n: s.budget.hurt, fromCard });
    }
    // 所有写入都落地后才判胜负；无头模拟的同步调度器下这就是最后一次。
    checkPending();
    opts.onDone?.();
  };
  // 普通失误没有延后的状态写入；即时反应已落地，不为空结算再开一个计时器。
  const { blk, heal, hurt } = s.budget;
  if (s.wrong && !hasHits && blk <= 0 && heal <= 0 && hurt <= 0) return finish();
  const tail = opts.finishDelay ?? (foeAttack ? FOE_RECOVERY_MS : hasHits ? 60 : s.wrong ? 220 : 140);
  after(lastImpact + tail, finish);
}
