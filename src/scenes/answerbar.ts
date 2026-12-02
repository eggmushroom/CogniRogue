import {
  ANSWER_RUN_LIMIT, answerHistory, flattenBank, pendingAnswerEvents, listBanks, listDocuments, readBank, remoteAnswerRuns, remoteAnswerRun,
  type RemoteAnswerRecord, type RemoteAnswerRun,
} from '../core/library';
import type { Question } from '../core/model';
import { g, VH, VW } from '../gfx/canvas';
import { C, FONT_TITLE } from '../gfx/theme';
import { action, text } from '../gfx/ui';
import { consumeModalWheel, onBlock, onDismiss } from '../input';
import { DrawerMotion } from '../gfx/motion';
import type { ExitAction } from './exit-control';
import {
  box, menuRow, overflowAffordance, resetScroll, scrollArea, MENU_GAP, MENU_RADIUS, MENU_ROW_RADIUS,
} from './overlay/common';
import { drawAnswerReview, resetAnswerReviewScroll, selectReviewEntry, type AnswerReview } from './overlay/answer-review';

const PANEL = { x: 22, y: 78, w: 402, h: 754 };
let opened = false;
let archived = false;
let review: RunReview | undefined;
const LIST = 'answers:pending';
const ARCHIVE = 'answers:archive';
let remoteRecords: RemoteAnswerRun[] | null = null;
const bankLookups = new Map<string, { questions?: Map<string, Question> | null }>();
let refreshAt = 0;
let request = 0;
const runKey = (bankId: string, runId: string) => `${bankId}:${runId}`;
const motion = new DrawerMotion();

export const answerbarOpen = () => motion.visible(opened);
export const answerbarReviewOpen = () => review !== undefined;
export function closeAnswerbar(immediate = false) {
  opened = false;
  archived = false;
  closeReview();
  resetScroll(LIST);
  resetScroll(ARCHIVE);
  remoteRecords = null;
  bankLookups.clear();
  request++;
  if (immediate) motion.reset();
}
function refreshRecords() {
  refreshAt = Date.now() + 2500;
  const id = ++request;
  void remoteAnswerRuns(archived).then((rows) => {
    if (opened && id === request && rows) {
      remoteRecords = rows.filter((row) => !queuedArchives().has(runKey(row.bankId, row.runId)));
    }
  });
}

function showArchive(next: boolean) {
  archived = next;
  remoteRecords = null;
  refreshRecords();
}

export function answerbarExit(): ExitAction | null {
  if (!opened) return null;
  if (review) return { kind: 'close', run: closeReview };
  return archived ? { kind: 'back', run: () => showArchive(false) } : { kind: 'close', run: closeAnswerbar };
}

type RecordRow = ReturnType<typeof answerHistory>[number] | RemoteAnswerRecord;
type AnswerRow = RecordRow & { type: 'answer' };
const isAnswerRow = (record: RecordRow): record is AnswerRow => record.type === 'answer';

interface RunReview extends AnswerReview<RecordRow> {
  label: string;
  date: string;
}

function reviewRows(records: readonly RecordRow[]) {
  const rank = (row: RecordRow) => isAnswerRow(row) ? (row.right ? 1 : 0) : 2;
  return [...records].sort((a, b) => rank(a) - rank(b));
}

function closeReview() {
  review = undefined;
  resetAnswerReviewScroll();
}

function openReview(group: AnswerGroup, bankId: string, label: string, date: string) {
  const run: RunReview = { label, date, entries: reviewRows(group.records), index: 0 };
  review = run;
  resetAnswerReviewScroll();
  loadQuestionBank(bankId);
  const summary = group.summary;
  if (!summary) return;

  const load = () => {
    run.loading = true;
    run.retry = undefined;
    void remoteAnswerRun(summary.bankId, summary.runId).then(rows => {
      if (review !== run) return;
      run.loading = false;
      if (!rows) { run.retry = load; return; }
      // 同步可能仍在进行：补上服务端未返回的本机记录，避免同一次作答出现两遍。
      const synced = new Set(rows.map(row => row.clientId));
      const local = group.records.filter(row => !synced.has(row.id)).reverse();
      run.entries = reviewRows([...rows.reverse(), ...local]);
      selectReviewEntry(run, 0);
    });
  };
  load();
}

/** 仅查看记录来源的题库，不切换正在使用的题库。undefined 表示仍在读取。 */
function loadQuestionBank(bankId: string) {
  if (bankLookups.has(bankId)) return;
  const lookup: { questions?: Map<string, Question> | null } = {};
  bankLookups.set(bankId, lookup);
  void readBank(bankId).then((result) => {
    lookup.questions = result.ok ? new Map(flattenBank(result.bank).map(q => [q.qid, q])) : null;
  }).catch(() => { lookup.questions = null; });
}

function questionOf(record: RecordRow) {
  const lookup = bankLookups.get(record.bankId)?.questions;
  if (lookup === undefined) return { missing: '正在读取原题库…' };
  if (lookup === null) return {
    missing: '原题库不可用，无法查看题目和正确答案。',
    retry: () => { bankLookups.delete(record.bankId); loadQuestionBank(record.bankId); },
  };
  return { question: lookup.get(record.qid) };
}

function queuedArchives() {
  return new Set(pendingAnswerEvents().flatMap((event) =>
    event.type === 'archive' && event.runId ? [runKey(event.bankId, event.runId)] : []));
}

interface AnswerGroup {
  key: string;
  records: RecordRow[];
  summary?: RemoteAnswerRun;
}

function groupRecords(records: RecordRow[]): AnswerGroup[] {
  const groups = new Map<string, AnswerGroup>();
  for (const record of records) {
    if (!record.runId) continue;
    const key = runKey(record.bankId, record.runId);
    const group = groups.get(key) ?? { key, records: [] };
    group.records.push(record);
    groups.set(key, group);
  }
  return [...groups.values()];
}

const dateFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

function recordTime(record: RecordRow | undefined) {
  if (!record) return 0;
  // Older offline records have no timestamp field; their event ID starts with the creation time.
  const local = record.id.match(/^([a-z0-9]+)-/i);
  return ('at' in record ? Date.parse(record.at) : Number.parseInt(local?.[1] ?? '', 36)) || 0;
}

const groupTime = ({ summary, records }: AnswerGroup) =>
  Math.max(recordTime(records[0]), Date.parse(summary?.at ?? '') || 0);

function drawPanel() {
  const { x, y, w, h } = PANEL;
  // 空白处仍属于抽屉；后注册的按钮热区会覆盖这层拦截。
  onBlock(x, y, w, h, '答题记录面板');
  const exit = answerbarExit();
  box(x, y, w, h, C.gold, exit, MENU_RADIUS);
  const left = x + 24, width = w - 48;
  const titleX = exit?.kind === 'back' ? x + 72 : left;
  text(archived ? '已归档' : '答题记录', titleX, y + 32, { size: 22, weight: 600, family: FONT_TITLE });
  const pending = answerHistory().filter((record) => record.archived === archived).reverse();
  const groupsByKey = new Map(groupRecords(pending).map((group) => [group.key, group]));
  for (const summary of remoteRecords ?? []) {
    const key = runKey(summary.bankId, summary.runId);
    const group = groupsByKey.get(key) ?? { key, records: [] };
    group.summary = summary;
    groupsByKey.set(key, group);
  }
  const groups = [...groupsByKey.values()].sort((a, b) => groupTime(b) - groupTime(a)).slice(0, ANSWER_RUN_LIMIT);
  const count = groups.reduce((sum, group) => sum + (group.summary?.total ?? group.records.length), 0);
  text(`${groups.length} 局 · ${count} 题`, titleX, y + 60, { size: 13, color: C.dim });
  if (!archived) action(x + w - 148, y + 16, 88, 32, '已归档', () => showArchive(true), 'ghost', { size: 13, r: MENU_ROW_RADIUS });
  g.fillStyle = C.line;
  g.fillRect(left, y + 80, width, 1);
  const wheel = consumeModalWheel();
  if (!groups.length) {
    text(archived ? '暂无归档记录' : '答题后，记录会显示在这里', left, y + 120, { size: 14, color: C.dim });
    return;
  }
  const top = y + 96, viewH = h - 120, rowH = 56;
  const total = groups.length * (rowH + MENU_GAP) - MENU_GAP;
  const view = scrollArea(left, top, width, viewH, total, archived ? ARCHIVE : LIST, wheel);
  const bottom = top + viewH;
  const banks = new Map(listBanks().map((bank) => [bank.id, bank.name]));
  for (const doc of listDocuments()) banks.set(doc.docId, doc.name);
  let cy = view.y;
  for (const group of groups) {
    if (cy >= bottom) break;
    if (cy + rowH > top) {
      const record = group.records[0];
      const bankId = group.summary?.bankId ?? record?.bankId ?? '';
      const label = banks.get(bankId) ?? bankId;
      const answers = group.records.filter(isAnswerRow);
      const total = group.summary?.total ?? answers.length;
      const correct = group.summary?.correct ?? answers.filter(item => item.right).length;
      const timestamp = groupTime(group);
      const date = timestamp ? dateFormat.format(timestamp) : '';
      menuRow(view, cy, rowH, {
        name: label, detail: date, status: total ? `答对 ${correct}/${total}` : '已重置', textWidth: width - 144,
        label: `答题局:${group.key}`, run: () => openReview(group, bankId, label, date),
      });
    }
    cy += rowH + MENU_GAP;
  }
  view.restore();
  overflowAffordance(view, left, width);
}

export function drawAnswerbar(dt: number, onOpen: () => void) {
  if (opened && Date.now() >= refreshAt) refreshRecords();
  if (review) return drawAnswerReview(review, [review.label, review.date].filter(Boolean).join(' · '), closeReview, questionOf);
  const x = 22;
  const y = 22;
  if (answerbarOpen()) onDismiss(0, 0, VW, VH, () => closeAnswerbar(), '答题记录遮罩');
  action(x, y, 152, 42, '答题记录', () => {
    if (opened) answerbarExit()?.run();
    else { onOpen(); opened = true; refreshRecords(); }
  }, 'ghost', { size: 13, mark: 'records' });
  motion.draw(opened, dt, -1, drawPanel);
}
