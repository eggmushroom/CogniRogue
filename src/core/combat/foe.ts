import { foeRules } from './foe-rules';
import { BAL, STAGE_ROWS } from '../model/data';
import type { Foe, FoeTpl } from '../model/types';
import { G } from '../infra/state';
import { rulesOf } from '../cards/powers';
import { requestSettle } from './pending';
import { canPlanTurn, discardHand, startTurn } from './deck';
import { afterInTurn, forCurrentTurn, settle } from './settlement';
import { attackOf, moveOf, planFoeAction } from './foe-plan';
import { foeActionTime } from './foe-timing';

export { moveOf } from './foe-plan';

/**
 * combat/foe：敌人模板、意图公示、敌人回合。招式是循环表，玩家能看见下一步。
 *
 * 敌人回合和玩家出牌共用 `settlement.ts` 的计划与执行器：每一段的扣血和它的
 * 光刃事件落在同一个调度点，不再「一帧扣完、表现层用原生 setTimeout 补播」。
 */
/**
 * 幕内每 5 层上一档，新图用前三档，第四档仅供未走完的旧图使用。
 */
const TIER = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3];

/**
 * 造一只怪：血量 = 模板值 + 台阶 × 每档加点，伤害就是模板值。
 *
 * 两个数都在 `FOES` 里，可以直接和玩家看到的数字对上。原来的实现是
 * 「模板 × 0.55 × 开方曲线 × 精英倍率」—— 四个数乘在一起，想让第一幕的杂兵
 * 多 2 点血，得反算改哪一个。
 */
export function makeFoe(tpl: FoeTpl, floor: number): Foe {
  const row = Math.max(1, Math.min(TIER.length, floor - (tpl.stage - 1) * STAGE_ROWS));
  const hp = tpl.hp + tpl.hpStep * TIER[row - 1] + BAL.foeHpAdd;
  const baseDmg = tpl.dmg + BAL.foeDmgAdd;
  return {
    ...tpl,
    maxHp: hp,
    hp,
    dmg: baseDmg,
    baseDmg,
    block: 0,
    mv: 0,
  };
}

/** 下一步意图，画在敌人头顶；攻击写总伤，无修正时写「每段×段数」，多段格挡按总数吸收。 */
export function intentText(e: Foe): { icon: 'attack' | 'shield' | 'junk' | 'buff'; text: string; detail: string } {
  const m = moveOf(e);
  if (m.k === 'atk') {
    const f = attackOf(e, G);
    const plain = f.per * f.times;
    const text = f.times > 1 && f.total === plain ? `${f.per}×${f.times}` : `${f.total}`;
    return { icon: 'attack', text, detail: `下次行动造成 ${f.total} 点伤害。` };
  }
  if (m.k === 'def') return { icon: 'shield', text: `+${m.v ?? 0}`, detail: `获得 ${m.v ?? 0} 点格挡。` };
  if (m.k === 'jam') return { icon: 'junk', text: `+${m.n ?? 1}`, detail: `往弃牌堆加入 ${m.n ?? 1} 张无法打出的杂念。` };
  return { icon: 'buff', text: `+${m.v ?? 0}`, detail: `攻击伤害提高 ${m.v ?? 0} 点。` };
}

/** 规则模拟无需等待回合演出。 */
export function endTurn() {
  prepareEndTurn()?.();
}

/** 先收牌并锁定本回合的结算计划，再由调用者决定何时执行。 */
export function prepareEndTurn() {
  const e = G.enemy;
  if (!e || !canPlanTurn()) return;
  // 回合结束：不管这几张牌用没用过、能不能用，一律回弃牌堆。
  // 先记下张数再清 —— 索引卡在 startTurn 里按「上回合剩几张」决定多抽几张。
  G.selected = [];
  const handLeft = discardHand();
  e.block = 0;
  const rules = rulesOf({ handLeft });
  const s = planFoeAction(e, G, rules);
  const action = s.actions.find(event => event.t === 'enemyAct');
  G.busy = true;
  return forCurrentTurn(() => settle(s, {
    finishDelay: action ? foeActionTime(action.k, action.n) : undefined,
    onDone: () => {
      e.mv = (e.mv || 0) + 1;
      e.dmg += foeRules(e).attackGrowth?.(e) ?? 0;
      // 索引贴：没花完的格挡带一点进下一回合；重设而非累加，startTurn 会先清格挡。
      const carry = rules.carryBlock;
      G.carryBlock = carry > 0 ? Math.min(G.block, carry) : 0;
      // 战斗在这一回合结束（打完 / 倒下）时不再开新回合，但手牌已经在上面清干净了。
      if (!G.pending) { G.turn += 1; startTurn(handLeft); }
      G.busy = false;
      if (G.pending === 'dead') afterInTurn(430, () => { if (G.pending === 'dead') requestSettle(); });
    },
  }));
}
