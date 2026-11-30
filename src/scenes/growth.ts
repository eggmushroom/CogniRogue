import { C, FONT_NUM } from '../gfx/theme';
import { action, bar, cutRule, drawCard, text } from '../gfx/ui';
import { GROWTH_TIERS, defOf, growthLevel, rulesStatic } from '../core/cards';
import { planCardStrike } from '../core/combat/strike';
import { G } from '../core/infra/state';
import type { Panel } from '../core/model';
import { box, heading, MENU_H, MENU_PAD, MENU_RADIUS, MENU_W, MENU_X, MENU_Y } from './overlay/common';

const baseRules = rulesStatic([]);
const tiers = GROWTH_TIERS.map(tier => ({
  ...tier, cards: tier.ids.map(id => ({
    face: defOf(id), effects: planCardStrike(id, { noBoost: true }, undefined, baseRules).out,
  })),
}));

export function drawGrowthMeter(x: number, y: number, w: number, progress: ReturnType<typeof growthLevel>) {
  const { level, xp, next, fraction } = progress;
  text(level ? `Lv. ${level}` : '初始', x, y, { size: 15, weight: 700, color: C.gold, family: level ? FONT_NUM : undefined });
  const label = next ? `累计 ${xp} XP · 距 Lv. ${next.level} 还差 ${next.xp - xp} XP`
    : `累计 ${xp} XP · 已解锁全部成长卡`;
  text(label, x + w, y, {
    size: 14, color: C.dim, align: 'right',
  });
  bar(x, y + 14, w, 8, fraction, C.gold);
}

export function drawGrowth(p: Extract<Panel, { k: 'growth' }>) {
  const x = MENU_X;
  const y = MENU_Y;
  const w = MENU_W;
  const left = x + MENU_PAD;
  const contentW = w - 2 * MENU_PAD;
  const progress = growthLevel(p.from?.growth.total);
  const justUnlocked = p.from && growthLevel(p.from.growth.before).level < progress.level;
  const selected = p.level ?? (justUnlocked ? progress.level : progress.next?.level ?? progress.level);
  const tier = tiers[selected - 1];
  const unlocked = progress.level >= selected;
  box(x, y, w, MENU_H, C.goldDim, undefined, MENU_RADIUS);
  heading('成长档案', left, y + 82, '败北也能获得经验。已解锁的卡牌会进入后续牌局的奖励池。');
  drawGrowthMeter(left, y + 168, contentW, progress);
  cutRule(left, y + 208, contentW, C.goldDim, 0.45);

  const tabGap = 12;
  const tabW = (contentW - (tiers.length - 1) * tabGap) / tiers.length;
  tiers.forEach(({ level, xp }, i) => {
    action(left + i * (tabW + tabGap), y + 228, tabW, 56, `Lv. ${level}`,
      () => { G.panel = { ...p, level }; }, level === selected ? 'primary' : 'ghost',
      { size: 18, sub: `${xp} XP`, r: 6 });
  });
  text(`Lv. ${selected} · ${tier.cards.length} 张卡牌`, left, y + 315, { size: 15, color: C.ink2 });
  text(unlocked ? '已加入奖励池' : `还差 ${tier.xp - progress.xp} XP 解锁`, left + contentW, y + 315,
    { size: 15, color: unlocked ? C.gold : C.dim, align: 'right' });

  const cw = 220;
  const ch = 324;
  const gap = 60;
  const first = x + (w - tier.cards.length * cw - (tier.cards.length - 1) * gap) / 2;
  tier.cards.forEach((card, i) => {
    const px = first + (cw + gap) * i;
    drawCard(px, y + 337, cw, ch, card.face, card.effects);
  });
  text('成长进度保存在本机，不影响起手牌或答题规则', left, y + 696, {
    size: 13, color: C.faint,
  });
}
