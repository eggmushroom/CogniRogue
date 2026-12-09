import { g, VW, wrapText } from '../gfx/canvas';
import { ARCHIVE, C, font, FONT_UI, withAlpha } from '../gfx/theme';
import { action, bar, iconAction, paperLabel, text } from '../gfx/ui';
import { paperFace, paperSurface } from '../gfx/foreground';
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
  paperSurface(x, y, w, h);
  const st = stageOf(d.stage);
  const title = d.practice ? d.win ? '复习完成' : '复习挑战未通过'
      : d.win ? '你走到了档案馆的尽头' : `这次倒在了第 ${d.floor} 层 · ${st.name}`;
  paperLabel(title, x + 48, y + 68, 30, w - 96);
  text(d.study
    ? `到达第 ${d.floor} 层 · 剩余 ${d.study.remaining} 道题未掌握 · 学习进度已保存`
    : `本局主题 · ${d.stageTopic}　｜　作答已写入章节记忆`, x + 48, y + 106, {
    size: 18, color: accent, maxW: w - 96,
  });

  const total = d.runOk + d.runBad;
  const stats: Array<[string, string]> = [
    [d.mode, '开局模式'],
    [`${d.runOk}/${total}`, '本局答题'],
    [`${total ? Math.round((d.runOk / total) * 100) : 0}%`, '正确率'],
    [d.study || d.practice ? `第 ${d.floor} 层` : `第 ${d.stage} 幕`,
      d.study || d.practice ? '到达楼层' : '到达幕数'],
    [`${d.deckSize}`, '牌组张数'],
    [`${Math.round(d.mastery * 100)}%`, d.study ? '全库掌握度' : '主题掌握度'],
  ];
  const sw = (w - 96) / stats.length;
  stats.forEach(([v, k], i) => {
    const sx = x + 48 + i * sw;
    text(v, sx, y + 159, { size: 36, weight: 800, color: C.ink, maxW: sw - 16 });
    text(k, sx, y + 197, { size: 16, color: C.dim, maxW: sw - 16 });
  });

  d.powers.slice(0, 32).forEach((id, i) => drawPowerIcon(x + 148 + i * 32, y + 215, 26, id));
  iconAction(x + 48, y + 210, 84, 36, 'bag', `宝物 · ${d.powers.length}`,
    () => { G.panel = { k: 'relics', from: d }; }, { count: d.powers.length, above: true });

  const ly = y + 282;
  text('章节掌握', x + 48, ly, { size: 20, weight: 700, color: C.ink });
  // 题库不限制章节数；只显示前五个待掌握的章节，避免撑出结算页。
  const shown = d.study ? d.rows.filter(r => r.mast < 1) : d.rows;
  (shown.length ? shown : d.rows).slice(0, 5).forEach((r, i) => {
    const ry = ly + 36 + i * 35;
    text(r.t, x + 48, ry, { size: 17, color: C.ink, maxW: 192 });
    text(`${r.ok} 对 / ${r.bad} 错`, x + 250, ry, { size: 15, color: C.dim, maxW: 130 });
    bar(x + 391, ry - 5, 87, 10, r.mast, C.gold);
    text(`${Math.round(r.mast * 100)}%`, x + 534, ry, { size: 17, align: 'right', color: C.gold, weight: 700 });
  });

  drawRunGrowth(d, x + 570, ly - 22, w - 570 - 48);

  // 结论上提 100px：两栏数据止于 y+436，原来从那里空到 y+626 太散。
  const vy = y + 526;
  paperFace(x + 48, vy, w - 96, 100, ARCHIVE.inset, withAlpha(C.purple, 0.3));
  g.font = font(19, 400, FONT_UI);
  g.fillStyle = C.ink2;
  g.textAlign = 'left';
  // 结论框高度固定，行数却随档位在 1–3 之间变：写死首行基线时，一行的结论会贴在
  // 框顶、底下空一条。按实际行数垂直居中，框才不显得"没写完"。
  const vLines = wrapText(d.verdict, w - 140).slice(0, 3);
  const vTop = vy + (100 - vLines.length * 28) / 2 + 14;
  vLines.forEach((ln, i) => text(ln, x + 72, vTop + i * 28, { size: 19, color: C.ink2 }));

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
  paperSurface(x, y, w, h);
  paperLabel('无尽测试结算', x + 48, y + 67, 30, w - 96);
  text(`${test.reason === 'dead' ? '角色阵亡' : '主动结束'} · ${d.stageTopic}`, x + 48, y + 108,
    { size: 16, color: accent, maxW: w - 96 });
  const stats = [
    [String(test.kills), '击败怪物'], [acc, '首次作答正确率'],
    [`${test.firstCorrect} / ${test.answered}`, '首答正确数'], [`${test.answered} / ${test.total}`, '题目覆盖'],
  ];
  stats.forEach(([value, label], i) => {
    const sx = x + 48 + i * ((w - 96) / stats.length);
    text(value, sx, y + 176, { size: 34, weight: 800, color: C.ink });
    text(label, sx, y + 216, { size: 18, color: C.dim });
  });
  text('重复题可以继续驱动战斗，但不计入测试成绩。', x + 48, y + 262, { size: 17, color: C.dim });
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

  paperFace(x, y, w, 208, ARCHIVE.row, withAlpha(C.lineHi, 0.5));
  const left = x + 24;
  const right = x + w - 24;
  text('本局经验', left, y + 30, { size: 19, color: C.ink2 });
  text(`+${earned} XP`, right, y + 32, { size: 29, color: C.gold, weight: 700, align: 'right' });
  text(earned ? breakdown.filter(([, n]) => n > 0).map(([label, n]) => `${label} +${n}`).join('  ·  ')
    : '作答或推进楼层，就能积累经验', left, y + 64, { size: 16, color: C.dim, maxW: w - 48 });
  drawGrowthMeter(left, y + 108, w - 48, progress);
  text(headline, left, y + (unlocked.length === 1 ? 155 : 167), { size: 17, color: count ? C.gold : C.ink2, maxW: w - 246 });
  if (unlocked.length === 1) {
    text(unlocked[0].ids.map(id => defOf(id).name).join('、'), left, y + 180,
      { size: 16, color: C.dim, maxW: w - 246 });
  }
  action(right - 166, y + 146, 166, 42, '查看成长档案', () => { G.panel = { k: 'growth', from: d }; });
}
