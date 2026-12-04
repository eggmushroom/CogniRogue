import { G } from '../infra/state';
import { studyRefillCandidates } from '../library/prefetch';
import { requestStudyRefill, type JobState } from '../library/remote';
import { isRetired, neverAnswered } from '../library/stage';
import { pendingAnswerEvents } from '../library/stagemem';

type RefillCheck = 'idle' | 'syncing' | 'checking' | 'waiting' | 'model' | 'offline';
interface Sweep {
  runId: string;
  pool: typeof G.runQuestions;
  answers: number;
  candidates: ReturnType<typeof studyRefillCandidates>;
  checks: Map<string, { unseen: number; retired: number; queued?: true; retryAt?: number }>;
  unavailableUntil: number;
}
let sweep: Sweep | undefined;
let requesting = false;
let status: { runId: string; value: RefillCheck } | undefined;

export const studyRefillCheck = (runId: string): RefillCheck => status?.runId === runId ? status.value : 'idle';

/** 每次查两章。忙碌章节单独退避，不能挡住玩家刚推进到的章节。 */
export async function prefetchStudyTopics(now: number): Promise<JobState[]> {
  const { runId, runBankId: bankId, screen, practice, runQuestions: pool } = G;
  if (!practice?.study || (screen !== 'map' && screen !== 'battle') || G.pending || requesting) return [];
  const setStatus = (value: RefillCheck) => { status = { runId, value }; };
  const answers = G.runOk + G.runBad;
  if (sweep?.runId !== runId || sweep.pool !== pool) {
    sweep = { runId, pool, answers: -1, candidates: [], checks: new Map(), unavailableUntil: 0 };
    setStatus('idle');
  }
  const current = sweep;
  if (current.answers !== answers) {
    current.answers = answers;
    current.candidates = studyRefillCandidates(pool, q => neverAnswered(q, bankId), q => G.qAnswered[q.qid] === true,
      q => isRetired(q, bankId));
  }
  const outstanding = current.candidates.filter(({ topic, unseen, retired }) => {
    const check = current.checks.get(topic);
    if (check?.retired !== retired) return true;
    return !check?.queued && (check?.retryAt !== undefined || check?.unseen !== unseen);
  });
  if (!outstanding.length) { setStatus('idle'); return []; }
  if (now < current.unavailableUntil) return [];
  const batch = outstanding.filter(({ topic }) => now >= (current.checks.get(topic)?.retryAt ?? 0)).slice(0, 2);
  if (!batch.length) { setStatus('waiting'); return []; }
  // 以已同步的进度核对覆盖率；连招和地图不等这个请求。
  if (pendingAnswerEvents().some(event => event.bankId === bankId)) {
    setStatus('syncing');
    return [];
  }
  requesting = true;
  setStatus('checking');
  try {
    const result = await requestStudyRefill(bankId, batch.map(({ topic, total }) => ({ topic, total })));
    if (!result.ok || result.reason === 'model') {
      setStatus(result.reason === 'model' ? 'model' : 'offline');
      current.unavailableUntil = now + 10_000;
      return [];
    }
    const queued = new Set(result.jobs?.map(job => job.topicId));
    let waiting = outstanding.length > batch.length;
    for (const { topic, unseen, retired } of batch) {
      if (queued.has(topic)) current.checks.set(topic, { unseen, retired, queued: true });
      else if (result.deferred) {
        current.checks.set(topic, { unseen, retired, retryAt: now + 10_000 });
        waiting = true;
      } else current.checks.set(topic, { unseen, retired });
    }
    setStatus(waiting ? 'waiting' : 'idle');
    return result.jobs ?? [];
  } finally {
    requesting = false;
  }
}
