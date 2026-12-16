import { g } from './canvas';
import { cut, inkAccent, layer, line, printPlate as plate, rivet } from './creature-paper';
import { PRINT as P, FONT_NUM, FONT_TITLE } from './theme';
import { text } from './ui';
import { reduceMotion } from './motion';

// 图稿和战斗热区共用尺寸。以部件中心为原点，数字另画，不缓存局内状态。
export const DOCK = {
  radius: 50,
  pile: { w: 106, h: 88 },
  command: { w: 192, h: 64 },
} as const;
const cream = '#f5e5bf', brass = P.brass, dark = P.ink;

function disc(x: number, y: number, r: number, fill: string, stroke: string, weight: number) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = fill; g.fill();
  g.lineWidth = weight; g.strokeStyle = stroke; g.stroke();
}

function figure(value: string | number, x: number, y: number, size: number, color = cream) {
  text(String(value), x, y, { size, family: FONT_NUM, weight: 700, color, align: 'center' });
}

function instrument(lit: boolean) {
  disc(0, 3, 46, '#614532', dark, 3);
  cut('M-51 -7L-46 -12H46L51 -7V8L46 13H-46L-51 8Z', '#936749', cream, 2);
  disc(0, 0, 45, lit ? '#efc889' : brass, dark, 2.5);
  line('M-42 0A42 42 0 0 1 26 -33', cream, 2);
  line('M42 0A42 42 0 0 1 -20 37', '#805233', 2.5);
  disc(0, 0, 38, '#1c282a', dark, 2);
  disc(0, 0, 24, '#253438', '#786a4f', 1.2);
  inkAccent('M-22 -8Q-12 -27 11 -20L-14 16Q-23 9 -22 -8', '#ffffff0c');
  for (const side of [-1, 1]) layer(side * 46, 0, 0, rivet, 1.55, 1.55);
  cut('M-17 31L-9 24H9L17 31L8 43H-8Z', '#745038', cream, 1.6);
  inkAccent('M0 24L-7 34H-1L-3 42L7 30H1L4 24Z', '#ffda82');
}

export function staminaDial(x: number, y: number, value: number, max: number, lit: boolean) {
  g.save();
  g.translate(x, y);
  plate('dial' + lit, 106, 100, () => instrument(lit));
  // 以闪电铭牌为下止点。空槽仍然可见，剩最后一点时同时改变数字与刻度。
  const low = value <= 1;
  const step = Math.PI * 1.48 / max;
  for (let i = 0; i < max; i++) {
    const start = Math.PI * .76 + i * step;
    const end = start + step - .055;
    g.beginPath(); g.arc(0, 0, 31, start + .055, end);
    g.lineWidth = 9; g.strokeStyle = i >= value ? '#494540' : low ? '#ee8760' : '#73bfb3'; g.stroke();
    if (i < value) {
      g.beginPath(); g.arc(0, 0, 34, start + .055, end);
      g.lineWidth = 2; g.strokeStyle = low ? '#ffc390' : '#c8f4de'; g.stroke();
    }
  }
  figure(`${value}/${max}`, 0, 0, 23, low ? '#ffa07b' : cream);
  g.restore();
}

type Pile = 'draw' | 'discard';
const card = 'M-24 -34H22L28 -28V30L24 34H-22L-28 28V-30Z';
const border = 'M-20 -29H19L23 -25V25L19 29H-19L-23 25V-26Z';

function pileArt(kind: Pile, depth: number) {
  const draw = kind === 'draw';
  const ink = draw ? '#315e65' : '#894736';
  const accent = draw ? '#94cfca' : '#ffb487';
  const side = draw ? -1 : 1;
  for (let i = depth - 1; i > 0; i--) {
    layer(side * i * 4, i * 3, side * i * .09, () => {
      cut(card, '#cfb890', cream, 2);
      line(border, ink, 3);
    });
  }
  if (!depth) {
    cut(card, '#514a40', '#b69770', 1.8, .35);
    cut(border, '#242624', '#1b1715', 1.6, .32);
    line('M-23 21L-19 26H18L22 22V-19', '#94816a', 1.5);
    line('M-12 -23H-17V-18M12 -23H17V-18M-12 22H-17V17M12 22H17V17', '#998a71', 1.4);
    disc(0, 0, 15, '#31312d', '#776854', 1.6);
  } else {
    cut(card, '#dbc8a1', cream, 2.2);
    cut(border, ink, accent, 1.6, .4);
    line('M-8 -24H-16L-19 -21V-12M8 -24H16L19 -21V-12M-19 12V21L-16 24H-8M19 12V21L16 24H8', cream, 1.4);
    line('M-22 0L0 -27L22 0L0 27Z', accent, 1.2);
    disc(0, 0, 15, ink, cream, 1.4);
  }
  layer(0, 0, draw ? 0 : Math.PI, () => {
    inkAccent('M0 -11L10 2L3 -1V9L0 12L-3 9V-1L-10 2Z', depth ? cream : '#bbad97');
  });
}

interface PileStyle {
  marker: Pile;
  count: number;
  landing?: number;
  hover?: boolean;
  pressed?: boolean;
}

export function battlePile(x: number, y: number, w: number, h: number, style: PileStyle) {
  const { marker, count, landing = 0, hover, pressed } = style;
  const depth = Math.min(3, count);
  const side = marker === 'draw' ? -1 : 1;
  const lift = reduceMotion() ? 0 : pressed ? 2 : hover ? -4 : 2 * landing;
  g.save();
  g.translate(x + w / 2, y + h / 2);
  layer(0, lift - 2, side * .14, () => {
    if (hover) line(card, P.ward, 6);
    plate(marker + depth, 100, 100, () => pileArt(marker, depth));
  });
  const cx = -side * 28;
  disc(cx, 22, 18, '#202324', dark, 3);
  disc(cx, 22, 16.5, landing ? '#674126' : '#202324', hover ? P.ward : brass, 2.5);
  figure(count, cx, 22, count >= 100 ? 15 : 22, landing ? '#ffda8d' : cream);
  g.restore();
}

const key = 'M-87 -20L-77 -27H68L91 -5V3L68 24H-77L-87 15Z';
function commandKey(submit: boolean, lit: boolean) {
  const rim = lit ? '#ffe7ab' : brass;
  cut(key, rim, cream, 2.3, .14);
  cut('M-80 -16L-73 -21H65L84 -1L65 18H-73L-80 12Z',
    submit ? (lit ? '#ffdb86' : '#edb95f') : (lit ? '#456569' : '#304548'), rim, 1.7, .13);
  const ink = submit ? '#674226' : '#d7c59f';
  line('M64 -10L74 0L64 10', ink, 3);
  line('M57 -10L67 0L57 10', ink, 1.5);
  // 左端铰座：闲置时显示沙漏，选牌时改为本次的张数。
  disc(-65, -2, 26, '#a77348', dark, 2.6);
  disc(-65, -2, 22, '#1f2c2e', rim, 3);
  if (!submit) {
    cut('M-75 -15H-55V-11L-62 -2L-55 7V11H-75V7L-68 -2L-75 -11Z', '#7a9b94', cream, 1.6);
    inkAccent('M-71 -10H-59L-65 -3Z M-73 9L-65 2L-57 9Z', '#ffdb84');
    line('M-76 -16H-54M-76 12H-54', rim, 3);
  }
}

export function turnKey(x: number, y: number, w: number, h: number, label: string,
  selected: number, ready: boolean, lit: boolean, pressed: boolean) {
  const submit = selected > 0;
  g.save();
  g.translate(x + w / 2, y + h / 2);
  if (!ready) g.globalAlpha *= .58;
  layer(0, 6, 0, () => cut(key, '#684430', '#b68955', 2.5, .18));
  if (!reduceMotion()) g.translate(0, pressed ? 4 : lit ? -2 : 0);
  plate('key' + submit + lit, w, h, () => commandKey(submit, lit));
  if (submit) {
    const digits = String(selected).length;
    figure(selected, -72, -2, digits > 1 ? 16 : 22, '#ffda89');
    text('张', -56, -1, { size: 13, weight: 600, color: cream, align: 'center' });
  }
  text(label, 9, -1, { size: 21, family: FONT_TITLE, weight: 700, align: 'center', color: submit ? '#382616' : cream });
  g.restore();
}
