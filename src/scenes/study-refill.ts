import { studyRefillState } from '../core/library/generation';
import { generationLabel, jobFailureReason } from './job-labels';

interface RefillNotice { label: string; detail: string; failed?: boolean; retryId?: string }

export function studyRefillNotice(bankId: string, topics: readonly string[]): RefillNotice | undefined {
  const state = studyRefillState(bankId, topics);
  switch (state?.kind) {
    case 'reading': return { label: '新题已生成，正在读取', detail: '读取后自动加入本局。' };
    case 'retrying': return { label: '新题已生成，正在重试读取', detail: '不会重新调用模型，读到新题后自动加入本局。' };
    case 'active': return { label: '补题 · ' + generationLabel(state.job), detail: state.job.title };
    case 'failed': return {
      label: state.retryId ? '补题失败 · 点击重试' : '正在重试补题…',
      detail: state.error || jobFailureReason(state.job), failed: true, retryId: state.retryId,
    };
    case 'unconfigured': return { label: '未配置全局模型', detail: '可继续当前战斗。配置入口：主界面 → 设置 → 全局模型。' };
  }
}
