import type { MapNode, NodeType } from '../model/types';
import { STAGES, STAGE_ROWS } from '../model/data';
import { G } from '../infra/state';
import { shuffle, pick, roll } from '../infra/util';

/**
 * 一幕的分支地图与层号换算。一局 100 层，但地图一次只装 20 行，过幕换图。
 * 只负责拓扑和可达性；节点颜色在 `NODE_META`，图标在 `gfx/art/icons`，
 * 怎么画在 `scenes/map.ts`。
 */
export const MAP_ROWS = STAGE_ROWS;
/** 全流程层数。UI 上的「第 37 / 100 层」用的就是它 */
export const FLOOR_MAX = STAGE_ROWS * STAGES.length;

/**
 * 每行的槽位数 —— 这一版最重要的一个数。
 *
 * 3 列装不下岔路：一行只有 2–3 个节点、连线又只允许跨一列时，走法必然退化成
 * 「三条竖线」，每层的选择只是「沿哪根竖线往上」。加到 5 列、每行只占 1–4 个
 * 槽位之后，同一批节点会横向漂移、分叉、再合流，玩家真的要判断「走哪边」。
 *
 * 槽位比节点多也是关键：节点只占 5 列里的一部分，行与行的列集合不一样，
 * 才有"这条路往左拐、那条往右拐"的形状。
 */
export const MAP_COLS = 5;

/** 全局层号（1..100）：第 3 幕第 0 行 = 41 层 */
export const floorOf = (stage: number, r: number) => (stage - 1) * STAGE_ROWS + r + 1;

/** 当前所在层。还没进节点时算这一幕的入口层。 */
export function curFloor(): number {
  const r = G.node ? G.node.r : G.pos ? G.pos.r : 0;
  return floorOf(G.stage, r);
}

/**
 * 一行放几个节点。多数 2–3，少数 4（密集岔口）或 1（独木桥）。
 *
 * 1 不是凑数的：整行只有一个节点时，玩家没得选，只能走它 —— 地图上要
 * 有这种「收窄」，后面的分叉才显得是分叉，而不是一直摊着的三车道。
 */
function rowSize(r: number): number {
  if (r === 1) return 2;
  // 整数份数：10 份独木桥、34 份双列、40 份三列、16 份四岔。
  const x = roll();
  if (x <= 10) return 1;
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
  const all = Array.from({ length: MAP_COLS }, (_, i) => i);
  const near = (c: number) => prev.some((p) => Math.abs(c - p) <= 1);
  if (forkParent !== undefined) {
    const fork = shuffle(all.filter((c) => Math.abs(c - forkParent) <= 1)).slice(0, 2);
    return fork.concat(shuffle(all.filter((c) => near(c) && !fork.includes(c))).slice(0, n - 2))
      .sort((a, b) => a - b);
  }
  for (let k = 0; k < 32; k++) {
    const cols = shuffle(all).slice(0, n).sort((a, b) => a - b);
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
  // 晚段事件和商店共用一段，中间隔一个复习点。
  const [lateA, lateB] = within('shop', 'event');
  return [
    'fight',
    ...within('fight', 'event-choice'),
    ...within('fight', 'event'),
    ...within('fight', 'shop'),
    ...within('elite', 'rest'),
    ...within('fight', 'event'),
    ...within('rest-choice', 'elite'),
    lateA, 'rest', lateB,
    ...within(stage >= 3 ? 'elite' : 'fight', 'event'),
    'rest', 'boss',
  ];
}

export function genStage(stage = G.stage, size = MAP_ROWS): MapNode[][] {
  const plan = rowPlan(stage, size);
  const entry = Math.floor(MAP_COLS / 2);
  const rows: MapNode[][] = [[{ col: entry, type: 'fight' } as MapNode]];
  const branches = [-1];
  let cols = [entry];

  for (let r = 1; r < size - 1; r++) {
    const role = plan[r];
    const optional = role === 'elite' || role === 'shop' || role.endsWith('-choice');
    const type = role === 'event-choice' ? 'event' : role === 'rest-choice' ? 'rest' : role;
    const alternative = size === MAP_ROWS && (role === 'shop' || role === 'rest-choice') ? 'event' : 'fight';
    const forkParent = optional ? pick(cols) : undefined;
    const width = Math.max(optional ? 2 : 1, rowSize(r));
    cols = rowCols(Math.min(width, cols.length * 2), cols, forkParent);
    const branchCol = forkParent === undefined ? -1 : pick(cols.filter((c) => Math.abs(c - forkParent) <= 1));
    branches.push(cols.indexOf(branchCol));
    rows.push(cols.map(col => ({
      col, type: col !== branchCol && optional ? alternative : type,
    }) as MapNode));
  }
  // Boss 的列跟着复习点那一行走，不固定在中列：
  // 固定在中列时，最后一条边可能横跨两列 —— 那正是别处都在避免的长斜线
  // （`stagecheck` 的「每个节点都挨着上一行」会偶发红，就是这一行）。
  const gate = rows[rows.length - 1];
  const bossCol = gate.reduce(
    (best, nd) => (Math.abs(nd.col - entry) < Math.abs(best - entry) ? nd.col : best),
    gate[0].col,
  );
  rows.push([{ col: bossCol, type: 'boss' } as MapNode]);

  for (let r = 0; r < size - 1; r++) {
    const a = rows[r];
    const b = rows[r + 1];
    const branch = branches[r + 1] ?? -1;
    const fork = branch < 0 ? undefined : a.find((nd) =>
      Math.abs(nd.col - b[branch].col) <= 1
      && b.some((other, j) => j !== branch && Math.abs(nd.col - other.col) <= 1));
    a.forEach((x) => {
      const s = b
        .map((y, j) => ({ j, d: Math.abs(y.col - x.col) }))
        .sort((p, q) => p.d - q.d || p.j - q.j);
      const first = s.find(p => p.j !== branch)!;
      x.next = [first.j];
      // 先连默认出口，再连自选岔路，保证精英和商店不会成为唯一出口。
      if (x === fork) x.next.push(branch);
      else {
        const other = s.find(p => p.j !== first.j);
        if (other && other.d <= 1 && roll() <= 62) x.next.push(other.j);
      }
    });
    b.forEach((y, j) => {
      if (a.some((x) => x.next.includes(j))) return;
      let bi = 0;
      let bd = MAP_COLS + 1;
      a.forEach((x, i) => {
        const d = Math.abs(x.col - y.col);
        if (d < bd) { bd = d; bi = i; }
      });
      a[bi].next.push(j);
    });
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
