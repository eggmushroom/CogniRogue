import { cut, dot, inkAccent, layer, line } from '../creature-paper';
import { strikingPart, type EnemyDrawing, type EnemyMotion } from './pose';

const black = '#252330';
const aubergine = '#443447';
const violet = '#6d5a77';
const lilac = '#a58da8';
const bone = '#e9dfc7';
const ash = '#b9a9a9';
const ember = '#dc8b62';

export function whisperer({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const face = strikingPart(13 + 16 * attack - 8 * guard, -26 + 7 * recoil - 10 * wind, -0.18 + 0.26 * attack + wave(2.3) * 0.12, 38, 8);
  return {
    origin: face.origin,
    paint() {
      layer(-20, 6, -0.2 + wave(2.3, -1) * 0.15 + 0.19 * recoil, () => {
        cut('M-48 43 Q-24 24 -26 -6 Q-27 -37 6 -59 Q21 -70 35 -58 L25 -49 Q-1 -26 18 -2 Q28 5 30 17 Q17 13 8 21 L-5 49 -23 43 -38 53 -36 45Z', aubergine, lilac, 1.5, 0.23);
        inkAccent('M-26 23 Q-21 8 -24 -9 Q-24 -36 9 -59 Q21 -68 33 -58 Q8 -55 -7 -34 Q-13 -22 -9 -7 Q-3 12 -26 37 L-39 46Z', violet);
        line('M-15 28 Q-8 13 -12 2 M-22 38 L-28 44 M-19 -16 Q-15 -40 9 -52', lilac, 1.6);
      });
      face.paint(() => {
        cut('M-26 -13 Q-16 -30 6 -23 Q21 -20 22 -8 L38 -1 32 5 23 7 Q37 10 33 21 Q22 33 4 22 L-5 19 -13 25 -23 16 -20 3Z', ash, bone);
        inkAccent('M-23 -13 Q-12 -29 7 -22 L16 -15 0 -17 -8 -9 -12 1 -18 4Z', bone);
        inkAccent('M-12 3 Q-22 -2 -14 -12 Q-5 -16 -1 -8 L-6 6Z', violet);
        line('M-14 -6 Q-8 -12 -6 -6 L-9 0 M7 -5 Q13 -8 20 -4 M10 -4 L18 -1', black, 2.1);
        layer(20, 15, 0.06, () => {
          inkAccent('M-11 -4 Q2 -11 13 -5 Q16 5 4 9 Q-7 10 -11 -4Z', black);
          inkAccent('M-6 -3 Q5 -8 11 -4 L11 -1 -4 0Z', bone);
          line('M-8 2 Q0 6 8 3', ember, 1.35);
        }, 1 + 0.2 * attack, 0.75 + 0.6 * attack + 0.12 * wind);
      });
      layer(15 + 12 * attack - 7 * guard, 6 + wind * 9, -0.31 + 0.46 * attack - 0.38 * wind + wave(2.3, 0.65) * 0.13, () => {
        cut('M-31 11 Q-21 1 -12 -3 L0 -4 11 -13 Q16 -15 17 -11 L10 -4 22 -8 23 -4 8 6 2 11 -10 9 -20 23Z', violet, ash, 1.2, 0.16);
        line('M-11 4 L-2 1 M6 2 L17 -5 M-24 12 L-18 12', lilac, 1.4);
      });
    },
  };
}

export function blankLeaf({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const curl = strikingPart(8 + 18 * attack, 1 - 10 * wind + 8 * recoil, -0.12 + 0.38 * attack - 0.16 * guard + wave(1.8) * 0.15, 41, -37);
  return {
    origin: curl.origin,
    paint() {
      layer(-22, 1, -0.12 + 0.25 * guard - 0.3 * recoil + wave(1.8, -1) * 0.12, () => {
        cut('M-30 -34 L19 -54 24 -45 17 -25 20 -8 16 15 23 39 -28 53 Q-19 38 -25 19 L-28 5 Q-33 -16 -30 -34Z', '#9b889c', bone, 1.35, 0.19);
        inkAccent('M-29 -33 L18 -51 22 -44 -21 -26 -22 5 -29 0Z', lilac);
        line('M-27 -30 L16 -47 M-25 46 L17 36', bone, 1.55);
      });
      curl.paint(() => {
        cut('M-37 -44 Q-19 -52 5 -48 L32 -52 41 -37 35 -21 Q28 -1 34 19 L42 37 Q29 50 3 52 Q-12 43 -33 53 Q-22 32 -28 14 L-34 -3Z', bone, '#f6ead1', 1.5, 0.16);
        inkAccent('M32 -52 L26 -34 41 -37Z', ash);
        inkAccent('M-30 18 Q-19 36 3 41 Q22 42 37 32 L42 37 Q28 50 3 52 Q-12 43 -33 53 Q-23 32 -30 18Z', ash);
        line('M-30 -41 Q-14 -45 4 -45 M22 -47 L26 -34 38 -37 M-26 44 Q-11 39 0 47', '#a38695', 1.35);
        inkAccent('M-17 -37 Q-20 -20 -14 -6 Q-9 10 -14 25 L-12 34 Q-6 14 -10 -1 Q-17 -20 -14 -38Z', '#cdbbac');
      });
    },
  };
}

export function ashenCopy({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const page = strikingPart(6 + 21 * attack - 9 * guard, -2 - 10 * wind, -0.17 - 0.35 * attack + wave(2.7) * 0.13, 42, -12);
  return {
    origin: page.origin,
    paint() {
      layer(-21, 14, -0.2 + 0.27 * recoil, () => {
        cut('M-44 -35 L-22 -42 5 -27 29 -35 51 -21 41 32 14 38 -10 28 -28 29 -52 22Z', aubergine, ash);
        cut('M-42 -37 L-28 -39 -22 -46 -14 -39 -6 -42 6 -31 14 -19 6 27 -6 31 -18 23 -30 26 -44 20 -40 9 -50 0 -44 -14Z', '#aba09d', bone);
        inkAccent('M-40 -35 L-28 -37 -23 -45 -15 -38 -7 -40 6 -30 14 -18 10 0 7 -20 -13 -29 -23 -26 -31 -34Z', '#54434b');
        inkAccent('M-43 18 L-34 11 -21 17 -13 15 -6 21 5 19 6 26 -7 30 -17 22 -31 25Z', '#5c4847');
        line('M-35 -23 L-9 -15 M-38 -17 L-7 -8 M-34 -10 L-12 -4 M-33 -4 L-14 0', aubergine, 1.55);
        line('M-46 1 L-36 9 -31 7 M-27 -38 L-23 -42 -15 -37', ember, 1.7);
      });
      page.paint(() => {
        cut('M-12 -27 Q14 -43 40 -35 L48 -38 47 -31 53 -24 45 -19 42 -12 48 -5 42 3 43 15 33 18 31 25 20 23 15 31 Q0 25 -21 34Z', bone, ash, 1.45, 0.2);
        inkAccent('M38 -35 L48 -38 47 -31 52 -24 45 -19 42 -12 48 -5 42 3 43 15 33 18 31 25 20 23 15 31 0 28 7 19 17 16 25 4 23 -6 30 -16 36 -20 35 -29Z', '#54414b');
        inkAccent('M39 -28 L44 -33 47 -27 46 -23 41 -22Z M24 6 L27 2 29 5 24 13 19 15 22 10Z', ember);
        line('M-10 -17 Q8 -29 25 -28 M-13 -10 Q6 -21 23 -22 M-14 -2 Q2 -12 19 -14 M-17 5 Q0 -4 18 -6 M-18 12 Q-4 5 10 4', aubergine, 1.5);
        line('M-12 -23 L-20 31 M24 14 L31 10 34 3 M35 -10 L38 -15 43 -16', '#ac6d5d', 1.55);
      });
      for (const [i, [x, y]] of [[34, -45], [47, -55], [57, -30]].entries()) {
        layer(x + 15 * attack, y + wave(2.3, i * 1.4) * 6, wave(2.7, i) * 0.4, () => {
          cut('M-4 3 L-3 -3 5 -5 4 1 1 5Z', i === 1 ? violet : ember, bone, 0.85, 0.12);
        }, 0.8 - i * 0.12, 0.85 - i * 0.09);
      }
    },
  };
}

export function forgottenReader({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const book = strikingPart(15 + 17 * attack - 8 * guard, 16 - 9 * wind, -0.19 - 0.55 * attack + 0.15 * wind + wave(1.8) * 0.09, 37, 5);
  return {
    origin: book.origin,
    paint() {
      layer(-22, 6, 0.04 + 0.19 * recoil + wave(1.4) * 0.08, () => {
        cut('M-35 45 L-26 14 -27 -5 Q-23 -28 2 -32 Q30 -32 34 -9 L27 13 29 38 16 44 15 55 2 44 -19 54 -17 43Z', aubergine, ash);
        inkAccent('M-31 42 L-24 15 -24 -6 Q-18 -24 -1 -29 L-3 -16 -13 -1 -16 33Z', violet);
        inkAccent('M-4 -11 L8 2 17 -10 20 32 11 43 2 43Z', black);
        line('M-29 37 L-21 34 -16 4 M-11 45 L-3 30 M20 27 L18 36', lilac, 1.6);
      });
      layer(-11, -37 + wave(1.8) * 3, -0.06 + 0.26 * guard - 0.21 * recoil + wave(1.8) * 0.1, () => {
        cut('M-32 8 L-30 -12 -17 -26 2 -30 20 -23 31 -9 28 7 20 21 10 14 -5 19 -22 20Z', violet, bone);
        inkAccent('M-28 10 L-26 -11 -15 -23 1 -27 15 -22 24 -13 11 -14 -2 -18 -16 -13 -17 7 -19 17Z', lilac);
        inkAccent('M-16 -6 L-3 -14 13 -13 25 -7 25 8 15 15 3 13 -7 17 -16 13Z', black);
        line('M-18 -3 L-10 -3 M5 -3 Q9 -7 13 -3', bone, 2);
        cut(dot(-2, -2, 7.5) + dot(20, -2, 7.5), '#65556d', bone, 1.1, 0.12);
        line(dot(-2, -2, 7.2) + dot(20, -2, 7.2), bone, 1.5);
        line('M-5 -3 L-2 -6 M17 -3 L20 -6', '#dad0ad', 1.3);
      });
      book.paint(() => {
        cut('M-31 -6 L-20 -16 1 -8 20 -17 42 -10 37 5 39 19 17 14 1 25 -20 13 -35 14Z', aubergine, lilac);
        cut('M-28 -10 L-18 -17 1 -10 21 -19 39 -12 35 6 37 15 17 11 1 21 -20 9 -33 12Z', ash, bone, 1.15, 0.14);
        inkAccent('M-28 -9 L-18 -16 1 -9 1 20 -20 9 -32 11Z', bone);
        line('M-24 -7 L-16 -11 -4 -6 M-26 -1 L-16 -5 -4 0 M-17 0 L-5 5 M8 -7 L22 -14 33 -10 M8 -1 L22 -8 32 -5 M8 5 L22 -2', violet, 1.55);
        line('M1 -8 L1 20', aubergine, 2);
        cut('M-29 8 Q-29 3 -25 2 L-19 6 -16 11 -11 12 -13 16 -24 16Z M19 14 L21 7 25 5 27 9 31 5 34 6 33 14 24 17Z', violet, ash, 1.05, 0.12);
      });
    },
  };
}

export function silencer({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const finger = strikingPart(-12 + 30 * attack - 4 * guard, 24 - 9 * wind, 0.05 + 0.86 * attack + wave(1.6) * 0.05, 11, -42);
  return {
    origin: finger.origin,
    paint() {
      layer(-17, 14, 0.09 + 0.17 * recoil, () => {
        cut('M-45 40 L-34 16 -32 -4 -47 -20 -24 -25 -7 -18 10 -26 38 -27 30 -9 20 0 25 21 35 43 11 38 1 48 -17 44 -32 47Z', aubergine, ash);
        inkAccent('M-44 -20 L-25 -23 -8 -17 -17 0 -21 19 -38 38 -34 16 -31 -4Z', violet);
        inkAccent('M12 -20 L36 -26 28 -10 20 -3 18 18 28 39 11 37 1 44 -9 37 8 13Z', black);
        line('M-34 -15 L-21 -13 -26 -5 M-23 8 L-28 26 M-11 41 L-5 32 M28 -19 L17 -9', lilac, 1.65);
      });
      layer(-8, -29 - wind * 5, -0.13 + 0.34 * recoil + 0.19 * attack + wave(1.6, -0.8) * 0.1, () => {
        cut('M-27 -12 L-18 -31 6 -36 26 -25 29 -5 20 7 17 26 4 33 -12 28 -27 10Z', bone, '#f4e4ce', 1.55, 0.21);
        inkAccent('M-24 9 L-13 16 4 23 17 18 17 26 4 33 -12 28Z', ash);
        inkAccent('M-21 -12 L-13 -21 2 -19 -1 -11 -14 -6Z M9 -17 L23 -20 24 -11 16 -8 9 -10Z', black);
        inkAccent('M-1 -12 L7 -14 12 6 4 10 -1 6Z', lilac);
        line('M-13 14 Q3 19 17 10 M-10 11 L-9 17 M-3 13 L-2 20 M4 13 L6 19 M12 10 L14 16', aubergine, 2.15);
        line('M-24 -11 L-16 -29 4 -33 M-18 20 L-8 26', '#ffecd1', 1.7);
      });
      finger.paint(() => {
        cut('M-20 34 L-17 21 -8 7 -7 -5 0 -12 2 -38 Q4 -47 11 -42 L12 -16 19 -14 23 -5 15 10 7 15 2 29 -5 37Z', '#8f748e', bone);
        inkAccent('M3 -37 Q5 -44 9 -41 L8 -14 5 -9 -2 -7 1 -12Z', ash);
        line('M4 -32 L10 -33 M3 -23 L10 -24 M2 -13 L8 -14 M13 -14 L11 -1 17 0 M18 -10 L16 3 19 4 M-12 20 L3 24', aubergine, 1.65);
      });
    },
  };
}

export function lethe({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const surge = strikingPart(2 + 18 * attack - 9 * guard, -13 - 9 * wind, -0.07 + 0.2 * attack + 0.24 * recoil + wave(1.5) * 0.13, 52, 3);
  return {
    origin: surge.origin,
    paint() {
      layer(-14, 28, wave(1.5, -0.85) * 0.11 - 0.12 * recoil, () => {
        cut('M-57 9 Q-43 -5 -23 1 Q-5 7 11 -2 Q27 -11 51 -4 L45 -1 Q67 -1 64 7 Q57 12 46 12 L53 18 Q31 29 11 24 Q-2 20 -20 25 Q-38 29 -49 22 L-40 17 -59 16Z', '#414458', lilac, 1.5, 0.22);
        inkAccent('M-51 11 Q-35 1 -21 5 Q-1 11 15 1 Q34 -7 50 -3 Q21 1 14 8 Q0 19 -17 12 Q-41 9 -51 11Z', '#7d8298');
        line('M-42 20 Q-30 23 -19 19 Q0 14 14 19 Q27 23 45 17 M17 13 Q29 11 38 8 M45 7 L54 6', '#a2a8b2', 1.65);
      }, 1 + 0.1 * attack, 1);
      surge.paint(() => {
        cut('M-56 45 Q-54 28 -41 15 Q-33 5 -29 -17 Q-22 -42 2 -49 Q19 -56 36 -48 L34 -45 47 -46 44 -41 Q61 -34 60 -20 L55 -24 61 -13 Q61 -3 52 3 L47 10 47 1 37 7 41 -4 35 0 Q36 -11 27 -17 Q18 -21 13 -14 Q9 -9 12 6 Q14 23 -3 33 Q-13 39 -23 35 Q-39 35 -47 44Z', '#646981', '#bec1ca', 1.6, 0.2);
        inkAccent('M-56 45 Q-54 29 -41 15 Q-32 3 -29 -16 Q-24 -35 -5 -45 Q15 -55 34 -47 L31 -44 46 -45 42 -41 Q58 -34 60 -20 L53 -25 60 -13 Q60 -3 52 3 L48 9 48 1 37 6 41 -4 36 -1 Q40 -13 27 -20 Q16 -24 9 -15 Q3 -7 7 7 Q1 4 -1 -7 Q-4 -19 9 -26 Q25 -34 40 -19 Q35 -34 16 -35 Q-13 -33 -18 -5 Q-28 32 -48 41Z', '#b9bcc9');
        inkAccent('M-30 31 Q-8 22 -3 7 Q0 13 0 19 Q6 14 8 2 Q17 26 -3 33 Q-13 39 -23 35Z', '#3e4057');
        line('M-47 35 Q-32 17 -28 4 Q-21 -29 3 -39 M-39 36 Q-16 25 -11 3 Q-7 -13 -2 -17 M11 -38 Q25 -43 42 -33 M43 -22 Q51 -17 49 -7', '#dfdacb', 1.8);
        inkAccent('M-13 4 Q-4 4 -2 11 Q-10 10 -16 14Z', '#37394d');
      });
      for (const [i, [x, y]] of [[57, -16], [65, -8], [56, 6]].entries()) {
        layer(x + 13 * attack, y + wave(1.5, i) * 5, -0.3 + i * 0.5, () => {
          cut('M-4 4 Q-5 -1 4 -6 L5 -1 Q5 4 -1 6Z', '#a9adbd', bone, 0.85, 0.13);
        }, 0.7, 0.7);
      }
    },
  };
}

export function nightWatch({ t, attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const lantern = strikingPart(25 + 14 * attack, 7 + 7 * guard - 12 * wind, 0.08 - 0.57 * attack + 0.24 * wind + wave(1.5) * 0.12, 23, 17);
  return {
    origin: lantern.origin,
    paint() {
      layer(-23, 14, 0.11 * recoil + wave(1.5) * 0.06, () => {
        cut('M-29 -7 L-23 -22 -4 -35 17 -25 26 -9 20 17 29 41 9 39 0 46 -15 38 -36 42 -28 13Z', '#394658', ash);
        inkAccent('M-30 34 L-27 -2 -21 -19 -5 -32 0 -27 -13 -17 -15 1 -19 29Z', '#596d7c');
        line('M-28 32 L-24 1 M-16 37 L-12 11 M4 42 L4 21', '#84919a', 1.65);
        cut('M-25 5 L-18 -2 13 -3 20 3 13 10 -17 11Z', '#635052', bone, 1.2);
        inkAccent('M1 -4 L12 -5 13 8 2 10Z', '#cd9e68');
      });
      layer(-18, -38, -0.12 + 0.21 * recoil + wave(1.6) * 0.1, () => {
        cut('M-23 -3 L-18 -21 1 -29 20 -21 29 -8 25 12 13 22 -6 21 -19 11Z', '#5c7181', ash);
        inkAccent('M-20 -3 L-17 -20 1 -27 16 -21 6 -19 -12 -12 -14 5 -17 11Z', '#8fa0a6');
        inkAccent('M-10 -2 L2 -13 18 -13 25 -6 22 12 11 19 -4 16Z', black);
        inkAccent('M10 -3 L20 -5 19 0 10 3Z', '#f1ce87');
      });
      layer(8, -12 - 5 * wind, -0.18 + 0.56 * attack, () => {
        cut('M-14 -6 L-1 -10 15 -3 24 0 23 9 14 11 4 8 -7 7Z', '#5c7181', ash, 1.2);
        line('M-11 -5 L2 -7 L16 -1', '#849fac', 1.6);
        inkAccent('M13 -2 L22 0 22 8 15 10Z', '#c29b68');
      }, 1 + 0.24 * attack);
      lantern.paint(() => {
        cut('M-12 -19 Q-14 -32 0 -32 Q13 -33 14 -20 L8 -20 Q7 -26 0 -26 Q-6 -26 -6 -20Z', '#b58a5e', ash, 1.15);
        cut('M-21 -18 L18 -19 23 -13 22 25 16 30 -18 31 -24 25 -24 -12Z', '#80674f', bone);
        cut('M-17 -11 L17 -12 16 23 -17 25Z', '#345465', ash, 1.2, 0.12);
        inkAccent('M-15 -10 L13 -11 11 1 4 4 2 9 -3 9 -5 5 -12 1Z', '#869da6');
        inkAccent('M-13 -6 L10 -7 8 0 3 4 -3 4 -10 0Z', '#86bec0');
        inkAccent('M-14 16 L14 15 13 23 -14 24Z', '#78aaa9');
        const dropY = 5 + (t * 18 % 10);
        layer(0, dropY, 0, () => inkAccent('M0 -3 Q6 3 0 4 Q-6 3 0 -3Z', '#d0ded0'));
        line('M-17 15 Q-9 11 -2 14 Q6 17 16 13 M-20 28 L16 27', bone, 1.5);
      });
    },
  };
}

export function eraser({ attack, wind, guard, recoil, strikeIndex, wave }: EnemyMotion): EnemyDrawing {
  const direction = strikeIndex % 2 ? -1 : 1;
  const blockX = 21 + 21 * attack - 9 * wind;
  const blockY = 6 + direction * (17 * attack - 18 * wind) + wave(1.2, 0.8) * 3;
  const block = strikingPart(blockX, blockY, -0.24 + 0.45 * direction * attack + wave(1.2) * 0.09, 31, 12);
  return {
    origin: block.origin,
    paint() {
      layer(-13 - recoil * 7, -1, wave(1.2) * 0.055 + recoil * 0.14, () => {
        cut('M-47 46 L-36 21 -40 -9 -30 -27 -17 -36 -14 -51 6 -64 30 -60 41 -38 35 -22 26 -13 22 16 25 41 12 55 -3 43 -16 56 -24 47 -41 56Z', aubergine, ash, 1.6, 0.25);
        inkAccent('M-43 43 L-35 21 -37 -9 Q-27 -25 -17 -31 L-12 -20 -25 8 -25 37Z', violet);
        inkAccent('M-12 -48 L7 -61 28 -58 38 -39 28 -32 21 -43 10 -47 -2 -35 -7 -23Z', lilac);
        inkAccent('M-6 -33 L6 -45 22 -44 31 -31 26 -18 11 -14 -4 -23Z', black);
        inkAccent('M13 -34 L24 -36 21 -29 13 -27Z', bone);
        line('M-25 -22 L-30 -7 M-30 29 L-26 19 M-11 42 L-6 35 M9 49 L16 43', lilac, 1.7);
        line('M-39 48 L-25 40 -16 48 -3 33 12 45 21 38 M-37 44 L-25 37 -16 45 -3 30 12 42 19 36', violet, 1.25);
      });
      layer(11 - 9 * guard, 29, 0.14 - 0.17 * attack + 0.15 * recoil, () => {
        cut('M-32 -15 Q-17 -26 -4 -23 L21 -26 37 -17 33 26 17 30 2 23 -14 29 -36 17Z', bone, ash, 1.35, 0.17);
        line('M-24 -12 L-7 -17 18 -20 M-25 -5 L-7 -10 27 -14 M-25 3 L-6 -2 28 -6 M-25 11 L-6 6 29 2 M-26 17 L-8 14 13 11', aubergine, 1.7);
        inkAccent('M-4 -1 L5 -3 8 -1 22 -5 31 -3 30 12 24 12 18 17 11 15 1 19 -6 17Z', bone, 0.47 + attack * 0.53);
        inkAccent(direction > 0 ? 'M5 2 L32 -7 33 16 13 23 -3 16Z' : 'M0 -16 L32 -22 34 -6 7 5 -4 1Z', bone, attack);
      });
      layer(3, -18, Math.atan2(blockY + 18, blockX - 3), () => {
        cut('M-12 -6 L-4 -11 13 -8 28 -5 34 0 28 9 12 10 -5 7Z', violet, ash, 1.35);
        line('M-7 -4 L5 -7 17 -4 M9 5 L27 5', lilac, 1.65);
      }, Math.hypot(blockX - 3, blockY + 18) / 30);
      block.paint(() => {
        cut('M-26 -9 L-14 -23 29 -23 39 -14 36 9 31 12 -13 19 -26 12Z', '#c38884', bone);
        inkAccent('M-25 -9 L-13 -21 29 -21 36 -14 -15 -11 -17 -7Z', '#f2c5a7');
        inkAccent('M-13 -9 L11 -11 9 15 -13 19 -14 9Z', '#65536c');
        inkAccent('M-12 -8 L7 -9 6 -2 -12 -1Z', ash);
        inkAccent('M12 7 L35 0 36 9 31 12 10 16Z', '#885862');
        line('M-9 4 L3 2 M-9 8 L3 6 M18 -16 L28 -16 33 -12 M16 12 L31 8', bone, 1.5);
        line('M15 -6 L18 -5 23 -7 M19 -1 L26 -4 31 -3 M24 4 L28 1 34 0', '#885862', 1.35);
      });
    },
  };
}
