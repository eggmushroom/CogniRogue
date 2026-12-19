import { g, onViewportResize, viewport, VW, withContext } from '../gfx/canvas';
import { CARD_PAPER, MAP, withAlpha } from '../gfx/theme';
import { compassRose, locationPin, routePrint } from '../gfx/art/route';
import { layer, line } from '../gfx/creature-paper';
import { BTN_H, button, hoverLabel, iconAction, text } from '../gfx/ui';
import { paperSurface } from '../gfx/foreground';
import { playBattleSound } from '../gfx/battle-audio';
import { drawArtIcon } from '../gfx/art/icons';
import { BOSS_RADIUS, drawBossSeal, drawMapBoss, drawScrollTurn, legendPaper, mapBackdrop, prepareMapPaper,
  MAP_CURL_BLEED, MAP_PAPER_WIDTH, inkRing, scrollHead } from '../gfx/map-backdrop';
import { reduceMotion } from '../gfx/motion';
import { consumeDragY, consumeWheel, hover, onClick } from '../input';
import { FOES, NODE_META, STAGE_ROWS, stageOf } from '../core/model';
import { G } from '../core/infra';
import { MAP_COLS, availableNodes } from '../core/map';
import { reviewNeedsQuestions } from '../core/library';
import { enterNode, runSaveFailed } from '../core/journey';
import type { FoeTpl, MapNode, NodeType } from '../core/model';
import { RUN_HUD_HEIGHT } from './run-hud';

const ROW_GAP = 92;
const END_GAP = 18;
const BELOW_START = 150;
const BOSS_RISE = 155;
const ABOVE_BOSS = 290;
const COL_GAP = 170;
const ROUTE_CENTER = VW / 2;
const LEGEND = ['event', 'shop', 'rest', 'fight', 'elite'] as const satisfies readonly NodeType[];
const LEGEND_PAD = 48;
const LEGEND_SIZE = { w: 268, h: 410 };

function mapLayout({ y, w, h }: typeof viewport) {
  const paperWidth = Math.min(1520, Math.round(w * (MAP_PAPER_WIDTH / VW)));
  const paperLeft = ROUTE_CENTER + 10 - paperWidth / 2;
  const bleed = Math.round(paperWidth * MAP_CURL_BLEED / MAP_PAPER_WIDTH);
  const top = y + RUN_HUD_HEIGHT, bottom = y + h;
  const height = bottom - top;
  const legend = { ...LEGEND_SIZE, x: Math.min(ROUTE_CENTER + w / 2 - LEGEND_SIZE.w - 58, paperLeft + paperWidth - 96),
    y: top + (height - LEGEND_SIZE.h) / 2 };
  const halfGraph = Math.min(Math.round(paperWidth * (423 / MAP_PAPER_WIDTH)), Math.floor(legend.x - ROUTE_CENTER - 23));
  return {
    paper: { x: paperLeft, y: top, w: paperWidth, h: height }, bottom, legend,
    sheet: { x: paperLeft - bleed, y: top, w: paperWidth + bleed, h: height },
    route: { x: ROUTE_CENTER - halfGraph, right: ROUTE_CENTER + halfGraph, top: top + 4, bottom: bottom - 18 },
  };
}

let layout = mapLayout(viewport);
onViewportResize(view => { layout = mapLayout(view); });
type NodePlacement = { x: number; dy: number };
type MapMarker = { node: MapNode; x: number; y: number; open: boolean; current: boolean; passed: boolean };
type RouteState = 'future' | 'open' | 'walked' | 'passed';
const ROUTE_STYLE: Record<RouteState, { color: string; alpha: number; width: number }> = {
  future: { color: MAP.ink, alpha: .74, width: 2.8 },
  open: { color: MAP.open, alpha: 1, width: 4.5 },
  walked: { color: '#2b5855', alpha: 1, width: 4 },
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
const markerPad = (type: NodeType) => type === 'boss' ? Math.ceil(BOSS_RADIUS * 1.3) : 74;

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
  if (G.panel.k !== 'none' && !(preview && ['reward', 'rest', 'shop', 'event'].includes(G.panel.k))) return;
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

const sheetHeight = (lastRow: number) => ABOVE_BOSS + BOSS_RISE + lastRow * ROW_GAP + BELOW_START;

export function prepareMap() {
  if (legend) return true;
  if (prepareMapPaper(sheetHeight(STAGE_ROWS - 1))) legendImage();
  return false;
}

export function updateMapBackdrop(dt: number, preview: boolean) {
  const { paper, bottom: viewBottom } = layout;
  const lastRow = Math.max(0, G.map.length - 1);
  paperHeight = sheetHeight(lastRow);
  const bottom = viewBottom - Math.max(END_GAP, (paper.h - paperHeight) / 2);
  const headroom = Math.min(44, paper.h * 0.05);
  const range = Math.max(0, (paper.y + headroom + paperHeight - bottom) / ROW_GAP);
  const next = G.pos ? G.map[G.pos.r][G.pos.i].next : G.map[0];
  const followRow = preview && G.node ? G.node.r : (G.pos?.r ?? -1) + Number(!!next?.length);
  focus = followRow === lastRow ? range : Math.max(0, Math.min(range, followRow - 2));
  updateCam(dt, followRow, range, preview);
  paperTop = bottom - paperHeight + cam * ROW_GAP;
  return mapBackdrop(layout.sheet, paperHeight, paperTop);
}

const edgeFade = (y: number) => Math.max(0, Math.min(1, (y - layout.route.top) / 32, (layout.route.bottom - y) / 32));

export function resetMapScroll() {
  cam = focus;
  camManual = false;
}

/** 进度改变才重新印路线。相机只在视口里移动这一整张印版。 */
function layoutGraph(preview: boolean, current: string | undefined) {
  const available = new Set(preview || reviewNeedsQuestions() ? [] : availableNodes());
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
    g.textBaseline = 'middle';
    compassRose(layout.route.x + 62, paperHeight - 76);
    const caption = G.practice && !G.practice.study ? '主题复习' : stageOf(G.stage).name;
    text(caption, ROUTE_CENTER, 80, { size: 32, weight: 700, align: 'center', color: MAP.inkStrong });
    if (boss) text(boss.name, ROUTE_CENTER, 115, { size: 21, align: 'center', color: MAP.inkStrong });
    if (!preview && !current) {
      layer(ROUTE_CENTER, paperHeight - 69, 0, () => {
        line('M-178 0H-98L-91 -5L-84 0L-91 5L-98 0 M178 0H98L91 -5L84 0L91 5L98 0', MAP.ink, 1.6);
        text('选择起点', 0, 0, { size: 24, weight: 700, color: MAP.open, align: 'center' });
      });
    }
    for (let r = 0; r < rows.length - 1; r++) {
      for (const from of rows[r]) {
        for (const i of from.node.next) {
          const to = rows[r + 1][i];
          const state = from.current && to.open ? 'open'
            : visited(from.node) && visited(to.node) ? 'walked'
            : from.passed || to.node.r <= lastVisited ? 'passed' : 'future';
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
      const name = (node.type === 'boss' && boss?.name) || NODE_META[node.type].k;
      if (node.type === 'boss' && !marker.current && !marker.open) continue;
      const label = marker.current ? `当前位置 · ${name}` : marker.open ? `可前往 · ${name}` : name;
      const offset = node.type === 'boss' ? markerPad(node.type) : 39;
      tooltip = { label, x, y: node.type === 'boss' || y < layout.route.top + offset + 40 ? y + offset : y - offset - 38 };
    }
  }
  g.restore();

  drawLegend(preview);
  if (closePreview) {
    // 路线图是整屏场景而不是面板，退出用带字的按钮而不是图标；高度仍走全站的 44。
    const x = layout.paper.x + 24, y = layout.bottom - 121, w = 184, h = BTN_H;
    const target = G.screen === 'rest' ? '营地' : G.screen === 'shop' ? '商店' : G.screen === 'event' ? '事件'
      : G.panel.k === 'reward' ? '奖励' : '战斗';
    button(x, y, w, h, '返回' + target, 'primary', { mark: 'back' });
    onClick(x, y, w, h, closePreview, '关闭路线图');
  }
  if (camManual && Math.abs(cam - focus) > 0.01) {
    iconAction(layout.legend.x + layout.legend.w / 2 - 22, layout.legend.y + layout.legend.h + 21, 44, 44,
      'mapPin', '回到当前位置', resetMapScroll, { above: true, paper: true });
  }
  const warning = reviewNeedsQuestions() ? '暂无可用题目 · 请检查原题库或返回首页重选'
    : runSaveFailed() ? '本次进度未保存 · 已有存档不受影响' : '';
  if (warning) {
    const x = layout.paper.x + 20;
    paperSurface(x, layout.paper.y + 24, 356, 42, CARD_PAPER.face, true, CARD_PAPER.edge);
    text(warning, x + 178, layout.paper.y + 45, {
      size: 15, color: CARD_PAPER.attack, align: 'center',
    });
  }
  if (tooltip) hoverLabel(tooltip.label, tooltip.x, tooltip.y);
}

function drawPath(a: MapMarker, b: MapMarker, state: RouteState) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const start = a.current || a.open ? 31 : 22;
  const end = b.node.type === 'boss' ? BOSS_RADIUS + 5 : b.current || b.open ? 31 : 22;
  if (length <= start + end) return;
  const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
  const x1 = a.x + dx * start, y1 = a.y + dy * start;
  const x2 = b.x - dx * end, y2 = b.y - dy * end;
  g.save();
  g.beginPath();
  g.moveTo(x1, y1);
  const span = length - start - end;
  const bend = Math.min(22, span * .18) * (a.node.col % 2 ? 1 : -1);
  g.bezierCurveTo(x1 + dx * span * .34 - dy * bend, y1 + dy * span * .34 + dx * bend,
    x2 - dx * span * .29 + dy * bend * .55, y2 - dy * span * .29 - dx * bend * .55, x2, y2);
  const { color, width, alpha } = ROUTE_STYLE[state];
  g.lineCap = 'round';
  g.strokeStyle = color;
  g.globalAlpha = alpha * .13;
  g.lineWidth = width + 4;
  g.stroke();
  g.globalAlpha = alpha;
  g.lineWidth = width;
  if (state === 'future' || state === 'passed') g.setLineDash([7, 7, 3, 7]);
  if (state === 'open') g.setLineDash([10, 6]);
  g.stroke();
  g.restore();
}
/** 复用印好的章，当前位置仍按本帧的滚动量和鼠标坐标计算。 */
function drawMarker(marker: MapMarker, boss: FoeTpl | undefined) {
  const { node, x, current, open, passed } = marker;
  const y = marker.y + paperTop;
  const pad = markerPad(node.type);
  const fade = node.type === 'boss' ? Number(y + pad > layout.route.top && y - pad < layout.route.bottom) : edgeFade(y);
  if (!fade) return false;
  const radius = node.type === 'boss' ? BOSS_RADIUS : 30;
  const hitTop = Math.max(layout.route.top, y - radius);
  const hitBottom = Math.min(layout.route.bottom, y + radius);
  const withinView = y >= layout.route.top + 16 && y <= layout.route.bottom - 16;
  const hot = withinView && G.panel.k === 'none' && hover(x - radius, hitTop, radius * 2, hitBottom - hitTop);

  g.save();
  g.globalAlpha = fade * (passed && !hot ? 0.4 : 1);
  const image = markerImage(node.type, current ? 'current' : open ? 'open' : G.seen[node.key] ? 'visited' : 'plain', hot,
    node.type === 'boss' ? boss : undefined);
  g.drawImage(image, x - pad, y - pad, pad * 2, pad * 2);
  g.restore();

  if (open && withinView) {
    onClick(x - radius, hitTop, radius * 2, hitBottom - hitTop, () => {
      if (enterNode(node.key)) playBattleSound('route');
    }, 'node');
  }
  return hot;
}

function markerImage(type: NodeType, state: 'current' | 'visited' | 'open' | 'plain', hot: boolean, boss?: FoeTpl) {
  const key = `${boss?.art ?? type}:${state}:${hot}`;
  const cached = markerImages.get(key);
  if (cached) return cached;
  const image = document.createElement('canvas');
  image.width = image.height = markerPad(type) * 2 * INK_SCALE;
  const ctx = image.getContext('2d')!;
  ctx.setTransform(INK_SCALE, 0, 0, INK_SCALE, image.width / 2, image.height / 2);
  const isBoss = type === 'boss';
  const current = state === 'current';
  const marked = state !== 'plain';
  withContext(ctx, () => {
    if (isBoss) {
      g.globalAlpha = marked || hot ? 1 : .66;
      drawBossSeal(state === 'open' ? MAP.open : current ? '#2b5855' : MAP.ink);
      g.globalAlpha = marked || hot ? 1 : .84;
      if (boss) drawMapBoss(boss, 0, 0, marked);
      else drawArtIcon('crown', 0, 0, 142, MAP.inkStrong);
      return;
    }
    const open = state === 'open';
    const color = open ? MAP.open : '#2b5855';
    if (marked || hot) {
      g.fillStyle = hot ? '#fce9b8' : current ? '#aec3aa' : '#ead6aa';
      g.beginPath();
      g.arc(0, 0, hot ? 30 : 27, 0, Math.PI * 2);
      g.fill();
      if (marked) {
        inkRing(0, 0, 29, 28, color, current || open ? 4 : 2);
        if (open || current) inkRing(0, 0, 32, 31, withAlpha(color, .68), 1.4);
      }
    }
    routePrint(type, hot ? 1.19 : marked ? 1.03 : .92);
    if (current) layer(20, -23, .23, locationPin, .88, .88);
    if (state === 'visited') {
      line('M10 19L17 26L30 10', MAP.sheetTop, 8);
      line('M10 19L17 26L30 10', color, 5);
    }
  });
  markerImages.set(key, image);
  return image;
}

function legendImage() {
  if (legend) return legend;
  const { w, h } = LEGEND_SIZE;
  const pad = LEGEND_PAD;
  legend = document.createElement('canvas');
  legend.width = (w + 2 * pad) * 2;
  legend.height = (h + 2 * pad) * 2;
  const ctx = legend.getContext('2d')!;
  ctx.setTransform(2, 0, 0, 2, pad * 2, pad * 2);
  ctx.textBaseline = 'middle';
  withContext(ctx, paintLegend);
  return legend;
}

function drawLegend(preview: boolean) {
  const { x, y, w, h } = layout.legend;
  const image = legendImage();
  g.drawImage(image, x - LEGEND_PAD, y - LEGEND_PAD, image.width / 2, image.height / 2);
  const keyY = y + h - 75;
  if (preview) {
    text('路线预览', x + w / 2, keyY, { size: 21, weight: 600, color: MAP.ink, align: 'center' });
  } else {
    layer(x + 48, keyY - 3, 0, locationPin, .78, .78);
    text('当前', x + 70, keyY, { size: 20, weight: 600, color: '#234340' });
    inkRing(x + 157, keyY, 14, 14, MAP.open, 3.2);
    text('可选', x + 179, keyY, { size: 20, weight: 600, color: MAP.open });
  }
}

function paintLegend() {
  const { w, h } = LEGEND_SIZE;
  const sheet = new Path2D(`${scrollHead(w)} L${w - 5} 158 L${w} 155
    Q${w - 3} 254 ${w - 1} ${h - 20} Q${w} ${h} ${w - 13} ${h}
    L9 ${h - 2} Q-3 ${h - 5} 1 ${h - 32} L3 248 L9 241 L2 243 Z`);
  g.save();
  drawScrollTurn(g, w);
  g.save();
  g.shadowColor = 'rgba(21,14,7,0.48)';
  g.shadowOffsetY = 10;
  g.shadowBlur = 16;
  g.fillStyle = CARD_PAPER.face;
  g.fill(sheet);
  g.restore();
  g.save();
  g.clip(sheet);
  g.drawImage(legendPaper(w, h), 0, 0);
  const shade = g.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(255,244,205,0.56)');
  shade.addColorStop(0.06, 'transparent');
  shade.addColorStop(0.83, 'transparent');
  shade.addColorStop(0.95, 'rgba(73,45,19,0.43)');
  shade.addColorStop(1, 'rgba(73,45,19,0.2)');
  g.fillStyle = shade;
  g.fillRect(0, 0, w, h);
  g.restore();
  const lip = g.createLinearGradient(0, h - 29, 0, h);
  lip.addColorStop(0, MAP.sheetTop);
  lip.addColorStop(0.36, CARD_PAPER.backInk);
  lip.addColorStop(0.56, CARD_PAPER.face);
  lip.addColorStop(1, MAP.sheetBottom);
  g.fillStyle = lip;
  g.fill(new Path2D(`M-20 ${h - 12} Q-19 ${h - 27} 1 ${h - 26} Q123 ${h - 30} ${w - 26} ${h - 25}
    C${w - 9} ${h - 25} ${w - 22} ${h} ${w - 7} ${h - 1} L5 ${h - 2} Q-9 ${h - 3} -11 ${h - 14}Z`));
  g.lineJoin = 'round';
  line('M30 300H238', withAlpha(MAP.ink, .52), 1.4);
  LEGEND.forEach((type, index) => {
    const cy = 47 + 54 * index;
    layer(78, cy, 0, () => routePrint(type, 1.03));
    text(NODE_META[type].k, 133, cy, { size: 25, weight: 600, color: MAP.inkStrong });
  });
  g.restore();
}
