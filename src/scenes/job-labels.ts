import type { JobState } from '../core/library';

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
    const written = job.progress?.written;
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
    const settings = '请检查「设置 → 全局模型」。';
    const hints: Record<string, string> = {
      balance: `模型接口余额不足。${settings}`,
      auth: `模型接口未通过认证。${settings}`,
      forbidden: `模型接口拒绝访问。${settings}`,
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
