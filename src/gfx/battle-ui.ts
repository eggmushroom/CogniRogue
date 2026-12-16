import { g } from './canvas';
import { ARCHIVE, C, font, FONT_NUM, UI_EDGE } from './theme';
import { icon, text, type IconName } from './ui';
import { paperFace } from './foreground';

/** 书库战斗的界面层；卡面和立绘继续使用自己的材质与语义色。 */
export const BATTLE_UI = {
  edge: UI_EDGE.control,
  surface: ARCHIVE.inset,
  hover: ARCHIVE.hover,
  label: 18,
  figure: 22,
  detail: 17,
  icon: 16,
} as const;

export const optionLetter = (i: number) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[i] ?? String(i + 1);

/** 状态用小幅彩色剪影；角标压在轮廓右下方，留出左上方的识别区。 */
const emblems = {
  shield: ['M1 5L12 1L23 5V12Q22 19 12 24Q2 19 1 12Z', 'M5 8L12 5V20Q5 15 5 11Z'],
  attack: ['M11 1H22L15 10H21L5 24L9 14H3Z', 'M12 4H17L10 12H7Z'],
  edge: ['M1 20L5 11L21 1L17 15L9 22Z', 'M4 18L7 12L18 5L11 15Z'],
} as const;
const plates = new Map<string, Path2D>();
function plate(path: string) {
  let p = plates.get(path);
  if (!p) { p = new Path2D(path); plates.set(path, p); }
  return p;
}

export type StatusIcon = IconName | 'edge';

export function statusBadge(mark: StatusIcon, color: string, value: string, x: number, y: number, w: number, h: number) {
  const size = Math.min(19, w - 3);
  const left = x + 1;
  const ink = '#1b1716';
  g.save();
  g.lineJoin = 'round';
  if (mark === 'shield' || mark === 'attack' || mark === 'edge') {
    const [shape, shine] = emblems[mark];
    g.save();
    g.translate(left, y);
    g.scale(size / 24, size / 24);
    g.lineWidth = 3;
    g.strokeStyle = ink;
    g.stroke(plate(shape));
    g.fillStyle = mark === 'shield' ? '#5199b9' : mark === 'attack' ? '#d95b41' : '#ed9138';
    g.fill(plate(shape));
    g.lineWidth = 1.3;
    g.strokeStyle = mark === 'shield' ? '#c4f2ff' : '#ffe0a1';
    g.stroke(plate(shape));
    g.fillStyle = mark === 'shield' ? '#b3e3ed' : '#fff2c0';
    g.fill(plate(shine));
    g.restore();
  } else {
    g.save();
    g.shadowColor = ink; g.shadowBlur = 3; g.shadowOffsetY = 1;
    icon(mark, left + size / 2, y + size / 2, size * .7, color);
    g.restore();
  }
  g.font = font(value.length > 2 ? 14 : 16, 700, FONT_NUM);
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  const width = Math.min(w - 2, Math.ceil(g.measureText(value).width));
  const right = x + w - 1.5;
  const baseline = y + h - 7;
  g.lineWidth = 3.5;
  g.strokeStyle = ink;
  g.strokeText(value, right, baseline, width);
  g.fillStyle = '#fff2ce';
  g.fillText(value, right, baseline, width);
  g.restore();
}

export function choicePanel(x: number, y: number, w: number, h: number, lit: boolean) {
  paperFace(x, y, w, h, lit ? BATTLE_UI.hover : BATTLE_UI.surface, lit ? ARCHIVE.edge : BATTLE_UI.edge);
}

export function battleFigure(
  value: string | number, x: number, y: number,
  { align = 'left', color = C.ink, size = BATTLE_UI.figure }: { align?: CanvasTextAlign; color?: string; size?: number } = {},
) {
  text(String(value), x, y, { size, color, align, family: FONT_NUM, weight: 600 });
}
