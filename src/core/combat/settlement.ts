import type { EffOut } from '../model/effects';
import { G } from '../infra/state';
import { checkPending } from './pending';
import { after } from '../infra/schedule';
import { emit } from '../infra/events';
import type { CardCommit } from '../infra/events';
import { grantBlock, healHp, loseHp, setBlock } from '../infra/write';
import { baseIdOf, JUNK_ID } from '../cards/registry';
import { usePower } from '../cards/charges';
import { applyHit, topTopic } from './plan';
import type { Settlement } from './plan';
import { drawCards } from './deck';
import { FOE_RECOVERY_MS, foeStrikeTiming } from './foe-timing';
import { heroStrikeTiming } from './hero-timing';
import { attackForCard } from './hero-moves';

/** 延迟动作只属于排队时的战斗、回合和连招；切换后不能再写入新状态。 */
export function forCurrentTurn(run: () => void) {
  const { enemy, turn, combo } = G;
  return () => {
    if (G.screen === 'battle' && G.enemy === enemy && G.turn === turn && G.combo === combo) run();
  };
}

export function afterInTurn(ms: number, run: () => void) {
  after(ms, forCurrentTurn(run));
}

/** 牌面显示结算用的每段原伤害；扣血与被格挡的部分由命中反馈显示。 */
export function appliedCardFace(s: Settlement, beforeHits = false): EffOut {
  const b = s.budget;
  const killHeal = beforeHits && !s.foeAlive && (G.enemy?.hp ?? 0) > 0 ? (s.play?.healOnKill ?? 0) : 0;
  const hpAfterKill = Math.min(G.maxHp, G.hp + killHeal);
  const heal = beforeHits ? Math.min(b.heal, Math.max(0, G.maxHp - hpAfterKill)) : b.heal;
  const selfHp = beforeHits ? Math.min(b.selfHp, hpAfterKill + heal) : b.selfHp;
  return {
    key: s.eff, hits: s.hits.map((h) => h.raw), blk: b.blk + b.blkEarly,
    heal, healPer: 0, draw: b.draw, selfHp, pierce: s.pierce,
  };
}

interface SettleOpts {
  /** 抽牌等即时预算已确定，在第一段命中前公开本次牌面。 */
  onCommit?: () => void;
  /** 全部段与尾部资源都落地之后才调用（解锁输入、推进胜负）。 */
  onDone?: () => void;
  finishDelay?: number;
}

/** 每段先起手，在对应的命中时刻扣血并发事件，返回最后一次命中的延时。 */
function scheduleHits(s: Settlement, hasHits: boolean) {
  const foeAttack = s.target === 'hero';
  const last = s.hits.length - 1;
  let lastImpact = 0;
  const { move } = attackForCard(s.id, s.eff);
  let nextStart = 0;
  let guardLeft = s.guardCap ?? G.block;
  const totalAbsorbed = s.hits.reduce((n, h) => n + h.absorbed, 0);
  s.hits.forEach((h, i) => {
    const land = () => {
      if (s.target === 'enemy') {
        const e = G.enemy;
        if (!e) return;
        const r = applyHit(e, h.raw, s.pierce);
        emit({ t: 'dmg', n: r.dealt, absorbed: r.absorbed, seq: i });
        if (r.killed) {
          const got = healHp(s.play?.healOnKill ?? 0);
          if (got) emit({ t: 'heal', n: got, fromCard: true });
        }
      } else {
        // 敌方整手可用格挡已经锁定，直接兑现计划中的每段分摊。
        guardLeft -= h.absorbed;
        if (hasHits) {
          setBlock(guardLeft);
          loseHp(h.dealt);
        }
        emit({
          t: 'enemyHit', n: h.dealt, absorbed: h.absorbed,
          seq: i, times: s.hits.length, totalAbsorbed,
        });
      }
      if (i === last) checkPending();
    };
    const delay = nextStart;
    const beat = foeAttack ? foeStrikeTiming(i) : heroStrikeTiming(move, s.hits.length, i);
    nextStart += beat.gap;
    lastImpact = delay + beat.impact;
    const windup = () => {
      if (foeAttack) {
        emit({ t: 'enemyWindup', n: h.dealt, absorbed: h.absorbed,
          seq: i, breaksWard: h.absorbed > 0 && h.absorbed === guardLeft });
      } else {
        emit({ t: 'heroWindup', card: s.id, raw: h.raw, n: h.dealt, absorbed: h.absorbed,
          eff: s.eff, seq: i, hits: s.hits.length });
      }
    };
    if (delay) afterInTurn(delay, windup); else windup();
    afterInTurn(lastImpact, land);
  });
  return lastImpact;
}

function finishResources(s: Settlement, card?: CardCommit) {
  const b = s.budget;
  const fromCard = !!card;
  if (b.blk > 0) {
    grantBlock(b.blk);
    emit({ t: 'blk', n: b.blk, card });
  }
  if (b.heal > 0) {
    const got = healHp(b.heal);
    b.heal = got;
    if (got) emit({ t: 'heal', n: got, fromCard });
  }
  if (b.hurt > 0) {
    const lost = loseHp(b.hurt);
    b.selfHp = Math.min(b.selfHp, lost);
    G.selfPaidThisTurn += b.selfHp;
    G.selfPaidThisBattle += b.selfHp;
    emit({ t: 'hurt', n: b.hurt, fromCard });
  }
  // 所有写入都落地后才判胜负；无头模拟的同步调度器下这就是最后一次。
  checkPending();
}

/** 只有实际执行的牌才消耗增益并推进计数；答错仅兑现补救和敌方反应。 */
function commitPlan(s: Settlement) {
  for (const id of s.uses) usePower(id);
  if (s.play && s.id !== null) {
    const key = baseIdOf(s.id);
    G.cardsThisTurn += 1;
    G.cardPlays[key] = (G.cardPlays[key] ?? 0) + 1;
    G.nextBoost = s.play.next;
    G.strikesThisTurn += s.hits.length;
    G.edge += s.play.edge;
  }
  if (s.correct) {
    const { topic, extraDraw } = s.correct;
    G.answerDrawsThisTurn += extraDraw;
    G.answerDraws += extraDraw;
    G.okThisTurn += 1;
    if (topic === topTopic(G.topicWrong)) G.topOkTopic = topic;
  }
  if (s.missedTopic !== undefined) {
    const topic = s.missedTopic;
    G.topicWrong[topic] = (G.topicWrong[topic] ?? 0) + 1;
  }
}

function applyAction(action: Settlement['actions'][number]) {
  const e = G.enemy;
  if (!e) return;
  if (action.t === 'foeHeal') e.hp += action.n;
  else if (action.k === 'def') e.block += action.n;
  else if (action.k === 'buff') e.dmg += action.n;
  else if (action.k === 'jam') {
    for (let i = 0; i < action.n; i++) G.discard.push(JUNK_ID);
  }
}

/** 玩家与敌人共用执行器：先抽牌和即时反应，再逐段命中，最后兑现剩余资源。 */
export function settle(s: Settlement, opts: SettleOpts = {}) {
  if (s.started) return;
  s.started = true;
  commitPlan(s);
  // 失误也可能通过草稿纸补抽；课表只按卡牌自身实际抽到的张数加格挡。
  const b = s.budget;
  if (b.draw > 0) {
    b.draw = drawCards(b.draw);
    const block = Math.min(b.cardDraw, b.draw) * (s.play?.drawBlock ?? 0);
    if (block) {
      b.blk += block;
      s.notes.push(`课表：抽牌获得 ${block} 点格挡。`);
    }
  }
  for (const action of s.actions) applyAction(action);
  opts.onCommit?.();
  const hasHits = s.hits.some((h) => h.raw > 0);
  const play = s.play;
  const card: CardCommit | undefined = s.id !== null ? {
    t: 'cardCommit', attack: G.enemy !== null && hasHits, wrong: s.wrong && !hasHits,
    block: b.blkEarly + b.blk,
    heal: Math.min(b.heal, Math.max(0, G.maxHp - G.hp)),
    hurt: b.hurt, draw: b.draw,
    gain: play && (play.grant || play.edge) ? { grant: play.grant, edge: play.edge } : undefined,
  } : undefined;
  if (card) emit(card);
  if (b.blkEarly > 0) {
    grantBlock(b.blkEarly);
    emit({ t: 'blk', n: b.blkEarly, card });
  }
  for (const ev of s.actions) emit(ev);

  const foeAttack = s.target === 'hero' && s.hits.length > 0;
  const lastImpact = hasHits || foeAttack ? scheduleHits(s, hasHits) : 0;
  const finish = () => {
    finishResources(s, card);
    opts.onDone?.();
  };
  // 普通失误没有延后的状态写入；即时反应已落地，不为空结算再开一个计时器。
  const { blk, heal, hurt } = b;
  if (s.wrong && !hasHits && blk <= 0 && heal <= 0 && hurt <= 0) return finish();
  const tail = opts.finishDelay ?? (foeAttack ? FOE_RECOVERY_MS : hasHits ? 60 : s.wrong ? 220 : 140);
  afterInTurn(lastImpact + tail, finish);
}
