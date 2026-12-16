import { g } from '../canvas';
import { cut, dot, inkAccent, layer, line, printPlate, rivet } from '../creature-paper';
import { PRINT as P, withAlpha } from '../theme';

const gold = '#cfab71';

function spread() {
  cut('M-578 -271L-557 -287H-104L-73 -278L-46 -287H568L585 -270V269L568 288H-50L-77 295L-105 288H-563L-578 270Z',
    '#60392e', P.brass, 3, .12, false);
  cut('M-563 -262L-75 -250L566 -260V267L-47 276L-78 283L-109 276L-563 267Z',
    '#9a714d', P.parchment, 2.8, .12, false);
  line('M-553 262L-107 271L-76 278L-46 271L552 262', P.parchment, 2);
  cut('M-566 -271L-131 -275Q-96 -275 -75 -260V272Q-96 263 -142 261L-564 256Z',
    '#243f40', '#cbb28c', 2.6, .1, false);
  cut('M-75 -260Q-40 -275 2 -274L561 -269L565 252L-28 262L-75 272Z',
    '#e4cfa4', '#fff3cb', 2.6, .1, false);
  const fold = g.createLinearGradient(-119, 0, -11, 0);
  fold.addColorStop(0, 'transparent');
  fold.addColorStop(.4, '#24141099');
  fold.addColorStop(.59, '#6c422b36');
  fold.addColorStop(1, 'transparent');
  g.fillStyle = fold;
  g.fillRect(-119, -260, 108, 522);
  for (const y of [-200, -164, -16, 20, 159, 195]) layer(-75, y, 0, () => {
    for (const x of [-18, 18]) cut(dot(x, 0, 6), '#402b22', P.brass, 1.4);
    line('M-18 0Q0 -11 18 0', P.ink, 6);
    line('M-18 -1Q0 -12 18 -1', gold, 3);
  });
  cut('M441 -296L482 -295L480 -214L461 -227L442 -215Z', '#993f33', '#e3945f', 2);
  layer(460, -255, 0, rivet, 2.3, 2.3);
  layer(-327, -6, 0, () => {
    line('M-216 -241H216V237H-216Z M-207 -231H207V228H-207Z', withAlpha(gold, .77), 1.5);
    for (const side of [-1, 1]) layer(0, 0, 0, () => {
      line('M24 143H165L174 135H194', gold, 1.6);
    }, side, 1);
    inkAccent('M-11 143L0 136L11 143L0 150Z', gold);
  });
}

export function journal(cx: number, cy: number) {
  layer(cx, cy, 0, () => {
    g.shadowColor = 'rgba(13,8,5,.65)';
    g.shadowOffsetY = 12;
    g.shadowBlur = 22;
    printPlate('journal', 1180, 598, spread);
  });
}
