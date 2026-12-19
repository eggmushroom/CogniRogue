/**
 * combat 的公共 API：牌堆（deck）、题池（questions）、敌人回合（foe）、出牌（play）、
 * 答题结算（answer）。
 */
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
export * from './answer';
