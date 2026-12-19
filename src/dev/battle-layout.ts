import { runDeck, runTopbar, runRelic, runHudProgress, runRelicDetail } from '../scenes/run-hud';
import { arena, battleTooltip, CREATURE_SCALE, EFFECT_SIZE, EFFECT_STEP, effectTop, QUEUE, STATUS } from '../scenes/battle/arena';
import { boundsOf, handCards, isQueueMoving, layoutQueue } from '../scenes/battle/hand-motion';
import { queueStamp } from '../scenes/battle/hand';

/** 开发浏览器回归用：记录实体牌的实际位置，而不是由热区反算（飞行中没有热区）。 */
export function battleLayout() {
  const { bySlot, hidden, replay } = layoutQueue();
  return {
    creatureScale: CREATURE_SCALE, axis: QUEUE.x, heroX: arena.hero.x, enemyX: arena.enemy.x,
    cards: handCards().map((fx, idx) => {
      const pos = bySlot.get(idx);
      return {
        ...boundsOf(fx.focused ?? fx.preview ?? fx.shown), idx, order: pos?.order ?? -1,
        moving: isQueueMoving(fx), hits: fx.out?.hits, focused: !!fx.focused,
        stamp: queueStamp(replay, pos?.comboOrder ?? -1),
      };
    }).filter(card => !hidden.has(card.idx)),
    hud: {
      topbar: runTopbar(),
      controls: { draw: arena.draw, discard: arena.discard, deck: runDeck(), stamina: arena.stamina, end: arena.endTurn, submit: arena.endTurn },
      progress: runHudProgress(),
      power: runRelic(),
      queue: { x: QUEUE.x, y: arena.queueY },
      hpTop: arena.statusTop,
      hpY: arena.statusTop + STATUS.trackH / 2,
      status: { dx: -STATUS.w / 2 + EFFECT_STEP / 2, y: effectTop() + EFFECT_SIZE / 2, size: EFFECT_SIZE, step: EFFECT_STEP },
      tooltip: runRelicDetail() ?? battleTooltip,
    },
  };
}
