import { g, roundRect, VW, wrapText } from '../gfx/canvas';
import { C, font, FONT_TITLE, FONT_UI, withAlpha } from '../gfx/theme';
import { action, bar, panel, text } from '../gfx/ui';
import { drawPowerIcon } from '../gfx/art/powers';
import { POWER_BY_ID, stageOf } from '../core/model';
import { GROWTH_TIERS, defOf, growthLevel } from '../core/cards';
import { G } from '../core/infra/state';
import { backToTitle, restart } from '../core/journey';
import type { ReportData } from '../core/model';
import { downloadStudySnapshot } from './studyio';
import { drawGrowthMeter } from './growth';

export function drawReport(d: ReportData) {
  const w = 1360;
  const h = 772;
  const x = (VW - w) / 2;
  const y = 64;

  const accent = d.win ? C.gold : C.red;
  panel(x, y, w, h, { accent, stroke: withAlpha(accent, 0.55) });
  const st = stageOf(d.stage);
  text(d.win ? '你走到了档案馆的尽头' : `这次倒在了第 ${d.floor} 层 · ${st.name}`, x + 48, y + 68, {
    size: 34, weight: 700, family: FONT_TITLE, color: accent,
  });
  text('这一局答过的题已经写进章节记忆，下一局抽题按它排。', x + 48, y + 106, {
    size: 14, color: C.dim,
  });

  const total = d.runOk + d.runBad;
  const stats: Array<[string, string]> = [
    [d.mode, '开局模式'],
    [`${d.runOk}/${total}`, '本局答题'],
    [`${total ? Math.round((d.runOk / total) * 100) : 0}%`, '正确率'],
    [`第 ${d.stage} 幕`, `主题 · ${d.stageTopic}`],
    [`${d.stageOk}/${d.stageOk + d.stageBad}`, '本幕答题'],
    [`${d.deckSize}`, '牌组张数'],
    [`${Math.round(d.mastery * 100)}%`, '主题掌握度'],
  ];
  const sw = (w - 96) / stats.length;
  stats.forEach(([v, k], i) => {
    const sx = x + 48 + i * sw;
    text(v, sx, y + 162, { size: 34, weight: 800, color: C.ink });
    text(k, sx, y + 192, { size: 12, color: C.dim });
  });

  // 增益不进牌组，所以单独列出。
  let rx = x + 48;
  for (const id of d.powers) {
    const p = POWER_BY_ID[id];
    const name = p?.name ?? id;
    const col = p?.color ?? C.gold;
    g.font = font(13, 600, FONT_UI);
    const cw = g.measureText(name).width + (p ? 40 : 22);
    roundRect(rx, y + 212, cw, 28, 14);
    g.fillStyle = withAlpha(col, 0.12);
    g.fill();
    g.strokeStyle = withAlpha(col, 0.4);
    g.lineWidth = 1;
    g.stroke();
    if (p) drawPowerIcon(rx + 7, y + 217, 18, p.id);
    text(name, rx + (p ? 29 : 11), y + 226, { size: 13, color: col, weight: 600 });
    rx += cw + 10;
  }

  // 左：章节掌握。五章全部显示：只取前几章会把弱项藏起来，
  // 而"错得最多的是哪一章"恰恰是结算页最该回答的问题。
  const ly = y + 282;
  text('章节掌握', x + 48, ly, { size: 15, weight: 700, color: C.ink2 });
  // 行距 31：左栏五行收在 ly+154，和右侧成长摘要对齐。
  d.rows.forEach((r, i) => {
    const ry = ly + 30 + i * 31;
    text(r.t, x + 48, ry, { size: 12, color: C.ink, maxW: 150 });
    text(`${r.ok} 对 / ${r.bad} 错`, x + 206, ry, { size: 10, color: C.dim });
    bar(x + 300, ry - 6, 120, 9, r.mast, C.gold);
    text(`${Math.round(r.mast * 100)}%`, x + 430, ry, { size: 11, color: C.gold, weight: 700 });
  });

  drawRunGrowth(d, x + 570, ly - 22, w - 570 - 48);

  // 结论上提 100px：两栏数据止于 y+436，原来从那里空到 y+626 太散。
  const vy = y + 526;
  roundRect(x + 48, vy, w - 96, 100, 12);
  g.fillStyle = withAlpha(C.purple, 0.08);
  g.fill();
  g.strokeStyle = withAlpha(C.purple, 0.3);
  g.lineWidth = 1;
  g.stroke();
  g.font = font(15, 400, FONT_UI);
  g.fillStyle = C.ink2;
  g.textAlign = 'left';
  // 结论框高度固定，行数却随档位在 1–3 之间变：写死首行基线时，一行的结论会贴在
  // 框顶、底下空一条。按实际行数垂直居中，框才不显得"没写完"。
  const vLines = wrapText(d.verdict, w - 140).slice(0, 3);
  const vTop = vy + (100 - vLines.length * 24) / 2 + 17;
  vLines.forEach((ln, i) => text(ln, x + 72, vTop + i * 24, { size: 15, color: C.ink2 }));

  action(x + w - 584, y + h - 74, 170, 52, '导出错题', () => downloadStudySnapshot());
  action(x + w - 400, y + h - 74, 170, 52, '再来一局', () => restart(), 'primary');
  action(x + w - 216, y + h - 74, 170, 52, '回到首页', () => backToTitle());
}

function drawRunGrowth(d: ReportData, x: number, y: number, w: number) {
  const { before, total, attempts, accuracy, exploration, victory } = d.growth;
  const earned = total - before;
  const progress = growthLevel(total);
  const unlocked = GROWTH_TIERS.filter(tier => before < tier.xp && tier.xp <= total);
  const count = unlocked.reduce((n, tier) => n + tier.ids.length, 0);
  const next = progress.next;
  const headline = count ? `升至 Lv. ${progress.level} · 解锁 ${count} 张卡牌`
    : next ? `再获 ${next.xp - total} XP 解锁 Lv. ${next.level} 的 ${next.ids.length} 张卡牌` : '所有成长卡牌均已解锁';
  const breakdown = [
    ['作答', attempts], ['答对加成', accuracy], ['推进', exploration], ['通关', victory],
  ] as const;

  panel(x, y, w, 208, { fill: withAlpha(C.gold, 0.048), stroke: withAlpha(C.gold, 0.28) });
  const left = x + 24;
  const right = x + w - 24;
  text('本局经验', left, y + 30, { size: 15, color: C.ink2 });
  text(`+${earned} XP`, right, y + 32, { size: 29, color: C.gold, weight: 700, align: 'right' });
  text(earned ? breakdown.filter(([, n]) => n > 0).map(([label, n]) => `${label} +${n}`).join('  ·  ')
    : '作答或推进楼层，就能积累经验', left, y + 64, { size: 13, color: C.dim });
  drawGrowthMeter(left, y + 108, w - 48, progress);
  text(headline, left, y + (unlocked.length === 1 ? 155 : 167), { size: 15, color: count ? C.gold : C.ink2, maxW: w - 246 });
  if (unlocked.length === 1) {
    text(unlocked[0].ids.map(id => defOf(id).name).join('、'), left, y + 180,
      { size: 13, color: C.dim, maxW: w - 246 });
  }
  action(right - 166, y + 146, 166, 42, '查看成长档案', () => { G.panel = { k: 'growth', from: d }; });
}
