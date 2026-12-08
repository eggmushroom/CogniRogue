import { cut, dot, inkAccent, layer, line } from '../creature-paper';
import { strikingPart, type EnemyDrawing, type EnemyMotion } from './pose';

const hide = '#975243';
const darkHide = '#5d3731';
const copper = '#b67c50';
const brass = '#e4ac68';
const linen = '#dabc85';
const cream = '#f3deaa';
const ink = '#3a2e2b';

export function glueBeast({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const tongue = strikingPart(28 + 12 * attack, 8 - 12 * wind, 0.02 - 0.21 * attack + wave(3.2) * 0.15, 23, 1, 1 + 0.8 * attack);
  return {
    origin: tongue.origin,
    paint() {
      layer(-20, 16, -0.22 - 0.34 * wind + recoil * 0.22 + wave(2.7) * 0.12, () => {
        cut('M-64 -14 Q-49 -26 -36 -18 Q-25 -7 -12 -13 L9 -7 6 9 Q-22 18 -38 -4 Q-50 -15 -64 -10Z', '#bd8846', cream);
        inkAccent('M-60 -15 Q-49 -22 -39 -16 Q-31 -9 -23 -8 L-28 -4 Q-39 -9 -44 -12 Q-51 -17 -60 -13Z', brass);
      });
      for (const [i, x] of [-27, -10, 17, 32].entries()) {
        const far = i === 1 || i === 3;
        layer(x, far ? 18 : 24, (i < 2 ? -0.23 : 0.29) + wave(3.1, i * 1.5) * 0.16 + 0.23 * wind, () => {
          cut('M-8 -5 Q4 -8 11 2 L7 12 17 17 17 22 6 20 3 23 -5 20 -8 12 -13 6Z', far ? '#996439' : '#be8648', brass);
          line('M-5 11 L0 17 9 18', cream, 1.3);
        });
      }
      cut('M-40 1 Q-37 -16 -17 -22 Q4 -30 24 -21 L28 -11 39 -12 Q51 -12 55 1 L51 11 41 14 29 11 Q10 33 -16 31 Q-35 29 -40 15Z', '#ca964d', cream, 1.5, 0.2);
      inkAccent('M-38 0 Q-32 -19 -9 -23 Q5 -25 17 -19 Q2 -20 -7 -9 Q-17 -15 -28 -5 L-32 5Z', '#f4c975');
      inkAccent('M-39 18 Q-18 25 -5 20 Q11 16 24 7 L29 11 Q10 33 -16 31 Q-34 28 -39 18Z', '#96623b');
      cut('M-34 -7 L-16 -24 6 -19 12 8 -8 15 -31 9Z', '#89523b', cream, 1.1, 0.12);
      cut('M-31 -7 L-16 -21 4 -17 8 4 -8 10 -28 6Z', linen, cream, 0.9, 0.12);
      line('M-24 -6 L-11 -14 2 -11 M-23 0 L-11 -7 4 -3', hide, 1.45);
      inkAccent('M6 -20 Q13 -17 14 -9 Q15 -3 10 1 Q9 8 11 16 Q9 23 5 18 L3 11 -5 14 Q-9 14 -8 11 L8 4Z', '#eebf64');
      line('M13 -13 Q16 -9 13 -4 M9 7 L8 13', cream, 1.55);
      inkAccent(dot(25, -9, 3.1), ink);
      inkAccent('M36 5 Q47 3 55 0 L51 10 42 12 35 8Z', darkHide);
      tongue.paint(() => {
        cut('M2 -1 Q9 4 15 1 Q23 -4 26 0 Q24 7 17 8 Q8 9 2 4Z', '#efbf60', cream, 1, 0.12);
        line('M9 5 Q15 6 21 2', cream, 1.25);
      });
      inkAccent('M-30 -5 Q-15 -25 5 -24 Q15 -21 17 -13 L8 -4 5 8 -2 10 -3 -4 Q-21 -5 -23 9 L-30 5Z', '#e3b263', guard);
    },
  };
}

export function stitchDoll({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const wristX = 17 + 18 * attack - 12 * guard;
  const wristY = -2 - 11 * wind;
  const shoulderX = -3 - recoil * 3;
  const shoulderY = -13;
  const armX = wristX - shoulderX;
  const armY = wristY - shoulderY;
  const claw = strikingPart(wristX, wristY, -0.57 + 0.52 * attack - 0.16 * wind + wave(2.1, 0.4) * 0.17, 36, 14);
  return {
    origin: claw.origin,
    paint() {
      layer(-21, 8, -0.12 + wave(2.1, 1) * 0.1 + recoil * 0.2, () => {
        cut('M-18 19 L-12 30 -25 43 -26 49 -5 51 3 45 1 34 10 25Z', copper, linen);
        cut('M2 19 L19 19 25 39 32 43 28 50 10 50 8 46 10 36Z', darkHide, linen);
        line('M-17 40 L-11 43 M-13 37 L-7 40 M15 37 L22 35', linen, 1.5);
        cut('M-15 -18 Q-1 -27 15 -20 L26 6 18 24 Q-4 38 -23 23 L-26 8Z', hide, linen);
        inkAccent('M-20 -12 L-2 -22 10 -20 L8 17 -9 28 -22 22 -24 8Z', copper);
        inkAccent('M4 9 L17 9 20 22 9 26 0 22Z', '#82605b');
        line('M4 10 L17 10 19 22 9 25 2 21Z M-7 -11 L-5 24', darkHide, 1.5);
        line('M-12 -5 L-2 -6 M-11 2 L0 1 M-11 9 L0 9 M-9 16 L0 16', cream, 1.75);
        cut('M-19 -19 L-30 -14 -41 12 -43 25 -32 31 -25 25 -26 15 -15 -8Z', '#ae7f54', linen);
        line('M-37 15 L-28 17 M-38 20 L-29 22', darkHide, 1.4);
      });
      layer(-14, -36, -0.18 + 0.21 * guard - 0.21 * recoil + wave(2.1) * 0.18, () => {
        cut('M-31 -1 Q-29 -21 -11 -23 Q3 -23 12 -17 Q29 -22 36 -9 L34 13 Q25 29 5 26 L-21 20Z', linen, cream, 1.5, 0.2);
        inkAccent('M-29 3 Q-10 18 8 14 Q23 16 34 8 L34 13 Q26 28 5 26 L-21 20Z', copper);
        inkAccent(dot(-8, -2, 8.5) + dot(17, -1, 7.7), darkHide);
        inkAccent(dot(-8, -3, 6.1), '#956758');
        for (const [x, y] of [[-11, -5], [-5, 0], [14, -3], [19, 1]]) inkAccent(dot(x, y, 1.55), cream);
        line('M-3 12 Q9 15 22 10 M2 10 L3 15 M9 11 L10 16 M16 9 L17 14', ink, 1.7);
        line('M-24 -5 L-21 -13 -12 -18 M-9 -25 Q-6 -33 5 -31 Q10 -26 4 -23', cream, 1.5);
      });
      layer(shoulderX, shoulderY, Math.atan2(armY, armX), () => {
        cut('M-9 -4 Q-2 -12 9 -10 L19 -5 28 -4 30 5 19 7 8 5 -3 9Z', copper, linen, 1.25, 0.23);
        inkAccent('M-6 -3 Q-1 -9 9 -8 L18 -4 11 -2 5 -3 -2 3Z', linen);
        line('M8 -5 L8 6 M13 -4 L14 6 M18 -2 L18 5', darkHide, 1.35);
      }, Math.hypot(armX, armY) / 27);
      claw.paint(() => {
        cut('M-11 -9 L7 -10 14 1 27 3 36 10 36 16 27 17 22 14 26 21 21 24 13 19 9 13 -2 11 -11 5Z', linen, cream);
        inkAccent('M-9 3 Q1 5 7 4 L16 12 28 14 35 12 36 16 27 17 22 14 26 21 21 24 13 19 9 13 -2 11 -11 5Z', copper);
        line('M3 -6 L5 7 M-1 -3 L9 -4 M0 2 L10 1 M18 8 L22 10', ink, 1.5);
      });
    },
  };
}

export function leatherCover({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const lid = strikingPart(4 + 15 * attack, 3 - 8 * wind, -0.23 + 0.42 * attack - 0.34 * wind + 0.13 * guard + wave(1.6) * 0.09, 49, 11);
  return {
    origin: lid.origin,
    paint() {
      for (const [i, x] of [-18, 23].entries()) {
        layer(x, 38, wave(2, i) * 0.13 + (i ? 0.18 : -0.2) * attack, () => {
          cut('M-13 -13 L8 -12 11 2 6 7 16 10 16 17 -17 17 -17 10 -9 4Z', darkHide, linen);
          line('M-11 13 L12 13', copper, 1.8);
        });
      }
      layer(-14, -1, 0.14 + 0.14 * recoil, () => {
        cut('M-43 -35 L23 -49 37 -41 39 31 -30 49 -43 38Z', darkHide, linen);
        cut('M-37 -29 L26 -41 34 -35 31 30 -31 44 -37 36Z', linen, cream, 1.2, 0.21);
        inkAccent('M-34 19 L32 5 31 30 -31 44 -37 36Z', copper);
        line('M-32 24 L29 10 M-33 30 L29 16 M-31 35 L28 23', hide, 1.55);
        line('M-40 -30 L-37 34', brass, 1.55);
      });
      lid.paint(() => {
        cut('M-43 -39 L31 -44 41 -37 44 -26 43 -13 52 -9 53 9 45 15 42 36 -30 44 -43 35Z', hide, linen, 1.6, 0.23);
        inkAccent('M-41 -38 L30 -42 36 -37 -30 -32 -29 40 -41 34Z', copper);
        inkAccent('M-28 23 L43 15 40 35 -28 41Z', darkHide);
        line('M-23 -30 L29 -34 33 -28 34 28 -23 35Z', '#d39466', 1.7);
        inkAccent('M2 -11 L44 -16 49 -9 50 9 26 15 3 11Z', darkHide);
        inkAccent('M20 -18 L44 -19 47 11 22 16Z M26 -12 L28 8 41 6 39 -13Z', brass);
        line('M32 -10 L35 6', cream, 2.4);
        inkAccent('M-20 -24 L-13 -30 -8 -24 -13 -18Z M-20 28 L-13 22 -8 28 -13 34Z', brass);
        inkAccent('M-12 0 L9 -7 11 5 -9 11Z', ink);
        line('M-7 3 L6 -1', cream, 1.9);
      });
    },
  };
}

export function binder({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const awl = strikingPart(23 + 18 * attack, -8 + 17 * attack - 10 * wind, -0.6 + 0.95 * attack - 0.45 * wind + wave(1.9) * 0.11, 39, -13);
  return {
    origin: awl.origin,
    paint() {
      for (const [i, x] of [-31, 3].entries()) {
        layer(x, 37, wave(1.8, i) * 0.08 + (i ? -0.15 : 0.2) * attack, () => {
          cut('M-12 -19 L10 -18 8 -1 19 9 18 17 -18 17 -17 9 -11 3Z', darkHide, linen);
          line('M-14 10 L14 11', copper, 1.6);
        });
      }
      layer(-16, 0, 0.07 + 0.18 * recoil - 0.18 * attack, () => {
        cut('M-29 -23 L-10 -35 10 -32 24 -19 25 14 13 38 -30 29 -33 0Z', '#68564b', linen);
        cut('M-21 -22 L-13 -28 -8 -9 10 -9 15 -26 22 -20 25 15 15 37 -25 30 -23 7Z', hide, linen);
        inkAccent('M-20 1 L-18 -18 -13 -29 -8 -9 10 -9 15 -26 19 -23 15 -2Z', copper);
        line('M-20 6 L-18 26 13 31 21 15 M-12 17 L4 18 7 27 -13 25Z', brass, 1.6);
        inkAccent(dot(-22, 12, 9), darkHide);
        layer(-22, 12, wave(1.9, 1) * 0.38 + attack * 2, () => {
          inkAccent(dot(0, 0, 7), brass);
          line('M-5 -3 L5 3 M-6 0 L5 5 M-3 -5 L6 0', darkHide, 1.5);
        });
      });
      layer(-11, -37, -0.04 + 0.1 * wind - 0.18 * recoil + wave(1.7) * 0.1, () => {
        cut('M-26 -10 L-19 -21 5 -22 17 -11 28 -9 26 -3 20 -1 18 13 8 23 -9 20 -20 9 -21 -3 -29 -4Z', copper, linen);
        inkAccent('M-20 -15 L-13 -20 4 -21 14 -12 -16 -9Z', hide);
        inkAccent('M-27 -5 L25 -8 23 -4 -22 -2Z', brass);
        inkAccent('M-10 2 L19 -4 18 5 10 10 -7 10Z', ink);
        inkAccent(dot(13, 2, 4.2), cream);
        line('M0 15 L11 14', darkHide, 1.8);
      });
      layer(7, -13 + 7 * guard, 0.32 + 0.14 * wind, () => {
        cut('M-16 -7 Q-2 -13 10 -7 L32 -2 34 10 14 17 1 5 -14 5Z', copper, linen);
        line('M-12 -5 L8 -6 23 1', cream, 1.45);
      });
      awl.paint(() => {
        cut('M-6 -10 L11 -10 18 -1 16 9 3 16 -7 11 -12 2Z', darkHide, linen);
        cut('M4 5 L22 -18 Q29 -24 35 -20 L39 -13 33 -13 31 -17 26 -16 13 9Z', '#c3bbae', cream, 1.1, 0.18);
        cut('M4 1 L17 7 16 13 11 18 -3 13Z', brass, cream, 1.2);
        line('M13 7 L8 15 M27 -19 L23 -15', ink, 1.5);
      });
    },
  };
}

export function bookPress({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const platenY = -9 + 33 * attack - wind * 16;
  const platen = strikingPart(14, platenY, 0, 29, 8);
  return {
    origin: platen.origin,
    paint() {
      cut('M-55 43 L-48 34 43 34 54 39 56 55 -54 55Z', darkHide, linen);
      inkAccent('M-48 37 L42 36 51 40 -51 44Z', brass);
      for (const [i, x] of [-40, 40].entries()) {
        layer(x, -1, 0, () => {
          cut('M-10 43 L-8 -33 -2 -40 11 -38 9 43Z', i ? copper : '#84614d', linen, 1.55);
          line('M-4 -30 L-5 36 M3 -30 L2 36', brass, 1.6);
        });
      }
      layer(1, 32 + attack * 3, -0.07, () => {
        cut('M-35 -5 L27 -8 42 -2 39 9 -32 11 -38 4Z', hide, linen, 1.15);
        inkAccent('M-31 -3 L27 -6 39 -1 37 6 -31 8Z', cream);
        line('M-29 1 L37 -1 M-28 5 L36 3', '#9f7952', 1.25);
      });
      layer(11, -34, recoil * 0.05, () => {
        cut('M-6 -24 L6 -24 7 38 -5 38Z', darkHide, linen, 1.15);
        for (const y of [-20, -10, 0, 10, 20, 30]) line('M-5 ' + y + ' L6 ' + (y - 4), brass, 1.8);
      }, 1, (platenY + 36) / 38);
      cut('M-53 -34 L-48 -48 45 -47 54 -41 51 -32 -47 -29Z', copper, linen);
      inkAccent('M-47 -46 L43 -45 48 -41 -47 -41Z', brass);
      layer(11, -58, wave(1.2) * 0.07 + 0.28 * attack - 0.3 * wind, () => {
        cut('M-39 -5 L-31 -9 31 -8 39 -5 37 3 10 4 7 14 -7 14 -9 4 -39 4Z', darkHide, linen, 1.35);
        line('M-34 -3 L33 -4 M-5 9 L6 9', brass, 1.55);
      }, 1 - 0.34 * attack);
      platen.paint(() => {
        cut('M-34 -7 L20 -9 31 -4 29 8 -35 11 -41 6 -39 -3Z', copper, linen);
        inkAccent('M-39 1 L30 -2 29 8 -35 11 -41 6Z', darkHide);
        line('M-37 -1 L28 -4 M-34 7 L24 4', brass, 1.4 + 0.35 * guard);
      });
    },
  };
}

export function bound({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const jaw = strikingPart(20 + 16 * attack, 4 - 7 * wind - 12 * recoil, -0.14 + 0.2 * attack - 0.22 * wind + wave(1.6) * 0.11, 35, 10);
  return {
    origin: jaw.origin,
    paint() {
      for (const [i, x] of [-42, -24, 9, 28].entries()) {
        const far = i === 1 || i === 3;
        layer(x, far ? 18 : 24, wave(1.9, i * 1.3) * 0.12 + (i < 2 ? 0.11 : -0.23) * attack, () => {
          cut('M-11 -18 L12 -18 19 -4 11 9 10 18 23 23 20 33 -13 34 -21 25 -15 10 -22 1Z', far ? darkHide : hide, linen);
          inkAccent('M-18 0 L-10 -15 10 -15 16 -5 1 -1 -9 8Z', copper);
          inkAccent('M-15 19 L7 21 19 25 19 31 -12 32 -20 25Z', darkHide);
          line('M-11 7 L10 1 M-12 13 L7 8 M-11 28 L14 27', linen, 1.6);
        }, far ? 0.84 : 1, far ? 0.82 : 1);
      }
      layer(-20, -10, wave(1.6) * 0.09 + recoil * 0.17 + 0.16 * guard, () => {
        cut('M-55 23 L-53 -14 -24 -47 -11 -49 11 -41 30 -49 51 -36 39 -4 33 20 -4 32 -51 33Z', darkHide, linen);
        cut('M-52 -13 L-23 -45 -10 -46 12 -38 29 -47 49 -36 36 -11 13 -8 -6 -15 -34 -1Z', cream, brass, 1.4, 0.23);
        inkAccent('M-45 -14 L-23 -42 -9 -43 12 -36 -7 -19 -34 -4Z', '#dbb981');
        inkAccent('M13 -35 L29 -45 45 -36 35 -16 13 -11 -5 -17Z', '#f5e2b3');
        line('M-42 -13 L-22 -35 -11 -37 5 -34 M-39 -9 L-21 -28 -12 -30 -1 -28 M-35 -6 L-20 -22 -10 -24 M14 -29 L28 -39 41 -35 M9 -24 L27 -34 37 -31 M8 -20 L26 -29 34 -26', '#997454', 1.5);
        line('M-5 -17 L13 -37 M-33 4 L-5 -9 13 -3 35 -6', hide, 2.25);
        inkAccent('M-51 4 L-30 5 -6 -7 13 -1 32 -4 31 12 -6 23 -49 25Z', '#ac8052');
        inkAccent('M-49 19 L-13 16 30 5 30 11 -9 25 -49 28Z', darkHide);
        line('M-47 22 L-11 19 28 9 M-44 24 L-37 23 M-31 23 L-24 22 M-18 22 L-11 22 M-5 20 L2 18 M8 16 L15 14 M21 12 L26 10', linen, 1.05);
        for (const x of [-39, -21, -4]) {
          layer(x, 16 - (x + 39) * 0.16, 0.12, () => line('M-3 -12 L-3 9 M3 -14 L3 8 M-3 -7 L3 -8 M-3 2 L3 1', ink, 1.8));
        }
      });
      jaw.paint(() => {
        layer(9, 14, 0.14 + 0.4 * wind - 0.23 * attack, () => {
          cut('M-23 -4 L-11 -7 1 3 15 3 22 -4 29 -2 24 13 9 19 -10 14 -25 7Z', darkHide, linen);
          inkAccent('M-9 -2 L-5 7 0 4 3 10 8 4 13 7 17 2 22 4 24 0 26 1 22 9 8 13 -6 8Z', cream);
        });
        cut('M-24 1 L-21 -18 -5 -28 18 -24 36 -11 40 4 35 10 26 9 22 14 13 9 7 16 1 12 -9 11Z', hide, linen);
        inkAccent('M-19 -17 L-5 -25 17 -22 32 -12 13 -14 -2 -18 -17 -12Z', copper);
        inkAccent('M9 -7 L20 -9 24 -6 17 -2 9 0Z', ink);
        inkAccent('M2 9 L14 8 22 10 34 4 39 2 35 10 26 9 22 14 13 9 7 16 1 12Z', linen);
      });
    },
  };
}
