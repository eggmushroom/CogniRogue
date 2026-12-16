import { g } from '../canvas';
import { cut, dot, inkAccent, layer, line, printPlate, rivet } from '../creature-paper';
import { ARCHIVE, PRINT as P } from '../theme';
import { paperGrain } from '../paper-grain';

const ivory = '#f4e4bc';
const copper = '#a5683c';
const brass = P.brass;

// 资源牌和导航沿用同一组版画印色。每枚图的落点在中心，四周留出铆钉和纸边的余量。
function heart() {
  const gem = 'M0 14L-15 0V-8L-10 -13H-4L0 -9L4 -13H10L15 -8V0Z';
  line(gem, P.ink, 5);
  cut(gem, '#b24f41', '#ffbe88', 1.7, .26);
  inkAccent('M-13 -1V-7L-9 -11H-5L0 -6L-5 4Z M0 -6L5 -11H9L12 -7L6 -3Z', '#e67b5d');
  inkAccent('M7 -3L14 -7V-1L0 12Z', '#863531');
  line('M-11 -5L-8 -8H-6', ivory, 2.3);
  line('M-15 0L0 14L15 0', brass, 1.4);
}

function coin() {
  cut(dot(1, 2, 14.5), '#855135', brass, 2);
  cut(dot(0, -1, 14), '#e4a853', '#fff1bb', 1.8, .22);
  cut(dot(0, -1, 10), '#b97338', '#ffdb80', 1.35, .15);
  line('M-7 -7Q-2 -12 5 -9M8 3L5 6', '#ffd487', 1.3);
  cut('M-4 -5H4V3H-4Z', '#472d21', '#ffdd84', 1.5);
  line('M-4 4H5V-4', '#fbe5a2', 1.2);
}

function stairs() {
  cut('M-15 12V4H-6V-4H3V-12H12L16 -8V12Z', '#526d70', P.ward, 2, .28);
  inkAccent('M-14 6H-4V-2H5V-10H11V-6H8V2H-1V10H-14Z', '#98b4aa');
  line('M-15 4H-6V-4H3V-12H12', ivory, 2.4);
  line('M-12 12H16', brass, 1.6);
  inkAccent('M-12 -5H-16L-10 -13L-4 -5H-8V0H-12Z', '#e3b46a');
}

function hourglass() {
  cut('M-10 -12H10V-7L3 0L10 7V12H-10V7L-3 0L-10 -7Z', '#486b70', P.ward, 2);
  inkAccent('M-7 -7H7L0 -1Z M-7 10L0 3L7 10Z', ivory);
  line('M-12 -13H12M-12 13H12', brass, 3);
}

function stamp(correct: boolean) {
  const color = correct ? '#417d70' : '#ab5140';
  const edge = correct ? '#a1d6be' : '#f8ad83';
  cut('M-15 -5L-8 -13L2 -15L11 -10L15 -1L12 9L4 15L-7 13L-14 6Z', color, edge, 2, .24);
  line(dot(0, 0, 11.3), edge, 1.05);
  line(correct ? 'M-6 0L-1 5L7 -5' : 'M-5 -5L5 5M-5 5L5 -5', ivory, 3.4);
}

function note() {
  cut('M-11 -14H6L12 -8V14H-11Z', '#cfb890', ivory, 1.8, .2);
  cut('M6 -14L12 -8H6Z', '#96633b', ivory, 1);
  line('M-5 -4Q-4 -9 1 -8C6 -8 7 -3 3 0L0 2V4', '#412e24', 2.7);
  inkAccent(dot(0, 8, 1.7), '#412e24');
}

function route() {
  cut('M-16 -9L-6 -14L5 -10L16 -14V9L5 14L-6 10L-16 14Z', '#dabd88', ivory, 1.9, .12);
  inkAccent('M-6 -13L5 -9V13L-6 9Z', '#aa855b');
  line('M-6 -12V10M5 -9V12', '#79573e', 1.1);
  line('M-12 6L-8 2L-2 3L1 -3L9 -5', '#563f2e', 1.8);
  cut(dot(9, -6, 3.6), '#be5340', '#ffac70', 1.2);
}

function deck() {
  layer(-5, 1, -.29, () => cut('M-10 -13H9V13H-10Z', '#b99461', ivory, 1.6));
  layer(3, 0, .13, () => {
    cut('M-9 -15H7L11 -11V13L8 16H-10L-12 13V-12Z', '#316169', ivory, 2);
    line('M-8 -11H5L7 -9V10L5 12H-8Z', '#e7c992', 1.35);
    inkAccent('M-1 -8L5 0L-1 8L-7 0Z', P.parchment);
    inkAccent(dot(-1, 0, 2.4), P.wardDark);
  });
}

function home() {
  cut('M-11 -2L0 -11L12 -2V13H-11Z', '#d2b27f', ivory, 2, .22);
  cut('M-16 -2L0 -15L16 -2L13 2L0 -8L-13 2Z', '#995342', '#f3b478', 1.7);
  cut('M-4 13V5Q0 -3 4 5V13Z', P.jade[0], P.ward, 1.2);
  line('M-14 13H14', brass, 2);
}

const prints = { heart, coin, stairs, hourglass, route, deck, home, note,
  wrong: () => stamp(false), right: () => stamp(true) };
export type HudMark = keyof typeof prints;

export function hudMark(mark: HudMark, x: number, y: number, scale = 1) {
  layer(x, y, 0, () => printPlate('hud:' + mark, 38, 38, prints[mark]), scale, scale);
}

// 深色横梁只在靠近下沿的位置出铜线，不在信息之间重复加框。
export function hudRail(x: number, y: number, w: number, h: number) {
  g.save();
  g.translate(x, y);
  g.fillStyle = ARCHIVE.panel;
  g.fillRect(0, 0, w, h);
  g.fillStyle = paperGrain(g);
  g.globalAlpha *= .48;
  g.fillRect(12, 9, w - 24, h - 15);
  g.restore();
  g.save();
  g.translate(x, y + h);
  g.fillStyle = '#171817'; g.fillRect(0, -6, w, 6);
  g.fillStyle = '#705036'; g.fillRect(0, -5, w, 3);
  g.fillStyle = '#b78e5b'; g.fillRect(0, -5, w, 1);
  for (const side of [-1, 1]) {
    layer(side < 0 ? w : 0, 0, 0, () => {
      cut('M0 -43L10 -33V-14L21 -5H43L47 -1H0Z', copper, P.parchment, 1.4, .25);
      layer(5, -10, 0, rivet, 1.4, 1.4);
    }, side, 1);
  }
  g.restore();
}
