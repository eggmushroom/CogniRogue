import { C } from '../../gfx/theme';
import { playBattleSound } from '../../gfx/battle-audio';
import { battleArrival, reduceMotion } from '../../gfx/motion';
import * as FX from '../../gfx/fx';
import { G } from '../../core/infra';
import type { Foe } from '../../core/model';
import { lockInput } from '../../input';
import { prepareEndTurn } from '../../core/combat';
import { settlePending } from '../../core/journey';
import { resetArena } from './arena';
import { handCleared, resetHandFx, tickHand } from './hand-motion';
import { advanceQuestion } from './question';

let enemyHold = 0;
export function holdEnemy(seconds: number) {
  enemyHold = Math.max(enemyHold, seconds);
}

const DEFEAT_OUT = 0.28;
let victory: { foe: Foe; elapsed: number } | null = null;
const battleWon = () => G.screen === 'battle' && (G.pending === 'clear' || G.pending === 'win');
// pending 会保留到离开奖励；只有尚未打开结算面板时才阻止输入。
const exitLocked = () => G.screen === 'battle' && !!G.pending && G.panel.k === 'none';
export const victoryProgress = () => victory ? victory.elapsed / DEFEAT_OUT : null;

// 退场可以与收牌并行；发奖仍等核心结算完成。
export function handleBattleSettle() {
  if (G.panel.k !== 'none') return;
  if (battleWon() && G.enemy) {
    if (victory?.foe !== G.enemy) victory = { foe: G.enemy, elapsed: 0 };
    return;
  }
  if (G.screen === 'battle' && G.pending === 'dead') playBattleSound('defeat');
  // 战斗奖励先显示出来，确认宝物和新卡后才离场或过幕。
  settlePending();
}

function advanceVictory(dt: number) {
  if (!victory && battleWon() && G.enemy && G.combo?.phase === 'discard' && G.panel.k === 'none') {
    victory = { foe: G.enemy, elapsed: 0 };
  }
  if (!victory) return;
  if (!battleWon() || G.enemy !== victory.foe) { victory = null; return; }
  if (FX.playerStrikeActive()) return;
  if (reduceMotion() || victory.elapsed >= DEFEAT_OUT) {
    if (G.busy || G.combo || G.panel.k !== 'none') return;
    victory = null;
    playBattleSound('victory');
    settlePending();
  } else {
    victory.elapsed = Math.min(DEFEAT_OUT, victory.elapsed + dt);
  }
}

export const TURN_BANNERS = {
  start: { label: '战斗开始', color: C.gold, time: 0.62 },
  player: { label: '玩家回合', color: C.gold, time: 0.58 },
  enemy: { label: '敌方回合', color: C.red, time: 0.58 },
} as const;
const ENEMY_BANNER_LEAD = 0.34;
let currentFoe: Foe | null = null;
let bannerTurn = 0;
export let turnBanner: { kind: keyof typeof TURN_BANNERS; age: number } | null = null;
let enemyAction: (() => void) | null = null;

export function queueEnemyTurn() {
  const act = prepareEndTurn();
  if (!act) return;
  enemyAction = act;
  lockInput();
}

function syncBattle() {
  const foe = G.screen === 'battle' ? G.enemy : null;
  if (foe === currentFoe) return;
  currentFoe = foe;
  resetHandFx();
  resetArena();
  enemyHold = bannerTurn = 0;
  turnBanner = enemyAction = null;
}

function advanceBattleBanner(dt: number) {
  if (!currentFoe || G.pending) return;
  if (enemyAction && turnBanner?.kind !== 'enemy' && handCleared()) {
    turnBanner = { kind: 'enemy', age: 0 };
  }
  if (turnBanner) {
    turnBanner.age += dt;
    // 弃牌落堆后亮出敌方回合；提示条开始淡出时敌人才起手。
    if (enemyAction && turnBanner.kind === 'enemy' && turnBanner.age >= ENEMY_BANNER_LEAD) {
      const act = enemyAction;
      enemyAction = null;
      act();
    }
    if (turnBanner.age < TURN_BANNERS[turnBanner.kind].time) return;
    const { kind } = turnBanner;
    turnBanner = null;
    if (kind === 'start') {
      bannerTurn = G.turn;
      turnBanner = { kind: 'player', age: 0 };
    }
  } else if (G.panel.k === 'none' && battleArrival() >= 0.92 && G.turn !== bannerTurn) {
    const kind = bannerTurn === 0 && G.turn === 1 ? 'start' : 'player';
    bannerTurn = G.turn;
    turnBanner = { kind, age: 0 };
  }
}

/** 先结算上一帧已完成的动作，再推进本帧的收牌。只有这里消费延迟的敌方行动。 */
export function advanceBattle(dt: number, panelAge: number) {
  enemyHold = Math.max(0, enemyHold - dt);
  advanceVictory(dt);
  syncBattle();
  advanceBattleBanner(dt);
  const quizEntry = advanceQuestion(panelAge, dt);
  if (currentFoe) tickHand(dt);
  const combatHold = G.screen === 'battle' && (G.busy || enemyHold > 0);
  return { quizEntry, combatHold, exitLocked: exitLocked() };
}
