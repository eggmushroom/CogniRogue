import { g } from '../canvas';

/**
 * 卡牌、地图和界面共用的 24×24 图标。用切角、短直线与局部实心块呼应纸雕立绘。
 * 保持外轮廓清楚，负形和结构线在小尺寸也要能分开；颜色由使用场景提供。
 */
export interface ArtIcon {
  /** 描边路径 */
  s: string[];
  /** 实心路径，可用偶奇填充镂空 */
  f?: string[];
}

export const ART_ICONS = {
  keyboard: { s: ['M2 6H22V18H2Z M5 9H6 M9 9H10 M13 9H14 M17 9H18 M6 12H7 M10 12H11 M14 12H15 M18 12H19 M8 15H16'] },
  // 卡牌效果：活塞、瞄准镜、护板、回收电芯、连续脉冲、芯片。
  strike: {
    s: ['M4 10 H10 M4 14 H10 M4 8 V16'],
    f: ['M10 7 H17 L21 10 V14 L17 17 H10 Z M13 10 H16 V14 H13 Z'],
  },
  pierce: {
    s: ['M13 5 H8 L5 8 V15 L8 18 H13 M18 5 V10 H13 M7 17 L18 6', 'M19 14 V16 L16 19 H14'],
  },
  guard: {
    s: ['M12 3 L20 7 V13 L17 18 L12 21 L7 18 L4 13 V7 Z', 'M12 8 V16'],
    f: ['M7 9 H9 V12 H7 Z M15 9 H17 V12 H15 Z'],
  },
  drain: {
    s: ['M5 6 H16 L19 9 V18 H5 Z M19 10 H22 V14 H19', 'M9 12 H15 M12 9 V15'],
  },
  chain: {
    f: ['M4 5 H13 L16 7 L13 9 H4 Z M4 10 H17 L20 12 L17 14 H4 Z M4 15 H14 L17 17 L14 19 H4 Z'],
    s: [],
  },
  focus: {
    s: ['M8 6 H15 L18 9 V18 H6 V8 Z', 'M10 3 V6 M14 3 V6 M10 18 V21 M14 18 V21 M3 10 H6 M3 14 H6 M18 10 H21 M18 14 H21'],
    f: ['M10 10 H14 V14 H10 Z'],
  },
  boostGuard: {
    s: ['M12 3 L20 7 V13 L17 18 L12 21 L7 18 L4 13 V7 Z', 'M8.5 9 L15.5 16 M15.5 9 L8.5 16'],
  },
  power: {
    s: ['M5 11 L12 4 L19 11 M5 17 L12 10 L19 17'],
    f: ['M10 18 L12 16 L14 18 L12 20 Z'],
  },
  junk: {
    s: ['M8 4 H16 L19 7 V19 H5 V7 Z', 'M5 12 H9 L11 9 L13 15 L15 12 H19'],
  },

  // 怪物的下一步行动：爪痕、装甲闸、故障牌、增压舱。
  foeAttack: {
    s: [],
    f: ['M3 12 L11 4 H15 L9 12 L3 16 Z M7 17 L17 6 H21 L14 16 L7 21 Z M15 18 L21 12 V16 L15 22 Z'],
  },
  foeShield: {
    s: ['M3 19 V9 L7 5 H17 L21 9 V19 M3 19 H21'],
    f: ['M6 11 H9 V17 H6 Z M15 11 H18 V17 H15 Z M10.5 8 H13.5 V17 H10.5 Z'],
  },
  foeJunk: {
    s: ['M4 9 V6 L7 3 H17 L20 6 V9 M4 15 V21 H20 V15 M1 12 H6 M18 12 H23'],
    f: ['M13 6 L8 13 H12 L11 18 L17 10 H13 Z'],
  },
  foeBuff: {
    s: ['M4 20 V10 L7 7 H17 L20 10 V20 Z M9 4 H15 M12 4 V7', 'M8 14 H16 M12 10 V18'],
  },

  // 地图标记保留战斗、休整、事件和商店各自的轮廓。
  skull: {
    s: ['M7 4 H17 L21 8 V14 L17 17 V20 H7 V17 L3 14 V8 Z', 'M10 17 V20 M14 17 V20'],
    f: ['M6 9 H10 V12 H6 Z M14 9 H18 V12 H14 Z'],
  },
  crossedBlades: {
    s: ['M5 14 L10 19 M19 14 L14 19 M5 19 L8 16 M19 19 L16 16'],
    f: ['M3 3 L8 4 L12 8 L16 4 L21 3 L20 8 L16 12 L18 14 L14 18 L12 16 L10 18 L6 14 L8 12 L4 8 Z M8 8 L9 7 L16 14 L15 15 Z'],
  },
  campfire: {
    s: ['M5 20 H19'],
    f: ['M5 14 L7 8 L10 11 L13 3 L18 9 L19 14 L16 17 H8 Z M10 14 L13 10 L15 14 L13 16 H11 Z'],
  },
  book: {
    s: ['M3 6 L7 5 L12 7 L17 5 L21 6 V18 L17 17 L12 19 L7 17 L3 18 Z M12 7 V19', 'M6 9 L9 10 M15 10 L18 9'],
  },
  ask: {
    s: ['M8 8 V6 L10 4 H15 L17 6 V9 L12 13 V15'],
    f: ['M11 18 H13 V20 H11 Z'],
  },
  crown: {
    s: ['M4 8 L8 11 L12 4 L16 11 L20 8 L18 17 H6 Z M6 20 H18'],
    f: ['M10 12 L12 10 L14 12 L12 14 Z'],
  },
  shop: {
    s: ['M3 10 L6 5 H18 L21 10 Z M5 10 V20 H19 V10 M10 20 V14 H15 V20 M10 5 L9 10 M14 5 L15 10'],
  },
  coin: {
    s: ['M8 4 H16 L20 8 V16 L16 20 H8 L4 16 V8 Z', 'M12 8 V16 M9 10 H15 M9 14 H15'],
  },

  // 导航和状态控件共用相同的切角和线宽。
  home: { s: ['M3 11 L10 4 H14 L21 11 M5 10 V20 H19 V10 M10 20 V14 H14 V20'] },
  bag: {
    s: ['M7 8 H17 L20 18 L18 20 H6 L4 18 Z M9 8 V5 L10 4 H14 L15 5 V8', 'M9 13 H15 V16 H9 Z'],
  },
  cart: {
    s: ['M3 4 H6 L9 16 H18 M7 7 H21 L18 13 H9'],
    f: ['M8 18 H11 V21 H8 Z M16 18 H19 V21 H16 Z'],
  },
  records: { s: ['M5 4 H16 L19 7 V20 H5 Z M8 4 V20 M11 9 H16 M11 13 H16 M11 17 H15'] },
  tasks: { s: ['M4 8 H10 L12 10 H20 V18 L18 20 H4 Z M7 5 H17 L19 7 M8 15 H16'] },
  settings: {
    s: ['M4 7 H8 M12 7 H20 M4 17 H12 M16 17 H20', 'M8 4 H12 V10 H8 Z M12 14 H16 V20 H12 Z'],
  },
  monitor: { s: ['M5 5 H21 V14 L19 16 H3 V7 Z M12 16 V20 M8 20 H16'] },
  music: {
    s: ['M9 16V6L20 4V14M9 9L20 7'],
    f: ['M3 16L6 14H10V18L7 20H3Z M14 14L17 12H21V16L18 18H14Z'],
  },
  sound: { s: ['M4 9 H8 L13 5 V19 L8 15 H4 Z M16 9 L18 12 L16 15 M19 6 L22 12 L19 18'] },
  lock: { s: ['M5 10H19V20H5Z M8 10V7A4 4 0 0 1 16 7V10 M12 14V16'] },
  close: { s: ['M6 6 L18 18 M6 18 L18 6'] },
  back: { s: ['M15 6 L9 12 L15 18'] },
  forward: { s: ['M9 6 L15 12 L9 18'] },
  expand: { s: ['M6 9 L12 15 L18 9'] },
  collapse: { s: ['M6 15 L12 9 L18 15'] },
  check: { s: ['M5 12 L10 17 L19 8'] },
  cards: { s: ['M8 4 H16 L19 7 V19 H8 Z M5 8 V21 H15 M11 9 H16 M11 13 H15'] },
  draw: { s: ['M4 13 V20 H20 V13 M12 15 V4 M8 8 L12 4 L16 8'] },
  discard: { s: ['M4 13 V20 H20 V13 M12 4 V15 M8 11 L12 15 L16 11'] },
  turn: {
    s: ['M6 4 H18 M6 20 H18 M8 4 V8 L12 12 L16 8 V4 M8 20 V16 L12 12 L16 16 V20'],
    f: ['M10 18 L12 16 L14 18 Z'],
  },
  floor: { s: ['M4 20 H9 V15 H14 V10 H20 M15 5 H20 V10'] },
  map: { s: ['M3 6 L9 4 L15 6 L21 4 V18 L15 20 L9 18 L3 20 Z M9 4 V18 M15 6 V20', 'M6 14 L12 9 L18 12'] },
  mapPin: {
    s: ['M8 4 H16 L19 7 V13 L12 21 L5 13 V7 Z'],
    f: ['M12 7 L15 10 L12 13 L9 10 Z'],
  },
  bolt: { s: [], f: ['M13 3 L5 14 H11 L10 21 L19 10 H13 Z'] },
  heart: { s: [], f: ['M3 8 L7 4 H9 L12 7 L15 4 H17 L21 8 V12 L12 21 L3 12 Z'] },
  flame: { s: [], f: ['M7 20 L4 15 L7 9 L10 12 L13 3 L19 10 L20 15 L17 20 Z M10 17 L12 19 H14 L16 16 L13 12 Z'] },
} satisfies Record<string, ArtIcon>;

export type ArtIconName = keyof typeof ART_ICONS;
const paths = new Map<ArtIconName, { strokes: Path2D[]; fills: Path2D[] }>();

/** 以 (cx, cy) 为中心绘制，size 为 24×24 网格缩放后的边长。 */
export function drawArtIcon(
  name: ArtIconName, cx: number, cy: number, size: number, color: string,
  opts: { alpha?: number } = {},
) {
  let ic = paths.get(name);
  if (!ic) {
    const def: ArtIcon = ART_ICONS[name];
    ic = { strokes: def.s.map(d => new Path2D(d)), fills: (def.f ?? []).map(d => new Path2D(d)) };
    paths.set(name, ic);
  }
  const k = size / 24;
  const optical = size <= 30 ? 1 : Math.max(0.7, Math.sqrt(30 / size));
  g.save();
  g.translate(cx - 12 * k, cy - 12 * k);
  g.scale(k, k);
  if (opts.alpha !== undefined) g.globalAlpha *= opts.alpha;
  g.lineCap = 'square';
  g.lineJoin = 'bevel';
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = (size < 20 ? 1.85 : 1.7) * optical;
  for (const d of ic.fills) g.fill(d, 'evenodd');
  for (const d of ic.strokes) g.stroke(d);
  g.restore();
}
