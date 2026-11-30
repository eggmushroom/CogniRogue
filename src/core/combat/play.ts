import { FOES, mechAmt } from '../model/data';
import type { CardId, MapNode } from '../model/types';
import { G, resetBattleFields } from '../infra/state';
import { pick, shuffle } from '../infra/util';
import { runPool } from '../library/stage';
import { floorOf } from '../map/gen';
import { shuffleOptions } from '../library/question';
import { baseIdOf, defOf } from '../cards/registry';
import { STARTER_PAIR } from '../cards/starter';
import { clearOnceUsed, onceThisFight } from '../cards/powers';
import { cardKind } from '../cards/kinds';
import { startTurn } from './deck';
import { makeFoe } from './foe';
import { replayCombo } from './answer';
import { drawBattleQuestions, takeQuestion } from './questions';

/** 战斗开局和有序出牌队列。 */
export function startBattle(nd: MapNode) {
  // 一幕一套物种；找不到时回退到全表，别让一场战斗开不起来。
  const pool = FOES.filter((f) => f.stage === G.stage && f.type === nd.type);
  // 层号读节点自己的坐标，不读 G.pos（调试会直接塞节点进来）。
  const e = makeFoe(
    pick(pool.length ? pool : FOES.filter((f) => f.type === nd.type)),
    floorOf(G.stage, nd.r),
  );

  G.screen = 'battle';
  resetBattleFields();
  G.lastBattleXp = 0;
  G.enemy = e;
  G.draw = shuffle(G.deck);
  // 第一场就能试出两种牌序；之后仍按普通抽牌规则。旧存档没有的牌不凭空补。
  if (G.stage === 1 && nd.r === 0) {
    for (const id of STARTER_PAIR) {
      const i = G.draw.findIndex((c) => baseIdOf(c) === id);
      if (i >= 0) G.draw.push(...G.draw.splice(i, 1));
    }
  }

  drawBattleQuestions();
  // fog：本场每回合少抽一张。记在场上，手牌上限 / 动画读同一个数。
  G.drawCut = e.mech === 'fog' ? mechAmt(e) : 0;

  // 增益跨战斗保留，但「一场一次」的账必须清，否则那张牌从第二场起不再响。
  clearOnceUsed();

  // 开局格挡在 startTurn 里给（那里才知道是不是第一回合）：写在这里会被 startTurn 清零
  startTurn();
}

/** 可出牌（基础/知识）同样需要作答；杂念始终不能进队列。 */
export const canAsk = (id: CardId | null | undefined): boolean =>
  Boolean(id && cardKind(defOf(id)) !== 'junk' && runPool().length);

function canPlan() {
  return G.screen === 'battle' && !!G.enemy && G.panel.k === 'none'
    && !G.busy && !G.pending && !G.combo && G.stamina > 0;
}

export function toggleCard(idx: number): boolean {
  if (!canPlan() || !canAsk(G.hand[idx])) return false;
  const at = G.selected.indexOf(idx);
  if (at >= 0) G.selected.splice(at, 1);
  else G.selected.push(idx);
  return true;
}

export function submitCombo(): boolean {
  if (!canPlan() || !G.selected.length || !G.selected.every((idx) => canAsk(G.hand[idx]))) return false;
  G.combo = {
    slots: G.selected.slice(),
    cards: G.selected.map((idx) => ({ id: G.hand[idx], result: 'pending' })),
    at: 0,
    phase: 'answer',
    misses: 0,
  };
  G.selected = [];
  nextComboQuestion();
  return true;
}

/** 单张也是同一条队列；供调试、模拟与规则探针使用。 */
export function askCard(idx: number): boolean {
  if (!canPlan() || !canAsk(G.hand[idx])) return false;
  G.selected = [idx];
  return submitCombo();
}

export function nextComboQuestion() {
  if (G.screen !== 'battle' || G.busy || G.panel.k !== 'none' || G.combo?.phase !== 'answer') return;
  const line = G.combo;
  // 答题阶段只在内部预留体力，不更新战斗 HUD；耗尽时不再取后续题。
  if (line.at >= line.cards.length || line.misses >= G.stamina) return replayCombo(line);

  const idx = line.slots[line.at];
  const q = takeQuestion();
  if (!q) return replayCombo(line);
  let view = shuffleOptions(q);
  // 放大镜只在这一场第一次有足够选项时生效。
  if (view.options.length >= 3 && onceThisFight('loupe')) {
    const source = view;
    const wrongs = source.options.map((_, i) => i).filter((i) => i !== source.answer);
    const drop = wrongs[Math.floor(Math.random() * wrongs.length)];
    view = {
      options: source.options.filter((_, i) => i !== drop),
      originalIndices: source.originalIndices.filter((_, i) => i !== drop),
      answer: source.answer - Number(drop < source.answer),
    };
  }
  G.panel = { k: 'question', idx, qid: q.qid, topic: q.topic, q, view };
}

export function cancelPanel() {
  // 已提交的队列必须按顺序作答，不接受取消题面。
  // 选牌面板（精炼 / 遗忘）现在可以取消：事件里"精炼一张、失去 N 点生命"
  // 的代价挂在 `G.pendingCost` 上，取消就要把它一起丢掉：否则玩家取消一次，
  // 之后随便做点什么就凭空掉 10 点血。收益挂在 `G.pendingHeal` 上，同理。
  // 从事件 / 复习点打开的选牌，取消后回到原面板，不能把节点空丢在半路。
  if (G.panel.k === 'cardpick') {
    const from = G.panel.from;
    G.pendingCost = 0;
    G.pendingHeal = 0;
    if (from && from.k === 'event') G.panel = { k: 'event', ev: from.ev };
    else if (from && from.k === 'rest') G.panel = { k: 'rest' };
    else G.panel = { k: 'none' };
    return;
  }
  // 选主题还没开局，取消退回选模式，而不是把玩家扔回标题。
  if (G.panel.k === 'topic') {
    G.panel = { k: 'boon' };
    return;
  }
  if (G.panel.k === 'deck' || G.panel.k === 'pile' || G.panel.k === 'settings'
      || G.panel.k === 'help' || G.panel.k === 'pack' || G.panel.k === 'boon') {
    G.panel = { k: 'none' };
  }
}
