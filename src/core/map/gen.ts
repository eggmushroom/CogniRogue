import type { MapNode, NodeType } from '../model/types';
import { LEGACY_STAGE_ROWS, STAGES, STAGE_ROWS } from '../model/data';
import { G } from '../infra/state';
import { shuffle, pick, roll } from '../infra/util';
import { joinRows } from './routes';

/**
 * 一幕的分支地图与层号换算。地图一次只装一幕，过幕换图。
 * 只负责拓扑和可达性；节点颜色在 `NODE_META`，图标在 `gfx/art/icons`，
 * 怎么画在 `scenes/map.ts`。
 */
export const MAP_ROWS = STAGE_ROWS;
/** 新局的全流程层数。 */
export const FLOOR_MAX = STAGE_ROWS * STAGES.length;

/**
 * 每行的槽位数 —— 这一版最重要的一个数。
 *
 * 3 列装不下岔路：一行只有 2–3 个节点、连线又只允许跨一列时，走法必然退化成
 * 「三条竖线」，每层的选择只是「沿哪根竖线往上」。加到 5 列、普通行只占 2–4 个
 * 槽位之后，同一批节点会横向漂移、分叉、再合流，玩家真的要判断「走哪边」。
 *
 * 槽位比节点多也是关键：节点只占 5 列里的一部分，行与行的列集合不一样，
 * 才有"这条路往左拐、那条往右拐"的形状。
 */
export const MAP_COLS = 5;
const SLOTS = Array.from({ length: MAP_COLS }, (_, i) => i);

/** 旧局只补算已走完的长幕，避免读档或换幕时层号和探索经验倒退。 */
export function floorOf(stage: number, r: number, legacyStages = 0) {
  const extra = Math.min(stage - 1, legacyStages) * (LEGACY_STAGE_ROWS - STAGE_ROWS);
  return (stage - 1) * STAGE_ROWS + extra + r + 1;
}

/** 当前所在层。还没进节点时算这一幕的入口层。 */
export function curFloor(): number {
  const r = G.node ? G.node.r : G.pos ? G.pos.r : 0;
  return floorOf(G.stage, r, G.legacyStages);
}

/** 起点和中间层放 2–4 个节点。 */
function rowSize(): number {
  const x = roll();
  if (x <= 44) return 2;
  if (x <= 84) return 3;
  return 4;
}

/**
 * 抽一行节点的列。
 *
 * 硬约束是**每个列都得贴着上一行**（存在 p，|c−p| ≤ 1），不是"至少有一对
 * 搭得上"。差别在连线上：只要求"一对"时，剩下的节点只能靠补边连到很远
 * 的父节点，跨两列的长斜线在 92px 行距里几乎是水平的一条，几行下来就是
 * 蜘蛛网。要求"每个都贴着"让每个新节点都至少有一条短的入边。
 *
 * 抽不到就重抽；真抽不到（n 超过上一行的覆盖能力）时以上一行各列为中心
 * 铺开，宁可少放几个 —— 少一个节点，好过多一条横贯的假路。
 */
function rowCols(n: number, prev: number[], forkParent?: number): number[] {
  const near = (c: number) => prev.some((p) => Math.abs(c - p) <= 1);
  if (forkParent !== undefined) {
    const fork = shuffle(SLOTS.filter((c) => Math.abs(c - forkParent) <= 1)).slice(0, 2);
    return fork.concat(shuffle(SLOTS.filter((c) => near(c) && !fork.includes(c))).slice(0, n - 2))
      .sort((a, b) => a - b);
  }
  for (let k = 0; k < 32; k++) {
    const cols = shuffle(SLOTS).slice(0, n).sort((a, b) => a - b);
    if (cols.every(near)) return cols;
  }
  const out: number[] = [];
  for (const p of shuffle(prev)) {
    for (const c of [p, p - 1, p + 1]) {
      if (c >= 0 && c < MAP_COLS && !out.includes(c) && out.length < n) out.push(c);
    }
    if (out.length >= n) break;
  }
  return out.sort((a, b) => a - b);
}

type RowRole = NodeType | 'event-choice' | 'rest-choice';

/** 按层分配节奏，而不是给地图上每个节点独立抽类型。 */
function rowPlan(stage: number, size: number): RowRole[] {
  const within = (...roles: RowRole[]) => shuffle(roles);
  if (size < MAP_ROWS) {
    // 短图保留战斗和首领前复习；够三场战斗挣出卡牌钱才放商店。
    const middle = Array<RowRole>(Math.max(0, size - 3)).fill('fight');
    if (size >= 4) middle[middle.length - 1] = size >= 6 ? 'shop' : 'event-choice';
    if (size >= 7) middle[middle.length - 2] = 'event';
    return ['fight', ...middle, 'rest', 'boss'];
  }
  // 前四层至少三场普通战，确保首店买得起卡；第二家店隔开后段的两次挑战。
  return [
    'fight',
    ...within('fight', 'event-choice'),
    'fight',
    ...within('shop', 'event'),
    ...within('elite', 'rest'),
    ...within('fight', 'rest-choice'),
    'elite', 'shop', stage >= 3 ? 'elite' : 'fight',
    'rest', 'boss',
  ];
}

export function genStage(stage = G.stage, size = MAP_ROWS): MapNode[][] {
  const plan = rowPlan(stage, size);
  let cols = shuffle(SLOTS).slice(0, rowSize()).sort((a, b) => a - b);
  const rows: MapNode[][] = [cols.map(col => ({ col, type: 'fight' }) as MapNode)];
  const branches = [-1];

  for (let r = 1; r < size - 1; r++) {
    const role = plan[r];
    const optional = role === 'elite' || role === 'shop' || role.endsWith('-choice');
    const type = role === 'event-choice' ? 'event' : role === 'rest-choice' ? 'rest' : role;
    const alternative = size === MAP_ROWS && (role === 'shop' || role === 'rest-choice') ? 'event' : 'fight';
    const forkParent = optional ? pick(cols) : undefined;
    cols = rowCols(rowSize(), cols, forkParent);
    let branchCol = -1;
    if (forkParent !== undefined) {
      const nearby = cols.filter(c => Math.abs(c - forkParent) <= 1);
      // 内侧节点可以和左右两侧的普通节点组成岔路，更容易被不同路线接入。
      const interior = nearby.filter(c => c > cols[0] && c < cols[cols.length - 1]);
      branchCol = pick(interior.length ? interior : nearby);
    }
    branches.push(cols.indexOf(branchCol));
    rows.push(cols.map(col => ({
      col, type: col !== branchCol && optional ? alternative : type,
    }) as MapNode));
  }
  rows.push([{ col: Math.floor(MAP_COLS / 2), type: 'boss' } as MapNode]);

  let routeOdds = rows[0].map(() => 1 / rows[0].length);
  for (let r = 0; r < size - 1; r++) {
    const a = rows[r];
    const b = rows[r + 1];
    const branch = branches[r + 1] ?? -1;
    // 按每层等概率选路估算经过各节点的机会，优先把可选房间连到较常走的路上。
    const choiceWeight = branch < 0 ? [] : routeOdds.map(odds => odds * 720);
    joinRows(a, b, branch, (i, j) => {
      const dx = a[i].col - b[j].col;
      return dx * dx * 16 + 5 - Math.floor(Math.random() * 35);
    }, choiceWeight);
    const nextOdds = b.map(() => 0);
    a.forEach((nd, i) => {
      for (const next of nd.next) nextOdds[next] += routeOdds[i] / nd.next.length;
    });
    routeOdds = nextOdds;
  }

  rows.forEach((rr, r) => rr.forEach((nd, i) => { nd.r = r; nd.i = i; nd.key = `${r}:${i}`; }));
  return rows;
}

/** 当前能点的节点 key。没有坐标时是第一层，之后是上一个节点的 next。 */
export function availableNodes(): string[] {
  if (!G.map.length) return [];
  if (!G.pos) return G.map[0].map((nd) => nd.key);
  const nd = G.map[G.pos.r][G.pos.i];
  return (nd.next || []).map((j) => `${G.pos!.r + 1}:${j}`);
}
