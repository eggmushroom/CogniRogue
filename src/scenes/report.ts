import { VW, VH } from '../gfx/canvas';
import { ARCHIVE, C, FONT_NUM } from '../gfx/theme';
import { action, cutRule, paperLabel, text } from '../gfx/ui';
import { paperFace, paperSurface } from '../gfx/foreground';
import { growthLevel } from '../core/cards';
import { G } from '../core/infra/state';
import { backToTitle, restart, startStudy } from '../core/journey';
import { bankSnapshot } from '../core/library';
import type { ReportData } from '../core/model';
import { downloadStudySnapshot } from './studyio';

export function drawReport(d: ReportData) {
  const w = 920, h = 440;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + 40, right = x + w - 40, content = right - left;
  const total = d.runOk + d.runBad;
  const acc = total ? String(Math.round(d.runOk / total * 100)) + '%' : '—';
  const test = d.test;
  const title = test ? '无尽测试结算'
    : d.practice ? (d.win ? '复习完成' : '复习未通过')
      : d.win ? '通关' : '本局结束';
  const topic = d.study ? '' : d.stageTopic;
  const testResult = test ? (test.reason === 'dead' ? '角色阵亡' : '主动结束') : '';
  const subtitle = [testResult, topic].filter(Boolean).join(' · ');

  paperSurface(x, y, w, h);
  paperLabel(title, left, y + 56, 30, content);
  if (subtitle) text(subtitle, left, y + 98, { size: 16, color: C.ink2, maxW: content });
  cutRule(left, y + 124, content);

  const stats: [string, string][] = test ? [
    [String(test.kills), '击败怪物'],
    [test.answered ? String(Math.round(100 * test.firstCorrect / test.answered)) + '%' : '—', '首次作答正确率'],
    [test.answered + ' / ' + test.total, '题目覆盖'],
  ] : [
    ['第 ' + d.floor + ' 层', '本局进度'],
    [acc, '正确率'],
    [d.study ? String(d.study.remaining) : String(total), d.study ? '题未掌握' : '作答题数'],
  ];
  stats.forEach(([value, label], i) => {
    const sx = left + i * content / stats.length;
    text(value, sx, y + 177, { size: 36, weight: 700, color: C.ink, family: value.includes('层') ? undefined : FONT_NUM });
    text(label, sx, y + 217, { size: 16, color: C.dim });
  });

  const earned = d.growth.total - d.growth.before;
  const level = growthLevel(d.growth.total).level;
  const leveledUp = level > growthLevel(d.growth.before).level;
  paperFace(left, y + 256, content, 64, ARCHIVE.inset, ARCHIVE.edge);
  text('本局经验', left + 20, y + 288, { size: 17, color: C.ink2 });
  text('+' + earned + ' XP', left + 116, y + 288, { size: 24, weight: 700, color: C.gold, family: FONT_NUM });
  if (leveledUp) text('升至 Lv. ' + level, left + 280, y + 288, { size: 17, color: C.gold });
  action(right - 168, y + 268, 156, 40, '查看成长档案', () => { G.panel = { k: 'growth', from: d }; }, 'ghost', { size: 16 });

  const footer = y + 352;
  action(left, footer, 128, 48, '导出错题', () => downloadStudySnapshot(d.bankId), 'ghost', { size: 16 });
  if (!test && d.powers.length) {
    action(left + 140, footer, 112, 48, '宝物', () => { G.panel = { k: 'relics', from: d }; }, 'ghost', { size: 16 });
  }
  action(right - 328, footer, 152, 48, '回到首页', backToTitle);
  if (d.study && d.study.remaining > 0) {
    const unavailable = !bankSnapshot(d.bankId);
    action(right - 160, footer, 160, 48, '继续学习', () => { startStudy(d.bankId); }, 'primary',
      unavailable ? { disabled: true, sub: '原题库暂不可用' } : {});
  } else {
    action(right - 160, footer, 160, 48, '再来一局', restart, 'primary');
  }
}
