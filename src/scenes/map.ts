import { g, onViewportResize, viewport, VH, VW, withContext } from '../gfx/canvas';
import { CARD_PAPER, MAP, NODE_TINT, withAlpha } from '../gfx/theme';
import { BTN_H, button, hoverLabel, iconAction, paperLabel, text } from '../gfx/ui';
import { paperSurface } from '../gfx/foreground';
import { playBattleSound } from '../gfx/battle-audio';
import { drawArtIcon } from '../gfx/art/icons';
import { drawMapBoss, inkRing, mapBackdrop, MAP_PAPER_WIDTH, ROUTE_ICONS } from '../gfx/map-backdrop';
import { reduceMotion } from '../gfx/motion';
import { consumeDragY, consumeWheel, hover, onClick } from '../input';
import { FOES, NODE_META } from '../core/model';
import { G } from '../core/infra';
import { MAP_COLS, availableNodes } from '../core/map';
import { enterNode, runSaveFailed } from '../core/journey';
import type { FoeTpl, MapNode, NodeType } from '../core/model';
import { RUN_HUD_HEIGHT } from './run-hud';

const ROW_GAP = 92;
const END_GAP = 18;
const BELOW_START = 56;
const BOSS_RISE = 26;
const ABOVE_BOSS = 114;
const COL_GAP = 170;
const ROUTE_CENTER = VW / 2;
const LEGEND = ['event', 'shop', 'rest', 'fight', 'elite'] as const satisfies readonly NodeType[];
const LEGEND_SIZE = { w: 204, h: 235 };

function mapLayout({ y, w, h }: typeof viewport) {
  const paperWidth = Math.min(1520, Math.round(w * (MAP_PAPER_WIDTH / VW)));
  const paperLeft = ROUTE_CENTER + 10 - paperWidth / 2;
  const top = y + RUN_HUD_HEIGHT, bottom = y + h;
  const height = bottom - top;
  const legend = { ...LEGEND_SIZE, x: paperLeft + paperWidth - LEGEND_SIZE.w - 30,
    y: top + height * (244 / (VH - RUN_HUD_HEIGHT)) };
  const halfGraph = Math.min(Math.round(paperWidth * (423 / MAP_PAPER_WIDTH)), Math.floor(legend.x - ROUTE_CENTER - 23));
  return {
    paper: { x: paperLeft, y: top, w: paperWidth, h: height }, bottom, legend,
    route: { x: ROUTE_CENTER - halfGraph, right: ROUTE_CENTER + halfGraph, top: top + 4, bottom: bottom - 18 },
  };
}

let layout = mapLayout(viewport);
onViewportResize(view => { layout = mapLayout(view); });
type NodePlacement = { x: number; dy: number };
type MapMarker = { node: MapNode; x: number; y: number; open: boolean; current: boolean; passed: boolean };
type RouteState = 'future' | 'open' | 'walked' | 'passed';
const ROUTE_STYLE: Record<RouteState, { color: string; alpha: number; width: number }> = {
  future: { color: MAP.ink, alpha: 0.48, width: 2.1 },
  open: { color: MAP.open, alpha: 1, width: 3.2 },
  walked: { color: MAP.inkStrong, alpha: 1, width: 3 },
  passed: { color: MAP.ink, alpha: 0.3, width: 2.1 },
};

let cam = 0;
let camManual = false;
let lastFollowRow = -1;
let camStage = 0;
let camMap: MapNode[][] | null = null;
let camRun = '';
let placements: NodePlacement[][] = [];
let placementWidth = 0;
let focus = 0;
let paperHeight = 0;
let paperTop = 0;
let legend: HTMLCanvasElement | undefined;
let routeInk: CanvasRenderingContext2D | undefined;
let graph: ReturnType<typeof layoutGraph> | undefined;
const markerImages = new Map<string, HTMLCanvasElement>();
const INK_SCALE = 2;
const MARKER_PAD = 74;

function arrangeNodes(rows: MapNode[][], key: string): NodePlacement[][] {
  const { x, right } = layout.route;
  const leftLimit = x + 33, rightLimit = right - 33;
  const spacing = (rightLimit - leftLimit) / 780;
  // 从存档已有的局号和幕号派生，同一张图刷新或读档时复现原来的落点。
  let seed = 0x811c9dc5;
  for (const char of key) seed = Math.imul(seed ^ char.charCodeAt(0), 0x01000193);
  const sample = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  return rows.map(row => {
    const pitch = COL_GAP * spacing * (0.76 + sample() * 0.21);
    const wiggle = pitch * 0.17;
    const slotX = (col: number) => ROUTE_CENTER + (col - (MAP_COLS - 1) / 2) * pitch;
    const cols = row.map(nd => nd.col);
    const minShift = leftLimit - slotX(Math.min(...cols)) + wiggle;
    const maxShift = rightLimit - slotX(Math.max(...cols)) - wiggle;
    const shift = Math.max(minShift, Math.min(maxShift, (sample() * 2 - 1) * 78 * spacing));
    const tilt = (sample() * 2 - 1) * 0.028;
    const rise = (sample() * 2 - 1) * 5;
    // 同层沿一条略有倾斜的基线摆放，保持左右顺序和相邻节点的点击区间距。
    return row.map(nd => {
      const x = nd.type === 'boss' ? ROUTE_CENTER : slotX(nd.col) + shift + (sample() * 2 - 1) * wiggle;
      return { x, dy: nd.type === 'boss' ? -BOSS_RISE : rise + tilt * (x - ROUTE_CENTER) };
    });
  });
}

function updateCam(dt: number, followRow: number, range: number, preview: boolean) {
  const freshMap = camStage !== G.stage || camMap !== G.map || camRun !== G.runId;
  const width = layout.route.right - layout.route.x;
  if (freshMap || placementWidth !== width) {
    camStage = G.stage;
    camMap = G.map;
    camRun = G.runId;
    placementWidth = width;
    placements = arrangeNodes(G.map, `${G.runId}:${G.stage}`);
    graph = undefined;
  }
  if (freshMap) {
    cam = focus;
    camManual = false;
  }
  cam = Math.min(cam, range);
  if (followRow !== lastFollowRow) {
    lastFollowRow = followRow;
    camManual = false;
  }
  const drag = consumeDragY();
  if (G.panel.k !== 'none' && !(preview && G.panel.k === 'reward')) return;
  const wheel = consumeWheel();
  if (wheel || drag) {
    const next = Math.max(0, Math.min(range, cam + drag / ROW_GAP - wheel / (ROW_GAP * 1.2)));
    if (next !== cam) camManual = true;
    cam = next;
  }
  if (!camManual) {
    cam = reduceMotion() || Math.abs(cam - focus) < 0.001
      ? focus : cam + (focus - cam) * (1 - Math.exp(-dt * 9));
  }
}

export function mapCam() {
  return { cam, manual: camManual };
}

export function updateMapBackdrop(dt: number, preview: boolean) {
  const { paper, bottom: viewBottom } = layout;
  const lastRow = Math.max(0, G.map.length - 1);
  paperHeight = ABOVE_BOSS + BOSS_RISE + lastRow * ROW_GAP + BELOW_START;
  const bottom = viewBottom - Math.max(END_GAP, (paper.h - paperHeight) / 2);
  const range = Math.max(0, (paperHeight + END_GAP * 2 - paper.h) / ROW_GAP);
  const next = G.pos ? G.map[G.pos.r][G.pos.i].next : G.map[0];
  const followRow = preview && G.node ? G.node.r : (G.pos?.r ?? -1) + Number(!!next?.length);
  focus = followRow === lastRow ? range : Math.max(0, Math.min(range, followRow - 2));
  updateCam(dt, followRow, range, preview);
  paperTop = bottom - paperHeight + cam * ROW_GAP;
  return mapBackdrop(paper, paperHeight, paperTop);
}

const edgeFade = (y: number) => Math.max(0, Math.min(1, (y - layout.route.top) / 32, (layout.route.bottom - y) / 32));

export function resetMapScroll() {
  cam = focus;
  camManual = false;
}

/** 进度改变才重新印路线。相机只在视口里移动这一整张印版。 */
function layoutGraph(preview: boolean, current: string | undefined) {
  const available = new Set(preview ? [] : availableNodes());
  const visited = (node: MapNode) => node.key === current || G.seen[node.key];
  const lastVisited = G.pos?.r ?? -1;
  const rows = G.map.map(row => row.map(node => {
    const { x, dy } = placements[node.r][node.i];
    return {
      node, x, y: paperHeight - BELOW_START - node.r * ROW_GAP + dy,
      open: available.has(node.key), current: current === node.key, passed: !visited(node) && node.r <= lastVisited,
    };
  }));
  const boss = FOES.find(foe => foe.stage === G.stage && foe.type === 'boss');
  const w = layout.route.right - layout.route.x;
  routeInk ??= document.createElement('canvas').getContext('2d')!;
  const routes = routeInk.canvas;
  if (routes.width !== w * INK_SCALE) routes.width = w * INK_SCALE;
  if (routes.height !== paperHeight * INK_SCALE) routes.height = paperHeight * INK_SCALE;
  routeInk.resetTransform();
  routeInk.clearRect(0, 0, routes.width, routes.height);
  routeInk.setTransform(INK_SCALE, 0, 0, INK_SCALE, -layout.route.x * INK_SCALE, 0);
  withContext(routeInk, () => {
    for (let r = 0; r < rows.length - 1; r++) {
      for (const from of rows[r]) {
        for (const i of from.node.next) {
          const to = rows[r + 1][i];
          const state = from.current && to.open ? 'open'
            : visited(from.node) && visited(to.node) ? 'walked'
            : to.node.r <= lastVisited ? 'passed' : 'future';
          drawPath(from, to, state);
        }
      }
    }
  });
  return { preview, current, pos: G.pos, seen: G.seen, rows, routes, boss };
}

export function drawMap(closePreview?: () => void) {
  const preview = !!closePreview;
  const current = (preview && G.node ? G.node : G.pos ? G.map[G.pos.r][G.pos.i] : undefined)?.key;
  if (!graph || graph.preview !== preview || graph.current !== current || graph.pos !== G.pos || graph.seen !== G.seen) {
    graph = layoutGraph(preview, current);
  }
  const { rows, routes, boss } = graph;
  const lo = Math.max(0, Math.floor(cam) - 1);
  const hi = Math.min(rows.length - 1, Math.ceil((paperTop + paperHeight - BELOW_START - layout.route.top) / ROW_GAP) + 1);
  let tooltip: { label: string; x: number; y: number } | undefined;

  g.save();
  g.beginPath();
  g.rect(layout.route.x, layout.route.top, layout.route.right - layout.route.x, layout.route.bottom - layout.route.top);
  g.clip();
  g.drawImage(routes, layout.route.x, paperTop, layout.route.right - layout.route.x, paperHeight);
  for (let r = lo; r <= hi; r++) {
    for (const marker of rows[r]) {
      if (!drawMarker(marker, boss)) continue;
      const { x, node } = marker;
      const y = marker.y + paperTop;
      const label = (node.type === 'boss' && boss?.name) || NODE_META[node.type].k;
      const offset = node.type === 'boss' ? 58 : 30;
      tooltip = { label, x, y: y < layout.route.top + offset + 40 ? y + offset : y - offset - 38 };
    }
  }
  g.restore();

  drawLegend();
  if (closePreview) {
    // 路线图是整屏场景而不是面板，退出用带字的按钮而不是图标；高度仍走全站的 44。
    const x = layout.paper.x + 24, y = layout.bottom - 121, w = 184, h = BTN_H;
    button(x, y, w, h, G.panel.k === 'reward' ? '返回奖励' : '返回战斗', 'primary', { mark: 'back' });
    onClick(x, y, w, h, closePreview, '关闭路线图');
  }
  if (camManual && Math.abs(cam - focus) > 0.01) {
    iconAction(layout.legend.x + layout.legend.w - 44, layout.legend.y + layout.legend.h + 21, 44, 44,
      'mapPin', '回到当前位置', resetMapScroll, { above: true, paper: true });
  }
  if (runSaveFailed()) {
    const x = layout.paper.x + 20;
    paperSurface(x, layout.paper.y + 24, 300, 42, CARD_PAPER.face, true, CARD_PAPER.edge);
    text('本次进度未保存 · 已有存档不受影响', x + 150, layout.paper.y + 45, {
      size: 15, color: CARD_PAPER.attack, align: 'center',
    });
  }
  if (tooltip) hoverLabel(tooltip.label, tooltip.x, tooltip.y);
}

function drawPath(a: MapMarker, b: MapMarker, state: RouteState) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const onRoute = state === 'open' || state === 'walked';
  const start = onRoute || a.node.r === 0 ? 26 : 14;
  const end = b.node.type === 'boss' ? 50 : onRoute ? 24 : 14;
  if (length <= start + end) return;
  const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
  const x1 = a.x + dx * start, y1 = a.y + dy * start;
  const x2 = b.x - dx * end, y2 = b.y - dy * end;
  g.save();
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.lineCap = 'round';
  g.strokeStyle = ROUTE_STYLE[state].color;
  g.globalAlpha = ROUTE_STYLE[state].alpha;
  g.lineWidth = ROUTE_STYLE[state].width;
  if (state === 'future' || state === 'passed') g.setLineDash([5, 7]);
  g.stroke();
  g.restore();
}

/** 节点底下的水彩晕染：中心实、边缘化开，像颜料洇在纸上。 */
function wash(x: number, y: number, r: number, color: string, alpha: number) {
  const blot = g.createRadialGradient(x, y, r * 0.2, x, y, r);
  blot.addColorStop(0, withAlpha(color, alpha));
  blot.addColorStop(0.62, withAlpha(color, alpha * 0.72));
  blot.addColorStop(1, withAlpha(color, 0));
  g.fillStyle = blot;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

/** 复用印好的章，当前位置仍按本帧的滚动量和鼠标坐标计算。 */
function drawMarker(marker: MapMarker, boss: FoeTpl | undefined) {
  const { node, x, current, open, passed } = marker;
  const y = marker.y + paperTop;
  const fade = edgeFade(y);
  if (!fade) return false;
  const radius = node.type === 'boss' ? 53 : 30;
  const hitTop = Math.max(layout.route.top, y - radius);
  const hitBottom = Math.min(layout.route.bottom, y + radius);
  const withinView = y >= layout.route.top + 16 && y <= layout.route.bottom - 16;
  const hot = withinView && G.panel.k === 'none' && hover(x - radius, hitTop, radius * 2, hitBottom - hitTop);

  g.save();
  g.globalAlpha = fade * (passed && !hot ? 0.4 : 1);
  const image = markerImage(node.type, current ? 'current' : open ? 'open' : 'plain', (current || open) && hot,
    node.type === 'boss' ? boss : undefined);
  g.drawImage(image, x - MARKER_PAD, y - MARKER_PAD, MARKER_PAD * 2, MARKER_PAD * 2);
  g.restore();

  if (open && withinView) {
    onClick(x - radius, hitTop, radius * 2, hitBottom - hitTop, () => {
      if (enterNode(node.key)) playBattleSound('route');
    }, 'node');
  }
  return hot;
}

function markerImage(type: NodeType, state: 'current' | 'open' | 'plain', hot: boolean, boss?: FoeTpl) {
  const key = `${boss?.art ?? type}:${state}:${hot}`;
  const cached = markerImages.get(key);
  if (cached) return cached;
  const image = document.createElement('canvas');
  image.width = image.height = MARKER_PAD * 2 * INK_SCALE;
  const ctx = image.getContext('2d')!;
  ctx.setTransform(INK_SCALE, 0, 0, INK_SCALE, image.width / 2, image.height / 2);
  const isBoss = type === 'boss';
  const current = state === 'current';
  const marked = state !== 'plain';
  withContext(ctx, () => {
    wash(0, 0, isBoss ? 66 : marked ? 27 : 21, NODE_TINT[type], isBoss || current ? MAP.washHere : MAP.wash);
    if (marked) {
      inkRing(0, 0, isBoss ? 63 : current ? 31 : 27, isBoss ? 54 : current ? 29 : 25,
        current ? MAP.inkStrong : MAP.open, hot ? 3.6 : 2.8);
    }
    if (boss) drawMapBoss(boss, 0, 0);
    else drawArtIcon(ROUTE_ICONS[type], 0, 0, isBoss ? 62 : marked ? 37 : 27, marked ? MAP.inkStrong : MAP.ink);
  });
  markerImages.set(key, image);
  return image;
}

function drawLegend() {
  const { x, y, w, h } = layout.legend;
  const pad = 28;
  if (!legend) {
    legend = document.createElement('canvas');
    legend.width = (w + 2 * pad) * 2;
    legend.height = (h + 2 * pad) * 2;
    const ctx = legend.getContext('2d')!;
    ctx.setTransform(2, 0, 0, 2, pad * 2, pad * 2);
    ctx.textBaseline = 'middle';
    withContext(ctx, paintLegend);
  }
  g.drawImage(legend, x - pad, y - pad, legend.width / 2, legend.height / 2);
}

function paintLegend() {
  const { w, h } = LEGEND_SIZE;
  // 图例是压在纸面上的一张卡纸：和卡牌同一族纸，墨色与地图上的节点一致。
  paperSurface(0, 0, w, h, CARD_PAPER.face, false, CARD_PAPER.edge);
  paperLabel('图例', 23, 29, 20, w - 46);
  g.save();
  g.fillStyle = withAlpha(MAP.inkStrong, 0.22);
  g.fillRect(24, 53, w - 48, 1);
  g.restore();
  LEGEND.forEach((type, index) => {
    const cy = 76 + 33 * index;
    wash(44, cy, 15, NODE_TINT[type], MAP.wash);
    drawArtIcon(ROUTE_ICONS[type], 44, cy, 23, MAP.inkStrong);
    text(NODE_META[type].k, 72, cy, { size: 19, color: CARD_PAPER.body });
  });
}
