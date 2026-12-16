import { g, withContext } from './canvas';
import { cut, drawPaperCutout, layer, line, rivet } from './creature-paper';
import { drawArtIcon } from './art/icons';
import { C, FONT_TITLE, PRINT, withAlpha } from './theme';
import { text } from './ui';
import { hover, onClick } from '../input';
import { pressOffset } from './controls';

const WIDTH = 448;
const HEIGHT = 88;
const PAD = 14;
const tag = 'M2 5 L143 3 L306 4 L433 2 L447 15 L445 69 L432 85 L278 84 L128 86 L3 83 L0 51 Z';
const tagBorder = 'M11 14 L143 12 L306 13 L428 11 L438 21 L436 66 L428 76 L277 75 L128 77 L12 74 Z';
const cache = new Map<boolean, HTMLCanvasElement>();

function paperTag(lit: boolean) {
  const cached = cache.get(lit);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = (WIDTH + PAD * 2) * 2;
  canvas.height = (HEIGHT + PAD * 2) * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.translate(PAD, PAD);
  withContext(ctx, () => {
    drawPaperCutout({ size: WIDTH }, { x: WIDTH / 2, y: HEIGHT / 2 }, () => {
      g.save();
      g.translate(1, 4);
      cut(tag, PRINT.bronze[2], PRINT.brass, 1.4, 0, false);
      g.restore();
      cut(tag, lit ? C.ink : PRINT.paper[3], PRINT.parchment, 1.5, 0, false);
      line(tagBorder, withAlpha(PRINT.bronze[1], 0.5), 1.2);
      for (const side of [-1, 1]) layer(side > 0 ? 9 : WIDTH - 10, HEIGHT / 2, 0, () => {
        cut('M-8 -19H0L12 -6V6L0 19H-8Z', '#305350', PRINT.brass, 1.7);
        layer(2, 0, 0, rivet, 2.1, 2.1);
      }, side, 1);
    }, { pad: 0.55 });
  });
  cache.set(lit, canvas);
  return canvas;
}

/** 首页的主操作沿用标题的纸面、裁边和压在纸下的印色。 */
export function homeStart(cx: number, y: number, label: string, run: () => void, detail?: string) {
  const x = cx - WIDTH / 2;
  const lit = hover(x, y, WIDTH, HEIGHT);
  const top = y + pressOffset(lit);
  const mid = top + HEIGHT / 2;
  const ink = PRINT.ink;

  g.drawImage(paperTag(lit), x - PAD, top - PAD, WIDTH + PAD * 2, HEIGHT + PAD * 2);
  text(label, cx, mid - (detail ? 12 : 0), { size: 30, weight: 700, family: FONT_TITLE, color: ink, align: 'center' });
  if (detail) text(detail, cx, mid + 18, {
    size: 18, weight: 600, color: PRINT.bronze[1], align: 'center', maxW: WIDTH - 104,
  });
  drawArtIcon('forward', x + WIDTH - 40, mid, 26, lit ? PRINT.stamp : PRINT.bronze[1]);
  onClick(x, y, WIDTH, HEIGHT, run, label);
}
