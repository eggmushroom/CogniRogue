import { g } from './canvas';
import { ARCHIVE, C, FONT_NUM, UI_EDGE } from './theme';
import { cutRule, icon, text, type IconName } from './ui';
import { paperFace, paperSurface } from './foreground';

/** 书库战斗的界面层；卡面和立绘继续使用自己的材质与语义色。 */
export const BATTLE_UI = {
  edge: UI_EDGE.control,
  divider: UI_EDGE.divider,
  surface: ARCHIVE.inset,
  hover: ARCHIVE.hover,
  label: 18,
  figure: 22,
  detail: 17,
  icon: 16,
} as const;

export function choicePanel(x: number, y: number, w: number, h: number, lit: boolean) {
  paperFace(x, y, w, h, lit ? BATTLE_UI.hover : BATTLE_UI.surface, lit ? ARCHIVE.edge : BATTLE_UI.edge);
}

export function battleRule(x: number, y: number, w: number) {
  g.save();
  g.fillStyle = BATTLE_UI.divider;
  g.fillRect(x, y, w, 1);
  g.restore();
}

export function battleFigure(
  value: string | number, x: number, y: number,
  { align = 'left', color = C.ink, size = BATTLE_UI.figure }: { align?: CanvasTextAlign; color?: string; size?: number } = {},
) {
  text(String(value), x, y, { size, color, align, family: FONT_NUM, weight: 600 });
}

interface PileStyle {
  hover?: boolean;
  marker: IconName;
  count: number;
  landing?: number;
}

export function battlePile(x: number, y: number, w: number, h: number, style: PileStyle) {
  const { hover: lit, marker, count, landing = 0 } = style;
  const cy = y + h / 2;
  const fill = lit ? BATTLE_UI.hover : BATTLE_UI.surface;
  paperSurface(x, y, w, h, fill, true);
  if (landing > 0) cutRule(x + 12, y + h - 5, w - 24, C.gold, 0.68 * landing);
  icon(marker, x + 21, cy, 19, lit ? C.gold : C.ink2);
  battleFigure(count, x + w - 12, cy, { align: 'right', size: 22 });
}
