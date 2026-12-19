import { beginFrame, captureFrame, g, toScreen, VH, VW } from '../gfx/canvas';
import * as FX from '../gfx/fx';
import { C } from '../gfx/theme';
import { text } from '../gfx/ui';
import { hitAt, hotRects, inputLocked, lastClickInfo } from '../input';
import { G } from '../core/infra';
import { BANK, clearQuestionMemory, markAnswersUploaded, pendingAnswerEvents, recordAnswer, refreshBank, useBank,
  resetStageMemory, rightCount, stageMemOf, wrongCount } from '../core/library';
import { PACK } from '../core/cards';
import { lastFeedback } from '../core/combat';
import { saveRun } from '../core/journey';
import { EFFS } from '../core/model';
import { battleLayout } from './battle-layout';
import { arena, enemyAttackStyle, enemyHand, enemyTarget, heroHand, heroHitTarget, heroWardTarget } from '../scenes/battle/arena';
import { fxCount, handSettled } from '../scenes/battle/hand-motion';
import { mapCam } from '../scenes/map';
import { quizFrame } from '../scenes/overlay/question';
import { holdEnemy, victoryProgress } from '../scenes/battle/flow';

const studyDebug = { clearQuestionMemory, markAnswersUploaded, pendingAnswerEvents,
  recordAnswer, refreshBank, resetStageMemory, rightCount, stageMemOf, useBank, wrongCount };

declare global {
  interface Window { cog: ReturnType<typeof createCog> }
}

export function installCog() {
  window.cog = createCog();
}

function createCog() {
  return {
    state: G,
    hots: hotRects,
    probe: hitAt,
    handReady: handSettled,
    battleLayout,
    mapCam,
    lastClick: lastClickInfo,
    toScreen,
    capture: captureFrame,
    strike: (kind: FX.StrikeKind = 'strike', target: 'enemy' | 'hero' = 'enemy') => {
      const follow = target === 'enemy' ? heroHand : enemyHand;
      const hitTarget = target === 'enemy' ? enemyTarget : heroHitTarget;
      FX.attack({
        from: follow(),
        follow,
        to: hitTarget(),
        followTarget: hitTarget,
        color: target === 'enemy' ? EFFS[kind].color : C.red,
        kind, dmg: 9, target, enemyStyle: target === 'hero' ? enemyAttackStyle() : undefined,
      });
    },
    get pack() { return PACK; },
    get bank() { return BANK; },
    // 使用应用已加载的实例，避免动态导入得到另一份存档状态。
    study: studyDebug,
    fx: () => ({ ...fxCount(), enemy: FX.enemyActCount() }),
    guardPose: () => ({ hero: FX.heroGuard(), enemy: FX.enemyGuard() }),
    wards: () => ({ hero: FX.wardPower('hero'), enemy: FX.wardPower('enemy') }),
    enemyAct: (k: FX.EnemyActKind = 'atk', taken = 9) => {
      const from = enemyTarget();
      const to = arena.heroTarget;
      // 调试入口演的是「一段」：多段由真实敌人回合的执行器逐段发出。
      if (k === 'atk') {
        const absorbed = taken === 0 ? 12 : 0;
        const dur = FX.enemyStrike({
          n: taken, absorbed, seq: 0, style: enemyAttackStyle(), from, follow: enemyHand, hitTo: heroHitTarget, guardedTo: heroWardTarget,
        });
        holdEnemy(dur);
        return;
      }
      const n = k === 'jam' || k === 'buff' ? 2 : 12;
      const dur = FX.enemyAct({
        k, n, from, to, discard: arena.discardTarget,
      });
      holdEnemy(dur);
    },
    locked: inputLocked,
    victory: () => ({ striking: FX.playerStrikeActive(), exit: victoryProgress() }),
    quiz: quizFrame,
    lastAnswer: lastFeedback,
    save: saveRun,
    grid: () => {
      beginFrame();
      g.strokeStyle = 'rgba(255,255,255,.06)';
      for (let x = 0; x < VW; x += 100) {
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x, VH); g.stroke();
        text(String(x), x + 4, 12, { size: 10, color: 'rgba(255,255,255,.3)' });
      }
      for (let y = 0; y < VH; y += 100) {
        g.beginPath(); g.moveTo(0, y); g.lineTo(VW, y); g.stroke();
        text(String(y), 4, y + 10, { size: 10, color: 'rgba(255,255,255,.3)' });
      }
    },
  };
}
