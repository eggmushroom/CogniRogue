import { BACKDROP_PAD, VH, VW } from './canvas';
import { paintLayers } from './stage-backdrop';
import type { Scene as StageScene } from './stage-backdrop';
import { withAlpha } from './theme';

type StopScene = 'rest' | 'shop';
type RoomBrush = Parameters<StageScene['paint']>[0];

const rooms: Record<StopScene, StageScene> = {
  rest: {
    paint: paintRestRoom,
    colors: ['#211710', '#554335', '#766044', '#795536', '#b28a5b', '#e5bd78'],
    seed: 6815,
    floor: 'tile',
  },
  shop: {
    paint: paintShopRoom,
    colors: ['#1d130f', '#50382a', '#654b38', '#8a613c', '#c39862', '#e5c28a'],
    seed: 9237,
    floor: 'plank',
  },
};

const cache = new Map<StopScene, HTMLCanvasElement>();

/** Paper-cut room illustrations reuse the same layered material as the battle stages. */
export function stopBackdrop(kind: StopScene) {
  const cached = cache.get(kind);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = VW;
  canvas.height = VH;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;
  for (const layer of paintLayers(rooms[kind])) ctx.drawImage(layer, -BACKDROP_PAD, -BACKDROP_PAD);
  const light = ctx.createLinearGradient(0, 0, VW, VH);
  light.addColorStop(0, { rest: '#cf572443', shop: '#12615654' }[kind]);
  light.addColorStop(1, { rest: '#ffba4829', shop: '#ddb14622' }[kind]);
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, VW, VH);
  cache.set(kind, canvas);
  return canvas;
}

function paintRestRoom(b: RoomBrush) {
  const { ink, wood, edge, light, line, shape, wash, arch, panel, shelf } = b;
  for (const y of [120, 188, 258]) line([0, y, VW, y], withAlpha(ink, .6), 8);
  shelf(84, 233, 312, 276, 4, true);

  // 炉壁的暗部突出火焰，近景立绘由前景单独绘制。
  arch(570, 151, 304, 573, ink);
  arch(585, 163, 274, 568, edge);
  arch(603, 181, 238, 563, wood);
  arch(618, 198, 208, 556, ink);
  for (let i = 0; i < 6; i++) {
    const y = 371 + i * 28;
    line([609, y, 835, y], withAlpha(edge, .48), 2);
    const offset = i % 2 ? 0 : 52;
    for (const x of [620 + offset, 727 + offset]) line([x, y - 27, x, y], withAlpha(edge, .42), 2);
  }
  wash(725, 491, 148, 122, light, .2);
  panel(545, 554, 349, 23, wood);
  line([560, 581, 874, 581], ink, 8);
  // 燃木落在炉膛底部，给持续绘制的火焰提供明确的承托面。
  shape([647, 529, 767, 526, 800, 539, 666, 545], wood);
  line([660, 531, 777, 536], withAlpha(edge, .68), 2);
  shape([677, 535, 791, 530, 817, 540, 703, 548], ink);
  line([691, 537, 797, 536], withAlpha(edge, .55), 2);

  b.to('near');
  wash(194, 325, 484, 293, ink, .7);
  wash(1232, 287, 526, 283, ink, .74);
}

function paintShopRoom(b: RoomBrush) {
  const { ink, wall, wood, edge, light, box, line, shape, ellipse, wash, arch, panel, shelf, wear, ctx } = b;
  for (const x of [54, 1190]) {
    arch(x - 17, 98, 372, 520, ink);
    arch(x - 5, 110, 348, 516, wood);
    arch(x + 11, 128, 316, 512, wall);
    ctx.save(); ctx.clip();
    shelf(x + 27, 204, 284, 300, 5, true);
    wash(x + 169, 299, 150, 228, light, .15);
    ctx.restore();
    panel(x - 14, 503, 372, 24, wood);
  }
  // 让两块吊牌分别对着台面上的书册和天平。
  for (const x of [465, 1135]) {
    for (const offset of [-59, 59]) line([x + offset, 60, x + offset, 198], ink, 4);
    panel(x - 96, 194, 192, 74, wood);
    box(x - 87, 203, 174, 55, '#263731');
    for (const dx of [-75, 75]) ellipse(x + dx, 230, 4, 4, edge);
    ctx.save();
    ctx.font = 'bold 26px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = light;
    ctx.textAlign = 'center';
    ctx.fillText(x < 800 ? '知识卡' : '宝物', x, 239);
    ctx.restore();
  }
  wash(795, 338, 275, 270, light, .21);

  b.to('near');
  // The counter sits behind the inventory display, with drawers and a few visible wares.
  shape([82, 562, 1518, 562, 1584, 601, 16, 601], edge);
  panel(28, 600, 1544, 123, wood);
  line([31, 606, 1567, 606], withAlpha(light, .52), 3);
  for (const x of [114, 343, 572, 801, 1030, 1259, 1488]) {
    panel(x, 634, 177, 67, ink);
    box(x + 12, 644, 153, 8, edge);
    ellipse(x + 88, 672, 6, 6, light);
  }
  // A narrow rack of scroll cases is left exposed at the far right beside the keeper.
  for (let i = 0; i < 4; i++) {
    const x = 1424 + i * 31;
    panel(x, 510 - (i % 2) * 8, 23, 45, i % 2 ? edge : wood);
  }
  wear(28, 600, 1544, 123, 240, .24);
}
