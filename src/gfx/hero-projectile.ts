import type { HeroMove, RangedMove } from '../core/combat/hero-moves';
import { g } from './canvas';
import { cut, dot, inkAccent, layer, line } from './creature-paper';
import { isRanged } from './hero-ranged';
import { PRINT } from './theme';

type ToolMove = Exclude<HeroMove, RangedMove | 'draw'>;
export const launchesTool = (move: HeroMove): move is ToolMove => !isRanged(move) && move !== 'draw';

const steel = '#44576a', dark = '#1e2b36', brass = '#ce8946', gold = '#ffda88';

function fist(move: Exclude<ToolMove, 'drill'>) {
  const shield = move === 'bash';
  const plate = shield ? '#77c5dc' : brass;
  cut('M-66 -17 L-48 -28 L-15 -27 L-2 -17 V18 L-17 27 H-47 L-66 15Z', steel, PRINT.parchment, 3, .18);
  cut('M-64 -15 L-46 -26 H-17 L-25 -7 L-54 -2Z', plate, dark, 1.8, .12);
  line('M-55 -15 L-44 -21 H-27', gold, 2.5);
  // 四块指节外甲和扣在掌侧的拇指，前缘是命中点。
  for (let i = 0; i < 4; i++) {
    layer(i === 0 || i === 3 ? -4 : 0, -21 + i * 14, 0, () => {
      cut('M-29 -5 L-23 -8 H-5 L0 -3 V4 L-6 7 H-24 L-29 3Z', plate, dark, 2, .14);
      line('M-25 -4 H-7 L-4 -1', shield ? PRINT.parchment : gold, 2.4);
      line('M-10 0 V5', dark, 1.5);
    });
  }
  cut('M-56 6 L-38 -7 L-18 -5 L-14 4 L-31 12 L-36 21 H-48Z', plate, dark, 2.4, .15);
  line('M-51 6 L-37 -3 L-21 -2', gold, 2.3);
  cut(dot(-44, 8, 4.5), dark, gold, 1, 0);
  if (shield || move === 'ram' || move === 'hammer') {
    cut('M-70 -22 L-57 -31 L-48 -23 V23 L-57 31 L-70 22Z', steel, PRINT.parchment, 2, .14);
    line('M-62 -21 V21', shield ? '#96f0ff' : gold, 4);
  }
}

function drill(p: number) {
  cut('M-74 -25 L0 0 L-74 25Z', steel, PRINT.parchment, 2.6, .15);
  g.save();
  g.beginPath(); g.moveTo(-74, -25); g.lineTo(0, 0); g.lineTo(-74, 25); g.clip();
  // 螺纹沿锥面滑动，外壳不随帧翻转。
  for (let i = 0; i < 6; i++) {
    const x = 16 * ((p * 3) % 1 - i);
    layer(x, 0, 0, () => {
      // 螺纹只印在锥面上，不向纸片轮廓层写入未裁切的斜条。
      inkAccent('M9 -27 H20 L-10 27 H-21Z', brass);
      line('M9 -27 L-21 27', dark, 1.5);
      line('M17 -26 L-12 26', gold, 2.6);
    });
  }
  inkAccent('M-74 -21 L0 0 L-74 -9Z', PRINT.parchment, .5);
  g.restore();
}

/** 装载和离手共用同一部件，原点在拳面或钻尖。 */
export function drawToolHead(move: ToolMove, p = 0) {
  const x = move === 'drill' ? -74 : -64;
  layer(x, 0, 0, () => {
    cut('M-19 -15 L-13 -20 H4 V20 H-13 L-19 15Z', dark, PRINT.parchment, 2, .12);
    line('M-12 -16 V16', brass, 5);
    line('M-17 -11 V11', '#88e4e0', 2.5);
  });
  if (move === 'drill') drill(p);
  else fist(move);
}

export function drawFlyingTool(move: ToolMove, p: number, still: boolean) {
  if (!still) {
    const tail = move === 'drill' ? -90 : -80;
    layer(tail, 0, 0, () => {
      inkAccent('M0 -10 L-79 0 L0 10Z', '#f0a441', .85);
      inkAccent('M0 -5 L-43 0 L0 5Z', PRINT.parchment);
      line('M-9 -16 L-58 -16 M-12 16 L-81 16', PRINT.parchment, 1.8);
    }, Math.min(1, p * 6), 1);
  }
  drawToolHead(move, still ? 0 : p);
}
