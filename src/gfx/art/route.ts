import type { NodeType } from '../../core/model';
import { g } from '../canvas';
import { cut, dot, inkAccent, layer, line } from '../creature-paper';
import { MAP, NODE_TINT, PRINT as P, withAlpha } from '../theme';

const light = '#faeac4';
const iron = '#354040';

// 同一套套色小版画用于路线和卷轴图例，图形的外轮廓比内部色块更重。
export function routePrint(type: Exclude<NodeType, 'boss'>, scale = 1) {
  layer(0, 0, 0, () => {
    g.lineJoin = g.lineCap = 'round';
    inkAccent('M-22 -4L-16 -14L-4 -19L13 -18L22 -7L19 9L9 17L-11 18L-21 9Z',
      NODE_TINT[type], MAP.wash);
    switch (type) {
      case 'event':
        cut('M-15 -18L11 -20L16 -14L18 16L-12 19Z', '#d5af73', light, 2);
        cut('M-13 -18L9 -16L14 -9L10 19L-17 15Z', '#ecd8a7', light, 1.8);
        line('M8 -15L7 -10L13 -9M-10 -13L-6 -13', '#825e40', 1.4);
        line('M-8 -6C-7 -14 6 -12 5 -5Q5 -2 0 0L-2 3', '#234548', 4.4);
        inkAccent(dot(-3, 9, 2.6), '#234548');
        break;
      case 'shop':
        cut('M-16 -4H16V16H-16Z', '#b17e52', light, 2.4);
        cut('M-11 0H10V12H-11Z', iron, '#dcbd89', 1.6);
        line('M2 0V12M-19 16H19', P.ink, 3);
        cut('M-14 -16H14L20 -4V0Q15 6 10 0Q5 6 0 0Q-5 6 -10 0Q-15 6 -20 0V-4Z',
          '#3b756f', light, 2.2);
        inkAccent('M-9 -15H-3L-1 0Q-5 4 -9 0Z M4 -15H9L10 0Q6 4 2 0Z', light);
        line('M-19 -4H19', iron, 1.5);
        break;
      case 'rest':
        line('M-17 10L15 17M-15 17L17 10', P.ink, 6);
        line('M-15 16L16 10', '#ae7f4a', 2);
        cut('M-4 10Q-18 7 -11 -9L-7 -3Q0 -9 -2 -21Q7 -17 8 -6L13 -10Q18 6 4 10Z',
          '#cb693b', '#ffd077', 2.4);
        inkAccent('M-3 8Q-7 4 -1 -4L0 -9Q11 5 3 8Z', '#ffe592');
        break;
      case 'fight':
        for (const side of [-1, 1]) layer(0, 0, 0, () => {
          line('M-16 16L-4 4M-16 3L-3 16', P.ink, 5.5);
          cut('M-12 5L10 -16L18 -18L16 -9L-5 12Z', '#879899', light, 2.4);
          line('M-7 7L15 -15', iron, 1.6);
          line('M-16 3L-3 16', '#a56838', 2.2);
          cut(dot(-16, 16, 2.7), P.brass, light, 1.6);
        }, side, 1);
        break;
      case 'elite':
        cut('M-9 -9L-21 -17L-18 -3L-12 3H12L18 -3L21 -17L9 -9Z', '#735568', light, 2.5);
        cut('M-15 2L-14 -9L-7 -15H7L14 -9L15 2L12 8L8 9L7 16H-7L-8 9L-12 8Z',
          '#e5c997', light, 2.5);
        inkAccent('M-11 -5L-2 -2L-4 4L-10 3Z M11 -5L2 -2L4 4L10 3Z M0 3L3 8H-3Z', P.ink);
        line('M-3 12V16M3 12V16', iron, 2);
    }
  }, scale, scale);
}

export function locationPin() {
  cut('M-14 -7L-8 -14H7L14 -7V3L0 20L-14 3Z', '#285752', light, 2);
  cut(dot(0, -2, 6.5), '#edc478', light, 1.6);
  inkAccent(dot(0, -2, 2.7), iron);
}

/** 在路线印版的页脚留下一枚刻度罗盘，不随相机重画。 */
export function compassRose(x: number, y: number) {
  layer(x, y, -.2, () => {
    const ink = withAlpha(MAP.ink, .46);
    line(dot(0, 0, 37), ink, 1.5);
    line(dot(0, 0, 30), ink);
    for (let i = 0; i < 32; i++) layer(0, 0, i * Math.PI / 16, () => {
      if (i % 4 === 0) {
        const length = i % 8 ? 27 : 52;
        layer(0, 0, 0, () => {
          inkAccent('M0 -52L8 -6L0 0Z', ink);
          line('M0 -52L-8 -6L0 0L8 -6Z', ink, 1.4);
        }, 1, length / 52);
      } else line('M0 -36V-32', ink, 1.2);
    });
    inkAccent(dot(0, 0, 5), MAP.sheetTop);
    line(dot(0, 0, 5), ink, 2);
  });
}
