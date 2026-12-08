import { layer } from '../creature-paper';

export type EnemyMotion = {
  t: number;
  attack: number;
  wind: number;
  strikeIndex: number;
  guard: number;
  recoil: number;
  lit: boolean;
  wave: (rate: number, phase?: number) => number;
};

export type EnemyDrawing = {
  origin: { x: number; y: number };
  paint: () => void;
};

// Weapon parts and combat FX use the same pivot and tip.
export function strikingPart(x: number, y: number, angle: number, tx: number, ty: number, sx = 1, sy = 1) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const point = (px: number, py: number) => ({ x: x + sx * px * c - sy * py * s, y: y + sx * px * s + sy * py * c });
  return {
    origin: point(tx, ty),
    point,
    paint: (draw: () => void) => layer(x, y, angle, draw, sx, sy),
  };
}
