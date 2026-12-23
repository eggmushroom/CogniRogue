import { applyInstant } from '../cards/powers';
import { emit } from '../infra/events';
import { G } from '../infra/state';
import { shuffle } from '../infra/util';
import { POWERS, POWER_BY_ID } from '../model/data';
import type { PowerId } from '../model/types';

/** 商店备货、扣款前校验和实际掉落共用同一条规则。 */
export function canAcquireRelic(id: PowerId) {
  return Object.hasOwn(POWER_BY_ID, id) && !G.powers.includes(id)
    && (G.cardPlay === 'quiz' || !POWER_BY_ID[id].quizOnly);
}

export const availableRelics = () => POWERS.filter(({ id }) => canAcquireRelic(id));

/** 掉落与购买走相同的去重和效果结算；读档只恢复已结算的状态。 */
export function acquireRelic(id: PowerId) {
  if (!canAcquireRelic(id)) return null;
  G.powers.push(id);
  const effect = POWER_BY_ID[id].scope === 'instant' ? applyInstant(id) : null;
  return { id, cards: effect?.cards, note: effect?.note };
}

export function dropRelic() {
  const relic = shuffle(availableRelics())[0];
  const got = relic && acquireRelic(relic.id);
  if (!got) return null;
  emit({ t: 'power', id: got.id });
  if (got.note && !got.cards?.length) emit({ t: 'note', text: got.note });
  return got;
}
