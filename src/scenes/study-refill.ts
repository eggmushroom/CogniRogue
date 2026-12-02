import { retryGeneration, type JobState } from '../core/library';
import { studyRefillCheck } from '../core/journey/prefetch';
import { bankReadStatus, generationLabel, jobFailureReason, jobsSnapshot, registerJobs } from './jobstate';

interface RefillNotice { label: string; detail: string; failed?: boolean; retryId?: string }
let retry: { id: string; error?: string; pending: boolean } | undefined;

export function studyRefillNotice(runId: string, bankId: string, topics: readonly string[]): RefillNotice | undefined {
  // Only the most recent task for a chapter can report a failure or expose retry.
  const latest = new Map<string, JobState>();
  for (const job of jobsSnapshot()) {
    if (job.bankId !== bankId || job.taskType !== 'generate' || !job.topicId || !topics.includes(job.topicId)) continue;
    if (!latest.has(job.topicId)) latest.set(job.topicId, job);
  }
  const jobs = [...latest.values()];
  const reading = bankReadStatus(bankId);
  if (reading && jobs.some(job => job.state === 'done')) {
    return reading === 'retrying'
      ? { label: '新题已生成，正在重试读取', detail: '不会重新调用模型，读到新题后自动加入本局。' }
      : { label: '新题已生成，正在读取', detail: '读取后自动加入本局。' };
  }
  const running = jobs.find(job => job.state === 'running') ?? jobs.find(job => job.state === 'queued');
  if (running) return { label: '补题 · ' + generationLabel(running), detail: running.title };
  const failed = jobs.find(job => job.state === 'fail' && job.trigger);
  if (failed) {
    const state = retry?.id === failed.id ? retry : undefined;
    return {
      label: state?.pending ? '正在重试补题…' : '补题失败 · 点击重试',
      detail: state?.error || jobFailureReason(failed),
      failed: true,
      retryId: state?.pending ? undefined : failed.id,
    };
  }
  switch (studyRefillCheck(runId)) {
    case 'model': return { label: '未配置出题模型', detail: '可继续当前战斗。配置入口：主界面 → 设置 → 出题模型。' };
    case 'offline': return { label: '补题服务暂时不可用', detail: '会在后台重试，不影响手动结束回合。' };
    case 'syncing': return { label: '正在同步作答', detail: '同步成功后再核对剩余题量。' };
    case 'checking': case 'waiting': return { label: '正在检查是否需要补题', detail: '可继续当前战斗。' };
    default: return undefined;
  }
}

export async function retryStudyRefill(id: string) {
  if (retry?.pending) return;
  retry = { id, pending: true };
  try {
    const result = await retryGeneration(id);
    if (result.ok && result.job) {
      registerJobs([result.job]);
      retry = undefined;
    } else retry = { id, pending: false, error: result.error || '暂时无法重试，请稍后再试。' };
  } catch {
    retry = { id, pending: false, error: '暂时无法重试，请稍后再试。' };
  }
}
