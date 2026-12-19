import rules from './study-rules.json';

const topicId = new RegExp(`^${rules.topicIdPattern}$`);
export const isDocumentTopic = (id: string): boolean => topicId.test(id);

/** 初次通过或答错从第零档开始，复习成功与 Agent 使用按相同间隔递进。 */
export function reviewSchedule(at: number, previous = -1) {
  const step = Math.min(previous + 1, rules.reviewDays.length - 1);
  return { step, dueAt: at + rules.reviewDays[step] * 86_400_000 };
}
