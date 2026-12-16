import { cut, dot, inkAccent, layer, line, printPlate } from '../creature-paper';
import { PRINT as P } from '../theme';

const ivory = '#f7e4b7', shadow = '#845238';

function book() {
  cut('M-52 -22L-6 -16L0 -11L8 -16L51 -25L54 26L8 32L-3 35L-54 24Z', '#305459', P.brass, 2);
  for (const side of [-1, 1]) layer(0, 0, 0, () => {
    cut('M1 -14Q17 -26 45 -23L47 19Q18 19 1 29Z', '#c79f65', P.ink, 2);
    cut('M0 -15Q15 -30 43 -28L45 15Q16 16 0 26Z', '#e8cb90', ivory, 1.6, .18);
    line('M8 -11Q22 -18 36 -18M8 -4Q22 -11 36 -11M8 3Q22 -4 36 -4M8 10Q16 6 27 5', shadow, 1.6);
  }, side, 1);
  line('M0 -15V26', shadow, 2);
  cut('M-32 -27L-22 -25L-24 6L-29 0L-35 4Z', '#b45441', '#662f29', 1.5);
  cut('M20 3L36 -27L60 -38L54 -14L34 0Z', '#68a89f', P.ink, 2);
  line('M12 14L54 -31M33 -8L34 -20M39 -14L51 -16', ivory, 2.2);
}

function review() {
  layer(-19, 0, -.2, () => {
    cut('M-26 -24H28V34H-26Z', '#aa7349', P.ink, 2);
    cut('M-23 -29H18L27 -20V28H-23Z', '#e3cb98', ivory, 1.7);
    line('M18 -29V-19H27M-13 -12H9M-13 -3H9M-13 6H4M-13 15H-2', shadow, 2);
    cut('M-10 -33H9V-23H-10Z', '#50817d');
  });
  layer(16, -7, -.14, () => {
    cut('M10 17L18 11L42 35L33 43Z', '#8b4d35', P.ink, 2.3);
    line('M21 16L15 22M37 32L30 39', P.parchment, 3);
    cut(dot(0, 0, 26), '#b8824a', ivory, 2);
    cut(dot(0, 0, 21), '#35585e', P.ink, 2);
    line('M-10 1L-2 9L12 -7', '#c8e5be', 4);
    line('M-16 -6Q-13 -15 -4 -16', ivory, 2);
  });
}

function trial() {
  for (const s of [-1,1]) layer(s * 28, 4, s * .32, () => {
    cut('M-20 -25H17L21 -19V27H-20Z', '#883d32', P.ink, 2);
    line('M-15 -20H15V22H-15Z M0 -13L8 1L0 14L-8 1Z', P.parchment, 1.6);
  });
  cut('M-20 -29H20V-19L6 0L20 19V29H-20V19L-6 0L-20 -19Z', '#386265', ivory, 2);
  inkAccent('M-14 -17H14L0 0Z M-16 24L0 9L16 24Z', '#f1ba63');
  line('M0 0V9', P.parchment, 2);
  for (const y of [-30,30]) layer(0,y,0,() => cut('M-24 -5H24V5H-24Z', '#bd844d', P.ink, 2));
  line('M-19 -32H18M-19 28H18', ivory, 2);
}

const prints = { book, records: review, crossedBlades: trial };
export type ModePrint = keyof typeof prints;
export function modePrint(id: ModePrint, x: number, y: number) {
  layer(x, y, 0, () => printPlate('mode:' + id, 132, 84, prints[id]));
}
