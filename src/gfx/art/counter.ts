import { cut, dot, inkAccent, layer, line, printPlate, rivet } from '../creature-paper';
import { PRINT as P } from '../theme';
import { hudMark } from './run-hud';

const gold = '#dda557', gleam = '#ffe2a0';

function volumes() {
  inkAccent('M-135 64Q-84 48 119 56L146 70Q42 86 -133 75Z', P.ink, .46);
  for (const [index, color] of [P.jade[1], P.bronze[1], P.stamp].entries()) {
    layer(-24 + index * 8, 42 - index * 39, index === 1 ? .035 : -.026, () => {
      cut('M-99 -19L-73 -33H72L88 -16V20H-88Q-109 19 -99 -19Z', color, P.brass, 2.6);
      cut('M-81 -15H85Q80 -4 86 13H-80Z', '#daba83', gleam, 2, .22);
      line('M-60 -8H81M25 5H85M-64 9H4', '#9f7143', 1.4);
      cut('M-97 -18H-48V18H-97Q-104 0 -97 -18Z', color, P.parchment, 2);
      line('M-82 -17V16M-74 -17V16', gold, 3);
      if (index === 2) cut('M34 -4H52L54 45L44 37L34 46Z', '#47766d', P.brass, 2);
    }, 1 - index * .07, 1);
  }
  layer(84, 12, -.14, () => {
    cut('M-32 -42L27 -45L32 -39L36 47H-31Z', '#c29360', gleam, 2.6);
    cut('M-25 -35H24V39H-25Z', P.jade[0], P.brass, 2);
    line('M-20 0L0 -26L19 0L0 27ZM-12 -28H12M-12 29H12', P.brass, 2);
    hudMark('note', 0, 0, .95);
  });
}

function scales() {
  inkAccent('M-130 90Q-68 65 83 74L151 84Q102 109 -137 101Z', P.ink, .44);
  cut('M-55 90L-49 75L-18 65L-8 48V-73H8V48L18 65L49 75L56 90Z', '#865732', gold, 3);
  line('M0 -57V48M-36 77H36', gleam, 3);
  cut('M-89 -65L-9 -85L0 -104L9 -86L91 -75L96 -65L12 -68L-86 -55Z', '#b57b42', gleam, 2.8);
  cut(dot(0, -75, 14), P.jade[1], gold, 2.2);
  layer(0, -75, 0, rivet, 3.1, 3.1);
  for (const side of [-1, 1]) layer(side * 86, -64 - side * 5, 0, () => {
    line('M-45 92L0 0L45 92M0 0V92', P.ink, 4);
    line('M-45 92L0 0L45 92M0 0V92', gold, 1.6);
    cut(dot(0, 0, 6), P.brass, gleam, 2);
    if (side === 1) {
      hudMark('coin', 4, 75, 1.18);
      hudMark('coin', -15, 81, .94);
    } else {
      cut('M-23 88L-17 68L-6 65L-11 55H11L7 65L18 68L23 88Z', P.jade[1], gold, 2.1);
      line('M-15 72H14', P.brass, 2);
    }
    cut('M-49 88H49L31 106L4 112H-4L-31 106Z', '#a16836', gleam, 2.6);
    line('M-39 94H37', gold, 3.2);
  });
}

export function counterDisplay(y: number) {
  layer(404, y - 66, 0, () => printPlate('counter:books', 300, 170, volumes));
  layer(1168, y - 89, 0, () => printPlate('counter:scale', 306, 218, scales));
}
