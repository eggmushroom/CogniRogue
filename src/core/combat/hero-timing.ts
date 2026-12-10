import type { Eff } from '../model/types';

/** 一张牌内的段数决定整个出手节拍。高段数时仍留出辨认每一击的时间。 */
export function heroStrikeTiming(eff: Eff, hits: number) {
  const gap = 125 + 155 / Math.max(1, hits);
  const timeScale = gap / 280;
  const impact = (eff === 'pierce' ? 204 : 232) * timeScale;
  return { gap, timeScale, impact };
}
