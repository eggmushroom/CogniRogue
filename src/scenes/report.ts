import { g, roundRect, VW, wrapText } from '../gfx/canvas';
import { C, font, FONT_TITLE, FONT_UI, withAlpha } from '../gfx/theme';
import { action, bar, panel, text } from '../gfx/ui';
import { drawPowerIcon } from '../gfx/art/powers';
import { stageOf } from '../core/model';
import { GROWTH_TIERS, defOf, growthLevel } from '../core/cards';
import { G } from '../core/infra/state';
import { backToTitle, restart, startStudy } from '../core/journey';
import { bankSnapshot } from '../core/library';
import type { ReportData } from '../core/model';
import { downloadStudySnapshot } from './studyio';
import { drawGrowthMeter } from './growth';

export function drawReport(d: ReportData) {
  if (d.test) return drawTestReport(d, d.test);
  const w = 1360;
  const h = 772;
  const x = (VW - w) / 2;
  const y = 64;

  const accent = d.win ? C.gold : C.red;
  panel(x, y, w, h, { accent, stroke: withAlpha(accent, 0.55) });
  const st = stageOf(d.stage);
  const title = d.practice ? d.win ? '复习完成' : '复习挑战未通过'
      : d.win ? '你走到了档案馆的尽头' : `这次倒在了第 ${d.floor} 层 · ${st.name}`;
  text(title, x + 48, y + 68, {
    size: 34, weight: 700, family: FONT_TITLE, color: accent, maxW: w - 96,
  });
  text(d.study
    ? `到达第 ${d.floor} 层 · 剩余 ${d.study.remaining} 道题未掌握 · 学习进度已保存`
    : '这一局答过的题已经写进章节记忆，下一局抽题按它排。', x + 48, y + 106, {
    size: 14, color: C.dim,
  });

  const total = d.runOk + d.runBad;
  const stats: Array<[string, string]> = [
    [d.mode, '开局模式'],
    [`${d.runOk}/${total}`, '本局答题'],
    [`${total ? Math.round((d.runOk / total) * 100) : 0}%`, '正确率'],
    [d.study || d.practice ? `第 ${d.floor} 层` : `第 ${d.stage} 幕`,
      d.study || d.practice ? '到达楼层' : `主题 · ${d.stageTopic}`],
    [`${d.deckSize}`, '牌组张数'],
    [`${Math.round(d.mastery * 100)}%`, d.study ? '全库掌握度' : '主题掌握度'],
  ];
  const sw = (w - 96) / stats.length;
  stats.forEach(([v, k], i) => {
    const sx = x + 48 + i * sw;
    text(v, sx, y + 162, { size: 34, weight: 800, color: C.ink });
    text(k, sx, y + 192, { size: 12, color: C.dim });
  });

  action(x + 48, y + 210, 142, 36, `宝物 · ${d.powers.length}`,
    () => { G.panel = { k: 'relics', from: d }; }, 'ghost', { size: 14 });
  d.powers.slice(0, 32).forEach((id, i) => drawPowerIcon(x + 206 + i * 32, y + 215, 26, id));

  const ly = y + 282;
  text('章节掌握', x + 48, ly, { size: 15, weight: 700, color: C.ink2 });
  // 行距 31：左栏五行收在 ly+154，和右侧成长摘要对齐。
  // 题库不限制章节数；只显示前五个待掌握的章节，避免撑出结算页。
  const shown = d.study ? d.rows.filter(r => r.mast < 1) : d.rows;
  (shown.length ? shown : d.rows).slice(0, 5).forEach((r, i) => {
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

  action(x + w - 584, y + h - 74, 170, 52, '导出错题', () => downloadStudySnapshot(d.bankId));
  if (d.study && d.study.remaining > 0) {
    const unavailable = !bankSnapshot(d.bankId);
    action(x + w - 400, y + h - 74, 170, 52, '继续学习', () => { startStudy(d.bankId); }, 'primary',
      unavailable ? { disabled: true, sub: '原题库暂不可用' } : {});
  } else action(x + w - 400, y + h - 74, 170, 52, '再来一局', () => restart(), 'primary');
  action(x + w - 216, y + h - 74, 170, 52, '回到首页', () => backToTitle());
}

function drawTestReport(d: ReportData, test: NonNullable<ReportData['test']>) {
  const w = 1104, h = 640;
  const x = (VW - w) / 2, y = 130;
  const accent = test.reason === 'dead' ? C.red : C.gold;
  const acc = test.answered ? `${Math.round(100 * test.firstCorrect / test.answered)}%` : '—';
  panel(x, y, w, h, { accent, stroke: withAlpha(accent, 0.55) });
  text('无尽测试结算', x + 48, y + 67, { size: 34, weight: 700, family: FONT_TITLE, color: accent });
  text(`${test.reason === 'dead' ? '角色阵亡' : '主动结束'} · ${d.stageTopic}`, x + 48, y + 108,
    { size: 16, color: C.ink2, maxW: w - 96 });
  const stats = [
    [String(test.kills), '击败怪物'], [acc, '首次作答正确率'],
    [`${test.firstCorrect} / ${test.answered}`, '首答正确数'], [`${test.answered} / ${test.total}`, '题目覆盖'],
  ];
  stats.forEach(([value, label], i) => {
    const sx = x + 48 + i * ((w - 96) / stats.length);
    text(value, sx, y + 176, { size: 34, weight: 800, color: C.ink });
    text(label, sx, y + 216, { size: 14, color: C.dim });
  });
  text('重复题可以继续驱动战斗，但不计入测试成绩。', x + 48, y + 262, { size: 14, color: C.dim });
  drawRunGrowth(d, x + 48, y + 298, w - 96);
  action(x + w - 584, y + h - 86, 170, 52, '导出错题', () => downloadStudySnapshot(d.bankId));
  action(x + w - 400, y + h - 86, 170, 52, '再来一局', restart, 'primary');
  action(x + w - 216, y + h - 86, 170, 52, '回到首页', backToTitle);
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
