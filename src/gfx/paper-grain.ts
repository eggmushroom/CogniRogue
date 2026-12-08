let fiberPattern: CanvasPattern | undefined;

/** 版画和界面共用同一张纤维纹理，图案保持固定。 */
export function paperGrain(ctx: CanvasRenderingContext2D) {
  if (fiberPattern) return fiberPattern;
  const tile = document.createElement('canvas');
  tile.width = tile.height = 96;
  const fiber = tile.getContext('2d')!;
  let seed = 0x2f6e2b1;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let i = 0; i < 360; i++) {
    fiber.fillStyle = i % 3 ? 'rgba(246,229,191,0.13)' : 'rgba(45,30,21,0.12)';
    fiber.beginPath();
    fiber.ellipse(next() * 96, next() * 96, 0.6 + next() * 2.6, 0.45 + next() * 0.7, -0.3, 0, 2 * Math.PI);
    fiber.fill();
  }
  fiberPattern = ctx.createPattern(tile, 'repeat')!;
  fiberPattern.setTransform(new DOMMatrix().scaleSelf(0.5));
  return fiberPattern;
}
