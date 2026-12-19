import { bankSnapshot, refreshBank } from './bank';
import { retryGeneration, serviceJobs, type JobState } from './remote';

interface Watcher {
  id: string;
  update: (job: JobState | null) => boolean | Promise<boolean>;
  busy: boolean;
}

let jobs: readonly JobState[] = [];
let nextPoll = 0;
let polling = false;
let initialSnapshot = true;
let revision = 0;
const watchers = new Set<Watcher>();
const retries = new Map<string, { pending: boolean; error?: string }>();
const bankRefreshes = new Map<string, { version: number; running: boolean; due: number; failures: number; discovery: boolean }>();
let bankRefreshNow = 0;

export function bankReadStatus(bankId: string): 'reading' | 'retrying' | undefined {
  const refresh = bankRefreshes.get(bankId);
  return refresh ? (refresh.failures ? 'retrying' : 'reading') : undefined;
}

/** 同一题库的任务合并刷新；另一批题在请求期间完成时，再读一次。 */
export function queueBankRefresh(bankId: string, discovery = false) {
  const refresh = bankRefreshes.get(bankId);
  if (refresh) {
    if (discovery) return;
    refresh.discovery = false;
    refresh.version++;
    refresh.due = 0;
  } else {
    bankRefreshes.set(bankId, { version: 0, running: false, due: 0, failures: 0, discovery });
  }
}

export const isActiveJob = (job?: JobState) => job?.state === 'running' || job?.state === 'queued';

export function publishedQuestions(job: JobState): boolean {
  return job.state === 'done' && job.taskType !== 'plan' && (job.progress?.written ?? 0) > 0;
}

/** 服务按时间正序返回，向使用方只暴露最新在前的快照。 */
function applyJobs(rows: JobState[], mode: 'merge' | 'replace') {
  const done = new Set(jobs.filter(publishedQuestions).map(job => job.id));
  const banks = new Set(rows.flatMap(job =>
    job.bankId && publishedQuestions(job) && !done.has(job.id) ? [job.bankId] : []));
  // 首次全量轮询里的历史任务不是新发布。启动清单已载入的题库无需再读。
  for (const id of banks) {
    const discovery = mode === 'replace' && initialSnapshot && !jobs.some(job => job.bankId === id && isActiveJob(job));
    if (!discovery || !bankSnapshot(id)) queueBankRefresh(id, discovery);
  }
  if (mode === 'replace') initialSnapshot = false;

  const incoming = new Map(rows.map(job => [job.id, job]));
  const latest = rows.slice().reverse();
  jobs = mode === 'replace' ? latest : latest.concat(jobs.filter(job => !incoming.has(job.id)));
  return incoming;
}

function tickBankRefreshes(now: number) {
  bankRefreshNow = Math.max(now, bankRefreshNow);
  for (const [id, refresh] of bankRefreshes) {
    if (refresh.running || bankRefreshNow < refresh.due) continue;
    const version = refresh.version;
    refresh.running = true;
    void refreshBank(id, refresh.discovery).then(result => {
      refresh.running = false;
      if (refresh.version !== version) return;
      if (result !== 'retry') bankRefreshes.delete(id);
      else {
        refresh.due = bankRefreshNow + Math.min(15000, 1000 * 2 ** refresh.failures);
        refresh.failures = Math.min(4, refresh.failures + 1);
      }
    });
  }
}

export const jobsSnapshot = () => jobs;

export function registerJobs(accepted: JobState[]) {
  applyJobs(accepted, 'merge');
  revision++;
  nextPoll = 0;
}

export const jobRetryState = (id: string) => retries.get(id);

/** 任务栏和战斗提示共用一次提交；不同任务可以独立重试。 */
export async function retryJob(id: string) {
  if (retries.get(id)?.pending) return;
  retries.set(id, { pending: true });
  const result = await retryGeneration(id);
  if (!result.ok || !result.job) {
    retries.set(id, { pending: false, error: result.error ?? '暂时无法重试，请稍后再试。' });
    return;
  }
  retries.delete(id);
  registerJobs([result.job]);
  return result.job;
}

export function refreshJobsSoon() { nextPoll = 0; }

/** 观察者在完成自身同步后退出。读取结果可以跨轮询重试，且不阻塞其他任务。 */
export function observeJob(id: string, update: Watcher['update']) {
  const watcher = { id, update, busy: false };
  watchers.add(watcher);
  nextPoll = 0;
  return () => watchers.delete(watcher);
}

export function watchJob(id: string, onProgress: (job: JobState) => void): Promise<JobState | null> {
  return new Promise(resolve => observeJob(id, job => {
    if (job && isActiveJob(job)) {
      onProgress(job);
      return false;
    }
    resolve(job);
    return true;
  }));
}

async function updateWatcher(watcher: Watcher, job: JobState | null) {
  watcher.busy = true;
  try {
    if (await watcher.update(job)) watchers.delete(watcher);
  } finally {
    watcher.busy = false;
  }
}

/** 同一轮轮询同时供任务侧栏与等待结果的流程使用。 */
export function tickJobs(now: number, watching = true) {
  tickBankRefreshes(now);
  if (polling || now < nextPoll) return;
  const active = jobs.some(isActiveJob);
  nextPoll = now + (watchers.size || active ? 1000 : watching ? 2200 : 15000);
  polling = true;

  const polledRevision = revision;
  const observed = [...watchers];
  return serviceJobs().then((rows) => {
    if (!rows || polledRevision !== revision) return;
    const byId = applyJobs(rows, 'replace');
    for (const [id, retry] of retries) {
      if (!retry.pending && !byId.has(id)) retries.delete(id);
    }
    tickBankRefreshes(now);

    for (const watcher of observed) {
      if (!watcher.busy && watchers.has(watcher)) {
        void updateWatcher(watcher, byId.get(watcher.id) ?? null);
      }
    }
  }).finally(() => { polling = false; });
}
