import { g } from './canvas';
import { cut, dot, inkAccent, joint, layer, line } from './creature-paper';
import { clamp01 } from './geom';
import { PRINT } from './theme';

type Point = { x: number; y: number };
export interface Formation {
  home: Point;
  count: 2 | 3;
  age: number;
  deploy: number;
  recall: number;
  ink: string;
  firedAt: number[];
}

// 同一架无人机的机身、发射口和反冲共用局部坐标。编队时钟跨越整张牌。
function dronePose(team: Formation, i: number, still: boolean) {
  const { age, home, count, deploy, recall } = team;
  const p = still ? 1 : clamp01(Math.min(age / deploy, (recall - age) / .18));
  const k = p * p * (3 - 2 * p);
  const slot = i - (count - 1) / 2;
  const recoil = still ? 0 : Math.sin(Math.PI * clamp01((age - team.firedAt[i]) / .115));
  const bob = still ? 0 : 4 * Math.sin(age * 6 + i * 2);
  const x = home.x + k * (249 + slot * 118 - recoil * 17);
  const y = home.y + k * (-178 + Math.abs(slot) * 53 + bob - recoil * 5) - 42 * k * (1 - k);
  return { x, y, scale: .36 + .64 * k, alpha: k, recoil };
}

export function droneEmitter(team: Formation, seq: number, still: boolean) {
  const { x, y, scale } = dronePose(team, seq % team.count, still);
  return { x: x + 36 * scale, y: y + 4 * scale };
}

export function drawDrones(team: Formation, still: boolean) {
  const brass = '#cf934e', steel = '#465768', rim = '#ffe0a0';
  for (let i = 0; i < team.count; i++) {
    const { x, y, scale, alpha, recoil } = dronePose(team, i, still);
    if (!alpha) continue;
    layer(x, y, 0, () => {
      g.globalAlpha *= alpha;
      // 黄铜眼舱、上下折翼及尾端的两片导流板沿用主角的纸片描边。
      for (const side of [-1, 1]) layer(-7, 0, 0, () => {
        layer(-7, -7, -.18 * recoil, () => {
          cut('M-1 3 L-23 -8 L-35 -23 L-12 -20 L8 -9 L9 -1Z', steel, PRINT.parchment, 2, .18);
          cut('M-27 -19 L-13 -17 L4 -8 L-9 -8Z', brass, rim, 1, .12);
          line('M-16 -11 L-5 -6', team.ink, 2);
        });
        cut('M-13 1 L-34 -3 L-29 -10 L-10 -11Z', steel, rim, 1.4, .12);
        line('M-31 -5 L-20 -6', team.ink, 2);
      }, 1, side);
      cut('M-25 -5 L-13 -16 L7 -17 L23 -10 L29 0 L21 13 L1 17 L-20 9Z', brass, PRINT.parchment, 2, .22);
      cut('M-21 3 L-9 -3 L18 -4 L24 9 L4 16 L-14 10Z', steel, '#253338', 1.7, .18);
      line('M-13 -10 L2 -13 L15 -9', rim, 2.2);
      joint(-13, 1, 5);
      cut('M15 0 H35 V9 H15Z', steel, rim, 1.4, .12);
      line('M34 1 V8', team.ink, 3);
      cut(dot(11, -2, 11), '#23323c', rim, 2, .12);
      inkAccent(dot(13, -2, 6.5), team.ink);
      inkAccent(dot(15, -4, 2.5), PRINT.parchment);
    }, scale, scale);
  }
}
