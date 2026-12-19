import type { PdfDirectory, PdfNode, PdfPreview, PlanTopicView } from './types';

/** 模型分章的窗口大小和重叠上限，以字符数计。 */
export const AGENTIC_WINDOW = 8000;
export const MIN_AGENTIC_WINDOW = 2000;
export const MAX_AGENTIC_WINDOW = 20000;
export const AGENTIC_OVERLAP_CHARS = 800;

export function validAgenticWindow(value: number) {
  return Number.isInteger(value) && value >= MIN_AGENTIC_WINDOW && value <= MAX_AGENTIC_WINDOW;
}

export function validAgenticOverlap(value: number, windowSize: number) {
  return Number.isInteger(value) && value >= 0 && value <= windowSize;
}

export function resizeAgenticWindow(windowSize: number, overlap: number) {
  const agenticWindow = Math.max(MIN_AGENTIC_WINDOW, Math.min(MAX_AGENTIC_WINDOW, windowSize));
  return { agenticWindow, agenticOverlapChars: Math.min(overlap, agenticWindow) };
}

/** 换层时重新选中学习单元；仅有辅助条目时仍允许选中全部。 */
export function pdfLevel(directory: PdfDirectory, level: number) {
  const topics = directory.levelOptions[level] ?? [];
  const units = topics.flatMap((topic, i) => topic.auxiliary ? [] : [i]);
  return { topics, selected: new Set(units.length ? units : topics.keys()) };
}

/** 同一份选择决定保存的节点和待补的边界页；顺序始终按原目录。 */
export function pdfSelection(topics: PlanTopicView[], selected: ReadonlySet<number>, directory: PdfDirectory) {
  const selectedIds: string[] = [];
  const required = new Set<string>();
  topics.forEach((topic, i) => {
    if (!selected.has(i) || !topic.sourceNodeId) return;
    selectedIds.push(topic.sourceNodeId);
    for (const id of topic.missingPageIds ?? []) required.add(id);
  });
  return { selectedIds, missing: directory.missingPages.filter(page => required.has(page.id)) };
}

/** 只从初始位置计算偏移，单项覆盖优先。返回的页码仅供预览，保存时仍由服务端校验。 */
export function pdfLocations({ structure, edits, offsetGroups }: PdfPreview) {
  const nodes = new Map<string, PdfNode>();
  function visit(entries: PdfNode[]) {
    for (const n of entries) {
      if (n.pdfPage && n.rangeSource !== 'inherited') nodes.set(n.id, n);
      visit(n.children);
    }
  }
  visit(structure);
  const shifted = new Map<string, number>();
  for (const [id, ids] of Object.entries(offsetGroups)) {
    for (const uid of ids) shifted.set(uid, edits.offsets[id] ?? 0);
  }
  const base = (id: string, delta = shifted.get(id) ?? 0) => nodes.get(id)!.pdfPage! + delta;
  const current = (id: string, delta?: number) => edits.overrides[id] ?? base(id, delta);
  return { nodes, base, current };
}
