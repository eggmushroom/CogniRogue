import { refreshBank, serviceJobs, type JobState } from '../core/library';

interface Watcher {
  id: string;
  update: (job: JobState | null) => boolean | Promise<boolean>;
  busy: boolean;
}

let jobs: JobState[] = [];
let nextPoll = 0;
let polling = false;
let revision = 0;
const watchers = new Set<Watcher>();
const bankRefreshes = new Map<string, { version: number; running: boolean; due: number; failures: number }>();
let bankRefreshNow = 0;

export function bankReadStatus(bankId: string): 'reading' | 'retrying' | undefined {
  const refresh = bankRefreshes.get(bankId);
  return refresh ? (refresh.failures ? 'retrying' : 'reading') : undefined;
}

/** 同一题库的任务合并刷新；另一批题在请求期间完成时，再读一次。 */
export function queueBankRefresh(bankId: string) {
  const refresh = bankRefreshes.get(bankId);
  if (refresh) {
    refresh.version++;
    refresh.due = 0;
  } else {
    bankRefreshes.set(bankId, { version: 0, running: false, due: 0, failures: 0 });
  }
}

function refreshFinishedBanks(rows: JobState[]) {
  const done = new Set(jobs.filter(job => job.state === 'done').map(job => job.id));
  const banks = new Set(rows.flatMap(job =>
    job.bankId && job.taskType !== 'plan' && job.state === 'done' && !done.has(job.id) ? [job.bankId] : []));
  for (const id of banks) queueBankRefresh(id);
}

function tickBankRefreshes(now: number) {
  bankRefreshNow = Math.max(now, bankRefreshNow);
  for (const [id, refresh] of bankRefreshes) {
    if (refresh.running || bankRefreshNow < refresh.due) continue;
    const version = refresh.version;
    refresh.running = true;
    void refreshBank(id).then(result => {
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

export const jobsSnapshot = (): JobState[] => jobs;

export function generationStep(job: JobState) {
  if (job.state === 'done') return 3;
  if (job.state === 'queued') return -1;
  const phase = job.progress?.phase;
  if (phase === 'commit' || phase === 'complete') return 2;
  return phase === 'review' ? 1 : 0;
}

export function generationLabel(job: JobState): string {
  if (job.state === 'fail') return '未完成';
  if (job.taskType === 'review' && job.state === 'done') return job.progress?.label ?? '重审完成';
  if (job.state === 'done') {
    // Older jobs only recorded the count in the completion log.
    const previousCount = /^✓ 写入 .*：(\d+) 道题 \//m.exec(job.tail)?.[1];
    const written = job.progress?.written ?? previousCount;
    return written == null ? '已写入题库' : `已入库 ${written} 道`;
  }
  if (job.state === 'queued') return '排队中';
  if (generationStep(job) === 2) return '写入题库中';
  if (job.progress?.phase === 'review') {
    const { completed, total } = job.progress;
    return `审核中 · ${completed}/${total}`;
  }
  return job.progress?.phase === 'starting' ? '准备出题' : '出题中';
}

export function jobFailureReason({ failure, tail }: JobState): string {
  if (failure && failure.code !== 'unknown') {
    const stage = { plan: '分章', prepare: '准备出题', generate: '出题', review: '审核', commit: '写入题库' }[failure.stage];
    const model = failure.stage === 'review' ? '审核接口' : '出题模型接口';
    const settings = failure.stage === 'review' ? '请检查服务端审核模型配置（REVIEW_*）。' : '请检查「设置 → 出题模型」。';
    const hints: Record<string, string> = {
      balance: `${model}余额不足。${settings}`,
      auth: `${model}未通过认证。${settings}`,
      forbidden: `${model}拒绝访问。${settings}`,
      configuration: `模型未配置完整。${settings}`,
      'rate-limit': '模型请求过多，请稍后重试。',
      timeout: '模型请求超时，请稍后重试。',
      unavailable: '模型服务暂时不可用，请稍后重试。',
      network: '无法连接模型服务，请检查网络和接口地址。',
      'invalid-response': '模型没有返回可用结果，请检查模型兼容性后重试。',
      'no-candidates': '本轮没有生成可审核的新题。',
      rejected: '本轮候选题均未通过审核，没有写入题库。',
      'review-pending': '本轮有题目未得到有效审核结果，未放行入库。',
      'invalid-bank': '题库未通过格式校验，没有写入。',
    };
    if (stage && hints[failure.code]) return `${stage}失败：${hints[failure.code]}`;
  }
  const lines = tail.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const message = lines.filter((line) => line.startsWith('✗')).at(-1) ?? lines.at(-1) ?? '任务失败';
  return message.replace(/^✗\s*/, '').slice(0, 220);
}

export function registerJobs(accepted: JobState[]) {
  refreshFinishedBanks(accepted);
  const ids = new Set(accepted.map((job) => job.id));
  jobs = [...accepted.slice().reverse(), ...jobs.filter((job) => !ids.has(job.id))];
  revision++;
  nextPoll = 0;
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
    if (job?.state === 'running' || job?.state === 'queued') {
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
  const active = jobs.some((job) => job.state === 'running' || job.state === 'queued');
  nextPoll = now + (watchers.size || active ? 1000 : watching ? 2200 : 15000);
  polling = true;

  const polledRevision = revision;
  const observed = [...watchers];
  return serviceJobs().then((rows) => {
    if (!rows || polledRevision !== revision) return;
    refreshFinishedBanks(rows);
    jobs = rows.slice().reverse();
    tickBankRefreshes(now);

    for (const watcher of observed) {
      if (!watcher.busy && watchers.has(watcher)) {
        void updateWatcher(watcher, rows.find(row => row.id === watcher.id) ?? null);
      }
    }
  }).finally(() => { polling = false; });
}
