import { BACKDROP_PAD, VH, VW } from './canvas';
import { paintLayers } from './stage-backdrop';
import type { Scene as StageScene } from './stage-backdrop';
import { withAlpha } from './theme';

type StopScene = 'rest' | 'shop' | 'event';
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
  event: {
    paint: paintEventRoom,
    colors: ['#171519', '#40353a', '#5e4d44', '#72583e', '#b08b62', '#d7bd92'],
    seed: 12771,
    floor: 'slab',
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
  // Hanging signs, balance scales and a paper lantern make the room read as a working shop.
  for (const x of [444, 1148]) {
    line([x, 114, x, 234], ink, 5);
    panel(x - 93, 228, 186, 67, edge);
    box(x - 82, 239, 164, 45, wood);
    line([x - 58, 261, x + 58, 261], withAlpha(light, .56), 2);
  }
  line([944, 180, 1091, 180], ink, 5);
  line([1018, 181, 1018, 260], withAlpha(edge, .8), 3);
  shape([968, 253, 1068, 253, 1051, 287, 985, 287], wood);
  line([968, 253, 1068, 253], withAlpha(light, .62), 2);
  ellipse(1018, 185, 9, 8, edge);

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

function paintEventRoom(b: RoomBrush) {
  const { ink, wall, wood, edge, light, box, line, shape, ellipse, wash, arch, panel, shelf, wear, ctx } = b;
  // Recessed alcove on the left leaves a broad, quiet reading area on the right.
  arch(120, 116, 438, 582, ink);
  arch(136, 132, 406, 576, edge);
  arch(155, 151, 368, 570, wall);
  arch(178, 174, 322, 564, ink);
  ctx.save(); ctx.clip();
  wash(340, 419, 194, 244, light, .2);
  shelf(216, 321, 245, 215, 4, true);
  ctx.restore();
  for (const x of [72, 617, 1275, 1510]) {
    panel(x, 226, 31, 306, wood);
    line([x + 15, 236, x + 15, 524], withAlpha(edge, .54), 2);
  }
  for (const x of [660, 1500]) {
    line([x, 176, x, 206], ink, 4);
    shape([x - 15, 213, x - 9, 199, x + 9, 199, x + 15, 213], edge);
    box(x - 10, 212, 20, 37, withAlpha(light, .72));
    wash(x, 287, 77, 136, light, .18);
  }
  panel(627, 537, 392, 29, wood);
  for (const x of [662, 807, 952]) {
    shape([x, 537, x + 38, 517, x + 75, 537], edge);
    line([x + 17, 531, x + 39, 521], withAlpha(light, .7), 2);
  }
  b.to('near');
  // Loose folios and a broken seal catch the light in front of the alcove.
  for (const [x, y, angle] of [[117, 654, -.1], [542, 676, .08], [1151, 646, -.16], [1390, 683, .13]]) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
    panel(0, 0, 93, 54, edge);
    box(7, 8, 77, 3, withAlpha(ink, .62));
    for (let i = 0; i < 4; i++) line([8, 19 + i * 7, 67 + (i % 2) * 10, 19 + i * 7], withAlpha(ink, .45), 1.5);
    ctx.restore();
  }
  ellipse(731, 683, 18, 10, withAlpha(light, .64));
  wear(0, 568, VW, 146, 420, .2);
}
