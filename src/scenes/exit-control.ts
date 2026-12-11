import { drawArtIcon } from '../gfx/art/icons';
import { ARCHIVE, C, UI_EDGE } from '../gfx/theme';
import { paperFace } from '../gfx/foreground';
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
  const color = lit ? C.ink : C.ink2;
  const edge = lit ? UI_EDGE.hover : UI_EDGE.control;
  paperFace(x, y, w, w, lit ? ARCHIVE.hover : ARCHIVE.inset, edge, 1);
  drawArtIcon(back ? 'back' : 'close', x + w / 2, y + w / 2, back ? 20 : 18, color);
  onClick(x, y, w, w, exit.run, back ? '返回' : '×');
}
