import type { CardId, Eff, PowerId, StrikeBoost } from '../model/types';

/** 一手牌的结算计划；攻击即使被敌人全挡也算出手，抽牌数是实际抽到的。 */
export type CardCommit = {
  t: 'cardCommit'; attack: boolean; wrong: boolean; block: number; heal: number; hurt: number; draw: number;
  gain?: { grant: StrikeBoost | null; edge: number };
};

/**
 * 逻辑层与表现层唯一的边界。core 只发事件，表现层在 main.ts 订阅并演出。
 */
export type GameEvent =
  | { t: 'heroWindup'; card: CardId | null; raw: number; n: number; absorbed: number; eff: Eff; seq: number; hits: number }
  | { t: 'dmg'; n: number; absorbed: number; seq: number }
  | CardCommit
  | { t: 'blk'; n: number; card?: CardCommit }
  /** 玩家自己受伤；敌人攻击不走这里。 */
  | { t: 'hurt'; n: number; fromCard?: boolean }
  | { t: 'heal'; n: number; fromCard?: boolean }
  /** 敌人回血，落点在敌人血条。 */
  | { t: 'foeHeal'; n: number }
  /** 敌人蓄力时公开预计吸收量，盾和攻击特效由此选择落点。 */
  | { t: 'enemyWindup'; n: number; absorbed: number; seq: number; breaksWard: boolean }
  /** 敌人一段攻击落地；此时血量和格挡已更新。 */
  | {
      t: 'enemyHit';
      n: number;
      absorbed: number;
      seq: number;
      times: number;
      totalAbsorbed: number;
    }
  /** 敌人非攻击动作（举盾 / 塞牌 / 强化 / 观察）。 */
  | { t: 'enemyAct'; k: 'def' | 'jam' | 'buff' | 'calm'; n: number }
  | { t: 'power'; id: PowerId }
  /**
   * 一句已经算完的结算话术。给「选完牌才收的代价」这类**没有对应状态条**的写入用：
   * 生命条会变，但玩家不知道自己为什么掉了 10 点。文案由 core 给，表现层只负责显示。
   */
  | { t: 'note'; text: string };

type FxListener = (e: GameEvent) => void;
const fxListeners: FxListener[] = [];

export function onFx(l: FxListener): () => void {
  fxListeners.push(l);
  return () => {
    const i = fxListeners.indexOf(l);
    if (i >= 0) fxListeners.splice(i, 1);
  };
}

export function emit(e: GameEvent) {
  for (const l of fxListeners) l(e);
}
