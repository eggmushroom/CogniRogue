import { g, withContext } from './canvas';
import { cut, drawPaperCutout, layer, line } from './creature-paper';
import { PRINT as P } from './theme';

// 手绘字形与立绘共用裁切、留白和排线。宽度用于居中，偏移和角度用来校正字形的视觉基线。
const glyphs = {
  C: { width: 69, path: 'M16 7 Q30 0 47 2 L65 8 L67 30 L58 29 L52 17 L40 14 Q26 14 22 33 L20 51 Q20 74 33 81 L45 83 L55 77 L61 64 L69 65 L65 87 L49 94 Q18 99 6 76 L1 62 L0 42 L5 21 Z' },
  O: { width: 76, path: 'M23 5 Q39 -3 57 5 L69 16 L76 36 L75 62 L68 81 L55 92 Q36 101 18 91 L6 78 L0 56 L2 31 L10 14 Z M32 17 L24 27 L21 45 L23 67 L30 79 L41 82 L50 77 L55 66 L56 45 L52 24 L44 16 Z' },
  G: { width: 76, path: 'M16 8 Q36 -2 56 3 L69 8 L71 31 L62 30 L55 18 L41 14 L29 20 L23 35 L22 59 Q24 78 39 82 L50 81 L55 77 L56 61 L44 58 L44 49 L76 48 L76 57 L70 62 L70 86 L52 94 L30 95 L14 88 L4 73 L0 52 L4 28 Z' },
  N: { width: 77, path: 'M0 4 L27 4 L57 64 L57 18 L47 12 L48 4 L77 4 L76 12 L68 17 L69 93 L55 93 L20 30 L21 79 L31 84 L31 92 L1 92 L1 85 L10 80 L10 17 L0 12 Z' },
  I: { width: 38, path: 'M0 4 L38 3 L37 12 L28 17 L27 79 L37 84 L37 93 L0 93 L1 84 L11 79 L10 17 L1 13 Z' },
  R: { width: 77, path: 'M1 4 L45 3 L61 7 L71 17 L73 32 L68 45 L55 52 L63 63 L70 80 L77 84 L77 93 L57 93 L46 67 L38 57 L28 56 L28 79 L37 84 L37 93 L0 93 L1 84 L10 79 L10 17 L1 12 Z M28 15 L28 44 L41 44 L50 38 L53 27 L49 19 L41 15 Z' },
  U: { width: 77, path: 'M0 4 L37 3 L36 12 L27 18 L27 59 Q27 78 40 81 L49 80 Q58 77 59 60 L59 17 L50 12 L50 4 L77 4 L76 12 L70 17 L70 63 Q69 83 55 91 Q38 100 19 91 L11 84 L7 68 L8 17 L0 12 Z' },
  E: { width: 68, path: 'M0 4 L65 3 L65 27 L56 26 L51 15 L28 15 L27 41 L43 41 L48 33 L55 33 L55 61 L47 61 L42 52 L27 52 L28 80 L52 80 L59 66 L68 66 L65 93 L0 93 L1 84 L9 79 L9 17 L1 12 Z' },
};

const lettering = [
  { letter: 'C', y: 1, tilt: -0.036 }, { letter: 'O', y: 0, tilt: -0.025 },
  { letter: 'G', y: 0, tilt: 0.017 }, { letter: 'N', y: 2, tilt: -0.018 },
  { letter: 'I', y: 0, tilt: 0.027 }, { letter: 'R', y: 0, tilt: -0.024 },
  { letter: 'O', y: 2, tilt: 0.029 }, { letter: 'G', y: 0, tilt: -0.022 },
  { letter: 'U', y: 0, tilt: 0.01 }, { letter: 'E', y: 1, tilt: 0.032 },
] as const;

const GAP = 9;
const WIDTH = lettering.reduce((w, { letter }) => w + glyphs[letter].width, 0) + GAP * (lettering.length - 1) + 36;
const HEIGHT = 186;
const RESOLUTION = 2;
let wordmark: HTMLCanvasElement | undefined;

function drawBook(cx: number, cy: number) {
  drawPaperCutout({ size: 62 }, { x: cx, y: cy }, () => layer(cx, cy, -0.09, () => {
    cut('M-30 -13 L-10 -17 L0 -13 L25 -18 L30 10 L6 17 L-5 15 L-28 18 Z', P.stamp, P.cord, 1.6, 0.23);
    cut('M-27 -16 Q-13 -22 0 -14 L0 11 Q-13 4 -24 11 Z', P.paper[3], P.parchment, 1.4, 0.22);
    cut('M0 -14 Q11 -21 23 -20 L26 5 Q13 6 0 11 Z', P.parchment, P.parchment, 1.4, 0.22);
    line('M-21 -12 Q-12 -15 -5 -11 M-20 -7 Q-12 -10 -5 -6 M-20 -2 Q-12 -5 -5 -1 '
      + 'M5 -11 Q12 -15 19 -15 M5 -6 Q12 -10 19 -10 M5 -1 Q12 -5 17 -5', P.bronze[1], 0.85);
  }));
}

function createWordmark() {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * RESOLUTION;
  canvas.height = HEIGHT * RESOLUTION;
  const context = canvas.getContext('2d')!;
  context.scale(RESOLUTION, RESOLUTION);

  withContext(context, () => {
    drawBook(WIDTH / 2, 30);

    let x = 18;
    for (const { letter, y, tilt } of lettering) {
      const { width, path } = glyphs[letter];
      const cx = x + width / 2;
      const cy = 118 + y;
      drawPaperCutout({ size: 100 }, { x: cx, y: cy }, () => layer(cx, cy, tilt, () => {
        layer(-width / 2, -48, 0, () => {
          layer(2, 3, 0, () => cut(path, P.bronze[2], P.brass, 1.6, 0, false));
          cut(path, P.paper[3], P.parchment, 1.8, 0.34);
        });
      }), { pad: 0.6, hatching: { gap: 3.7, minSpan: 9, ink: 0.86, accents: 1 } });
      x += width + GAP;
    }
  });
  return canvas;
}

export function drawTitleWordmark(cx: number, top: number) {
  wordmark ??= createWordmark();
  g.drawImage(wordmark, cx - WIDTH / 2, top, WIDTH, HEIGHT);
}
