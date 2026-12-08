import { cut, dot, inkAccent, layer, line } from '../creature-paper';
import { strikingPart, type EnemyDrawing, type EnemyMotion } from './pose';

const soot = '#293644';
const steel = '#566a7d';
const zinc = '#8cabb7';
const stock = '#dce2d8';
const cyan = '#639da9';
const red = '#b45f53';

export function ghostPrint({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const lead = strikingPart(16 + attack * 18 - guard * 9, -15 - recoil * 9, -0.16 + attack * 0.36 + wave(2.8) * 0.12, 29, 10);
  const print = (color: string, plate: string, copy: boolean) => {
    cut('M-31 -42 L12 -44 31 -27 27 41 -24 44 -34 34Z', color, stock, 1.5, 0.16);
    inkAccent('M12 -44 L10 -25 31 -27Z', copy ? color : zinc);
    line('M11 -41 L10 -25 28 -26 M-23 -30 L1 -32 M-22 32 L17 29 M-20 37 L8 35', plate, 1.65);
    inkAccent('M-24 19 L-21 9 -7 3 -7 -4 Q-17 -7 -17 -16 Q-16 -26 -2 -26 Q12 -26 14 -16 Q15 -8 7 -3 L8 5 22 11 25 20 10 25 -12 26Z', plate);
    if (!copy) {
      line('M-23 -19 L-23 -28 -14 -28 M16 -28 L24 -28 24 -20 M-19 18 L19 17', cyan, 1.5);
    }
  };
  return {
    origin: lead.origin,
    paint() {
      for (const [i, color] of [cyan, red].entries()) {
        layer(-22 + i * 15 - i * 15 * wind, 18 - i * 10 + wave(2.8, -i * 0.9) * 5, 0.19 - i * 0.15 + 0.21 * wind + 0.34 * recoil, () => {
          print(color, soot, true);
        }, 0.92, 0.94);
      }
      lead.paint(() => print(stock, soot, false));
    },
  };
}

export function compositor({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const claw = strikingPart(27 + 17 * attack, -6 - 15 * wind + 14 * guard, -0.3 + 0.8 * attack - 0.2 * wind + wave(2.8) * 0.08, 25, 14);
  const clawY = -6 - 15 * wind + 14 * guard;
  return {
    origin: claw.origin,
    paint() {
      cut('M-53 42 L-43 32 -27 33 -21 49 -51 53Z M2 32 L19 30 28 45 26 52 -1 53Z', steel, zinc);
      layer(-25, -9, -0.08 + 0.18 * recoil, () => {
        cut('M-25 -26 L-13 -42 15 -43 26 -34 29 -18 16 -9 -22 -9Z', zinc, stock);
        inkAccent('M-14 -37 L14 -39 23 -31 24 -23 -16 -21Z', soot);
        inkAccent('M-9 -30 L18 -32 19 -27 -10 -25Z', cyan);
        cut('M-27 -7 L17 -14 31 -5 29 37 -22 40 -31 25Z', steel, stock);
        inkAccent('M-20 0 L21 -7 24 27 -19 33Z', soot);
        for (const [i, x] of [-17, -3, 11].entries()) {
          for (const y of [0, 15]) {
            layer(x + y * 0.13, y - i * 2, 0, () => {
              inkAccent('M0 0 L11 -1 12 11 1 12Z', i === 2 && y === 0 ? red : zinc);
              line('M4 8 L6 2 9 7 M5 6 L8 6', soot, 1);
            });
          }
        }
      });
      layer(0, -31, Math.atan2(clawY + 31, 27 + 17 * attack), () => {
        cut('M-8 -6 L30 -6 38 0 30 7 -9 8Z', zinc, stock);
        inkAccent('M-5 0 L30 -1 33 3 -5 5Z', steel);
        inkAccent(dot(1, 1, 4), soot);
      }, Math.hypot(27 + 17 * attack, clawY + 31) / 34);
      claw.paint(() => {
        cut('M-10 -10 L10 -12 24 -6 30 3 25 14 18 13 20 4 10 1 2 7 -4 17 -11 16 -12 7 -6 -1Z', steel, stock);
        inkAccent('M-8 -8 L8 -10 22 -5 24 1 9 -2 -8 2Z', zinc);
        cut('M3 4 L15 1 23 8 25 14 11 17 3 13Z', red, stock, 1.1);
        line('M8 8 L17 6 M12 7 L14 13', stock, 1.5);
      });
    },
  };
}

export function carbonRibbon({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const peel = strikingPart(11 + 19 * attack, -12 - 13 * wind + 8 * recoil, wave(2.2, 0.6) * 0.13 + attack * 0.34, 41, -32);
  return {
    origin: peel.origin,
    paint() {
      layer(-15, 11, -0.22 - 0.23 * guard + wave(2.2) * 0.13, () => {
        cut('M-48 -27 L23 -35 33 -27 42 35 -31 48 -46 42Z', zinc, stock, 1.4, 0.16);
        cut('M-42 -31 L31 -42 39 -31 43 27 -29 42 -40 36Z', stock, '#f4ead8', 1.45, 0.12);
        inkAccent('M-40 34 L42 24 43 27 -29 42 -40 36Z', '#b2c4bb');
        line('M-36 -20 L29 -30 M-35 -11 L29 -22 M-35 -3 L31 -13 M-34 6 L33 -4 M-30 16 L34 5 M-29 25 L36 14 M-31 -30 L-27 33', '#9baeb0', 1.35);
        line('M13 4 L18 -3 24 2 M14 2 L23 0 M25 8 L31 -1 36 4 M27 5 L35 3', '#456f87', 2.1);
      });
      peel.paint(() => {
        cut('M-47 -15 Q-17 -25 11 -21 Q36 -20 41 -32 L47 -24 Q54 -12 42 -4 L33 6 Q12 9 -4 9 Q-27 9 -43 26Z', '#314b67', zinc, 1.5, 0.16);
        inkAccent('M11 -21 Q37 -20 41 -32 L47 -24 Q53 -13 44 -6 L33 6 Q18 8 13 8 Q24 -3 39 -9 Q43 -14 39 -19Z', '#779bb1');
        inkAccent('M-44 23 Q-22 4 4 6 L32 3 40 -4 33 6 Q9 10 -4 9 Q-27 9 -43 26Z', '#233143');
        line('M-43 -11 Q-18 -21 9 -17 Q18 -16 34 -17 M-29 -8 Q-10 -14 6 -13', cyan, 1.4);
        line('M12 -2 L17 -9 23 -4 M13 -4 L22 -6 M24 -2 L29 -10 34 -5 M25 -5 L33 -7', stock, 1.7);
      });
    },
  };
}

export function duplex({ t, attack, wind, guard, recoil, strikeIndex, wave }: EnemyMotion): EnemyDrawing {
  const active = strikeIndex % 2;
  const sheets = [0, 1].map(i => {
    const feed = i === active ? attack : 0;
    return strikingPart(24 + 22 * feed - 8 * wind + wave(2.25, i * 1.3) * 2.6,
      (i ? -13 : 23) - (i ? -8 : 7) * feed - 5 * wind,
      (i ? -0.12 : 0.12) + (i ? 0.46 : -0.52) * feed + 0.2 * guard, 39, 8,
      (i ? 0.36 : 1) + (i ? 0.66 : 0.08) * feed);
  });
  return {
    origin: sheets[active].origin,
    paint() {
      layer(-17, 1, 0.09 * recoil, () => {
        cut('M-44 41 L-40 -38 -27 -52 33 -52 47 -40 44 42 33 53 -44 53Z', steel, stock);
        inkAccent('M-41 -33 L-28 -48 33 -48 43 -39 -23 -36 -25 51 -43 51Z', zinc);
        inkAccent('M-22 -36 L35 -37 35 36 -22 43Z', soot);
        line('M-36 -27 L-36 36 M-37 47 L33 46 M-17 -41 L31 -43', stock, 1.4);
        cut('M-16 -49 L-8 -60 25 -63 44 -51 61 -55 58 -43 39 -35 16 -43Z', stock, stock, 1.2, 0.2);
        line('M3 -52 L27 -53 43 -44 M13 -47 L24 -48', cyan, 1.5);
        for (const [i, y] of [-18 - 9 * guard - 9 * wind, 17 + 7 * guard].entries()) {
          layer(5, y, i ? -0.02 : -0.05, () => {
            cut('M-28 -11 L28 -11 Q38 -10 38 0 Q38 11 27 11 L-27 11 Q-34 7 -34 0 Q-34 -7 -28 -11Z', i ? steel : zinc, stock, 1.3, 0.22);
            inkAccent('M-30 4 L28 4 31 9 -27 10Z', soot);
            line('M-27 -5 L24 -5', stock, 2);
            layer(27, 0, (i ? 1 : -1) * (t * 1.4 + 2.5 * attack), () => {
              inkAccent(dot(0, 0, 8), soot);
              line('M-5 0 L5 0 M0 -5 L0 5', stock, 1.6);
              inkAccent(dot(0, 0, 2.3), red);
            });
          });
        }
      });
      for (const sheet of sheets) sheet.paint(() => {
        cut('M-31 -8 Q-9 -19 4 -14 Q27 -4 43 -7 L39 12 Q24 21 8 12 Q-6 1 -29 13Z', stock, '#f4ead8', 1.35, 0.18);
        inkAccent('M-26 -5 Q-8 -16 4 -11 Q25 -1 37 -3 L36 4 Q19 9 5 2 Q-7 -5 -25 3Z', zinc);
        line('M-22 -4 Q-5 -12 8 -6 Q23 1 36 -1 M-21 1 Q-4 -6 6 -2 Q20 6 32 5', soot, 1.5);
        line('M-24 7 Q-5 -2 9 6 Q25 15 37 9', red, 1.45);
      });
    },
  };
}

export function stereotype({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const fist = strikingPart(31 + 15 * attack, 5 + 11 * attack - 18 * wind, -0.22 + 0.41 * attack - 0.5 * wind + wave(1.7) * 0.1, 30, 5);
  return {
    origin: fist.origin,
    paint() {
      for (const [i, x] of [-28, 15].entries()) {
        layer(x, 28, wave(1.7, i * 2) * 0.09 + (i ? -0.16 : 0.15) * attack, () => {
          cut('M-13 -11 L13 -12 14 7 10 11 21 18 21 28 -19 28 -21 19 -11 13Z', i ? steel : '#415360', zinc);
          inkAccent('M-16 20 L18 20 19 25 -17 25Z', soot);
          line('M-13 17 L14 18 M-8 3 L11 1', zinc, 1.8);
        });
      }
      layer(-6 - 8 * recoil, -12, wave(1.7) * 0.045 - 0.16 * attack + 0.12 * guard, () => {
        cut('M-53 -9 L-47 -45 -31 -56 26 -56 40 -43 40 28 23 38 -45 33Z', steel, stock);
        inkAccent('M-46 -44 L-31 -54 26 -54 37 -44 -24 -40 -44 -12Z', zinc);
        inkAccent('M-51 -8 L-44 -39 -28 -33 -26 30 -43 32Z', '#354954');
        cut('M-30 -40 L37 -43 37 24 20 34 -28 30Z', soot, zinc, 1.15, 0.14);
        inkAccent('M-23 -23 L-5 -24 -6 -20 -11 -20 -11 -7 12 -8 12 -22 7 -22 7 -26 27 -27 27 -23 23 -23 23 15 27 15 27 19 7 20 7 16 12 16 12 2 -11 3 -11 17 -6 17 -6 22 -24 23 -24 19 -20 18 -20 -19 -23 -19Z', stock);
        line('M-21 -22 L-7 -23 M-19 -18 L-19 17 M-9 -6 L11 -7 M8 -25 L25 -26 M13 -21 L13 -9', zinc, 1.4);
        line('M-33 -39 L-32 26 M-29 27 L18 31 M-48 -5 L-44 -30', cyan, 1.4);
        inkAccent('M26 -32 L31 -33 31 -28 26 -27Z', red);
      });
      fist.paint(() => {
        cut('M-22 -13 L-8 -21 19 -21 31 -10 30 5 23 17 -7 18 -22 8Z', zinc, stock, 1.55, 0.22);
        inkAccent('M-18 -12 L-7 -19 18 -19 28 -10 -5 -7Z', stock);
        inkAccent('M-22 7 L-5 8 28 5 22 16 -7 17Z', steel);
        line('M4 -17 L5 -6 M13 -18 L16 -7 M22 -16 L26 -7 M-10 13 L18 11', soot, 2);
      });
    },
  };
}
