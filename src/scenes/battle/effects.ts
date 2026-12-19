import { G, type GameEvent } from '../../core/infra';
import { EFFS } from '../../core/model';
import { playBattleSound, playCardSound, playGuardGlow } from '../../gfx/battle-audio';
import * as FX from '../../gfx/fx';
import { C } from '../../gfx/theme';
import { pulseLife } from '../run-hud';
import {
  arena, enemyAttackStyle, enemyHand, enemyTarget, heroHand, heroHitTarget, heroWardTarget,
} from './arena';
import { holdEnemy } from './flow';
import { markCardHandChange } from './hand-motion';

function windup(e: Extract<GameEvent, { t: 'heroWindup' }>) {
  const kind = e.eff;
  const blocked = e.absorbed > 0 && e.n === 0;
  const target = enemyTarget(blocked);
  FX.attack({
    from: heroHand(),
    formationCenter: arena.heroTarget,
    core: heroHitTarget,
    card: e.card,
    follow: heroHand,
    to: blocked ? target : { x: target.x, y: target.y + [0, -21, 16, -10, 24][e.seq % 5] },
    followTarget: blocked ? () => enemyTarget(true) : undefined,
    color: EFFS[kind].color,
    kind,
    seq: e.seq,
    dmg: e.n,
    absorbed: e.absorbed,
    raw: e.raw,
    hits: e.hits,
    synced: true,
  });
}

export function playGameEffect(e: GameEvent) {
  switch (e.t) {
    case 'cardCommit':
      if (G.screen === 'battle') {
        markCardHandChange();
        if (e.gain && !e.wrong) FX.heroGain(arena.heroTarget, e.gain);
        playCardSound(e);
      }
      break;
    case 'heroWindup': if (G.enemy) windup(e); break;
    case 'dmg': FX.resolveStrike('enemy', e.seq, { ...e, breaksWard: e.absorbed > 0 && G.enemy?.block === 0 }); break;
    case 'hurt':
      if (G.screen === 'event') {
        pulseLife(-e.n);
        playBattleSound('hurt', e.n);
        break;
      }
      if (!e.fromCard && G.screen === 'battle' && e.n > 0) playBattleSound('hurt', e.n);
      FX.flash(C.red, 0.12);
      FX.shake(8);
      const at = arena.heroTarget;
      FX.damageText(at.x, at.y - 30, e.n, C.red);
      break;
    case 'enemyWindup': {
      const dur = FX.enemyStrike({
        n: e.n, absorbed: e.absorbed, seq: e.seq, synced: true,
        style: enemyAttackStyle(),
        breaksWard: e.breaksWard,
        from: enemyTarget(),
        hitTo: heroHitTarget,
        follow: enemyHand,
        guardedTo: heroWardTarget,
      });
      holdEnemy(dur);
      break;
    }
    case 'enemyHit': FX.resolveStrike('hero', e.seq); break;
    case 'enemyAct': {
      const dur = FX.enemyAct({
        k: e.k, n: e.n,
        from: enemyTarget(),
        to: arena.heroTarget,
        discard: arena.discardTarget,
      });
      holdEnemy(dur);
      break;
    }
    case 'blk': {
      FX.heroBlock();
      if (G.screen === 'battle' && e.n > 0) playGuardGlow(e.card);
      break;
    }
    case 'heal': {
      if (G.screen === 'event' || G.panel.k === 'rest') pulseLife(e.n);
      if (!e.fromCard && (G.screen === 'battle' || G.screen === 'event' || G.panel.k === 'rest') && e.n > 0) playBattleSound('heal');
      const at = arena.heroTarget;
      if (G.panel.k === 'none') FX.heal(at.x, at.y, e.n);
      break;
    }
    case 'foeHeal':
      if (e.n > 0) playBattleSound('heal', undefined, 0, 0.81);
      // 敌人回血落在它自己身上，不压在血条文字上。
      const ground = arena.enemyGround;
      if (G.panel.k === 'none') FX.heal(ground.x, ground.y + 15, e.n);
      break;
    case 'power': {
      // 掉落面板已展示名称与效果，不再用飘字重复提示。
      playBattleSound('relic');
      break;
    }
    case 'note':
      if (G.screen !== 'event') FX.floatText(760, 210, e.text, C.ink, 26, { vy: -26 });
      break;
    default:
      break;
  }
}
