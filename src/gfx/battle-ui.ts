import { g } from './canvas';
import { C, FONT_NUM, PRESS, withAlpha } from './theme';
import { cutRule, icon, panel, text, type IconName } from './ui';

/** 书库战斗的界面层；卡面和立绘继续使用自己的材质与语义色。 */
export const BATTLE_UI = {
  edge: withAlpha(C.ink, 0.16),
  divider: withAlpha(C.ink, 0.12),
  surface: PRESS.sheet,
  raised: C.panel,
  hover: C.panelHi,
  radius: 3,
  label: 18,
  figure: 22,
  detail: 15,
  icon: 16,
} as const;

export function battleRule(x: number, y: number, w: number) {
  g.save();
  g.fillStyle = BATTLE_UI.divider;
  g.fillRect(x, y, w, 1);
  g.restore();
}

/** 全宽栏是一张连续的纸面，不额外给每项读数加框。 */
export function battleRail(x: number, y: number, w: number, h: number) {
  g.save();
  g.fillStyle = PRESS.sheet;
  g.fillRect(x, y, w, h);
  battleRule(x, y + h - 1, w);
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
  engraved?: boolean;
}

export function battlePile(x: number, y: number, w: number, h: number, label: string, style: PileStyle) {
  const { hover: lit, marker, count, landing = 0, engraved } = style;
  const cy = y + h / 2;
  panel(x, y, w, h, {
    fill: lit ? BATTLE_UI.hover : engraved ? BATTLE_UI.surface : BATTLE_UI.raised,
    stroke: engraved ? withAlpha(C.gold, lit ? 0.65 : 0.26) : lit ? withAlpha(C.ink, 0.36) : BATTLE_UI.edge,
  });
  if (engraved) cutRule(x + 8, y + h - 5, w - 16, C.gold, lit ? 0.55 : 0.26);
  if (landing > 0) cutRule(x + 12, y + h - 5, w - 24, C.gold, 0.68 * landing);
  icon(marker, x + (engraved ? 16 : 20), cy, BATTLE_UI.icon, C.dim);
  text(label, x + (engraved ? 30 : 38), cy, { size: BATTLE_UI.label, color: C.ink2, weight: engraved ? 600 : 400 });
  battleFigure(count, x + w - 12, cy, { align: 'right', size: 18 });
}

/** 朱砂只保留给当前主动作，次操作用轻描边，锁定时不再画成按钮。 */
export function battleCommand(
  x: number, y: number, w: number, h: number, label: string, primary: boolean, ready: boolean, lit: boolean,
) {
  if (primary && ready) {
    panel(x, y, w, h, { fill: lit ? PRESS.vermilionHi : PRESS.vermilion, stroke: 'none' });
  } else if (ready) {
    panel(x, y, w, h, { fill: lit ? BATTLE_UI.hover : withAlpha(PRESS.sheet, 0.55), stroke: BATTLE_UI.edge });
  }
  text(label, x + w / 2, y + h / 2, {
    align: 'center', size: 20, weight: primary && ready ? 600 : 400,
    color: primary && ready ? C.ink : lit ? C.ink2 : C.dim,
  });
}
