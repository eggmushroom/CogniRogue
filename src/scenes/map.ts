import { g } from '../gfx/canvas';
import { ARCHIVE, C, UI_EDGE } from '../gfx/theme';
import { button, hoverLabel, iconAction, paperLabel, text } from '../gfx/ui';
import { paperSurface } from '../gfx/foreground';
import { playBattleSound } from '../gfx/battle-audio';
import { drawArtIcon } from '../gfx/art/icons';
import { drawMapBoss, inkRing, mapBackdrop, MAP_VIEW, ROUTE_ICONS } from '../gfx/map-backdrop';
import { reduceMotion } from '../gfx/motion';
import { consumeDragY, consumeWheel, hover, onClick } from '../input';
import { FOES, NODE_META } from '../core/model';
import { G } from '../core/infra';
import { MAP_COLS, availableNodes } from '../core/map';
import { enterNode, runSaveFailed } from '../core/journey';
import type { FoeTpl, MapNode, NodeType } from '../core/model';

const ROW_GAP = 92;
const VIEW_BOTTOM = MAP_VIEW.y + MAP_VIEW.h;
const GRAPH = {
  x: MAP_VIEW.x + 117, top: MAP_VIEW.y + 4,
  right: MAP_VIEW.x + MAP_VIEW.w - 117, bottom: VIEW_BOTTOM - 18,
};
const END_GAP = 18;
const BELOW_START = 56;
const BOSS_RISE = 26;
const ABOVE_BOSS = 114;
const COL_GAP = 170;
const ROUTE_CENTER = (GRAPH.x + GRAPH.right) / 2;
const ROUTE_LEFT = GRAPH.x + 33;
const ROUTE_RIGHT = GRAPH.right - 33;
const LEGEND = ['event', 'shop', 'rest', 'fight', 'elite'] as const satisfies readonly NodeType[];
const LEGEND_BOX = { x: 1246, y: 292, w: 224, h: 235 };
const MAP_INK = '#30322a';
type NodePlacement = { x: number; dy: number };
type RouteState = 'future' | 'open' | 'walked' | 'passed';
const ROUTE_STYLE: Record<RouteState, { color: string; alpha: number }> = {
  future: { color: MAP_INK, alpha: 0.56 },
  open: { color: '#553728', alpha: 1 },
  walked: { color: '#553728', alpha: 1 },
  passed: { color: MAP_INK, alpha: 0.29 },
};

let cam = 0;
let camManual = false;
let lastFollowRow = -1;
let camStage = 0;
let camMap: MapNode[][] | null = null;
let placements: NodePlacement[][] = [];
let focus = 0;
let bottomRow = 0;

function arrangeNodes(rows: MapNode[][], key: string): NodePlacement[][] {
  // 从存档已有的局号和幕号派生，同一张图刷新或读档时复现原来的落点。
  let seed = 0x811c9dc5;
  for (const char of key) seed = Math.imul(seed ^ char.charCodeAt(0), 0x01000193);
  const sample = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  return rows.map(row => {
    const pitch = COL_GAP * (0.76 + sample() * 0.21);
    const wiggle = pitch * 0.17;
    const slotX = (col: number) => ROUTE_CENTER + (col - (MAP_COLS - 1) / 2) * pitch;
    const cols = row.map(nd => nd.col);
    const minShift = ROUTE_LEFT - slotX(Math.min(...cols)) + wiggle;
    const maxShift = ROUTE_RIGHT - slotX(Math.max(...cols)) - wiggle;
    const shift = Math.max(minShift, Math.min(maxShift, (sample() * 2 - 1) * 78));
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
  if (camStage !== G.stage || camMap !== G.map) {
    camStage = G.stage;
    camMap = G.map;
    placements = arrangeNodes(G.map, `${G.runId}:${G.stage}`);
    cam = focus;
    camManual = false;
  }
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
    cam = reduceMotion() ? focus : cam + (focus - cam) * (1 - Math.exp(-dt * 9));
  }
}

export function mapCam() {
  return { cam, manual: camManual };
}

export function updateMapBackdrop(dt: number, preview: boolean) {
  const lastRow = Math.max(0, G.map.length - 1);
  const surfaceHeight = ABOVE_BOSS + BOSS_RISE + lastRow * ROW_GAP + BELOW_START;
  const bottom = VIEW_BOTTOM - Math.max(END_GAP, (MAP_VIEW.h - surfaceHeight) / 2);
  bottomRow = bottom - BELOW_START;
  const range = Math.max(0, (surfaceHeight + END_GAP * 2 - MAP_VIEW.h) / ROW_GAP);
  const followRow = preview && G.node ? G.node.r : (G.pos?.r ?? -1) + Number(availableNodes().length > 0);
  focus = followRow === lastRow ? range : Math.max(0, Math.min(range, followRow - 2));
  updateCam(dt, followRow, range, preview);
  return mapBackdrop(surfaceHeight, bottom - surfaceHeight + cam * ROW_GAP);
}

function nodePoint(nd: MapNode) {
  const { x, dy } = placements[nd.r][nd.i];
  return { x, y: bottomRow - (nd.r - cam) * ROW_GAP + dy };
}

const edgeFade = (y: number) => Math.max(0, Math.min(1, (y - GRAPH.top) / 32, (GRAPH.bottom - y) / 32));

export function resetMapScroll() {
  cam = focus;
  camManual = false;
}

export function drawMap(closePreview?: () => void) {
  const available = new Set(closePreview ? [] : availableNodes());
  const current = (closePreview && G.node ? G.node : G.pos ? G.map[G.pos.r][G.pos.i] : undefined)?.key;
  const visited = (nd: MapNode) => nd.key === current || G.seen[nd.key];
  const lastRow = G.map.length - 1;
  const lo = Math.max(0, Math.floor(cam) - 1);
  const hi = Math.min(lastRow, Math.ceil(cam + (bottomRow - GRAPH.top) / ROW_GAP) + 1);
  const boss = FOES.find(foe => foe.stage === G.stage && foe.type === 'boss');
  let tooltip: { label: string; x: number; y: number } | undefined;

  g.save();
  g.beginPath();
  g.rect(GRAPH.x, GRAPH.top, GRAPH.right - GRAPH.x, GRAPH.bottom - GRAPH.top);
  g.clip();
  for (let r = lo; r < hi; r++) {
    for (const nd of G.map[r]) {
      for (const j of nd.next) {
        const next = G.map[r + 1][j];
        const state = nd.key === current && available.has(next.key) ? 'open'
          : visited(nd) && visited(next) ? 'walked'
          : next.r <= (G.pos?.r ?? -1) ? 'passed' : 'future';
        drawPath(nd, next, state);
      }
    }
  }
  for (let r = lo; r <= hi; r++) {
    for (const nd of G.map[r]) {
      const open = available.has(nd.key);
      const passed = !visited(nd) && r <= (G.pos?.r ?? -1);
      if (!drawNode(nd, open, nd.key === current, passed, boss)) continue;
      const { x, y } = nodePoint(nd);
      const label = (nd.type === 'boss' && boss?.name) || NODE_META[nd.type].k;
      const offset = nd.type === 'boss' ? 58 : 30;
      tooltip = { label, x, y: y < GRAPH.top + offset + 40 ? y + offset : y - offset - 38 };
    }
  }
  g.restore();

  drawLegend();
  if (closePreview) {
    const x = 24, y = VIEW_BOTTOM - 126, w = 184, h = 49;
    button(x, y, w, h, G.panel.k === 'reward' ? '返回奖励' : '返回战斗', 'primary', { mark: 'back' });
    onClick(x, y, w, h, closePreview, '关闭路线图');
  }
  if (camManual && Math.abs(cam - focus) > 0.01) {
    iconAction(LEGEND_BOX.x + LEGEND_BOX.w - 46, LEGEND_BOX.y + LEGEND_BOX.h + 21, 46, 42,
      'mapPin', '回到当前位置', resetMapScroll, { above: true });
  }
  if (runSaveFailed()) {
    const x = MAP_VIEW.x + 20;
    paperSurface(x, MAP_VIEW.y + 24, 300, 42, ARCHIVE.panel, true);
    text('本次进度未保存 · 已有存档不受影响', x + 150, MAP_VIEW.y + 45, {
      size: 15, color: C.hpWarn, align: 'center',
    });
  }
  if (tooltip) hoverLabel(tooltip.label, tooltip.x, tooltip.y);
}

function drawPath(from: MapNode, to: MapNode, state: RouteState) {
  const a = nodePoint(from), b = nodePoint(to);
  if (b.y > GRAPH.bottom || a.y < GRAPH.top) return;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
  const open = state === 'open';
  const walked = state === 'walked';
  const start = open || walked || from.r === 0 ? 26 : 14;
  const end = to.type === 'boss' ? 50 : open || walked ? 24 : 14;
  if (length <= start + end) return;
  const x1 = a.x + dx * start, y1 = a.y + dy * start;
  const x2 = b.x - dx * end, y2 = b.y - dy * end;
  g.save();
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.lineCap = 'round';
  g.strokeStyle = ROUTE_STYLE[state].color;
  g.globalAlpha = ROUTE_STYLE[state].alpha;
  g.lineWidth = open || walked ? 2.9 : 2.1;
  if (!walked) g.setLineDash([5, 7]);
  g.stroke();
  g.restore();
}

function drawNode(nd: MapNode, open: boolean, current: boolean, passed: boolean, boss: FoeTpl | undefined) {
  const { x, y } = nodePoint(nd);
  const fade = edgeFade(y);
  if (!fade) return false;
  const isBoss = nd.type === 'boss';
  const radius = isBoss ? 53 : 30;
  const hitTop = Math.max(GRAPH.top, y - radius);
  const hitBottom = Math.min(GRAPH.bottom, y + radius);
  const withinView = y >= GRAPH.top + 16 && y <= GRAPH.bottom - 16;
  const hot = withinView && G.panel.k === 'none' && hover(x - radius, hitTop, radius * 2, hitBottom - hitTop);

  g.save();
  g.globalAlpha = fade * (passed && !hot ? 0.4 : 1);
  const ink = open || current ? ROUTE_STYLE.open.color : MAP_INK;
  if (current || (open && hot)) {
    inkRing(x, y, isBoss ? 63 : 26, isBoss ? 54 : 24, ink, hot ? 3.6 : 2.8);
  }
  if (isBoss && boss) drawMapBoss(boss, x, y);
  else drawArtIcon(ROUTE_ICONS[nd.type], x, y, isBoss ? 62 : open || current ? 37 : 27, ink);
  g.restore();

  if (open && withinView) {
    onClick(x - radius, hitTop, radius * 2, hitBottom - hitTop, () => {
      if (enterNode(nd.key)) playBattleSound('route');
    }, 'node');
  }
  return hot;
}

function drawLegend() {
  const { x, y, w, h } = LEGEND_BOX;
  paperSurface(x, y, w, h);
  paperLabel('图例', x + 23, y + 29, 20, w - 46);
  g.save();
  g.fillStyle = UI_EDGE.divider;
  g.fillRect(x + 24, y + 53, w - 48, 1);
  g.restore();
  LEGEND.forEach((type, index) => {
    const cy = y + 76 + 33 * index;
    drawArtIcon(ROUTE_ICONS[type], x + 44, cy, 23, C.gold);
    text(NODE_META[type].k, x + 72, cy, { size: 19, color: C.ink2 });
  });
}
