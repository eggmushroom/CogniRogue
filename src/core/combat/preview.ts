import { G } from '../infra/state';
import { effFace } from '../model/effects';
import type { EffOut } from '../model/effects';
import type { CardId } from '../model/types';
import { BASICS } from '../cards/basics';
import { defOf } from '../cards/registry';
import { rulesStatic } from '../cards/powers';
import { EMPTY_LINK } from './link';
import { planCardStrike } from './strike';

/** 牌组、奖励、精炼预览只用常驻增益，不读瞬时战场资源。 */
export function planStrike(id: CardId, opts: { noBoost?: boolean; repeat?: number } = {}): EffOut {
  return planCardStrike(defOf(id), opts.noBoost ? EMPTY_LINK : G, rulesStatic(), opts.repeat).out;
}

/** 仅在同一帧内按 ID 复用；已发动的牌使用实际结算结果，不进缓存。 */
export function handPreview() {
  const values = new Map<CardId, EffOut>();
  const rules = rulesStatic();
  return (id: CardId) => {
    let out = values.get(id);
    if (!out) {
      out = planCardStrike(defOf(id), G, rules).out;
      values.set(id, out);
    }
    return out;
  };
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
