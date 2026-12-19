import { g, VH, viewport, VW, withContext } from '../gfx/canvas';
import { C, FONT_TITLE, withAlpha } from '../gfx/theme';
import { paperSurface } from '../gfx/foreground';
import { prepareCardFace, text } from '../gfx/ui';
import { BATTLE_UI } from '../gfx/battle-ui';
import { battlePile, DOCK, staminaDial, turnKey } from '../gfx/battle-dock';
import { drawArtIcon } from '../gfx/art/icons';
import { onClick, hover, pointer } from '../input';
import { clamp01, easeOut } from '../gfx/geom';
import { battleArrival, reduceMotion } from '../gfx/motion';
import { BAL } from '../core/model';
import { BASICS } from '../core/cards';
import { G } from '../core/infra';
import { studyTurn, studyTurnBlocked } from '../core/library';
import { canSubmitCombo, planStrike } from '../core/combat';
import { retryJob } from '../core/library/jobs';
import { studyRefillNotice } from './study-refill';
import { arena, drawArena, HAND, QUEUE, setBattleTooltip } from './battle/arena';
import { queueEnemyTurn, turnBanner, TURN_BANNERS, victoryProgress } from './battle/flow';
import { drawDiscardCard, drawHand, drawHandFace, prepareHand } from './battle/hand';
import { battleControlsReady, discarding } from './battle/hand-motion';
import { commitSelectedCards, questionCard } from './battle/question';

// Canvas 首次合成仍有开销，把排版和首次绘制分到不同的空闲帧。
// 只画到临时画布，不注册热区、不推进发牌，也不缓存战斗数值。
export function* firstBattleArt() {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(HAND.w, DOCK.command.w);
  canvas.height = HAND.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  for (const card of new Set(BASICS)) {
    prepareCardFace(card, HAND.w, HAND.h, false);
    yield;
    withContext(ctx, () => drawHandFace(1, card, planStrike(card.id, { noBoost: true }), false));
    yield;
  }
  withContext(ctx, () => staminaDial(0, 0, BAL.staminaPerTurn, BAL.staminaPerTurn, false));
  yield;
  const { pile, command } = DOCK;
  for (const marker of ['draw', 'discard'] as const) {
    withContext(ctx, () => battlePile(-pile.w / 2, -pile.h / 2, pile.w, pile.h,
      { marker, count: marker === 'draw' ? BASICS.length : 0 }));
    yield;
  }
  withContext(ctx, () => turnKey(-command.w / 2, -command.h / 2, command.w, command.h,
    '结束回合', 0, false, false, false));
}

export function drawBattleBanner() {
  if (!turnBanner || G.panel.k !== 'none' || G.pending) return;
  const { kind, age } = turnBanner;
  const { label, time, color } = TURN_BANNERS[kind];
  const p = clamp01(age / time);
  const still = reduceMotion();
  const fade = still ? 1 : Math.min(easeOut(clamp01(p / 0.25)), easeOut(clamp01((1 - p) / 0.26)));
  const cx = VW / 2, cy = VH * 0.43;
  const { x, w } = viewport;
  const band = g.createLinearGradient(x, 0, x + w, 0);
  band.addColorStop(0, withAlpha(C.void, 0));
  band.addColorStop(0.35, withAlpha(C.void, 0.47));
  band.addColorStop(0.65, withAlpha(C.void, 0.47));
  band.addColorStop(1, withAlpha(C.void, 0));
  g.save();
  g.globalAlpha *= fade;
  g.fillStyle = band;
  g.fillRect(x, cy - 31, w, 62);
  g.translate(0, still ? 0 : 5 * (1 - easeOut(clamp01(p / 0.25))));
  if (kind === 'start') drawArtIcon('crossedBlades', cx, cy, 102, color, { alpha: 0.24 });
  text(label, cx, cy, {
    size: 35, weight: 700, family: FONT_TITLE, align: 'center', color,
  });
  g.restore();
}

/** 同一帧的手牌和操作栏共享落位状态、操作权限和补题判断。 */
export function prepareBattleFrame(dt: number) {
  const arrival = battleArrival();
  const hand = arrival >= 0.56 ? prepareHand(dt, questionCard()?.panel.idx ?? -1) : undefined;
  const ready = !!hand && battleControlsReady();
  const blocked = ready && G.stamina > 0 && G.hand.length > 0 && studyTurnBlocked();
  return { arrival, hand, ready, blocked };
}

type BattleFrame = ReturnType<typeof prepareBattleFrame>;

/** 世界层随战场震动；操作栏与提示在前景层。 */
export function drawBattle(t: number, dt: number, { arrival, hand, ready, blocked }: BattleFrame, readingQuestion: boolean) {
  drawArena(t, dt, victoryProgress() ?? 0, arrival, readingQuestion);
  if (hand) drawHand(dt, hand, ready, blocked);
}

export function drawBattleForeground({ ready, blocked }: BattleFrame) {
  const { cards, pulse } = discarding();
  const incoming = cards.filter(f => f.counted).length;
  drawBattleDock(ready, incoming, pulse);
  for (const card of cards) drawDiscardCard(card);
  if (blocked) drawRefillHint();
}

function drawRefillHint() {
  const notice = studyRefillNotice(G.runBankId, G.topics);
  if (!notice) {
    if (!G.selected.length) text('本回合没有其他题，下回合继续', QUEUE.x, arena.queueY, {
      align: 'center', size: BATTLE_UI.label, color: C.dim,
    });
    return;
  }
  const w = 224, h = 28, x = QUEUE.x - w / 2, y = arena.queueY + 22;
  const lit = hover(x, y, w, h);
  paperSurface(x, y, w, h, lit ? BATTLE_UI.hover : BATTLE_UI.surface, true);
  const color = notice.failed ? C.red : lit ? C.ink : C.ink2;
  text(notice.label, QUEUE.x, y + h / 2, { size: BATTLE_UI.label, color, align: 'center', maxW: w - 12 });
  if (lit) setBattleTooltip({ cx: QUEUE.x, y: y + h + 6, title: notice.label, detail: notice.detail, color });
  const id = notice.retryId;
  if (id) onClick(x, y, w, h, () => void retryJob(id), 'retry-study-refill');
}

/* ── 战场四角的操作与资源 ────────────────────────────────── */

type BattleRect = { x: number; y: number; w: number; h: number };
const dockPressed = (lit: boolean) => lit && pointer.down && pointer.dragDist < 8;

function drawPileControl({ x, y, w, h }: BattleRect, title: string, key: string, detail: string,
  style: Parameters<typeof battlePile>[4], ready: boolean, action: () => void) {
  const lit = ready && hover(x, y, w, h);
  g.save();
  if (!ready) g.globalAlpha *= 0.60;
  battlePile(x, y, w, h, { ...style, hover: lit, pressed: dockPressed(lit) });
  g.restore();
  if (lit) {
    const above = y > VH / 2;
    setBattleTooltip({ cx: x + w / 2, y: above ? y - 8 : y + h + 10, title, detail, above });
  }
  if (ready) onClick(x, y, w, h, action, key);
}

function drawStamina() {
  const { x, y, r } = arena.stamina;
  const w = arena.draw.w;
  const left = x - w / 2;
  const lit = G.panel.k === 'none' && hover(left, y - r, w, 2 * r);
  staminaDial(x, y, G.stamina, BAL.staminaPerTurn, lit);
  if (lit) {
    setBattleTooltip({ cx: x, y: y - r - 8, title: '体力', above: true,
      detail: '答错扣 1 点。耗尽后，连招中未回答的牌失效，不能再出牌。' });
  }
}

function drawBattleDock(ready: boolean, incoming: number, discardPulse: number) {
  drawStamina();
  // 等卡牌飞抵时再更新计数，返还给手牌的卡不计入弃牌堆。
  drawPileControl(arena.draw, '抽牌堆', 'draw-pile', '点击查看还没抽到的牌。', { marker: 'draw', count: G.draw.length }, ready,
    () => { G.panel = { k: 'pile', kind: 'draw' }; });
  drawPileControl(arena.discard, '弃牌堆', 'discard-pile', '点击查看弃置的牌。抽牌堆见底时会重新洗入。', {
    marker: 'discard', count: Math.max(0, G.discard.length + G.spentCards.length - incoming),
    landing: discardPulse,
  }, ready, () => { G.panel = { k: 'pile', kind: 'discard' }; });

  const canSubmit = canSubmitCombo();
  const direct = canSubmit && G.practice?.study && studyTurn().kind === 'direct';
  const { x, y, w, h } = arena.endTurn;
  const lit = ready && hover(x, y, w, h);
  const label = canSubmit ? (direct ? '确认出牌' : '答题出牌') : '结束回合';
  turnKey(x, y, w, h, label, canSubmit ? G.selected.length : 0, ready, lit, dockPressed(lit));
  if (lit) {
    const detail = canSubmit
      ? (direct ? '按选牌顺序结算。' : '答对的牌按顺序生效。')
      : '弃掉剩余手牌，让敌人行动。';
    setBattleTooltip({ cx: x + w / 2, y: y - 8, detail, above: true });
  }
  if (ready) onClick(x, y, w, h, canSubmit ? commitSelectedCards : queueEnemyTurn, canSubmit ? 'submit-combo' : 'endturn');
}
