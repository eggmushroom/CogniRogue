/** 战斗公共入口。答题只负责判定，连招统一交给 combo 结算。 */
export * from './deck';
export * from './questions';
export * from './foe';
export * from './pending';
export * from './strike';
export * from './preview';
export * from './card-plan';
export type { Settlement } from './plan';
export * from './settlement';
export * from './play';
export { advanceAnswer, answer, judgeAnswer } from './answer';
export { lastFeedback, COMBO_STAMP_MS, COMBO_SWEEP_MS, CARD_DRAW_MS, comboSweepGap, cardDrawGap,
  keepsComboCard, remainingHand } from './combo';
// 兼容旧的模拟和规则探针。
export { canPlayCard as canAsk, playCard as askCard } from './play';
