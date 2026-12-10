import { G } from '../infra/state';
import { effFace, resolveEff } from '../model/effects';
import type { EffOut } from '../model/effects';
import type { CardId } from '../model/types';
import { BASICS } from '../cards/basics';
import { defOf } from '../cards/registry';
import { applyCardBonus, rulesOf } from '../cards/powers';
import type { Rules } from '../cards/powers';
import { boostGranted, EMPTY_LINK, liveAmounts, nextBoostOf } from './link';
import type { LinkState } from './link';

/**
 * 一张牌「此刻打出去会发生什么」的唯一入口。
 *
 * 卡面（gfx/ui.ts）、答题面板（scenes/overlay.ts）、真实结算（combat/play.ts）
 * 都必须读它，否则就会出现第二套折算。
 *
 * 次序是刻意的：**底数 → 常驻加成 → 临时加成**。所有加成作用在
 * 已经算好的每段伤害上。
 */
export interface StrikeOpts {
  /** 基础牌效的结算次数；毛笔使用。 */
  repeat?: number;
  /** 牌组、奖励、精炼预览只用常驻增益，不读瞬时战场资源。 */
  noBoost?: boolean;
}

export function cardDrawBlock(requested: number, drawn: number, rules: Rules) {
  return Math.min(requested, drawn) * rules.drawBlock;
}

/** 牌面和实战共用；读取一张牌所需的战场状态，不写入。 */
export function planCardStrike(
  id: CardId, opts: StrikeOpts = {}, state: LinkState = G, rules = rulesOf(),
) {
  const card = defOf(id);
  const ctx = opts.noBoost ? EMPTY_LINK : state;
  const live = liveAmounts(card, ctx);
  const repeat = opts.repeat ?? 1;
  const proto = resolveEff(card.eff, card.effects, live.damage, live.block, repeat);
  const base = applyCardBonus(proto, rules);
  const attacking = base.hits.length > 0;
  const boost = ctx.nextBoost;
  const guardMul = base.blk > 0 ? boost?.guardMul ?? 1 : 1;
  const out: EffOut = {
    ...base,
    hits: attacking ? Array.from({ length: base.hits.length + (boost?.hits ?? 0) },
      () => (base.hits[0] + ctx.edge + (boost?.add ?? 0)) * (boost?.mul ?? 1)) : [],
    blk: base.blk * guardMul,
  };
  const grant = boostGranted(card, base.blk, rules, repeat);
  const next = nextBoostOf(boost, attacking, base.blk > 0, grant);
  return { out, next, grant, edge: (card.effects.edge ?? 0) * repeat };
}

export function planStrike(id: CardId, opts: StrikeOpts = {}): EffOut {
  return planCardStrike(id, opts).out;
}

/**
 * 帮助面板的初始牌组说明。数值同样只从 planStrike 出，不自己拼一份原型：
 * 否则帮助页会趁压书石在场时写「4 伤」，而玩家打出去是 5。
 */
export function basicsSummary(): string {
  const groups: { name: string; count: number; per: number; hits: number; blk: number }[] = [];
  for (const c of BASICS) {
    const g = groups.find((x) => x.name === c.name);
    if (g) { g.count += 1; continue; }
    const f = effFace(planStrike(c.id, { noBoost: true }));
    groups.push({ name: c.name, count: 1, per: f.per, hits: f.hits, blk: f.blk });
  }
  return groups
    .map((g) => {
      const damage = g.hits > 1 ? `${g.per}×${g.hits}` : String(g.per);
      const nums = [g.per > 0 ? `${damage} 伤` : '', g.blk > 0 ? `${g.blk} 挡` : ''].filter(Boolean);
      return `${g.name} ×${g.count}（${nums.join('/')}）`;
    })
    .join('、');
}
