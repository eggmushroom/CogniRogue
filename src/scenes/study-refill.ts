import { retryGeneration, serviceOnline, serviceReady, type JobState } from '../core/library';
import { bankReadStatus, generationLabel, jobFailureReason, jobsSnapshot, registerJobs } from './jobstate';

interface RefillNotice { label: string; detail: string; failed?: boolean; retryId?: string }
let retry: { id: string; error?: string; pending: boolean } | undefined;

export function studyRefillNotice(bankId: string, topics: readonly string[]): RefillNotice | undefined {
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
  if (topics.some(topic => /^t_[a-f0-9]{24}$/.test(topic)) && serviceOnline() && !serviceReady()) {
    return { label: '未配置出题模型', detail: '可继续当前战斗。配置入口：主界面 → 设置 → 出题模型。' };
  }
  return undefined;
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
