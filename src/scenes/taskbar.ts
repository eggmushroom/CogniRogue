import { g, viewport, wrapText } from '../gfx/canvas';
import { ARCHIVE, C, font, FONT_NUM } from '../gfx/theme';
import { bar, BTN_H_SM, iconAction, action, text } from '../gfx/ui';
import { hover, onBlock, onClick, onDismiss, consumeModalWheel } from '../input';
import { remoteReviewCandidates, type ReviewCandidate } from '../core/library/remote';
import { jobTraceUrl, retryGeneration, type JobActivity, type JobState } from '../core/library';
import { generationLabel, generationStep, jobFailureReason, jobsSnapshot, refreshJobsSoon, registerJobs } from './jobstate';
import { DrawerMotion } from '../gfx/motion';
import { drawScribe, scribeOf } from '../gfx/art/scribe';
import { drawArtIcon } from '../gfx/art/icons';
import type { ExitAction } from './exit-control';
import { DRAWER_WIDTH, menuFace, menuFrame, overflowAffordance, resetScroll, scrollArea } from './overlay/common';
import { openCandidateReview } from './questioneditor';

const rightEdge = () => viewport.x + viewport.w;
const drawerLeft = () => rightEdge() - DRAWER_WIDTH - 24;
const ROW_H = 80;
const ROW_GAP = 8;
let opened = false;
let selected = '';
let diagnostics = false;
type ReviewState = { id: string; rows?: ReviewCandidate[] | null };
let reviewState: ReviewState | undefined;

function loadReviewState(id: string) {
  const state: ReviewState = { id };
  reviewState = state;
  void remoteReviewCandidates(id).then(rows => { state.rows = rows; });
  return state;
}
const TASK_SCROLL = 'tasks:list';
const retrying = new Set<string>();
let retryError: { id: string; text: string } | undefined;
const motion = new DrawerMotion();

export const taskbarOpen = () => motion.visible(opened);
function openTaskbar() {
  if (opened) return;
  selected = '';
  resetScroll(TASK_SCROLL);
  opened = true;
  refreshJobsSoon();
}
export function openTaskDetail(id: string) {
  openTaskbar();
  if (selected !== id) {
    retryError = undefined;
    reviewState = undefined;
    diagnostics = false;
  }
  selected = id;
}

async function retryTask(job: JobState) {
  if (retrying.has(job.id)) return;
  retrying.add(job.id);
  retryError = undefined;
  try {
    const result = await retryGeneration(job.id);
    if (result.ok && result.job) {
      registerJobs([result.job]);
      if (opened && selected === job.id) openTaskDetail(result.job.id);
    } else if (opened && selected === job.id) {
      retryError = { id: job.id, text: result.error ?? '任务未提交，请稍后再试。' };
    }
  } finally {
    retrying.delete(job.id);
  }
}

export function closeTaskbar(immediate = false) {
  opened = false;
  reviewState = undefined;
  selected = '';
  if (immediate) motion.reset();
}

export function taskbarExit(): ExitAction | null {
  if (!opened) return null;
  return selected ? { kind: 'back', run: () => { selected = ''; reviewState = undefined; } } : { kind: 'close', run: closeTaskbar };
}

function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

function stateText(state: JobState['state']): string {
  return state === 'queued' ? '排队中' : state === 'running' ? '运行中' : state === 'done' ? '已完成' : '失败';
}

function stateColor(state: JobState['state']): string {
  return state === 'queued' ? C.dim : state === 'running' ? C.blue : state === 'done' ? C.green : C.red;
}

function drawHandle(running: number, onOpen: () => void) {
  const x = rightEdge() - 160;
  const y = viewport.y + 22;
  iconAction(x, y, 76, 44, 'tasks', '后台任务', () => {
    if (opened) taskbarExit()?.run();
    else { onOpen(); openTaskbar(); }
  }, { count: running || undefined, tooltip: !opened });
}

function activityLabel(event: JobActivity): string {
  switch (event.kind) {
    case 'index': return '开始查找参考章节';
    case 'source': return `已读《${event.title}》`;
    case 'draft': return '已请求模型出题';
    case 'review': return `提交 ${event.total} 道候选题审核`;
    case 'reviewed': return event.pending
      ? `当时通过 ${event.passed} · 拒绝 ${event.rejected} · 未审 ${event.pending}`
      : `${event.passed} 道通过 · ${event.rejected} 道拒绝`;
  }
}

function drawActivity(job: JobState, x: number, y: number, w: number, limit: number) {
  const events = job.activity?.slice(-limit);
  if (!events?.length) return;
  text('任务记录', x, y, { size: 17, weight: 600, color: C.numRule });
  events.forEach((event, i) => {
    const rowY = y + 28 + i * 32;
    const latest = i === events.length - 1 && event.active;
    g.fillStyle = latest ? C.gold : C.lineHi;
    g.fillRect(x + 4, rowY - 2, 4, 4);
    text(activityLabel(event), x + 20, rowY, { size: 16, color: latest ? C.ink : C.ink2, maxW: w - 138 });
    text(`+${elapsed(event.ms)}`, x + w, rowY, { size: 14, family: FONT_NUM, color: ARCHIVE.secondary, align: 'right' });
  });
}

const taskOrigin = (job: JobState): string =>
  [job.trigger ? '自动补题' : '', job.name].filter(Boolean).join(' · ');

function taskType(job: JobState) {
  return job.taskType === 'plan' ? '文档处理' : job.taskType === 'review' ? '题目重审' : '出题';
}

function taskState(job: JobState) {
  if (job.taskType === 'plan') return stateText(job.state);
  if (job.state === 'fail' && job.progress?.phase === 'review') return '审核失败';
  return generationLabel(job);
}

function drawTaskRow(job: JobState, y: number, listY: number, listBottom: number) {
  const x = drawerLeft() + 24;
  const w = DRAWER_WIDTH - 48;
  const top = Math.max(listY, y);
  const bottom = Math.min(listBottom, y + ROW_H);
  if (bottom <= top) return;
  const active = job.state === 'running';
  const lit = hover(x, top, w, bottom - top);
  menuFace(x, y, w, ROW_H, lit, active);
  if (job.taskType === 'plan') {
    drawArtIcon('records', x + 36, y + 36, 24, C.ink2);
  } else {
    const scribe = scribeOf(job.id);
    drawScribe(x + 36, y + 29, 72, active, scribe);
    text(scribe.name, x + 36, y + 62, { size: 14, weight: 600, color: C.gold, align: 'center' });
  }
  const tx = x + 72;
  const right = x + w - 40;
  text(job.title, tx, y + 26, { size: 18, weight: 600, maxW: right - tx });
  text(taskOrigin(job) || taskType(job), tx, y + 55, { size: 15, color: C.ink2, maxW: right - tx - 126 });
  text(taskState(job), right, y + 55, { size: 15, align: 'right', color: stateColor(job.state), maxW: 120 });
  drawArtIcon('forward', x + w - 20, y + 36, 18, lit ? C.ink : C.dim);
  onClick(x, top, w, bottom - top, () => openTaskDetail(job.id), `任务:${job.id}`);
}

const GENERATION_STEPS = ['出题', '审核', '入库'] as const;

function drawGenerationProgress(job: JobState, x: number, y: number, w: number) {
  const current = generationStep(job);
  const running = job.state === 'running';
  const failed = job.state === 'fail';
  const stepW = w / GENERATION_STEPS.length;
  const railY = y + 10;
  const cx = (index: number) => x + (index + 0.5) * stepW;
  g.fillStyle = C.lineHi;
  g.fillRect(cx(0), railY - 0.5, cx(2) - cx(0), 1);
  if (current > 0) {
    g.fillStyle = C.goldDim;
    g.fillRect(cx(0), railY - 0.5, cx(Math.min(current, 2)) - cx(0), 1);
  }
  GENERATION_STEPS.forEach((label, index) => {
    const active = index === current && running;
    const color = index < current ? C.gold : index === current && failed ? C.red : active ? C.blue : C.dim;
    g.beginPath();
    g.arc(cx(index), railY, 4.5, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
    text(label, cx(index), y + 38, { size: 16, align: 'center', color });
  });

  const review = job.progress?.phase === 'review' ? job.progress : undefined;
  if (running && review && review.total > 0) {
    const trackW = w - 48;
    const progress = Math.max(0, Math.min(1, review.completed / review.total));
    bar(x + 24, y + 60, trackW, 6, progress, C.blue);
  }
}

function drawDetail(job: JobState, y: number) {
  const x = drawerLeft() + 24;
  const w = DRAWER_WIDTH - 48;
  const origin = taskOrigin(job);
  const tx = x + 106, tw = w - 122;
  g.save();
  g.font = font(18, 600);
  const title = wrapText(job.title, tw);
  g.restore();
  const extra = title.length > 1 ? 22 : 0;
  menuFace(x, y, w, 116 + extra);
  if (job.taskType === 'plan') {
    drawArtIcon('records', x + 52, y + 56 + extra / 2, 34, C.ink2);
  } else {
    const scribe = scribeOf(job.id);
    drawScribe(x + 52, y + 49 + extra / 2, 122, job.state === 'running', scribe);
    text(scribe.name, x + 52, y + 96 + extra / 2, { size: 16, weight: 600, color: C.gold, align: 'center' });
  }
  title.slice(0, 2).forEach((line, i) => text(i === 1 && title.length > 2 ? line + '…' : line,
    tx, y + 29 + i * 22, { size: 18, weight: 600, maxW: tw }));
  text(origin || taskType(job), tx, y + 54 + extra, { size: 16, color: ARCHIVE.secondary, maxW: tw });
  text(taskState(job), tx, y + 80 + extra, { size: 16, color: stateColor(job.state), maxW: tw });
  if (job.state !== 'queued') text(elapsed(job.ms), tx, y + 100 + extra, { size: 15, color: ARCHIVE.secondary });

  y += extra;
  if (job.taskType !== 'plan') {
    drawGenerationProgress(job, x, y + 140, w);

    g.fillStyle = C.line;
    g.fillRect(x, y + 224, w, 1);
    if (job.state === 'fail') {
      g.save();
      g.font = font(16);
      const lines = wrapText(jobFailureReason(job), w).slice(0, 4);
      g.restore();
      lines.forEach((line, i) => text(line, x, y + 248 + i * 24, { size: 16, color: C.red }));
      drawActivity(job, x, y + 266 + lines.length * 24, w, lines.length > 2 ? 1 : 2);
    } else {
      drawActivity(job, x, y + 248, w, 6);
    }
    return;
  }
  if (job.progress) {
    const { completed, total, label } = job.progress;
    text(`${completed}/${total}${label ? ` · ${label}` : ''}`, x, y + 144,
      { size: 15, color: C.blue, maxW: w });
  }
  if (job.state === 'fail') {
    text(jobFailureReason(job),
      x, y + 176, { size: 16, color: C.red, maxW: w });
  }
}

function drawDrawer() {
  const x = drawerLeft(), y = viewport.y + 78, w = DRAWER_WIDTH, h = viewport.h - 146;
  // Keep active work visible even when recent finished jobs would fill the drawer.
  const rows = jobsSnapshot();
  const jobs = [...rows.filter((job) => job.state === 'running'), ...rows.filter((job) => job.state === 'queued'),
    ...rows.filter((job) => job.state === 'done' || job.state === 'fail')];
  if (selected && !jobs.some((job) => job.id === selected)) selected = '';
  // 空白处仍属于抽屉；后注册的按钮热区会覆盖这层拦截。
  onBlock(x, y, w, h, '任务抽屉面板');

  const running = jobs.filter((job) => job.state === 'running').length;
  const queued = jobs.filter((job) => job.state === 'queued').length;
  const summary = [running ? `${running} 项运行中` : '', queued ? `${queued} 项排队中` : ''].filter(Boolean).join(' · ');
  const selectedJob = jobs.find((job) => job.id === selected);
  menuFrame(x, y, w, h, '后台任务', { icon: 'tasks', sub: selectedJob ? undefined : summary, exit: taskbarExit(), pad: 24, compact: true });
  if (selectedJob) {
    drawDetail(selectedJob, y + 100);
    const canReview = selectedJob.taskType === 'generate'
      && (selectedJob.state === 'done' || selectedJob.state === 'fail');
    const canRetry = selectedJob.state === 'fail' && selectedJob.taskType === 'generate' && selectedJob.topicId;
    const lastJob = selectedJob.retryOfJobId && jobs.some((job) => job.id === selectedJob.retryOfJobId);
    const review = canReview
      ? reviewState?.id === selectedJob.id ? reviewState : loadReviewState(selectedJob.id)
      : undefined;
    const showReview = review && review.rows?.length !== 0;
    const rowY = y + h - (selectedJob.traceId ? 112 : 68);
    const controlsW = (canRetry ? 137 : 0) + (showReview ? 116 : 0) + (lastJob ? 137 : 0);
    let bx = x + w - 24 - controlsW + 12;
    if (canRetry) {
      const successor = jobs.find((job) => job.retryOfJobId === selectedJob.id);
      const pending = retrying.has(selectedJob.id);
      action(bx, rowY, 125, BTN_H_SM, successor ? '查看重试任务' : pending ? '正在提交…' : '重试这个主题',
        successor ? () => openTaskDetail(successor.id) : () => void retryTask(selectedJob),
        'primary', { size: 16, disabled: pending });
      bx += 137;
    }
    if (showReview) {
      const state = review;
      const rows = state.rows;
      const label = rows === undefined ? '读取中…' : rows === null ? '重新读取'
        : '候选题复核';
      action(bx, rowY, 106, BTN_H_SM, label, () => {
        if (!rows) loadReviewState(state.id);
        else void openCandidateReview(state.id, rows, updated => { state.rows = updated; });
      }, canRetry ? 'ghost' : 'primary', { size: 16, disabled: rows === undefined });
      bx += 116;
    }
    if (lastJob) {
      action(bx, rowY, 125, BTN_H_SM, '查看上次任务', () => openTaskDetail(selectedJob.retryOfJobId!), 'ghost', { size: 16 });
    }
    if (retryError?.id === selectedJob.id) {
      text(retryError.text, x + 24, rowY - 26, { size: 15, color: C.red, maxW: w - 48 });
    }
    const traceId = selectedJob.traceId;
    if (traceId) {
      const footerY = y + h - 57;
      action(x + 24, footerY, 128, BTN_H_SM, diagnostics ? '收起详情' : '技术详情',
        () => { diagnostics = !diagnostics; }, 'ghost', { size: 15, mark: diagnostics ? 'collapse' : 'expand' });
      if (!diagnostics) return;
      text('Trace ID  ' + traceId, x + 24, rowY - (retryError?.id === selectedJob.id ? 52 : 24),
        { size: 14, family: FONT_NUM, color: C.ink2, maxW: w - 48 });
      action(x + w - 278, footerY, 132, BTN_H_SM, '复制 Trace ID', () => {
        void navigator.clipboard?.writeText(traceId).catch(() => {});
      }, 'ghost', { size: 15 });
      action(x + w - 138, footerY, 114, BTN_H_SM, '下载 Trace', () => {
        const link = document.createElement('a');
        link.href = jobTraceUrl(traceId);
        link.download = `trace-${traceId}.jsonl`;
        link.click();
      }, 'ghost', { size: 15 });
    }
    return;
  }
  if (!jobs.length) {
    text('暂无任务', x + w / 2, y + h / 2, { size: 15, weight: 600, color: C.ink2, align: 'center' });
    return;
  }

  const listX = x + 24, listY = y + 96;
  const listW = w - 48, listH = h - 120;
  const contentH = jobs.length * (ROW_H + ROW_GAP) - ROW_GAP;
  const view = scrollArea(listX, listY, listW, listH, contentH, TASK_SCROLL, consumeModalWheel());
  jobs.forEach((job, i) => drawTaskRow(job, view.y + i * (ROW_H + ROW_GAP), listY, listY + listH));
  view.restore();
  overflowAffordance(view, listX, listW, { fill: ARCHIVE.panel });
}

export function drawTaskbar(dt: number, onOpen: () => void, showHandle = true) {
  const jobs = jobsSnapshot();
  const pending = jobs.filter((job) => job.state === 'running' || job.state === 'queued').length;
  if (opened) onDismiss(viewport.x, viewport.y, viewport.w, viewport.h, () => closeTaskbar(), '任务抽屉遮罩');
  if (showHandle) drawHandle(pending, onOpen);
  motion.draw(opened, dt, 1, drawDrawer);
}
