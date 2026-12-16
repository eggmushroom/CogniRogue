import { stageOf } from '../core/model';
import { BACKDROP_PAD, VH, VW } from './canvas';
import { paperGrain } from './paper-grain';
import { withAlpha } from './theme';

// 前厅和五幕共用一套版画材质，各自构图。场景在首次进入时落版。
const prints = new Map<string, HTMLCanvasElement>();
export type Brush = ReturnType<typeof brush>;
type Palette = readonly [shadow: string, wall: string, floor: string, material: string, edge: string, light: string];
const HORIZON = 535;
const BATTLE_LIFT = 84;
export const BATTLE_FLOOR_Y = HORIZON - BATTLE_LIFT;
const PAD = BACKDROP_PAD;
const W = VW + PAD * 2;
const H = VH + PAD * 2;
/** 受光侧露出的纸白：纸片有厚度，边缘比面亮一档。 */
const RIM = 'rgba(250,243,226,0.50)';
/** 罩层压暗用的暖黑：冷黑压在暖纸调上会发青。 */
const VEIL = '#140f0b';
/** 超过这个面积的纸片才用模糊投影；更小的用错位硬影，省掉逐片模糊。 */
const BLUR_AREA = 40_000;
/**
 * flat：整张平铺（首页）。
 * mid / near：同一套绘制代码分两遍落到中景、近景两层纸片上，
 * 场景函数用 `to()` 标出换层处，两遍各画各的，叠起来才是完整的场景。
 */
type Mode = 'flat' | 'mid' | 'near';

function brush(ctx: CanvasRenderingContext2D, p: Palette, seed: number, mode: Mode = 'flat') {
  const [ink, wall, floor, wood, edge, light] = p;
  let state = seed >>> 0;
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const paper = mode !== 'flat';
  let phase: 'mid' | 'near' = 'mid';
  let lift = 0;
  /** 场景函数在换层处调用：此后的绘制落到另一层纸片上。 */
  const to = (next: 'mid' | 'near') => { phase = next; };
  const setLift = (value: number) => { lift = value; };
  const on = () => mode === 'flat' || mode === phase;

  /**
   * 一片纸：投影 → 纸白垫底 → 纸面。
   * 形状始终留在当前路径里，后面的 ctx.clip() 才能裁到同一块形体。
   * 小纸片用两层错位硬影叠出柔边——逐片模糊在软件画布上会把启动卡死，
   * 只有大块面才付得起真正的模糊投影。
   */
  const sheet = (build: () => void, c: string | CanvasGradient, area: number) => {
    ctx.beginPath();
    build();
    if (!on()) return;
    if (!paper || lift <= 0 || area < 120) {
      ctx.fillStyle = c;
      ctx.fill();
      return;
    }
    const k = Math.min(1.4, 0.6 + 0.45 * lift);
    if (area > BLUR_AREA) {
      ctx.save();
      ctx.shadowColor = `rgba(20,13,8,${Math.min(0.62, 0.42 * k)})`;
      ctx.shadowBlur = 9 * lift;
      ctx.shadowOffsetX = 2.4 * lift;
      ctx.shadowOffsetY = 5.4 * lift;
      ctx.fillStyle = c;
      ctx.fill();
      ctx.restore();
    } else {
      for (const [dx, dy, a] of [[3.4, 7.2, 0.26], [1.6, 3.4, 0.38]]) {
        ctx.save();
        ctx.shadowColor = `rgba(20,13,8,${a * k})`;
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = dx * lift;
        ctx.shadowOffsetY = dy * lift;
        ctx.beginPath();
        build();
        ctx.fillStyle = c;
        ctx.fill();
        ctx.restore();
      }
    }
    // 纸厚：同一块形体往左上挪一点用纸白垫底，纸面盖上去后只露出受光侧的一线。
    const rim = 1.1 + 0.55 * lift;
    ctx.save();
    ctx.translate(-rim, -rim);
    ctx.beginPath();
    build();
    ctx.fillStyle = RIM;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    build();
    ctx.fillStyle = c;
    ctx.fill();
  };
  const box = (x: number, y: number, w: number, h: number, c: string | CanvasGradient) =>
    sheet(() => ctx.rect(x, y, w, h), c, w * h);
  const line = (xy: number[], c: string, width = 1) => {
    ctx.beginPath(); ctx.moveTo(xy[0], xy[1]);
    for (let i = 2; i < xy.length; i += 2) ctx.lineTo(xy[i], xy[i + 1]);
    if (!on()) return;
    ctx.strokeStyle = c; ctx.lineWidth = width; ctx.stroke();
  };
  const trace = (xy: number[]) => {
    ctx.moveTo(xy[0], xy[1]);
    for (let i = 2; i < xy.length; i += 2) ctx.lineTo(xy[i], xy[i + 1]);
    ctx.closePath();
  };
  const extent = (xy: number[]) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < xy.length; i += 2) {
      x0 = Math.min(x0, xy[i]); x1 = Math.max(x1, xy[i]);
      y0 = Math.min(y0, xy[i + 1]); y1 = Math.max(y1, xy[i + 1]);
    }
    return (x1 - x0) * (y1 - y0);
  };
  const shape = (xy: number[], c: string) => sheet(() => trace(xy), c, extent(xy));
  /** 光斑和影子不是纸片：只平涂，不投影也不留边。 */
  const glow = (xy: number[], c: string) => {
    ctx.beginPath(); trace(xy);
    if (!on()) return;
    ctx.fillStyle = c; ctx.fill();
  };
  const ellipse = (x: number, y: number, rx: number, ry: number, c: string) =>
    sheet(() => ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2), c, rx * ry * 4);
  const stain = (x: number, y: number, rx: number, ry: number, c: string) => {
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    if (!on()) return;
    ctx.fillStyle = c; ctx.fill();
  };
  const wash = (x: number, y: number, rx: number, ry: number, c: string, alpha: number) => {
    if (!on()) return;
    ctx.save();
    ctx.translate(x, y); ctx.scale(rx, ry);
    const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    fade.addColorStop(0, withAlpha(c, alpha));
    fade.addColorStop(1, withAlpha(c, 0));
    ctx.fillStyle = fade; ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  };
  const arch = (x: number, top: number, w: number, base: number, c: string) => {
    const r = w / 2;
    sheet(() => {
      ctx.moveTo(x, base);
      ctx.lineTo(x, top + r); ctx.arc(x + r, top + r, r, Math.PI, 0);
      ctx.lineTo(x + w, base); ctx.closePath();
    }, c, w * (base - top));
  };
  const panel = (x: number, y: number, w: number, h: number, c = wood) => {
    box(x, y, w, h, ink);
    box(x + 2, y + 2, w - 4, h - 4, c);
    line([x + 2, y + h - 3, x + 2, y + 2, x + w - 3, y + 2], withAlpha(edge, .52));
  };
  const wear = (x: number, y: number, w: number, h: number, count: number, strength = .2) => {
    if (!on()) return;
    for (let j = 0; j < count; j++) {
      const a = rand() * w, d = rand() * h, n = Math.min(w - a, 3 + rand() * 28);
      line([x + a, y + d, x + a + n, y + d - n * .19], withAlpha(j % 3 ? ink : light, strength * rand()));
    }
  };
  const shelf = (x: number, y: number, w: number, h: number, rows: number, ragged = false) => {
    if (!on()) return;
    box(x, y, w, h, ink);
    const dy = h / rows;
    for (let row = 0; row < rows; row++) {
      const base = y + (row + 1) * dy - 8;
      for (let i = x + 12; i < x + w - 23;) {
        const bw = 7 + rand() * 14, bh = dy * (.32 + rand() * .49);
        if (!ragged || rand() > .23) {
          ctx.save(); ctx.translate(i, base);
          if (ragged) ctx.rotate((rand() - .52) * .24);
          box(0, -bh, bw, bh, rand() > .64 ? edge : wood);
          line([1, -bh + 4, 1, -2], withAlpha(light, .29), 1.5);
          box(3, -bh + 7, bw - 5, 3, withAlpha(light, .39));
          if (bh > 22) box(3, -12, bw - 5, 2, withAlpha(ink, .63));
          ctx.restore();
        }
        i += bw + 2 + rand() * 3;
      }
      box(x, base, w, 9, wood);
      line([x, base, x + w, base], withAlpha(edge, .73), 2);
    }
    panel(x - 5, y, 12, h + 4);
    panel(x + w - 7, y, 12, h + 4);
    panel(x - 9, y - 9, w + 18, 15);
  };
  return {
    ctx, ink, wall, floor, wood, edge, light, rand,
    box, line, shape, glow, ellipse, stain, wash, arch, panel, wear, shelf,
    to, setLift,
  };
}

function entrance(b: Brush) {
  const { ctx, ink, wall, floor, wood, edge, light, box, line, shape, ellipse, wash, arch, panel, shelf, wear } = b;
  const cx = VW / 2;
  const sill = HORIZON + 8;

  for (const x of [86, 1202]) {
    const w = 312;
    arch(x - 14, 96, w + 28, sill, ink);
    arch(x - 8, 103, w + 16, sill - 4, wood);
    arch(x, 112, w, sill - 8, edge);
    arch(x + 5, 118, w - 10, sill - 10, ink);
    ctx.save(); ctx.clip();
    arch(x + 15, 130, w - 30, sill, wall);
    wash(x + w / 2, 211, 164, 231, light, .22);
    wear(x, 125, w, 410, 230, .33);
    // 书架嵌在壁龛里，上沿露出拱顶，底座和地砖接在一起。
    shelf(x + 23, 244, w - 46, 279, 5, true);
    box(x, 234, w, 310, withAlpha(ink, .20));
    ctx.restore();
    panel(x - 11, sill - 21, w + 22, 24);
    line([x - 12, sill - 21, x + w + 12, sill - 21], withAlpha(edge, .65), 2);
  }

  // 通向目录厅的门洞。深处保持低对比，边缘的拱石和台阶交代进深。
  arch(cx - 342, 44, 684, sill, ink);
  arch(cx - 335, 52, 670, sill - 3, wood);
  arch(cx - 318, 68, 636, sill - 3, edge);
  arch(cx - 311, 75, 622, sill - 3, ink);
  arch(cx - 285, 95, 570, sill - 4, wall);
  arch(cx - 272, 110, 544, sill - 4, ink);
  ctx.save(); ctx.clip();
  wash(cx, sill - 24, 270, 185, light, .10);
  wear(cx - 272, 112, 544, 426, 300, .20);
  ctx.restore();

  const spring = 387;
  for (let i = 1; i < 12; i++) {
    const a = Math.PI + i * Math.PI / 12;
    const cos = Math.cos(a), sin = Math.sin(a);
    line([cx + cos * 318, spring + sin * 318, cx + cos * 334, spring + sin * 334], ink, 2);
  }
  for (const x of [cx - 342, cx + 311]) {
    for (const y of [387, 438, 489]) line([x, y, x + 31, y], ink, 2);
    panel(x - 9, sill - 24, 49, 25);
  }

  for (let i = 0; i < 3; i++) {
    const y = sill + i * 15;
    const a = 300 + i * 23;
    shape([cx - a, y, cx + a, y, cx + a + 16, y + 10, cx - a - 16, y + 10], floor);
    box(cx - a - 16, y + 10, (a + 16) * 2, 6, ink);
    line([cx - a - 16, y + 10, cx + a + 16, y + 10], withAlpha(edge, .68), 2);
  }

  for (const x of [431, 1169]) {
    wash(x, 402, 101, 165, light, .24);
    line([x, 268, x, 293], ink, 4);
    shape([x - 18, 306, x - 10, 290, x + 10, 290, x + 18, 306], ink);
    panel(x - 13, 305, 26, 37, edge);
    box(x - 7, 310, 14, 25, withAlpha(light, .85));
    box(x - 1, 306, 2, 32, ink);
    ellipse(x, 342, 14, 3, ink);
    wash(x, 563, 226, 62, light, .12);
  }
}

function catalogue(b: Brush) {
  const { ink, wall, wood, edge, light, box, line, shape, glow, wash, arch, panel, wear, rand, ctx } = b;
  for (const x of [188, 704, 1220]) {
    arch(x - 19, 95, 230, 491, wood);
    arch(x - 8, 106, 208, 488, ink);
    arch(x, 114, 192, 475, edge);
    arch(x + 7, 122, 178, 467, wall);
    ctx.save(); ctx.clip();
    wash(x + 96, 298, 129, 242, light, .53);
    for (const dx of [48, 96, 144]) box(x + dx - 3, 120, 6, 370, wood);
    for (const y of [240, 339, 436]) box(x, y, 192, 5, wood);
    for (const dx of [5, 187]) line([x + dx, 218, x + 96, 131], withAlpha(light, .26), 2);
    wear(x, 120, 192, 360, 350, .32);
    ctx.restore();
    box(x - 17, 476, 226, 10, ink);
    line([x - 17, 476, x + 209, 476], edge, 2);
    glow([x + 10, 485, x + 176, 485, x + 288, 588, x + 53, 588], withAlpha(light, .048));
  }
  // 目录柜立在最前面，单独进近景层。
  b.to('near');
  for (const [x, y, cols] of [[-34, 346, 5], [372, 437, 4], [1010, 430, 4], [1353, 337, 5]]) {
    const w = cols * 62;
    shape([x + 6, y, x + w, y, x + w + 24, y + 10, x - 9, y + 10], edge);
    panel(x - 9, y + 10, w + 33, 554 - y, wood);
    for (let row = 0; y + 53 + row * 36 < 553; row++) {
      for (let col = 0; col < cols; col++) {
        const a = x + col * 62, d = y + 15 + row * 36;
        panel(a, d, 60, 34, rand() > .23 ? wood : wall);
        box(a + 20, d + 9, 20, 7, edge);
        box(a + 23, d + 11, 14, 3, light);
        line([a + 25, d + 23, a + 35, d + 23], withAlpha(light, .62), 2);
      }
    }
    wear(x, y + 10, w, 554 - y, 150);
  }
}

function stacks(b: Brush) {
  const { ctx, ink, wood, edge, light, line, shape, stain, wash, shelf, rand, wear, box } = b;
  // 顶部断梁与中央夹缝；潮痕、菌斑和歪斜书架打破目录厅的规整。
  // 断梁压在最前面，歪斜书架留在中景，地上的碎书和菌斑再回到近景。
  b.to('near');
  shape([0, 0, 670, 0, 760, 126, 650, 189, 430, 126, 0, 190], ink);
  shape([965, 0, VW, 0, VW, 158, 1300, 106, 1070, 178, 877, 141], ink);
  b.to('mid');
  wash(740, 455, 480, 216, light, .26);
  for (const [x, y, w, h, angle] of [[467, 248, 218, 289, -.12], [931, 215, 173, 328, .085],
    [172, 135, 282, 432, -.15], [1164, 162, 313, 400, .10], [-103, 78, 280, 513, -.062], [1460, 57, 249, 538, .10]]) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
    shelf(0, 0, w, h, 5, true);
    for (let k = 0; k < 5; k++) wear(3, (k + 1) * h / 5 - 13, w - 6, 14, 32, .52);
    ctx.restore();
  }
  b.to('near');
  line([-20, 182, 199, 104, 425, 65, 658, 185], wood, 28);
  line([1003, 139, 1198, 65, 1620, 165], wood, 30);
  line([480, 103, 453, 173, 435, 216, 446, 254, 431, 288], withAlpha(edge, .63), 3);
  line([625, 157, 627, 217, 605, 279], wood, 5);
  line([1117, 98, 1103, 192, 1138, 246, 1114, 272], withAlpha(edge, .61), 3);
  for (let i = 0; i < 165; i++) {
    const x = rand() * VW, y = 493 + rand() * 120;
    if (rand() > .84) shape([x, y, x + 17, y - 3, x + 29, y + 5, x + 7, y + 8], wood);
    else stain(x, y, 1 + rand() * 15, 1 + rand() * 4, withAlpha(edge, rand() * .48));
  }
  for (const [x, y, a] of [[207, 558, -.17], [577, 575, .16], [1330, 586, -.17]]) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(a);
    box(0, 0, 40, 16, ink); box(1, 3, 37, 10, edge); line([0, 2, 36, 2], wood, 4);
    ctx.restore();
  }
}

function periodicals(b: Brush) {
  const { ink, wood, edge, light, box, line, panel, shape, glow, ellipse, wash, rand } = b;
  // 冷光来自高侧窗；深处的重复样报指向滚筒印刷机。
  for (const x of [75, 290, 1082, 1297]) {
    panel(x, 101, 189, 229, wood);
    box(x + 10, 116, 169, 186, edge);
    line([x + 94, 113, x + 94, 307], wood, 7);
    line([x + 8, 196, x + 180, 196], wood, 6);
    glow([x + 12, 304, x + 181, 304, x + 277, 514, x + 108, 490], withAlpha(light, .07));
  }
  for (const x of [265, 800, 1335]) {
    line([x, 48, x, 142], ink, 4);
    shape([x - 10, 138, x + 10, 138, x + 48, 167, x - 48, 167], wood);
    ellipse(x, 167, 48, 5, edge);
    wash(x, 275, 145, 153, light, .19);
  }
  const sheet = (x: number, y: number, w: number, h: number) => {
    shape([x, y, x + w, y + 2, x + w - 2, y + h - 2, x + 2, y + h], edge);
    box(x + 7, y + 9, w - 14, h * .09, wood);
    for (let j = 0; j < Math.floor(h / 8) - 3; j++) {
      box(x + 7, y + 23 + j * 7, w * (.28 + rand() * .10), 1.5, withAlpha(ink, .57));
      box(x + w * .53, y + 23 + j * 7, w * (.31 + rand() * .07), 1.5, withAlpha(ink, .57));
    }
  };
  // 两侧的样报架贴着镜头，滚筒印刷机留在中景。
  b.to('near');
  for (const x of [-32, 1255]) {
    panel(x, 303, 361, 244);
    line([x, 311, x + 361, 330], edge, 4);
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 4; i++) sheet(x + 14 + i * 88, 326 + row * 65 + i * 3, 72, 72);
      line([x, 393 + row * 68, x + 361, 409 + row * 68], ink, 9);
    }
    b.wear(x, 309, 360, 233, 340, .34);
  }
  b.to('mid');
  panel(613, 426, 386, 128, wood);
  shape([583, 469, 997, 469, 1034, 492, 611, 492], edge);
  panel(628, 353, 45, 207);
  panel(930, 353, 43, 207);
  panel(613, 347, 373, 31);
  for (const y of [391, 427]) {
    box(671, y - 15, 261, 30, ink);
    box(671, y - 12, 261, 16, edge);
    line([673, y - 11, 930, y - 11], withAlpha(light, .43), 2);
    ellipse(934, y, 17, 15, wood);
  }
  sheet(755, 432, 93, 67);
  ellipse(974, 437, 44, 43, edge); ellipse(974, 437, 35, 34, ink);
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    line([974, 437, 974 + Math.cos(a) * 37, 437 + Math.sin(a) * 37], edge, 4);
  }
  ellipse(974, 437, 9, 9, wood);
}

function bindery(b: Brush) {
  const { ctx, ink, wood, wall, edge, light, box, ellipse, arch, wash, line, shape, glow, panel, wear, rand } = b;
  // 熔炉偏右，把热源与中央出牌队列错开。左侧压书机，近处是分割过的皮革。
  for (let y = 136; y < 541; y += 41) {
    line([0, y, VW, y], withAlpha(ink, .64), 2);
    for (let x = y % 2 * 73; x < VW; x += 152) line([x, y, x, y + 39], withAlpha(ink, .52), 2);
  }
  line([55, 248, 220, 251], wood, 8);
  for (const [x, r] of [[83, 24], [140, 17], [192, 25]]) {
    line([x, 248, x, 274], ink, 3);
    ellipse(x, 296, r, r, ink);
    ellipse(x, 295, r - 3, r - 4, edge);
    ellipse(x, 295, r * .61, r * .59, wood);
    ellipse(x, 295, 4, 4, ink);
    line([x + r - 5, 302, x + r + 4, 323, x + r, 335], wood, 2);
  }
  shape([994, 549, 1007, 300, 1102, 224, 1137, 44, 1288, 44, 1308, 233, 1391, 303, 1420, 549], wood);
  shape([1257, 56, 1288, 44, 1308, 233, 1391, 303, 1420, 549, 1376, 540, 1348, 325, 1253, 261], ink);
  wear(1030, 299, 325, 241, 550, .45);
  arch(1040, 303, 307, 543, wall);
  arch(1053, 321, 281, 532, edge);
  arch(1069, 337, 249, 522, ink);
  ctx.save(); ctx.clip();
  wash(1191, 508, 125, 158, light, .72);
  for (let i = 0; i < 48; i++) {
    const x = 1073 + rand() * 239, y = 517 - rand() * 64;
    const n = 4 + rand() * 26;
    glow([x, y, x + 5, y - n, x + 9, y - 3, x + 18, y + 2], withAlpha(i % 4 ? edge : light, .32 + rand() * .39));
  }
  for (const y of [417, 464, 509]) box(1069, y, 249, 7, ink);
  for (const x of [1092, 1141, 1190, 1239, 1288]) box(x, 337, 8, 188, ink);
  ctx.restore();
  panel(1016, 524, 358, 27);
  wash(1186, 551, 335, 104, light, .21);
  // 三张工作台压在最前面，熔炉和压书机留在中景。
  b.to('near');
  for (const [x, w, y] of [[-38, 328, 434], [259, 424, 464], [1398, 256, 462]]) {
    panel(x + 18, y + 14, 25, 547 - y);
    panel(x + w - 47, y + 14, 25, 547 - y);
    shape([x + 13, y - 12, x + w - 7, y - 12, x + w, y, x, y], edge);
    panel(x, y, w, 22);
    shape([x + w / 3, y - 13, x + w * .64, y - 11, x + w * .59, y + 56, x + w * .40, y + 42], '#55362e');
    wear(x + w / 3, y, w / 4, 32, 50, .35);
  }
  b.to('mid');
  for (const x of [320, 584]) panel(x, 295, 24, 166);
  panel(298, 286, 332, 28);
  panel(452, 269, 20, 149, edge);
  line([371, 269, 556, 269], ink, 10);
  ellipse(371, 269, 8, 8, edge); ellipse(556, 269, 8, 8, edge);
  panel(371, 403, 182, 18);
  panel(389, 425, 156, 27, edge);
  line([396, 437, 536, 437], ink, 2);
}

function forbidden(b: Brush) {
  const { ctx, ink, wood, wall, edge, light, box, line, shape, ellipse, wash, arch, shelf, rand, wear } = b;
  // 一整扇封藏门立在深处；两侧架子嵌在壁龛里，不再使用开敞的阅览室轮廓。
  for (const [x, w, top] of [[-53, 327, 123], [294, 249, 200], [1058, 236, 207], [1330, 327, 131]]) {
    arch(x - 11, top - 11, w + 22, 550, wood);
    arch(x, top, w, 547, ink);
    ctx.save(); ctx.clip();
    shelf(x + 5, top + w * .30, w - 9, 545 - (top + w * .30), 5, true);
    box(x, top, w, 450, withAlpha(ink, .33));
    for (let a = x + 27; a < x + w; a += 44) box(a, top, 6, 460, ink);
    ctx.restore();
  }
  arch(555, 77, 494, 548, wood);
  arch(569, 91, 466, 546, edge);
  arch(574, 96, 456, 545, wall);
  arch(587, 109, 430, 540, ink);
  ctx.save(); ctx.clip();
  wash(802, 388, 208, 233, light, .45);
  const y0 = 95;
  for (let x = 603; x < 1018; x += 36) {
    box(x, y0, 11, 445, ink);
    line([x + 2, y0, x + 2, 540], withAlpha(edge, .65), 2);
  }
  for (const y of [266, 384, 487]) {
    box(587, y, 430, 12, ink);
    line([587, y + 1, 1017, y + 1], withAlpha(edge, .75), 2);
  }
  ctx.restore();
  line([597, 358, 701, 409, 799, 444, 906, 414, 1004, 355], ink, 9);
  for (let i = 0; i < 34; i++) {
    const x = 604 + i * 11.6, y = 440 - 81 * ((x - 802) / 200) ** 2;
    ctx.save(); ctx.translate(x, y); ctx.rotate((802 - x) * .0038);
    ctx.strokeStyle = i % 2 ? edge : wood; ctx.lineWidth = 2.5;
    ctx.strokeRect(-8, -4, 16, 8); ctx.restore();
  }
  shape([775, 422, 824, 423, 832, 468, 800, 493, 769, 468], ink);
  shape([779, 429, 821, 429, 825, 465, 800, 486, 775, 464], edge);
  ellipse(800, 449, 5, 5, ink); box(798, 450, 4, 12, ink);
  box(545, 533, 516, 14, ink);
  line([545, 534, 1061, 534], edge, 2);
  // 地上的碎纸片散在门前，单独进近景层。
  b.to('near');
  for (let i = 0; i < 19; i++) {
    const x = 130 + rand() * 1360, y = 510 + rand() * 77;
    if (x > 620 && x < 985 && rand() > .3) continue;
    shape([x, y, x + 15, y - 7, x + 37, y + 3, x + 24, y + 8], withAlpha(light, .25));
  }
  wear(545, 539, 516, 12, 100, .38);
}

export type Scene = { paint: (b: Brush) => void; colors: Palette; seed: number; floor: 'tile' | 'plank' | 'slab' };
/**
 * 五幕背景留在同一个暖色纸调家族里，只靠色相的细微偏移区分场景：
 * 目录厅偏赭、书库偏琥珀、报刊室偏报纸灰褐、修整室偏皮革红、禁书区偏暖茄紫。
 * 整体压在中明度而不是压到黑：背景太暗会把卡面顶成一块发光的亮片，
 * 也容易让画面显得压抑。
 */
const scenes: Readonly<Record<string, Scene>> = {
  catalogue: { paint: catalogue, colors: ['#1e1711', '#4d4034', '#52453a', '#5e4e40', '#947b62', '#cbb596'], seed: 12611, floor: 'tile' },
  stacks: { paint: stacks, colors: ['#1c1610', '#493d31', '#4e4135', '#5a4a3c', '#8f775f', '#c5ae8f'], seed: 23939, floor: 'plank' },
  periodicals: { paint: periodicals, colors: ['#1d1813', '#4b4239', '#50463c', '#5c5146', '#93806a', '#c8b69c'], seed: 34847, floor: 'slab' },
  bindery: { paint: bindery, colors: ['#1f1712', '#513f33', '#564437', '#634d3e', '#9c8167', '#d0b89c'], seed: 44657, floor: 'plank' },
  forbidden: { paint: forbidden, colors: ['#1d1614', '#473a37', '#4c3f3b', '#584945', '#8e7a72', '#c4aea3'], seed: 55411, floor: 'slab' },
};
const entranceScene: Scene = { paint: entrance, colors: scenes.catalogue.colors, seed: 7633, floor: 'tile' };

/** 墙面这张底纸：整幅平涂 + 受光 + 潮痕。 */
function paintWall(b: Brush) {
  const { wall, light, box, wash, wear } = b;
  box(-PAD, -PAD, VW + PAD * 2, VH + PAD * 2, wall);
  wash(800, 352, 690, 275, light, .13);
  wear(0, 55, VW, HORIZON, 2600, .25);
}

/** 粗颗粒是固定印痕而不是每帧噪点。压住四角、顶部队列和手牌背后。 */
function paintGrain(b: Brush) {
  const { ink, light, box, rand } = b;
  for (let i = 0; i < 12500; i++) {
    const x = rand() * VW, y = rand() * VH;
    box(x, y, 1 + rand() * 2, 1 + rand(), withAlpha(i % 3 ? ink : light, rand() * .22));
  }
}

function paintFloor(b: Brush, scene: Scene) {
  const { ink, floor, edge, light, box, line, wash, wear } = b;
  box(-PAD, HORIZON, VW + PAD * 2, VH - HORIZON + PAD, floor);
  box(0, HORIZON - 16, VW, 15, ink);
  line([0, HORIZON + 2, VW, HORIZON + 2], withAlpha(edge, .45), 2);
  wash(798, 612, 889, 130, light, .20);
  // 透视接缝只落在地面上，横向宽带让双方站在同一地面。
  const plank = scene.floor === 'plank';
  const grid = scene.floor === 'tile' ? 104 : 202;
  for (let y = HORIZON + 10, row = 0; y < VH; row++) {
    const d = (y - HORIZON) / (VH - HORIZON);
    const step = (plank ? 6 : 13) + (plank ? 39 : 71) * d;
    line([0, y, VW, y], withAlpha(ink, plank ? .76 : .58), 2);
    line([0, y + 2, VW, y + 2], withAlpha(edge, .28));
    for (let i = -12; i <= 12; i++) {
      const a = (i + (row % 2) * .48) * grid;
      const bottom = a * (0.53 + (y + step - HORIZON) / 335);
      line([800 + a * (.53 + (y - HORIZON) / 335), y, 800 + bottom, y + step], withAlpha(ink, .60), 2);
    }
    y += step;
  }
  wear(0, HORIZON, VW, VH - HORIZON, 3000, .30);
}

/** 暗角和上下压暗：压在最上面一层，HUD 背后的明暗才稳定。压得很轻，别把画面压成一片黑。 */
function paintVeil(b: Brush) {
  const { ctx, box } = b;
  const corner = ctx.createRadialGradient(800, 481, 300, 800, 481, 930);
  corner.addColorStop(0, withAlpha(VEIL, 0));
  corner.addColorStop(1, withAlpha(VEIL, .30));
  box(-PAD, -PAD, VW + PAD * 2, VH + PAD * 2, corner);
  const shade = ctx.createLinearGradient(0, 0, 0, VH);
  shade.addColorStop(0, withAlpha(VEIL, .46));
  shade.addColorStop(.2, withAlpha(VEIL, .16));
  shade.addColorStop(.5, withAlpha(VEIL, 0));
  shade.addColorStop(.72, withAlpha(VEIL, 0));
  shade.addColorStop(.86, withAlpha(VEIL, .18));
  shade.addColorStop(1, withAlpha(VEIL, .42));
  box(-PAD, -PAD, VW + PAD * 2, VH + PAD * 2, shade);
}

/** 首页仍是一整张平铺版画：纸片动画只留给战场。 */
function paintPrint(ctx: CanvasRenderingContext2D, scene: Scene) {
  const b = brush(ctx, scene.colors, scene.seed);
  paintWall(b);
  paintFloor(b, scene);
  scene.paint(b);
  paintGrain(b);
  paintVeil(b);
}

function printBackdrop(key: string, scene: Scene) {
  let print = prints.get(key);
  if (!print) {
    print = document.createElement('canvas');
    print.width = VW; print.height = VH;
    const ctx = print.getContext('2d', { alpha: false });
    if (!ctx) return;
    paintPrint(ctx, scene);
    prints.set(key, print);
  }
  return print;
}

export function titleBackdrop() {
  return printBackdrop('entrance', entranceScene);
}

function layerCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建纸片层画布');
  ctx.translate(PAD, PAD);
  return { canvas, ctx };
}

/** 给整层纸贴上纤维纹理：只落在已有像素上，透明处保持透明。 */
function fiber(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = paperGrain(ctx);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
}

/** 整层纸的受光或压暗：越靠前的纸片越亮，层次靠明度拉开，不只靠影子。 */
function tint(canvas: HTMLCanvasElement, color: string) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
}

/**
 * 战场拆成四层纸片：远景墙、地面、中景建筑、近景道具，再压一张罩层。
 * 每层自带投影和纸边，落版时按顺序叠进同一张画布 —— 背景是静态的，
 * 层次靠纸边、投影和层间明度交代，不靠镜头或摆动。
 */
export function paintLayers(scene: Scene) {
  const far = layerCanvas();
  const bFar = brush(far.ctx, scene.colors, scene.seed);
  paintWall(bFar);
  paintGrain(bFar);

  const ground = layerCanvas();
  const bGround = brush(ground.ctx, scene.colors, scene.seed + 101);
  // 地面这张纸的上沿在墙上落一道影，墙和地才是两张纸。
  const lip = ground.ctx.createLinearGradient(0, HORIZON - 24, 0, HORIZON);
  lip.addColorStop(0, 'rgba(18,12,8,0)');
  lip.addColorStop(1, 'rgba(18,12,8,.5)');
  ground.ctx.fillStyle = lip;
  ground.ctx.fillRect(-PAD, HORIZON - 24, VW + PAD * 2, 24);
  paintFloor(bGround, scene);

  const mid = layerCanvas();
  const bMid = brush(mid.ctx, scene.colors, scene.seed + 211, 'mid');
  bMid.setLift(1);
  scene.paint(bMid);

  const near = layerCanvas();
  const bNear = brush(near.ctx, scene.colors, scene.seed + 307, 'near');
  bNear.setLift(1.7);
  scene.paint(bNear);

  const veil = layerCanvas();
  paintVeil(brush(veil.ctx, scene.colors, scene.seed + 401));

  // 远景压暗、近景提亮：纸片的前后关系先由明度交代，影子只是补足。
  tint(far.canvas, 'rgba(18,12,8,0.12)');
  tint(mid.canvas, 'rgba(255,240,214,0.05)');
  tint(near.canvas, 'rgba(255,240,214,0.11)');
  for (const layer of [far.canvas, ground.canvas, mid.canvas, near.canvas]) fiber(layer);
  return [far.canvas, ground.canvas, mid.canvas, near.canvas, veil.canvas];
}

const battleCache = new Map<string, HTMLCanvasElement>();

/** 战斗背景：四层纸片叠成一张静态版画。只留最近两幕，再多就白占内存。 */
export function battleBackdrop(stage: number) {
  const key = stageOf(stage).key;
  const cached = battleCache.get(key);
  if (cached) {
    battleCache.delete(key);
    battleCache.set(key, cached);
    return cached;
  }
  const canvas = document.createElement('canvas');
  canvas.width = VW;
  canvas.height = VH;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;
  // 战场上移，墙面和陈设只平移，在脚下的空地延展地砖，保持建筑比例。
  const lift = BATTLE_LIFT, split = 600;
  for (const layer of paintLayers(scenes[key] ?? scenes.catalogue)) {
    ctx.drawImage(layer, PAD, PAD + lift, VW, split - lift, 0, 0, VW, split - lift);
    ctx.drawImage(layer, PAD, PAD + split, VW, VH - split, 0, split - lift, VW, VH - split + lift);
  }
  const light = ctx.createLinearGradient(0, 0, 0, VH);
  light.addColorStop(0, 'rgba(18,53,76,0.53)');
  light.addColorStop(0.55, 'rgba(46,101,112,0.21)');
  light.addColorStop(1, 'rgba(18,23,40,0.39)');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, VW, VH);
  battleCache.set(key, canvas);
  while (battleCache.size > 2) battleCache.delete(battleCache.keys().next().value as string);
  return canvas;
}
