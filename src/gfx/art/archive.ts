import { g } from '../canvas';
import { cut, dot, inkAccent, layer, line, printPlate, rivet } from '../creature-paper';
import { PRINT as P, withAlpha } from '../theme';
import { modePrint } from './modes';

const gilt = '#e6c18a';
const cloth = '#335453';

function ledger(lit: boolean) {
  cut('M6 9L458 8L465 18V182L458 190H13L0 181V22Z', '#1f3638', gilt, 3);
  cut('M30 17L457 8V179L452 184H30Z', '#cdad7b', P.parchment, 2, .16);
  line('M37 181H452L454 170M453 47V132M253 178H424', '#826345', 1.3);
  cut('M53 161H80V200L66 193L52 201Z', '#9d473b', '#ed9775', 2);
  cut('M14 1L450 0L458 8L456 169L450 176H12Q0 176 0 162V18Q0 4 14 1Z',
    lit ? '#426b65' : cloth, gilt, 2.5, .16, false);
  cut('M12 1H34V176H12Q0 176 0 162V18Q0 4 12 1Z', '#213537', '#789082', 1.8);
  for (const y of [25, 39, 136, 150]) layer(0, y, 0, () => {
    cut('M0 0L33 -1V5L0 6Z', P.brass, gilt, 1.1);
  });
  line('M42 10H431L447 26V150L431 166H42Z', lit ? P.parchment : '#b89361', 1.3);
  for (const y of [0, 176]) layer(458, y, 0, () => {
    cut('M-34 0L-1 0L0 34L-10 30L-13 13L-31 10Z', '#b97f46', gilt, 1.8);
    layer(-7, 7, 0, rivet, 1.55, 1.55);
  }, 1, y ? -1 : 1);
  layer(113, 87, -.08, () => {
    line('M-43 -33H-14L0 -43L14 -33H43M-43 34H-14L0 44L14 34H43', gilt, 1.4);
    modePrint('book', 0, 0);
  }, .95, .95);
  line('M182 32V144', withAlpha(gilt, .45), 1.3);
}

function dossier(lit: boolean) {
  cut('M1 11H125L142 26H331L336 33V183L330 189H6L0 182Z', '#945d3d', gilt, 2.6);
  cut('M14 22L163 19L170 4L315 0L321 162H14Z', '#ddbd87', P.parchment, 2.1, .12);
  cut('M16 13L95 11L109 19L323 12L322 168H16Z', '#ebd7ad', P.parchment, 1.6);
  line('M129 24L305 20M116 29L280 25', '#957454');
  cut('M0 8L98 7L119 30L323 29L333 39L330 177L324 183L4 181Z',
    lit ? '#925642' : '#764435', gilt, 2.4, .12, false);
  line('M10 18H93L114 40H313L322 48L320 173H12Z', lit ? P.parchment : P.brass, 1.3);
  // 拴绳、垫圈和蜡印压在卷宗封口上。
  line('M61 20L59 165M68 20L65 165', '#dba367', 2.5);
  layer(62, 100, -.13, () => {
    cut('M-12 14L-24 56L-9 48L0 57L5 22L17 51L22 43L34 46L16 10Z', cloth, P.ward, 2);
    cut('M-32 -10L-22 -26L-9 -28L1 -35L23 -26L27 -16L35 -5L31 13L17 30L-1 33L-18 28L-32 13Z',
      '#a34836', '#f49c6f', 2);
    cut(dot(0, 0, 25), '#7d352b', '#ed8d57', 1.8);
    inkAccent('M0 -19L5 -6L17 -8L8 2L11 15L0 9L-13 15L-8 2L-18 -8L-5 -6Z', gilt);
    line('M0 -11V1L7 9M0 1L-7 9', '#834531', 1.5);
  });
  line('M112 86H295', withAlpha(gilt, .52), 1.4);
}

export function archiveCover(x: number, y: number, book: boolean, lit: boolean) {
  const w = book ? 466 : 336;
  layer(x + w / 2, y + 101, 0, () => {
    g.shadowOffsetY = 8;
    g.shadowBlur = 13;
    g.shadowColor = 'rgba(13,8,5,.68)';
    printPlate((book ? 'ledger:' : 'dossier:') + lit, w, 204, () => {
      g.translate(-w / 2, -101);
      if (book) ledger(lit);
      else dossier(lit);
    });
  });
}
