/** 敌方回合的毫秒节拍，供结算和演出共用。 */
export const FOE_RECOVERY_MS = 165;

// 首击完整起势，追击缩短蓄力；动画和扣血共用同一时钟。
export function foeStrikeTiming(seq: number) {
  const impact = seq === 0 ? 540 : 425;
  return { impact, gap: impact + 45 };
}
export const FOE_JAM_GAP_MS = 90;
export const JAM = { reveal: 210, hold: 460, collect: 270 };

export function foeActionTime(kind: 'def' | 'jam' | 'buff' | 'calm', amount: number) {
  if (kind === 'calm') return 300;
  if (kind === 'def') return 430;
  if (kind === 'jam') return JAM.reveal + JAM.hold + JAM.collect + Math.max(0, amount - 1) * FOE_JAM_GAP_MS;
  return 550;
}
