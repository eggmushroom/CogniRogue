import { ARCHIVE, C, FONT_NUM } from '../gfx/theme';
import { g } from '../gfx/canvas';
import { drawArtIcon } from '../gfx/art/icons';
import { paperFace, paperSurface } from '../gfx/foreground';
import { hover, onClick } from '../input';
import { bar, cutRule, drawCard, text } from '../gfx/ui';
import { GROWTH_TIERS, defOf, growthLevel, rulesStatic } from '../core/cards';
import { planCardStrike } from '../core/combat/strike';
import { G } from '../core/infra/state';
import type { Panel } from '../core/model';
import { drawExitControl } from './exit-control';
import { panelExit } from './navigation';
import { MENU_H, MENU_W, MENU_X, MENU_Y } from './overlay/common';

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
  const progress = growthLevel(p.from?.growth.total);
  const justUnlocked = p.from && growthLevel(p.from.growth.before).level < progress.level;
  const selected = p.level ?? (justUnlocked ? progress.level : progress.next?.level ?? progress.level);
  const tier = tiers[selected - 1];
  const unlocked = progress.level >= selected;
  const spine = x + 276, ink = ARCHIVE.ink, right = x + w - 50;
  const back = panelExit();
  paperSurface(x, y, w, MENU_H, ARCHIVE.backing, false, ARCHIVE.rim);
  paperFace(x + 12, y + 12, 268, MENU_H - 24, ARCHIVE.panel, ARCHIVE.rim, 2);
  paperFace(spine + 4, y + 19, w - 296, MENU_H - 30, '#897558', ARCHIVE.backing, 3);
  paperFace(spine, y + 12, w - 296, MENU_H - 32, ARCHIVE.paper, ARCHIVE.rim, 2, true);
  drawExitControl(x, y, w, back);
  text('成长档案', x + 140, y + 49, { size: 26, weight: 700, color: '#ffe6b7', align: 'center' });
  text(progress.level ? 'Lv. ' + progress.level : '初始', x + 36, y + 103, { size: 22, weight: 700, color: C.gold });
  text(progress.xp + ' XP', spine - 26, y + 103, { size: 18, family: FONT_NUM, align: 'right' });
  bar(x + 36, y + 126, 214, 11, progress.fraction, C.gold);
  text(progress.next ? '胜负皆可积累经验' : '全部等级已解锁', x + 36, y + 163, { size: 16, color: C.ink2 });

  g.save();
  g.fillStyle = '#907a55';
  g.fillRect(x + 65, y + 240, 3, (tiers.length - 1) * 102);
  tiers.forEach(({ level, xp }, i) => {
    const cy = y + 240 + i * 102, cx = x + 66;
    const owned = level <= progress.level, active = level === selected;
    const lit = hover(x + 24, cy - 42, 230, 84);
    if (lit || active) paperFace(x + 24, cy - 42, 230, 84, active ? ARCHIVE.paper : ARCHIVE.hover, ARCHIVE.rim, 2);
    const medal = level === progress.level;
    g.beginPath();
    g.arc(cx, cy, 26, 0, Math.PI * 2);
    g.fillStyle = medal ? '#9b4735' : owned ? '#30665c' : '#263435';
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = owned || active ? '#dcaf6b' : '#75837c';
    g.stroke();
    drawArtIcon(medal ? 'crown' : owned ? 'check' : 'lock', cx, cy, 31, owned ? '#ffdb8f' : '#c4c6b7');
    text('Lv. ' + level, x + 108, cy - 13, { size: 22, weight: 700, color: active ? ink : C.ink });
    text(xp + ' XP', x + 108, cy + 14, { size: 17, family: FONT_NUM, color: active ? ink : C.ink2 });
    if (active) drawArtIcon('forward', x + 232, cy, 24, ink);
    onClick(x + 24, cy - 42, 230, 84, () => { G.panel = { ...p, level }; }, 'Lv. ' + level);
  });
  for (const dy of [96, 132, 598, 634]) {
    paperFace(spine - 13, y + dy, 34, 10, '#b27b3c', '#583c26', 2);
    g.fillStyle = '#f8dc98';
    g.fillRect(spine - 10, y + dy + 2, 27, 2);
  }
  g.restore();
  const left = spine + 46;
  text('Lv. ' + selected + '   奖励卡牌', left, y + 78, { size: 30, weight: 700, color: ink });
  cutRule(left, y + 108, right - left, '#946d42', .72);
  const color = unlocked ? ARCHIVE.correctInk : ARCHIVE.wrongInk;
  drawArtIcon(unlocked ? 'check' : 'lock', left + 12, y + 146, 25, color);
  text(unlocked ? '已加入奖励池' : '还差 ' + (tier.xp - progress.xp) + ' XP 解锁',
    left + 34, y + 146, { size: 20, weight: 700, color });
  const cw = 226, gap = (right - left - tier.cards.length * cw) / (tier.cards.length - 1);
  paperFace(left - 13, y + 189, right - left + 26, 460, '#a5977b', '#806e51', 2, true);
  tier.cards.forEach((card, i) => {
    drawCard(left + (cw + gap) * i, y + 228, cw, 378, card.face, card.effects);
  });
}
