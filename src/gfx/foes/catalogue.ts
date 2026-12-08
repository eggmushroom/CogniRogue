import { cut, dot, inkAccent, layer, line } from '../creature-paper';
import { strikingPart, type EnemyDrawing, type EnemyMotion } from './pose';

const paper = '#ead5a7';
const light = '#f9e5b8';
const fold = '#ad8d61';
const ink = '#413835';
const red = '#a44a39';
const teal = '#4c7873';

export function cardLouse({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const jaw = strikingPart(32, 10, -0.06 + 0.27 * wind - 0.23 * attack, 25, 0);
  return {
    origin: jaw.origin,
    paint() {
      for (const [i, x] of [-35, -11, 15].entries()) {
        for (const far of [true, false]) {
          layer(x + (far ? 7 : 0), far ? 8 : 20, wave(5, i * 1.6 + (far ? 2 : 0)) * 0.16 + (i - 1) * guard * 0.14, () => {
            cut('M-5 -4 L4 -4 13 12 11 17 21 23 18 28 7 25 6 19 -3 7Z', far ? '#8e795d' : fold, paper);
            line('M0 2 L8 15 9 21 16 24', light, 1.1);
          }, i === 0 ? -1 : 1, far ? 0.76 : 1);
        }
      }
      cut('M-58 6 Q-59 -15 -39 -22 L-30 -37 -8 -39 -2 -30 Q21 -30 35 -15 L37 9 Q19 28 -17 28 L-44 22Z', paper, light);
      inkAccent('M-56 7 Q-20 19 21 8 L37 2 37 9 Q18 28 -17 28 L-44 22Z', fold);
      inkAccent('M-35 -24 L-28 -35 -9 -37 -5 -29 -20 -24Z', teal);
      line('M-48 -7 L-7 -18 M-45 0 L-10 -10 M-40 7 L-18 0', fold, 1.35);
      inkAccent('M5 -17 L22 -14 24 -5 6 -1 1 -8Z', red);
      for (const x of [-35, -21, -7]) inkAccent(dot(x, 16 - (x + 21) * 0.06, 3.1), ink);
      layer(36, -9, -0.08 - 0.22 * wind + 0.13 * recoil, () => {
        cut('M-14 4 Q-14 -14 0 -17 L14 -8 23 -1 18 4 10 1 7 9 -6 13Z', '#c29c68', light);
        inkAccent('M-8 -8 Q1 -16 12 -8 L15 -4 2 -7 -7 -3Z', light);
        inkAccent(dot(6, -4, 3.3), ink);
        cut('M3 -13 L14 -27 28 -30 29 -26 17 -22 10 -11Z M-5 -15 L0 -29 9 -36 13 -33 6 -25 2 -14Z', fold, light, 1, 0.18);
      });
      jaw.paint(() => {
        cut('M-7 -5 L6 -3 14 4 25 0 25 7 15 13 2 9 -8 3Z', paper, light);
        inkAccent('M3 4 L15 10 25 5 25 7 15 13 2 9Z', fold);
      });
    },
  };
}

// A daydream in a folded margin: the cloud swells while the bookmark snaps forward.
export function drift({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const ribbon = strikingPart(11 + 19 * attack, 15 - 17 * guard, 0.24 - 0.71 * attack + wave(2.6, 0.7) * 0.23, 41, 19);
  return {
    origin: ribbon.origin,
    paint() {
      layer(-19, 45, 0.12 - 0.18 * wind + 0.15 * recoil, () => {
        cut('M-39 -8 L-23 -17 0 -10 22 -18 40 -12 44 0 21 9 0 7 -21 12 -44 1Z', teal, paper);
        inkAccent('M-37 -8 L-23 -15 0 -9 22 -17 37 -12 40 -3 20 4 0 4 -20 7 -41 -1Z', paper);
        line('M-34 -5 L-23 -9 -8 -5 M-30 0 L-21 -4 -8 0 M7 -4 L23 -11 33 -8 M7 0 L24 -6 35 -3 M0 -9 L0 5', fold, 1.5);
      });
      layer(-5 + attack * 9, -18, -0.1 + recoil * 0.23 + wave(2.1) * 0.09, () => {
        cut('M-48 -3 Q-55 -19 -35 -26 Q-34 -49 -8 -49 Q8 -58 23 -42 Q44 -47 51 -28 Q64 -20 57 -4 Q60 11 39 16 Q28 29 7 22 Q-10 29 -24 18 Q-48 19 -48 -3Z',
          paper, light, 1.5, 0.25);
        inkAccent('M-47 0 Q-29 13 -17 11 Q5 22 21 11 Q44 14 56 -3 Q61 12 39 16 Q28 29 7 22 Q-12 28 -24 18 Q-45 20 -47 0Z', '#c0a881');
        inkAccent('M-38 -18 Q-28 -35 -13 -30 Q-1 -52 15 -43 Q3 -43 -2 -31 Q-11 -20 -26 -25Z', light);
        line('M-26 -9 Q-10 -25 9 -18 Q26 -11 16 0 Q9 9 -4 3 Q-12 -2 -7 -8 Q-1 -13 5 -8', fold, 3);
      }, 1 + 0.06 * wind, 1 - 0.1 * attack + 0.08 * wind);
      for (const [i, x] of [-49, -41].entries()) {
        layer(x, 18 + 12 * i + wave(2.1, i) * 3, 0, () => cut(dot(0, 0, 5 - 2 * i), paper, light, 0.9, 0.1));
      }
      ribbon.paint(() => {
        cut('M-13 -10 Q1 -4 15 -4 Q36 -5 44 8 L41 19 32 16 25 22 Q21 8 8 9 Q-9 8 -17 1Z', teal, light);
        inkAccent('M-12 -6 Q5 1 17 -1 Q34 -2 40 7 L39 12 Q29 4 14 5 Q-2 7 -12 -1Z', '#89a69a');
        line('M3 3 Q18 1 27 3', light, 1.15);
      });
    },
  };
}

export function chiefExaminer({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const stampX = 36 + 7 * attack;
  const stampY = -26 + 47 * attack - 12 * wind;
  const stamp = strikingPart(stampX, stampY, 0.09 + 0.15 * wind, 9, 18);
  const shoulderX = 0;
  const shoulderY = -15;
  return {
    origin: stamp.origin,
    paint() {
      cut('M-41 50 L-37 36 -20 37 -15 46 -3 46 -3 55 -40 56Z M-12 41 L8 36 15 47 25 48 25 56 -9 56Z', '#415853', light);
      layer(-18, 7, 0.13 * recoil + wave(2) * 0.075, () => {
        cut('M-27 13 L-24 -14 -11 -29 11 -28 28 -15 24 10 30 39 8 44 3 35 -4 45 -23 43 -30 36Z', teal, paper);
        inkAccent('M-25 -3 L-17 -21 -10 -26 -1 -5 -9 37 -23 41 -28 35Z', '#71978b');
        inkAccent('M-9 -27 L-1 -6 8 -13 15 -27 10 -11 17 -6 5 10 -2 30 -8 11 -16 -6Z', paper);
        line('M-12 39 L-4 36 0 22 M10 36 L23 36', light, 1.5);
      });
      layer(-18, -39, wave(2) * 0.11 + 0.18 * guard - 0.23 * recoil, () => {
        cut('M-18 -11 L-11 -26 11 -28 24 -17 24 -7 17 12 3 21 -10 12 -15 -2Z', paper, light);
        inkAccent('M-12 -13 L-9 -22 10 -25 20 -18 15 -12Z', fold);
        cut('M-28 -14 L-2 -24 25 -19 34 -12 17 -6 -7 -8 -21 -6Z', '#475d57', paper, 1.25);
        inkAccent('M-5 -3 L23 -8 22 0 10 4 -3 2Z', ink);
        inkAccent('M10 -4 L20 -6 18 -2 11 0Z', light);
        line('M7 11 L18 8', ink, 1.75);
      });
      cut('M7 40 L38 29 59 35 53 51 12 53Z', paper, light);
      line('M12 43 L43 36 M16 47 L37 42', fold, 1.6);
      inkAccent('M34 42 L48 37 53 41 48 47 34 49Z', red, attack);
      const dx = stampX - shoulderX;
      const dy = stampY - shoulderY - 10;
      layer(shoulderX, shoulderY, Math.atan2(dy, dx), () => {
        cut('M-10 -4 L-3 -11 13 -9 24 -4 33 -6 37 2 32 10 7 7 -6 10Z', teal, paper, 1.35);
        inkAccent('M-7 -5 L-1 -9 12 -7 22 -3 18 1 1 0 -6 3Z', '#87a99a');
        inkAccent('M25 -5 L35 -5 36 5 30 8 25 7Z', fold);
      }, Math.hypot(dx, dy) / 34);
      stamp.paint(() => {
        cut('M-13 -17 Q0 -25 13 -17 L8 -7 7 3 17 4 24 10 24 19 -24 19 -24 10 -17 4 -7 3 -8 -7Z', red, light);
        inkAccent('M-10 -17 Q0 -21 9 -17 L5 -12 -5 -12Z M-18 7 L16 6 21 10 -21 10Z', '#da805b');
        inkAccent('M-23 13 L23 13 23 18 -23 18Z', ink);
        line('M-16 14 L16 14', light, 1);
      });
    },
  };
}

export function rereader({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const page = strikingPart(14 + 18 * attack - 8 * guard, 1 - 7 * wind, -0.2 - 0.49 * attack + wave(3.1) * 0.11, 39, 6);
  return {
    origin: page.origin,
    paint() {
      layer(-26, 9, -0.18 + 0.25 * recoil, () => {
        cut('M-18 37 L-24 20 -22 -19 -15 -35 6 -37 22 -20 16 12 24 35 12 45 -17 45Z', teal, light);
        inkAccent('M-20 19 L-19 -18 -11 -32 -3 -32 -11 -17 -10 20 0 39 -14 40Z', '#86a297');
        line('M-17 38 L13 40', light, 1.5);
        cut('M-11 -12 Q-8 -28 6 -26 Q23 -25 22 -10 Q19 5 5 4 Q-11 4 -11 -12Z', fold, light);
        inkAccent('M-6 -7 Q-8 -15 1 -17 L15 -17 Q21 -16 20 -7Z', ink);
        line('M-1 -19 L15 -19 M-1 -11 L14 -11', light, 1.65);
      });
      // The roll is visible behind the lines that scroll out of it.
      layer(-7, -34, -0.14 + wave(3.1, 1) * 0.16 + 0.3 * wind, () => {
        cut('M-15 -14 Q-11 -22 0 -19 L20 -16 Q30 -10 24 1 L14 8 -12 6 Q-22 4 -15 -14Z', paper, light);
        inkAccent('M-13 0 L15 2 21 -2 16 7 -13 5Z', fold);
        line('M19 -12 Q10 -12 12 -4 Q15 2 20 -4 L17 -6', ink, 1.5);
        line('M-9 -11 L7 -9 M-10 -6 L6 -4 M-7 -1 L5 0', red, 1.3);
      });
      page.paint(() => {
        cut('M-24 -17 Q-5 -20 11 -13 Q26 -7 39 -18 L44 -9 39 6 Q25 19 8 13 Q-5 7 -25 20 Q-34 15 -27 7 L-18 1Z', paper, light);
        inkAccent('M-27 8 Q-15 0 -1 3 Q17 13 30 8 L39 5 Q28 18 9 12 Q-7 7 -24 19 Q-30 16 -27 8Z', fold);
        line('M-16 -12 Q3 -14 16 -6 Q26 -2 37 -10 M-12 -7 Q1 -9 15 -2 Q26 3 36 -3 M-13 -1 Q1 -4 14 3 Q25 8 33 3', ink, 1.6);
        line('M-3 -16 L-1 0', red, 2);
      });
    },
  };
}
