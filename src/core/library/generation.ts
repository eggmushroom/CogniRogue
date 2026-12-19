import { isDocumentTopic } from '../model/study';
import type { PlanView } from '../model/types';
import { refreshBank, serviceOnline, serviceReady } from './bank';
import {
  bankReadStatus, isActiveJob, jobRetryState, jobsSnapshot, publishedQuestions, queueBankRefresh, registerJobs, watchJob,
} from './jobs';
import { startGenerate, submitCandidateReview, updateBankQuestion, type JobState, type QuestionDraft } from './remote';

/** 快照从新到旧。先按计划或本局章节筛选，再取每章最新任务；整份文档的任务会锁住选章。 */
export function topicJobState(bankId: string, rows: readonly JobState[] | undefined,
  scope: { planId: string } | { topics: readonly string[] }) {
  const latest = new Map<string, JobState>();
  let blocked = false;
  for (const job of rows ?? []) {
    if (job.bankId !== bankId) continue;
    if (isActiveJob(job) && (job.taskType !== 'generate' || !job.topicId)) blocked = true;
    if (!job.topicId || latest.has(job.topicId)) continue;
    // An empty generation or rejected review cannot supersede a failed job or a published batch.
    if (!(job.taskType === 'generate' && job.state !== 'done') && !publishedQuestions(job)) continue;
    const matches = 'planId' in scope ? job.planId === scope.planId : scope.topics.includes(job.topicId);
    if (matches) latest.set(job.topicId, job);
  }
  return { latest, blocked };
}

type TopicPlan = Pick<PlanView, 'docId' | 'planId' | 'topics' | 'imported' | 'pdfPreview'>;

/** 展示和提交使用同一条可选规则；待确认的普通文档尚不能选章。 */
export function planTopicState(plan: TopicPlan, rows = plan.imported ? jobsSnapshot() : undefined) {
  const { latest, blocked } = topicJobState(plan.docId, rows, { planId: plan.planId });
  const available = new Set<number>();
  if (!blocked && (plan.imported || plan.pdfPreview)) {
    plan.topics.forEach((topic, i) => {
      if (!isActiveJob(latest.get(topic.id))) available.add(i);
    });
  }
  return { latest, blocked, available };
}

export function selectedTopicIndices(available: ReadonlySet<number>, selected: ReadonlySet<number>) {
  return [...available].filter(i => selected.has(i));
}

/** 点击前轮询可能刚更新，不能直接提交上一帧的可选项。 */
export async function submitSelectedTopics(plan: TopicPlan & Pick<PlanView, 'selected'>) {
  const { available } = planTopicState(plan);
  const ids = selectedTopicIndices(available, plan.selected).map(i => plan.topics[i].id);
  if (!plan.imported || !ids.length) return { ok: false, error: '所选主题暂不可生成，请重新选择。' } as const;
  const result = await startGenerate(plan.docId, plan.planId, ids);
  if (result.ok && result.jobs?.length) registerJobs(result.jobs);
  return result;
}

/** 本局只显示一个状态。已发布的新题优先于后续任务，正在执行的任务优先于排队和失败。 */
export function studyRefillState(bankId: string, topics: readonly string[]) {
  const { latest } = topicJobState(bankId, jobsSnapshot(), { topics });
  const jobs = [...latest.values()];
  const reading = bankReadStatus(bankId);
  if (reading && jobs.some(publishedQuestions)) return { kind: reading } as const;
  const active = jobs.find(job => job.state === 'running') ?? jobs.find(job => job.state === 'queued');
  if (active) return { kind: 'active', job: active } as const;
  const failed = jobs.find(job => job.trigger && job.canRetry);
  if (failed) {
    const retry = jobRetryState(failed.id);
    return { kind: 'failed', job: failed, retryId: retry?.pending ? undefined : failed.id, error: retry?.error } as const;
  }
  if (topics.some(isDocumentTopic) && serviceOnline() && !serviceReady()) return { kind: 'unconfigured' } as const;
}

/** 重审和普通生成任务共用任务快照、轮询和入库刷新。 */
export async function reviewCandidate(jobId: string, candidateId: string, draft: QuestionDraft | undefined,
  onProgress: (job: JobState) => void) {
  const result = await submitCandidateReview(jobId, candidateId, draft);
  if (!result.ok || !result.job) return { ok: false, error: result.error ?? '提交重审失败。' } as const;
  registerJobs([result.job]);
  onProgress(result.job);
  const finished = await watchJob(result.job.id, onProgress);
  if (!finished || finished.state === 'fail') return { ok: false, error: finished?.tail || '重审未完成，请稍后再试。' } as const;
  return { ok: true, label: finished.progress?.label } as const;
}

/** 编辑后只刷新一次共享快照，暂时读不到才交给后台重试。 */
export async function saveBankQuestion(bankId: string, topic: string, qid: string,
  change: Parameters<typeof updateBankQuestion>[3]) {
  const result = await updateBankQuestion(bankId, topic, qid, change);
  if (result.ok && await refreshBank(bankId) === 'retry') queueBankRefresh(bankId);
  return result;
}
