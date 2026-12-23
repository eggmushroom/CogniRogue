import { foeRules, withoutQuizMechanic } from './foe-rules';
import { FOES } from '../model/data';
import type { CardId, Foe, MapNode } from '../model/types';
import { G, resetBattleFields } from '../infra/state';
import { pick, shuffle } from '../infra/util';
import { floorOf } from '../map/gen';
import { defOf } from '../cards/registry';
import { cardKind } from '../cards/kinds';
import { canPlanTurn, startTurn } from './deck';
import { makeFoe } from './foe';
import { nextComboQuestion } from './answer';
import { resolveDirect } from './combo';
import { drawBattleQuestions, quizRequirement } from './questions';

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
  G.enemy = G.cardPlay === 'direct' ? withoutQuizMechanic(e) : e;
  G.draw = shuffle(G.deck);

  drawBattleQuestions();
  // fog：本场每回合少抽一张。记在场上，手牌上限 / 动画读同一个数。
  G.drawCut = foeRules(G.enemy).drawCut?.(G.enemy) ?? 0;

  // 开局格挡在 startTurn 里给（那里才知道是不是第一回合）：写在这里会被 startTurn 清零
  startTurn();
}

/** 选牌、提交和战斗按钮共用同一判定。空题库不能把普通答题局变成纯游戏局。 */
export function playRequirement() {
  return G.cardPlay === 'direct' ? 'direct' : quizRequirement();
}

export function canPlayCard(id: CardId | null | undefined): boolean {
  if (!id || cardKind(defOf(id)) === 'junk') return false;
  const requirement = playRequirement();
  return requirement === 'direct' || requirement === 'question';
}

/** 体力只限制答题局，常规题暂时用完时仍遵守本回合的体力上限。 */
export const hasPlayStamina = () => G.cardPlay === 'direct' || G.stamina > 0;

export function toggleCard(idx: number): boolean {
  if (!canPlanTurn()) return false;
  const at = G.selected.indexOf(idx);
  if (at >= 0) {
    G.selected.splice(at, 1);
    return true;
  }
  if (!hasPlayStamina() || !canPlayCard(G.hand[idx])) return false;
  G.selected.push(idx);
  return true;
}

export function canSubmitCombo(): boolean {
  return canPlanTurn() && hasPlayStamina() && G.selected.length > 0 && G.selected.every((idx) => canPlayCard(G.hand[idx]));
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
  if (G.cardPlay === 'direct') resolveDirect(G.combo);
  else nextComboQuestion();
  return true;
}

/** 单张也是同一条队列；供调试、模拟与规则探针使用。 */
export function playCard(idx: number): boolean {
  if (!canPlanTurn() || !hasPlayStamina() || !canPlayCard(G.hand[idx])) return false;
  G.selected = [idx];
  return submitCombo();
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
