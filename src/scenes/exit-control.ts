import { drawArtIcon } from '../gfx/art/icons';
import { C, CONTROL } from '../gfx/theme';
import { controlFace } from '../gfx/controls';
import { hover, onClick } from '../input';

export interface ExitAction {
  kind: 'back' | 'close';
  side?: 'left';
  run: () => void;
}

// Navigation polish informed by Unslop by Damir Sokolovsky (CC BY 4.0).
export function drawExitControl(left: number, top: number, width: number, exit: ExitAction | null) {
  if (!exit) return;
  const back = exit.kind === 'back';
  // 两个面板家族共用同一套几何：40×40、距边 20、顶边下 24。
  // 之前菜单面板是 40×40 / 20 / 24，box 面板是 40×40 或 32×32 / 16 / 16。
  const w = 40;
  const inset = 20;
  const x = back || exit.side === 'left' ? left + inset : left + width - inset - w;
  const y = top + 24;
  const lit = hover(x, y, w, w);
  const topY = controlFace(x, y, w, w, !back && lit ? 'danger' : 'ghost', lit);
  drawArtIcon(back ? 'back' : 'close', x + w / 2, topY + w / 2, back ? 30 : 25, back ? lit ? C.numRule : C.gold : lit ? CONTROL.danger.ink : C.ink);
  onClick(x, y, w, w, exit.run, back ? '返回' : '×');
}
