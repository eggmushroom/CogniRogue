import type { MapNode } from '../model/types';

/**
 * 从左到右给每个下层节点分配连续的出口。相邻的出口区间可以共用端点，
 * 这样允许汇合与分岔，同时不会出现两条路交换左右顺序。
 */
export function joinRows(from: MapNode[], to: MapNode[], branch: number, cost: (i: number, j: number) => number,
  branchWeight: number[] = []) {
  const ranges: number[][] = [];
  const scores = from.map((_, i) => to.map((_, j) => cost(i, j)));
  const last = to.length - 1;
  let bestCost = Infinity;
  let best: number[][] = [];

  function visit(i: number, first: number, score: number) {
    const final = i === from.length - 1;
    let rowCost = 0;
    for (let end = first; end <= last; end++) {
      rowCost += scores[i][end];
      if (first === branch && end === branch) continue;
      ranges[i] = [first, end];
      const choice = first <= branch && branch <= end ? (branchWeight[i] ?? 0) / (end - first + 1) : 0;
      const total = score + rowCost - choice;
      if (!final) {
        visit(i + 1, end, total);
        if (end < last) visit(i + 1, end + 1, total);
      } else if (end === last && total < bestCost) {
        bestCost = total;
        best = ranges.map(([lo, hi]) => Array.from({ length: hi - lo + 1 }, (_, j) => lo + j));
      }
    }
  }

  visit(0, 0, 0);
  from.forEach((nd, i) => { nd.next = best[i]; });
}

/** 旧断点只修复有交叉的楼层，优先保留走过的路和当前位置的出口。 */
export function repairCrossingRoutes(map: MapNode[][], pos: { r: number; i: number } | null, seen: Record<string, boolean>) {
  for (let r = 0; r < map.length - 1; r++) {
    const from = map[r], to = map[r + 1];
    let maxExit = -1;
    const crossing = from.some(nd => {
      if (nd.next.some(j => j < maxExit)) return true;
      maxExit = Math.max(maxExit, ...nd.next);
      return false;
    });
    if (!crossing) continue;
    const branch = to.length > 1 ? to.findIndex(nd => nd.type === 'elite' || nd.type === 'shop') : -1;
    joinRows(from, to, branch, (i, j) => {
      const oldEdge = from[i].next.includes(j);
      if (oldEdge && seen[from[i].key] && seen[to[j].key]) return -2000;
      if (pos?.r === r && pos.i === i) return oldEdge ? -400 : 40;
      return (oldEdge ? -8 : 12) + Math.abs(from[i].col - to[j].col);
    });
  }
}
