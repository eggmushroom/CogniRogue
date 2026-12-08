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
export function drawExitControl(left: number, top: number, width: number, exit: ExitAction | null, menu = true) {
  if (!exit) return;
  const back = exit.kind === 'back';
  const w = back || menu ? 40 : 32;
  const inset = menu ? 20 : 16;
  const x = back || exit.side === 'left' ? left + inset : left + width - inset - w;
  const y = top + (menu ? 24 : 16);
  const lit = hover(x, y, w, w);
  const color = lit ? C.ink : C.ink2;
  const edge = lit ? UI_EDGE.hover : UI_EDGE.control;
  paperFace(x, y, w, w, lit ? ARCHIVE.hover : ARCHIVE.inset, edge, 1);
  drawArtIcon(back ? 'back' : 'close', x + w / 2, y + w / 2, back ? 20 : 18, color);
  onClick(x, y, w, w, exit.run, back ? '返回' : '×');
}
