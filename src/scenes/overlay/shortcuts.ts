import { VH, VW } from '../../gfx/canvas';
import { paperFace } from '../../gfx/foreground';
import { ARCHIVE, C, CONTROL, PRINT } from '../../gfx/theme';
import { action, cutRule, text } from '../../gfx/ui';
import { hover, onClick } from '../../input';
import { bindingName, resetBindings, shortcuts } from '../shortcuts';
import { menuFace } from './common';
import { workbench } from './workbench';

export function drawShortcutSettings(state: { editing?: string; note?: string }) {
  const w = 1184, h = 736, x = (VW - w) / 2, y = (VH - h) / 2;
  workbench(x, y, w, h, '快捷键', 'keyboard', { sub: '点击操作后按新键，修改自动保存。' });
  const groups = [
    { title: '手牌（从左到右）', items: shortcuts.slice(0, 10), left: x + 40, width: 448, columns: 2, pitch: 86 },
    { title: '战斗与答题', items: shortcuts.slice(10, 18), left: x + 514, width: 306, columns: 1, pitch: 54 },
    { title: '查看与导航', items: shortcuts.slice(18), left: x + 846, width: 298, columns: 1, pitch: 86 },
  ];
  groups.forEach(group => {
    const { left: start, title, width, items, pitch, columns } = group;
    text(title, start + 4, y + 141, { size: 21, color: PRINT.parchment, weight: 700 });
    cutRule(start, y + 166, width, ARCHIVE.rim);
    const cell = (width + 12) / columns - 12;
    const height = pitch - 9;
    items.forEach(({ id, name }, i) => {
      const left = start + i % columns * (cell + 12);
      const top = y + 180 + Math.floor(i / columns) * pitch, active = state.editing === id;
      const lit = hover(left, top, cell, height);
      const mid = top + height / 2;
      const keyW = columns === 2 ? 76 : 100;
      const warning = active && state.note;
      const stacked = warning && columns === 2;
      if (warning) paperFace(left, top, cell, height, CONTROL.danger.fill, CONTROL.danger.edge);
      else menuFace(left, top, cell, height, lit, active);
      text(name, left + 14, mid - (stacked ? 14 : warning ? 10 : 0), { size: warning ? 16 : 18, weight: 600 });
      if (warning) text(warning, left + 14, mid + (stacked ? 17 : 10), { size: 15, color: CONTROL.danger.ink, maxW: stacked ? cell - 24 : cell - keyW - 27 });
      const keyX = left + cell - keyW - 9;
      const keyY = stacked ? mid - 14 : mid;
      paperFace(keyX, keyY - 17, keyW, 34, active ? ARCHIVE.paper : ARCHIVE.selected, active ? PRINT.brass : ARCHIVE.edge);
      text(active ? '请按键' : bindingName(id), keyX + keyW / 2, keyY,
        { size: 17, weight: 700, align: 'center', maxW: keyW - 8, color: active ? ARCHIVE.ink : C.ink });
      onClick(left, top, cell, height, () => {
        state.editing = active ? undefined : id;
        state.note = '';
      }, '改键:' + id);
    });
  });
  cutRule(x + 40, y + 632, w - 80, C.goldDim);
  text(state.editing ? 'Delete 清除 · Esc 取消' : state.note || 'Esc 返回',
    x + 44, y + 682, { size: 19, color: state.note ? C.numRule : C.ink2 });
  action(x + w - 210, y + 658, 166, 48, '恢复默认', resetBindings);
}
