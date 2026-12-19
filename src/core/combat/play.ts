import { foeRules } from './foe-rules';
import { BAL, FOES } from '../model/data';
import type { CardId, Foe, MapNode } from '../model/types';
import { G, resetBattleFields } from '../infra/state';
import { pick, shuffle } from '../infra/util';
import { runPool, studyTurnBlocked } from '../library/stage';
import { floorOf } from '../map/gen';
import { shuffleOptions } from '../library/question';
import { defOf } from '../cards/registry';
import { usePower } from '../cards/charges';
import { cardKind } from '../cards/kinds';
import { canPlanTurn, startTurn } from './deck';
import { makeFoe } from './foe';
import { judgeAnswer, replayCombo } from './answer';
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
  beginBattle(e);
}

/** 无尽测试直接交接下一只敌人，不经过地图节点。 */
export function beginBattle(e: Foe) {
  G.screen = 'battle';
  resetBattleFields();
  G.lastBattleXp = 0;
  G.enemy = e;
  G.draw = shuffle(G.deck);

  drawBattleQuestions();
  // fog：本场每回合少抽一张。记在场上，手牌上限 / 动画读同一个数。
  G.drawCut = foeRules(e).drawCut?.(e) ?? 0;

  // 开局格挡在 startTurn 里给（那里才知道是不是第一回合）：写在这里会被 startTurn 清零
  startTurn();
}

/** 基础牌和知识牌共用题池；学习局空池时可直接结算。杂念始终不能进队列。 */
export const canAsk = (id: CardId | null | undefined): boolean =>
  Boolean(id && !studyTurnBlocked() && cardKind(defOf(id)) !== 'junk'
    && (G.practice?.study || runPool().length));

export function toggleCard(idx: number): boolean {
  if (!canPlanTurn()) return false;
  const at = G.selected.indexOf(idx);
  if (at >= 0) {
    G.selected.splice(at, 1);
    return true;
  }
  if (G.stamina <= 0 || !canAsk(G.hand[idx])) return false;
  G.selected.push(idx);
  return true;
}

export function canSubmitCombo(): boolean {
  return canPlanTurn() && G.stamina > 0 && G.selected.length > 0 && G.selected.every((idx) => canAsk(G.hand[idx]));
}

export function submitCombo(): boolean {
  if (!canSubmitCombo()) return false;
  G.combo = {
    slots: G.selected.slice(),
    cards: G.selected.map((idx) => ({ id: G.hand[idx], result: 'pending' })),
    at: 0,
    phase: 'answer',
  };
  G.selected = [];
  nextComboQuestion();
  return true;
}

/** 单张也是同一条队列；供调试、模拟与规则探针使用。 */
export function askCard(idx: number): boolean {
  if (!canPlanTurn() || G.stamina <= 0 || !canAsk(G.hand[idx])) return false;
  G.selected = [idx];
  return submitCombo();
}

/** 错题允许停在原题面复核；推进只消费一次已判定的答题记录。 */
export function advanceAnswer() {
  const line = G.combo;
  if (G.panel.k !== 'question' || G.busy || line?.phase !== 'answer') return;
  if (line.slots[line.at] !== G.panel.idx || !line.cards[line.at]?.response) return;
  line.at += 1;
  G.panel = { k: 'none' };
  nextComboQuestion();
}

/** 无交互的模拟和规则检查直接推进。 */
export function answer(choice: number) {
  if (judgeAnswer(choice)) advanceAnswer();
}

function nextComboQuestion() {
  if (G.screen !== 'battle' || G.busy || G.panel.k !== 'none' || G.combo?.phase !== 'answer') return;
  const line = G.combo;
  if (line.at >= line.cards.length || G.stamina <= 0) return replayCombo(line);

  const idx = line.slots[line.at];
  const q = takeQuestion();
  if (!q) {
    if (G.practice?.study) {
      if (studyTurnBlocked()) {
        // 题量不足不是答错：没配到题的牌回到手牌，不耗体力、不进弃牌堆。
        line.slots.length = line.at;
        line.cards.length = line.at;
      } else {
        // 没有可抽的题且回合未受限：直接结算，不记作答。
        for (let at = line.at; at < line.cards.length; at++) line.cards[at].result = 'direct';
      }
    }
    return replayCombo(line);
  }
  let view = shuffleOptions(q);
  // 放大镜只在这一场第一次有足够选项时生效。
  if (view.options.length >= BAL.loupeMinOptions && usePower('loupe')) {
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
