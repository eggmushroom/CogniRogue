import {
  ANSWER_RUN_LIMIT, answerHistory, flattenBank, groupRunAnswers, pendingAnswerEvents, listBanks, listDocuments, readBank, remoteAnswerRuns, remoteAnswerRun,
  type RemoteAnswerRecord, type RemoteAnswerRun,
} from '../core/library';
import type { Question } from '../core/model';
import { viewport } from '../gfx/canvas';
import { ARCHIVE, C, FONT_NUM } from '../gfx/theme';
import { drawArtIcon } from '../gfx/art/icons';
import { iconAction, text } from '../gfx/ui';
import { badge } from './overlay/workbench';
import { consumeModalWheel, hover, onBlock, onClick, onDismiss } from '../input';
import { DrawerMotion } from '../gfx/motion';
import type { ExitAction } from './exit-control';
import {
  DRAWER_WIDTH, menuFace, menuFrame, overflowAffordance, resetScroll, scrollArea,
} from './overlay/common';
import { drawAnswerReview, resetAnswerReviewScroll, type AnswerReview } from './overlay/answer-review';

let opened = false;
let showProbes = false;
let review: RunReview | undefined;
const LIST = 'answers:pending';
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
  showProbes = false;
  closeReview();
  resetScroll(LIST);
  remoteRecords = null;
  bankLookups.clear();
  request++;
  if (immediate) motion.reset();
}
function refreshRecords() {
  refreshAt = Date.now() + 2500;
  const id = ++request;
  void remoteAnswerRuns(false).then((rows) => {
    if (opened && id === request && rows) {
      remoteRecords = rows.filter((row) => !queuedArchives().has(runKey(row.bankId, row.runId)));
    }
  });
}

export function answerbarExit(): ExitAction | null {
  if (!opened) return null;
  if (review) return { kind: 'back', run: closeReview };
  return { kind: 'close', run: closeAnswerbar };
}

type RecordRow = ReturnType<typeof answerHistory>[number] | RemoteAnswerRecord;
type AnswerRow = RecordRow & { type: 'answer' };
const isAnswerRow = (record: RecordRow): record is AnswerRow => record.type === 'answer';

interface RunReview extends AnswerReview<RecordRow> {
  label: string;
  date: string;
}

function closeReview() {
  review = undefined;
  resetAnswerReviewScroll();
}

function openReview(group: AnswerGroup, bankId: string, label: string, date: string) {
  // 抽屉和接口都是最新在前，合并时将待同步的新记录放在已同步记录之后。
  const pending = group.records.slice().reverse();
  const run: RunReview = { label, date, groups: groupRunAnswers(pending), index: 0, attempt: 0 };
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
      const local = pending.filter(row => !synced.has(row.id));
      run.groups = groupRunAnswers([...rows.reverse(), ...local]);
      run.index = run.attempt = 0;
      run.filter = undefined;
      resetAnswerReviewScroll();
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
  const x = viewport.x + 24, y = viewport.y + 80, w = DRAWER_WIDTH, h = viewport.h - 148;
  // 空白处仍属于抽屉；后注册的按钮热区会覆盖这层拦截。
  onBlock(x, y, w, h, '答题记录面板');
  const left = x + 24, width = w - 48;
  const pending = answerHistory().filter((record) => !record.archived).reverse();
  const groupsByKey = new Map(groupRecords(pending).map((group) => [group.key, group]));
  for (const summary of remoteRecords ?? []) {
    const key = runKey(summary.bankId, summary.runId);
    const group = groupsByKey.get(key) ?? { key, records: [] };
    group.summary = summary;
    groupsByKey.set(key, group);
  }
  const all = [...groupsByKey.values()].sort((a, b) => groupTime(b) - groupTime(a)).slice(0, ANSWER_RUN_LIMIT);
  const probe = (group: AnswerGroup) => group.key.startsWith('review-probe-run-');
  const probes = all.filter(probe);
  const groups = showProbes ? all : all.filter(group => !probe(group));
  menuFrame(x, y, w, h, '答题记录', {
    icon: 'records', exit: answerbarExit(), pad: 24, compact: true,
  });
  const wheel = consumeModalWheel();
  if (probes.length) {
    const bx = x + w - 224;
    const lit = hover(bx, y + 25, 146, 38);
    text('测试记录 · ' + probes.length, bx + 116, y + 44,
      { size: 16, align: 'right', color: lit || showProbes ? C.gold : C.ink2 });
    drawArtIcon(showProbes ? 'collapse' : 'expand', bx + 132, y + 44, 18, C.ink2);
    onClick(bx, y + 25, 146, 38, () => { showProbes = !showProbes; resetScroll(LIST); }, '测试记录');
  }
  if (!groups.length) {
    badge('records', x + w / 2, y + h / 2 - 24, '#394d48', 48);
    text('答题后，记录会显示在这里', x + w / 2, y + h / 2 + 28, { size: 16, color: C.ink2, align: 'center' });
    return;
  }
  const top = y + 96, viewH = h - 120, rowH = 80, gap = 8;
  const total = groups.length * (rowH + gap) - gap;
  const view = scrollArea(left, top, width, viewH, total, LIST, wheel);
  const bottom = top + viewH;
  const banks = new Map(listBanks().map((bank) => [bank.id, bank.name]));
  for (const doc of listDocuments()) banks.set(doc.docId, doc.name);
  let cy = view.y;
  for (const group of groups) {
    if (cy >= bottom) break;
    if (cy + rowH > top) {
      const record = group.records[0];
      const bankId = group.summary?.bankId ?? record?.bankId ?? '';
      const label = probe(group) ? '测试记录' : banks.get(bankId) ?? bankId;
      const answers = group.records.filter(isAnswerRow);
      const total = group.summary?.total ?? answers.length;
      const correct = group.summary?.correct ?? answers.filter(item => item.right).length;
      const timestamp = groupTime(group);
      const date = timestamp ? dateFormat.format(timestamp) : '';
      const hitY = Math.max(cy, top), hitH = Math.min(cy + rowH, bottom) - hitY;
      const lit = hover(left, hitY, width, hitH);
      const right = left + width;
      menuFace(left, cy, width, rowH, lit);
      const misses = total - correct;
      const color = !total ? C.dim : misses ? C.gold : C.green;
      text(label, left + 18, cy + 24, { size: 19, weight: 600, maxW: width - 144 });
      text(date, left + 18, cy + 55, { size: 16, family: FONT_NUM, color: C.ink2, maxW: 185 });
      text(total ? Math.round(correct * 100 / total) + '%' : '已重置', right - 40, cy + 24,
        { size: 21, weight: 700, color, align: 'right' });
      if (total) text(`对 ${correct} 次 · 错 ${misses} 次`, right - 40, cy + 55,
        { size: 16, color: misses ? '#f3b5a1' : C.green, align: 'right', maxW: width - 246 });
      drawArtIcon('forward', right - 18, cy + 40, 18, lit ? C.ink : C.dim);
      onClick(left, hitY, width, hitH, () => openReview(group, bankId, label, date), `答题局:${group.key}`);
    }
    cy += rowH + gap;
  }
  view.restore();
  overflowAffordance(view, left, width, { fill: ARCHIVE.panel });
}

export function drawAnswerbar(dt: number, onOpen: () => void) {
  if (opened && Date.now() >= refreshAt) refreshRecords();
  if (review) return drawAnswerReview(review, [review.label, review.date].filter(Boolean).join(' · '), closeReview, questionOf, undefined, 'back');
  const x = viewport.x + 22;
  const y = viewport.y + 22;
  if (opened) onDismiss(viewport.x, viewport.y, viewport.w, viewport.h, () => closeAnswerbar(), '答题记录遮罩');
  iconAction(x, y, 48, 44, 'records', '答题记录', () => {
    if (opened) answerbarExit()?.run();
    else { onOpen(); opened = true; refreshRecords(); }
  }, { tooltip: !opened });
  motion.draw(opened, dt, -1, drawPanel);
}
