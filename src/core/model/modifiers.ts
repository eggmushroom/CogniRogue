/** 同一数值上的修正先相加、再相乘，最后才保底。分段与取整由产生底数的规则负责。 */
interface Modifier {
  readonly add?: number;
  readonly mul?: number;
}

export function modified(base: number, ...changes: (Modifier | undefined)[]): number {
  let add = 0;
  let mul = 1;
  for (const change of changes) {
    add += change?.add ?? 0;
    mul *= change?.mul ?? 1;
  }
  return Math.max(0, (base + add) * mul);
}

/** 伤害按段；段数、格挡和自伤按整张牌。未提供的项保持原值。 */
export type StrikeModifier = Readonly<Partial<Record<'damage' | 'hits' | 'block' | 'selfHp', Modifier>>>;
