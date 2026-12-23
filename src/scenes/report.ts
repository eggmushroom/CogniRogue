import { g, VW, VH } from '../gfx/canvas';
import { ARCHIVE, C, FONT_NUM } from '../gfx/theme';
import { action, BTN_H, text } from '../gfx/ui';
import { paperFace } from '../gfx/foreground';
import { growthLevel } from '../core/cards';
import { G } from '../core/infra/state';
import { backToTitle, restart, startGameOnlyRun, startStudy } from '../core/journey';
import { bankSnapshot } from '../core/library';
import type { ReportData } from '../core/model';
import { downloadStudySnapshot } from './studyio';
import { menuFrame, MENU_PAD, PANEL_W } from './overlay/common';

export function drawReport(d: ReportData) {
  const w = PANEL_W.menu, h = d.gameOnly ? 340 : 440;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + MENU_PAD, right = x + w - MENU_PAD, content = right - left;
  const total = d.runOk + d.runBad;
  const acc = total ? String(Math.round(d.runOk / total * 100)) + '%' : '—';
  const test = d.test;
  const title = test ? '无尽测试结算'
    : d.practice ? (d.win ? '复习完成' : '复习未通过')
      : d.win ? '通关' : '本局结束';
  const topic = d.study ? '' : d.stageTopic;
  const testResult = test ? (test.reason === 'dead' ? '角色阵亡' : '主动结束') : '';
  const subtitle = [testResult, topic].filter(Boolean).join(' · ');

  // 结算面板和其他菜单面板共用 menuFrame：标题、副标题、分隔线的位置不再各画各的。
  menuFrame(x, y, w, h, title, { icon: d.win ? 'crown' : 'records', sub: subtitle || undefined });

  const stats: [string, string][] = d.gameOnly ? [
    ['第 ' + d.floor + ' 层', '本局进度'],
    [String(d.gameOnly.deckSize), '牌组张数'],
    [String(d.powers.length), '宝物数量'],
  ] : test ? [
    [String(test.kills), '击败怪物'],
    [test.answered ? String(Math.round(100 * test.firstCorrect / test.answered)) + '%' : '—', '首次作答正确率'],
    [test.answered + ' / ' + test.total, '题目覆盖'],
  ] : [
    ['第 ' + d.floor + ' 层', '本局进度'],
    [acc, '正确率'],
    [d.study ? String(d.study.remaining) : String(total), d.study ? '未掌握题数' : '作答题数'],
  ];
  const col = content / stats.length;
  paperFace(left, y + 118, content, 110, ARCHIVE.inset, ARCHIVE.edge);
  stats.forEach(([value, label], i) => {
    const cx = left + (i + .5) * col;
    if (i) {
      g.save();
      g.fillStyle = ARCHIVE.edge;
      g.fillRect(cx - col / 2, y + 140, 1, 64);
      g.restore();
    }
    text(value, cx, y + 157, { size: 34, weight: 700, align: 'center', color: i === 1 ? C.numRule : C.ink,
      family: value.includes('层') ? undefined : FONT_NUM, maxW: col - 24 });
    text(label, cx, y + 199, { size: 17, color: C.ink2, align: 'center' });
  });

  const footer = y + h - 84;
  if (!d.gameOnly) {
    const earned = d.growth.total - d.growth.before;
    const level = growthLevel(d.growth.total).level;
    const leveledUp = level > growthLevel(d.growth.before).level;
    paperFace(left, y + 240, content, 66, ARCHIVE.panel, ARCHIVE.edge);
    text('本局经验', left + 20, y + 272, { size: 17, color: C.ink2 });
    text('+' + earned + ' XP', left + 116, y + 272, { size: 24, weight: 700, color: C.gold, family: FONT_NUM });
    if (leveledUp) text('升至 Lv. ' + level, left + 280, y + 272, { size: 17, color: C.gold });
    action(right - 168, y + 250, 156, BTN_H, '查看成长档案', () => { G.panel = { k: 'growth', from: d }; }, 'ghost', { size: 16 });
    action(left, footer, 128, BTN_H, '导出错题', () => downloadStudySnapshot(d.bankId), 'ghost', { size: 16 });
  }
  if (!test && d.powers.length) {
    const relicsX = d.gameOnly ? left : left + 140;
    action(relicsX, footer, 112, BTN_H, '宝物', () => { G.panel = { k: 'relics', from: d }; }, 'ghost', { size: 16 });
  }
  action(right - 328, footer, 152, BTN_H, '回到首页', backToTitle);
  if (d.study && d.study.remaining > 0) {
    const unavailable = !bankSnapshot(d.bankId);
    action(right - 160, footer, 160, BTN_H, '继续学习', () => { startStudy(d.bankId); }, 'primary',
      unavailable ? { disabled: true, sub: '原题库暂不可用' } : {});
  } else {
    action(right - 160, footer, 160, BTN_H, '再来一局', d.gameOnly ? startGameOnlyRun : restart, 'primary');
  }
}
