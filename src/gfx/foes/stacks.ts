import { cut, dot, inkAccent, layer, line } from '../creature-paper';
import { strikingPart, type EnemyDrawing, type EnemyMotion } from './pose';

const bog = '#384638';
const moss = '#6b8756';
const fern = '#a4ae6b';
const ivory = '#e3d6a3';
const pulp = '#b8a679';
const bark = '#735c3f';
const ink = '#2b3026';

export function damp({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const corner = strikingPart(15 + 13 * attack, -9 + 20 * attack, wave(2.6) * 0.12 - 0.3 * wind + 0.32 * attack, 40, -14);
  return {
    origin: corner.origin,
    paint() {
      layer(-5, 34, 0, () => {
        cut('M-45 6 Q-40 -2 -17 -4 Q-8 -13 14 -9 L37 -6 Q57 -5 49 3 Q59 11 34 14 Q11 21 -17 15 Q-51 17 -45 6Z', '#536e60', fern, 1.2, 0.2);
        line('M-38 6 Q-22 2 -8 7 M9 12 Q24 12 36 8 M39 1 L47 2', '#aeb88a', 1.6);
      }, 1 + 0.12 * attack, 1);
      layer(-19, -6 + 8 * guard, -0.16 + 0.25 * recoil, () => {
        cut('M-34 -44 Q-17 -48 11 -36 L24 29 Q10 22 -3 28 Q-21 36 -32 26 L-28 12 -34 2 -31 -10Z', '#919873', ivory, 1.45, 0.25);
        inkAccent('M-32 -40 Q-17 -41 10 -33 L12 -22 Q-7 -29 -30 -28Z', ivory);
        line('M-25 -23 Q-11 -25 5 -18 M-25 -15 Q-10 -17 7 -10 M-24 -7 Q-9 -10 1 -5 M-23 10 Q-16 6 -10 6', bark, 1.4);
        inkAccent('M-32 26 L-28 14 Q-15 13 -19 21 Q-13 26 -4 26 Q-23 35 -32 26Z', moss);
      });
      corner.paint(() => {
        cut('M-35 -22 Q-24 -40 -4 -38 Q17 -36 25 -44 Q37 -33 40 -14 L30 -2 26 29 Q16 20 7 26 Q-1 36 -11 30 L-10 20 Q-25 16 -30 25 Q-28 7 -35 -22Z', ivory, '#f0e3b6', 1.45, 0.24);
        inkAccent('M-32 -21 Q-23 -37 -4 -36 Q14 -34 24 -41 L30 -32 Q25 -25 10 -26 Q-5 -29 -16 -22Z', '#efe2b6');
        inkAccent('M-29 12 Q-20 7 -11 12 Q-8 18 0 16 Q12 10 26 18 L26 29 Q16 20 7 26 Q-1 36 -11 30 L-10 20 Q-24 16 -30 25Z', moss);
        line('M-26 -17 Q-8 -26 13 -21 M-25 -8 Q-8 -16 16 -12 M-22 0 L-8 -4', '#8a7e5c', 1.6);
        line('M-24 14 Q-14 8 -6 13 Q1 20 10 15 Q19 10 27 17', '#869275', 1.65);
      });
      layer(8, 39, wave(2.6, 2) * 0.1, () => {
        cut('M0 -8 Q9 2 5 6 Q0 11 -5 6 Q-9 2 0 -8Z', '#7fa397', fern, 0.9, 0.15);
        inkAccent('M-1 -3 Q-6 4 -2 5Z', ivory);
      }, 0.7, 0.75);
    },
  };
}

export function grubQueen({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const head = strikingPart(29 + 9 * attack, 12 + 7 * wind, -0.1 + wave(2.5) * 0.12 - attack * 0.28, 26, 5);
  return {
    origin: head.origin,
    paint() {
      for (const [i, x] of [-45, -22, 4, 27].entries()) {
        layer(x, 25, wave(3.5, i * 1.1) * 0.14 + (i - 1) * 0.13, () => {
          cut('M-7 -6 L8 -6 11 7 5 17 14 21 12 26 -1 26 -5 19 -3 6Z', bog, fern, 1.2);
          line('M2 0 L5 7 0 18 5 22', fern, 1.4);
        });
      }
      layer(-15 - 6 * recoil, -8, -0.13 + wave(2.2) * 0.08, () => {
        cut('M-41 19 C-52 1 -47 -26 -26 -36 C-8 -47 15 -37 24 -20 Q44 -11 39 11 L27 34 Q-10 45 -29 34Z', moss, fern);
        inkAccent('M-40 20 Q-7 32 36 12 L27 34 Q-10 45 -29 34Z', bog);
        line('M-20 -37 Q-36 -19 -31 6 L-20 32 M-7 -37 Q-20 -14 -15 11 L-6 36 M11 -33 Q4 -12 8 12 L12 32', bark, 2);
        line('M-23 -36 Q-39 -14 -34 7 M-10 -36 Q-22 -13 -18 10 M8 -33 Q0 -13 5 13', fern, 2.2);
      }, 1 - 0.08 * guard, 1 + wave(2.2) * 0.06);
      for (const [i, [x, y, scale]] of [[-39, -32, 0.85], [-22, -47, 1.06], [-2, -44, 0.98], [14, -31, 0.77]].entries()) {
        layer(x, y + wave(2.2, i * 0.7) * 2, -0.4 + 0.24 * i, () => {
          cut('M0 -17 C10 -16 13 -4 11 4 Q10 15 0 15 Q-12 14 -11 3 Q-10 -11 0 -17Z', ivory, '#f1e4ae', 1.2, 0.23);
          inkAccent('M-7 2 Q-7 -8 0 -12 Q1 -6 -3 1 Q-5 7 -7 2Z', '#f5e9bb');
          inkAccent('M2 12 Q7 8 8 0 Q12 8 6 13Z', pulp);
        }, scale, scale);
      }
      head.paint(() => {
        cut('M-17 12 Q-23 -1 -13 -15 Q-3 -25 12 -17 Q20 -14 23 -6 L27 -4 26 5 18 12 1 19Z', '#53694a', fern);
        inkAccent('M-10 -13 Q3 -22 16 -11 L19 -5 Q8 -13 -5 -8Z', fern);
        inkAccent(dot(13, -3, 3.4), ink);
        cut('M13 -15 Q17 -27 25 -29 L29 -25 Q21 -23 20 -12Z M4 -17 Q4 -31 13 -39 L17 -36 Q10 -28 10 -17Z', pulp, ivory, 1.1);
      });
    },
  };
}

export function threadworm({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const head = strikingPart(31 + attack * 15 - 7 * recoil, -20 + 20 * attack - 10 * wind + wave(2.2) * 4, wave(2.2, 0.6) * 0.16 + attack * 0.24, 19, 6);
  return {
    origin: head.origin,
    paint() {
      layer(-12, 4, -0.05 + recoil * 0.18, () => {
        cut('M-51 31 C-40 40 -22 42 -13 32 C-3 20 -34 16 -37 -3 C-41 -22 -25 -41 -5 -41 C12 -42 19 -26 42 -29 L45 -11 C22 -2 12 -20 -4 -20 C-15 -20 -22 -11 -17 -2 C-12 7 8 9 10 24 C12 44 -14 53 -35 48 Q-54 46 -58 37Z', '#b7a866', ivory, 1.3, 0.25);
        inkAccent('M-55 37 Q-36 48 -17 46 Q11 40 9 24 C5 15 -9 12 -17 7 Q-26 0 -24 -7 Q-23 -25 -8 -27 C10 -29 27 -10 43 -16 L45 -11 C23 -3 12 -20 -4 -20 Q-22 -19 -17 -2 C-12 7 8 9 10 24 C12 44 -14 53 -35 48 Q-54 46 -58 37Z', moss);
        line('M-39 36 Q-44 40 -42 46 M-26 38 Q-29 44 -26 48 M-14 32 Q-9 38 -9 45 M-12 24 Q-4 23 6 17 M-18 18 Q-9 14 -7 11 M-30 10 L-15 3 M-36 0 L-19 -5 M-38 -11 L-18 -15 M-32 -25 L-12 -19 M-21 -37 L-5 -20 M-5 -41 L3 -21 M11 -35 L12 -18 M25 -28 L21 -13', bark, 1.7);
        line('M-33 -10 Q-32 -26 -15 -34 Q-4 -40 4 -34 M-34 41 Q-22 45 -14 40', ivory, 2.25);
      }, 1 + 0.28 * attack - 0.12 * wind - 0.19 * guard, 1 - 0.15 * attack + 0.08 * wind);
      head.paint(() => {
        cut('M-22 -12 Q-8 -23 7 -17 Q16 -14 21 -7 L19 6 11 15 -1 14 -9 8 -22 8Z', ivory, '#f9e7ad');
        inkAccent('M-16 -11 Q-3 -19 6 -15 L10 -10 Q0 -14 -14 -6Z', '#f1e6b4');
        inkAccent(dot(9, -5, 3), ink);
        inkAccent('M-4 9 Q5 12 17 4 L19 6 11 15 -1 14Z', '#a39367');
      });
    },
  };
}

export function bookwormKing({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const head = strikingPart(13 + attack * 19 - recoil * 5, -23 + 13 * attack, -0.06 + 0.24 * wind - 0.15 * attack + wave(1.7) * 0.12, 38, 9);
  return {
    origin: head.origin,
    paint() {
      for (const [i, [x, y, size]] of [[-49, 34, 0.49], [-34, 27, 0.63], [-18, 25, 0.77], [-4, 17, 0.97], [3, 2, 1.05]].entries()) {
        layer(x + i * 3 * attack, y + wave(2.7, -i * 0.7) * 4 + 17 * guard - i * 3 * wind, -0.25 - i * 0.1 + wave(2.7, -i) * 0.08, () => {
          cut('M-13 9 L-20 24 -9 36 -4 32 -9 23 0 12Z M8 7 L17 23 29 24 29 30 13 31 3 15Z', '#534a35', fern, 1.2);
          cut('M-20 -2 Q-22 -16 -8 -20 Q12 -21 22 -10 L25 8 Q9 22 -14 16Z', i < 3 ? moss : '#526e48', fern);
          inkAccent('M-19 -3 Q-19 -16 -8 -18 Q8 -20 19 -12 Q-2 -12 -6 4 L-14 10Z', fern);
          line('M-14 11 Q5 15 21 5', bog, 2);
        }, size, size);
      }
      head.paint(() => {
        cut('M-28 -12 Q-23 -31 -3 -32 L6 -30 13 -26 Q35 -22 36 -7 L29 3 11 13 -9 14 -25 6Z', moss, fern, 1.6, 0.26);
        inkAccent('M-25 -13 Q-16 -32 4 -29 Q15 -27 23 -21 Q-3 -24 -13 -14 L-14 -2Z', fern);
        cut('M-19 -22 L-28 -44 -18 -40 -7 -31 -5 -52 6 -44 14 -54 17 -33 31 -43 26 -23 Q1 -15 -19 -22Z', '#c39151', ivory);
        inkAccent('M-19 -22 L-22 -30 Q-1 -26 28 -33 L26 -23 Q3 -16 -19 -22Z', '#96633e');
        line('M-19 -25 Q3 -21 25 -28', ivory, 1.8);
        inkAccent('M11 -16 L21 -14 18 -10 11 -10Z', ink);
        layer(14, 6, 0.32 * wind - 0.12 * attack, () => {
          cut('M-18 -1 Q-1 5 12 -3 L24 -9 26 -4 24 3 17 12 4 16 -9 13Z', bark, fern);
          inkAccent('M-12 3 L-1 6 17 -1 23 -6 20 2 13 10 5 8 0 13 -5 9 -10 12Z', ivory);
        });
      });
    },
  };
}

export function moldCopyist({ attack, wind, guard, recoil, wave }: EnemyMotion): EnemyDrawing {
  const quill = strikingPart(24 + 17 * attack, 8 - 8 * guard, -0.42 - 0.6 * wind + 0.86 * attack + wave(2) * 0.09, 30, 20);
  return {
    origin: quill.origin,
    paint() {
      layer(-9, 23, 0.02 + recoil * 0.09, () => {
        cut('M-57 21 Q-45 15 -37 1 Q-17 -9 -5 -8 L12 -16 Q27 -37 40 -21 Q53 -17 50 -4 Q49 8 31 12 Q19 27 -2 29 Q-30 30 -57 25Z', moss, fern);
        inkAccent('M-55 23 Q-28 22 -7 19 Q11 15 28 8 L44 2 Q39 10 31 12 Q19 27 -2 29 Q-31 31 -57 25Z', bog);
        cut('M27 -19 Q24 -33 24 -43 L28 -46 32 -42 32 -29 34 -22Z M38 -20 Q43 -36 50 -42 L54 -40 53 -36 46 -20Z', moss, fern, 1.05);
        inkAccent(dot(26.5, -44, 3) + dot(52, -40, 3), ink);
      }, 1 + attack * 0.13, 1);
      layer(-20, -2, wave(1.4) * 0.08 + 0.19 * guard - 0.15 * recoil, () => {
        cut('M-29 18 Q-45 -1 -33 -24 Q-24 -44 0 -41 Q26 -38 33 -20 Q39 5 20 22 Q6 35 -12 27Z', '#a3935e', ivory, 1.55, 0.24);
        inkAccent('M-32 3 Q-35 -24 -14 -33 Q11 -45 28 -20 Q14 -31 -2 -26 Q-24 -23 -27 3Z', '#cfc18d');
        line('M-22 18 Q-42 -6 -22 -27 Q5 -44 24 -18 Q37 7 11 19 Q-10 26 -20 8 Q-27 -9 -16 -19 Q-1 -32 12 -16 Q22 -4 9 5 Q-1 11 -6 3 Q-10 -4 -3 -7 L2 -5', '#594e37', 2.7);
        line('M-28 9 Q-23 21 -15 24 M18 17 L22 13', ivory, 1.4);
      });
      quill.paint(() => {
        cut('M-11 7 Q-23 -4 -22 -22 Q-21 -41 -7 -56 Q1 -44 4 -36 L1 -28 7 -29 Q11 -12 5 -3 L-2 5 30 20 29 24 -2 11Z', ivory, fern, 1.2, 0.24);
        inkAccent('M-7 -54 Q-11 -34 -9 -15 L-2 4 -12 1 Q-26 -25 -7 -54Z', '#a59c69');
        line('M-7 -47 Q-14 -12 -2 6 L26 21 M-10 -24 L-18 -32 M-9 -13 L-19 -20 M-5 -12 L4 -22', bark, 1.45);
        inkAccent('M24 18 L30 20 29 24 23 21Z', ink);
      });
    },
  };
}
