import type { HeroMove } from './hero-moves';

// 毫秒。重招慢蓄快放，弹体保留飞行时间；追击只重新装填，不重演整段蓄力。
type Beat = [charge: number, stroke: number, flight: number, pause: number, reset: number, reload: number];
const beats: Record<HeroMove, Beat> = {
  drive:     [105, 55, 110, 30, 130, 65],
  lift:      [170, 70, 125, 45, 160, 90],
  hammer:    [285, 75, 125, 75, 200, 130],
  ram:       [240, 95, 110, 65, 200, 110],
  bash:      [190, 75, 105, 55, 175, 85],
  drill:     [230, 65, 145, 50, 180, 85],
  draw:      [160, 70, 145, 35, 190, 75],
  volley:    [100, 45,  85, 20, 105, 32],
  probe:     [130, 45, 105, 25, 120, 45],
  pulse:     [170, 60, 140, 35, 145, 65],
  lightning: [200, 50,  85, 40, 155, 65],
  laser:     [160, 50, 100, 35, 135, 55],
  reflect:   [195, 55,  95, 45, 155, 70],
  heat:      [240, 65, 135, 55, 180, 85],
  data:      [150, 65, 165, 35, 160, 60],
  matrix:    [210, 75, 185, 50, 180, 75],
};

export function heroStrikeTiming(move: HeroMove, hits: number, seq: number) {
  const [charge, stroke, flight, pause, reset, reload] = beats[move];
  const repeat = seq > 0;
  const last = seq + 1 >= hits;
  const speed = repeat ? Math.max(.72, 1 - .07 * (hits - 2)) : 1;
  const windup = repeat ? Math.round(reload * speed) : charge;
  const release = windup + Math.round(stroke * speed);
  const impact = release + Math.round(flight * speed);
  const hold = impact + (last ? pause : Math.min(pause, 24));
  const gap = hold + (last ? 0 : 18);
  return { windup, release, impact, hold, gap, recovery: hold + reset };
}
