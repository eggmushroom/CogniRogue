import { g } from './canvas';
import { paperGrain } from './paper-grain';
import { cutOutline, paperFace, paperSurface } from './foreground';
import { cut, dot, inkAccent, layer, line, printPlate, rivet } from './creature-paper';
import { CARD_PAPER, CONTROL, CONTROL_FOCUS, PRINT, withAlpha } from './theme';
import { drawArtIcon, type ArtIconName } from './art/icons';
import { locationPin } from './art/route';
import { reduceMotion } from './motion';
import { pointer } from '../input';

export type ControlTone = keyof typeof CONTROL;

export const holding = (lit: boolean) => lit && pointer.down && pointer.dragDist < 8;
export const pressOffset = (lit: boolean) => holding(lit) && !reduceMotion() ? 2 : 0;

/** 面板和世界坐标公用同一个按键面。按下时仅换色，文字和轮廓保持原位。 */
export function controlFace(x: number, y: number, w: number, h: number,
  tone: ControlTone, lit: boolean, floating = false, contentWidth = 0,
) {
  const disabled = tone === 'disabled';
  const pressed = !disabled && holding(lit);
  const paper = tone === 'primary';
  const style = CONTROL[tone];
  const fill = pressed ? style.down : lit ? style.hover : style.fill;
  const rim = lit && !disabled ? CONTROL_FOCUS : style.edge;
  const top = y;
  if (floating && !disabled) paperSurface(x, top, w, h, fill, true, rim);
  else paperFace(x, top, w, h, fill, rim, 0, !disabled);
  if (disabled) return top;
  g.save();
  g.beginPath();
  cutOutline(g, x + 3.5, top + 3.5, w - 7, h - 7);
  g.strokeStyle = paper ? withAlpha(CARD_PAPER.brass, .55) : withAlpha(rim, lit ? .46 : .22);
  g.lineWidth = 1;
  g.stroke();
  if (w >= 144 && h >= 40 && w - contentWidth >= 44) {
    const scale = Math.min(1.95, h / 29);
    for (const side of [-1, 1]) {
      layer(side < 0 ? x + w - 10 : x + 10, top + h / 2, 0, () => {
        line('M-3 -7V-4L1 0L-3 4V7', paper ? '#906339' : '#b28b59', 1);
        layer(0, 0, 0, rivet, 1.25, 1.25);
      }, side * scale, scale);
    }
  }
  g.restore();
  return top;
}

/** 箭头压在行进端，返回时整块铭牌镜像，文字保持正向。 */
export function routeButton(x: number, y: number, w: number, h: number, back: boolean, tone: ControlTone, lit: boolean) {
  const top = y;
  const style = CONTROL[tone];
  const paper = tone === 'primary';
  const rim = lit ? CONTROL_FOCUS : style.edge;
  const face = holding(lit) ? style.down : lit ? style.hover : style.fill;
  const k = h / 48;
  const end = w / k;
  layer(back ? x + w : x, top, 0, () => {
    const shape = new Path2D(`M8 1H${end - 22}L${end} 24L${end - 22} 47H8L0 39V9Z`);
    g.lineJoin = 'round';
    g.fillStyle = face;
    g.fill(shape);
    g.strokeStyle = rim;
    g.lineWidth = 1.2;
    g.stroke(shape);
    if (tone === 'disabled') {
      line(`M${end - 26} 15L${end - 17} 24L${end - 26} 33`, style.ink, 2);
      return;
    }
    g.save();
    g.clip(shape);
    g.fillStyle = paperGrain(g);
    g.globalAlpha *= .46;
    g.fillRect(0, 0, end, 48);
    g.restore();
    g.strokeStyle = withAlpha(paper ? '#794d27' : '#ffe8b4', .5);
    g.lineWidth = 1.1;
    g.stroke(new Path2D(`M21 6H${end - 25}L${end - 8} 24L${end - 25} 42H21`));
    cut('M1 10L9 2H17L12 15V33L17 46H9L1 38Z', '#a46d40', '#f5d490', 1.5);
    layer(7, 24, 0, rivet, 1.5, 1.5);
    layer(end - 26, 24, 0, () => {
      cut('M-11 -13H-4L9 0L-4 13H-11L1 0Z', paper ? '#345752' : '#e2ac62', '#ffdda2', 1.4);
      line('M-16 -8L-8 0L-16 8', rim, 2.2);
    });
  }, back ? -k : k, k);
  return top;
}

/** 音量刻度按固定轨道落点，避免拖拽时细刻度挤过滑块。 */
export function fader(x: number, cy: number, width: number, value: number, enabled: boolean, lit: boolean) {
  const travel = width * value / 100;
  g.save();
  g.fillStyle = '#120f0b';
  g.fillRect(x - 2, cy - 5, width + 4, 10);
  g.fillStyle = '#5f5346';
  g.fillRect(x, cy - 3, width, 6);
  g.fillStyle = enabled ? '#77b7a5' : '#948d80';
  g.fillRect(x, cy - 3, travel, 6);
  g.fillStyle = enabled ? '#dec08b' : '#958971';
  for (let tick = 0; tick <= 20; tick++) {
    const major = tick % 5 === 0;
    g.fillRect(x + tick * width / 20, cy + 9, major ? 2 : 1, major ? 8 : 4);
  }
  layer(x + travel, cy, 0, () => {
    cut('M-11 -11L-7 -15H7L11 -11V10L0 17L-11 10Z',
      !enabled ? '#978c75' : lit ? '#f5da98' : '#ca9455', '#fff0ba', 2);
    line('M-4 -8V6M0 -8V9M4 -8V6', '#67452c', 1.7);
  });
  g.restore();
}

export function switchPlate(x: number, cy: number, on: boolean, lit: boolean) {
  const rim = lit ? CONTROL_FOCUS : on ? CONTROL.selected.edge : CONTROL.ghost.edge;
  paperFace(x, cy - 16, 74, 32, on ? CONTROL.selected.fill : CONTROL.ghost.fill, rim);
  layer(x + (on ? 56 : 18), cy, 0, () => {
    cut(dot(0, 0, 12), on ? '#e1b06d' : '#a39986', lit ? '#fff6cb' : '#e3c99a', 1.6);
    line(dot(0, 0, 8), '#795b40', 1.3);
    line('M-4 4L4 -4', '#443428', 2.3);
  });
}

/** 首页工具用同一组印色和线宽，保留小尺寸下的负形。 */
function toolPrint(mark: ArtIconName) {
  const sheet = '#e8cea0';
  if (mark === 'settings') {
    for (let i = 0; i < 8; i++) layer(0, 0, i * Math.PI / 4, () => {
      cut('M-3 -10L-2.3 -15H2.3L3 -10Z', PRINT.brass, sheet, 1.1);
    });
    cut(dot(0, 0, 11.5), '#bf854d', sheet, 1.6);
    cut(dot(0, 0, 6.5), '#315653', '#f8df9e', 1.5);
    line('M-3 2L3 -2', PRINT.ward, 2);
  } else if (mark === 'tasks') {
    cut('M-15 -10H-4L0 -6H14V10H-15Z', '#ae723e', sheet, 1.7);
    cut('M-11 -3L10 -9L13 6H-11Z', sheet, '#ffefcf', 1.5);
    cut('M-16 -2H16L13 12H-13Z', '#4c8178', PRINT.ward, 1.7);
    line('M-5 3H5', sheet, 2.2);
  } else if (mark === 'records') {
    cut('M-12 -13L9 -14L12 -11V13L-11 14Z', '#995740', sheet, 1.6);
    cut('M-8 -12H10V10H-8Z', sheet, '#ffefc9', 1.5);
    line('M-4 -5H6M-4 0H6M-4 5H2', '#745337', 1.6);
    inkAccent('M1 -14H6V-7L3 -9L1 -7Z', '#37605c');
    line('M-14 -7H-9M-14 0H-9M-14 7H-9', PRINT.brass, 2);
  } else if (mark === 'mapPin') {
    layer(0, -2, 0, locationPin, .87, .87);
  }
}

export function toolIcon(mark: ArtIconName, cx: number, cy: number, size: number, ink: string) {
  if (mark === 'settings' || mark === 'tasks' || mark === 'records' || mark === 'mapPin') {
    layer(cx, cy, 0, () => printPlate('tool:' + mark, 38, 38, () => toolPrint(mark)), size / 32, size / 32);
  } else drawArtIcon(mark, cx, cy, size, ink);
}
