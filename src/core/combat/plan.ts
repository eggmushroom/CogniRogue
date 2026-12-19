import type { CardId, Eff, Foe, PowerId, StrikeBoost } from '../model/types';
import type { GameEvent } from '../infra/events';
import { canReserve } from '../cards/charges';
import type { FightPowers } from '../cards/charges';

/** 本局错得最多的主题，只算一次。 */
export function topTopic(wrong: Readonly<Record<string, number>>): string | null {
  let best: string | null = null;
  let n = 0;
  for (const t in wrong) if (wrong[t] > n) { n = wrong[t]; best = t; }
  return best;
}

/** 一段伤害的预演结果：raw 是卡面段值，dealt 是真正打进去的血。 */
interface Hit {
  raw: number;
  dealt: number;
  absorbed: number;
}

/** 这一手要写入的资源总量。`draw` 先记请求数，执行器抽完写回实际数。 */
interface Budget {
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
  /** 一手只允许执行一次。预演阶段只组装数据，不持有写回游戏状态的闭包。 */
  started: boolean;
  uses: PowerId[];
  play?: { next: StrikeBoost | null; grant: StrikeBoost | null; edge: number; drawBlock: number; healOnKill: number };
  correct?: { topic: string; extraDraw: number };
  missedTopic?: string;
  recover?: boolean;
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
  /** 每个敌方即时动作既是执行依据，也是执行后发出的反馈。 */
  actions: Extract<GameEvent, { t: 'foeHeal' | 'enemyAct' }>[];
  /** 判定面板的说明文字：由各处直接追加，不再在收尾时拼第二份。 */
  notes: string[];
  foeAlive: boolean;
  /** 答错的补救资源不另播卡牌主音。 */
  wrong: boolean;
}

export function newSettlement(id: CardId | null, eff: Eff): Settlement {
  return {
    id, eff, target: id === null ? 'hero' : 'enemy', hits: [], pierce: false,
    budget: { blk: 0, blkEarly: 0, heal: 0, hurt: 0, draw: 0, cardDraw: 0, selfHp: 0 },
    started: false, uses: [], actions: [], notes: [], foeAlive: true, wrong: false,
  };
}

/** 同一计划不得重复预订；丢弃计划不会消耗本场次数。 */
export function planOnce(s: Settlement, state: FightPowers, id: PowerId) {
  if (s.uses.includes(id) || !canReserve(state, id)) return false;
  s.uses.push(id);
  return true;
}

/** 无论攻击方是谁，同一段伤害都先抵扣可用格挡。 */
function hitAfterBlock(raw: number, block: number): Hit {
  const absorbed = Math.max(0, Math.min(block, raw));
  return { raw, dealt: raw - absorbed, absorbed };
}

/**
 * 一段伤害对敌人状态的唯一规则。计划阶段在敌人副本上预演，执行阶段传真实的
 * G.enemy 落地，两边走同一个函数，不会出现「预演一套、实战一套」。
 */
export function applyHit(e: Pick<Foe, 'hp' | 'block'>, raw: number, pierce: boolean) {
  const hit = hitAfterBlock(raw, pierce ? 0 : e.block);
  const alive = e.hp > 0;
  e.block -= hit.absorbed;
  e.hp -= hit.dealt;
  // 藏书印只认「这一下打死的」：多段牌的第二段会让 e.hp 已经是负数。
  return { ...hit, killed: alive && e.hp <= 0 };
}

/**
 * 敌人多段攻击的预演：格挡按整手一个上限逐段吃，和意图公示的总吸收同源。
 * 段值只是数据，真正扣血由执行器在每段落地时写。
 */
export function planHeroHits(s: Settlement, raws: number[], guardCap: number): void {
  let left = guardCap;
  s.guardCap = guardCap;
  s.hits = raws.map((raw) => {
    const hit = hitAfterBlock(raw, left);
    left -= hit.absorbed;
    return hit;
  });
}
