/** 敌方回合的毫秒节拍，供结算和演出共用。 */
export const FOE_IMPACT_MS = 335;
export const FOE_STRIKE_GAP_MS = 365;
export const FOE_RECOVERY_MS = 165;
export const FOE_JAM_GAP_MS = 90;

export function foeActionTime(kind: 'def' | 'jam' | 'buff' | 'calm', amount: number) {
  if (kind === 'calm') return 300;
  if (kind === 'def') return 430;
  if (kind === 'jam') return 420 + Math.max(0, amount - 1) * FOE_JAM_GAP_MS;
  return 550;
}
