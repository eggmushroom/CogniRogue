import { g, viewport } from '../../gfx/canvas';
import { C, withAlpha } from '../../gfx/theme';
import { cutOutline } from '../../gfx/foreground';
import { hudMark } from '../../gfx/art/run-hud';
import { drawCard, prepareCardFace } from '../../gfx/ui';
import { playBattleSound } from '../../gfx/battle-audio';
import { onClick, hover, pointer } from '../../input';
import { clamp01, easeOut, lerp } from '../../gfx/geom';
import { advanceHover, reduceMotion } from '../../gfx/motion';
import * as FX from '../../gfx/fx';
import type { EffOut } from '../../core/model';
import { G } from '../../core/infra';
import { cardKind, defOf, isUpgraded } from '../../core/cards';
import { COMBO_STAMP_MS, hasPlayStamina, toggleCard } from '../../core/combat';
import type { CardDef, Combo } from '../../core/model';
import { sendAnswerToHud } from '../run-hud';
import { arena, HAND, QUEUE, setBattleTooltip } from './arena';
import {
  advanceHandCards, battleControlsReady, boundsOf, handCards, discardPose, layoutQueue,
  type CardPose, type DiscardFx, type FanCard, type QueuedCard, type QueueLayout,
} from './hand-motion';

const QUEUE_FOCUS = { grow: 0.34, lift: 16, time: 0.17 };
let queueCue: { line: Combo; at: number; age: number } | undefined;
/** 上一帧热区可能已过期，即使同名也要确认是原槽位的同一张牌。 */
function bindHandCard(pose: CardPose, { idx: slot, fx }: FanCard | QueuedCard, queued: boolean) {
  const junk = cardKind(defOf(fx.id)) === 'junk';
  const { x, y, w, h, contains } = cardHitArea(pose);
  if (w <= 0 || h <= 0) return;
  onClick(x, y, w, h, () => {
    if (!battleControlsReady() || G.hand[slot] !== fx.id || handCards()[slot] !== fx || G.selected.includes(slot) !== queued) return;
    if (junk) {
      FX.shake(4);
      return;
    }
    if (toggleCard(slot)) playBattleSound(queued ? 'returnCard' : 'select');
  }, junk ? 'junk' : 'card', slot, 'pointer', contains, fx);
}

/** 点击与倾斜卡面同形；超出逻辑画幅的牌边不注册热区。 */
function cardHitArea(pose: CardPose) {
  const { x: cx, y: cy, w, h, rotation } = boundsOf(pose);
  const c = Math.cos(rotation), s = Math.sin(rotation);
  const rx = (w * Math.abs(c) + h * Math.abs(s)) / 2;
  const ry = (w * Math.abs(s) + h * Math.abs(c)) / 2;
  const x = Math.max(viewport.x, cx - rx), y = Math.max(viewport.y, cy - ry);
  return { x, y, w: Math.min(viewport.x + viewport.w, cx + rx) - x,
    h: Math.min(viewport.y + viewport.h, cy + ry) - y,
    contains: (px: number, py: number) => {
      const dx = px - cx, dy = py - cy;
      return Math.abs(dx * c + dy * s) <= w / 2 && Math.abs(-dx * s + dy * c) <= h / 2;
    },
  };
}

function hoverCard(pose: CardPose) {
  const { x, y, w, h, contains } = cardHitArea(pose);
  return hover(x, y, w, h) && contains(pointer.x, pointer.y);
}

function drawFanCards(fan: FanCard[], canPick: boolean, dt: number) {
  // 放大的牌占据最上层。保留它露出的边缘，但允许密集手牌在相邻牌中心切换。
  let prev: FanCard | undefined, slot: FanCard | undefined;
  for (let i = fan.length - 1; canPick && i >= 0; i--) {
    const card = fan[i];
    if (card.flying) continue;
    if (card.fx.pointed && hoverCard(card.last)) prev = card;
    if (!slot && hoverCard(card.fx.shown)) slot = card;
  }
  const lifted = prev && (!slot || Math.abs(pointer.x - slot.fx.shown.x) > HAND.w * .22)
    ? prev : slot ?? prev;
  const focusIndex = lifted ? fan.indexOf(lifted) : -1;
  const extraWidth = HAND.w * (HAND.zoom - 1) / 2;
  const follow = reduceMotion() ? 1 : 1 - Math.exp(-24 * dt);
  for (const [i, s] of fan.entries()) {
    const { fx } = s;
    const home = fx.shown;
    const focused = s === lifted;
    fx.pointed = focused;
    // 新牌迅速提到统一的阅读高度，上一张稍慢落回各自的扇形槽位。
    const p = advanceHover(fx.hoverProgress ?? 0, focused, dt * (focused ? 2.5 : 0.72));
    fx.hoverProgress = p;
    // 只让邻牌横向让出放大部分，越远让得越少。右端不侵入结束回合按钮。
    const spread = lifted && !focused ? extraWidth / (i - focusIndex) : 0;
    const target = Math.min(spread, Math.max(0, arena.endTurn.x - home.x - HAND.w * HAND.zoom / 2));
    const shift = lerp(fx.hoverShift ?? 0, target, follow);
    fx.hoverShift = Math.abs(shift - target) < 0.1 ? target : shift;
    if (!s.flying && (p || fx.hoverShift)) {
      fx.shown = {
        x: home.x + fx.hoverShift * (1 - p), y: lerp(home.y, arena.focusY, p),
        scale: lerp(home.scale, HAND.zoom, p), rot: home.rot * (1 - p),
      };
    }
    if (!focused) {
      drawBattleCard(fx.shown, s.fx.id, s.out, false);
      if (canPick && !s.flying) bindHandCard(fx.shown, s, false);
    }
  }
  if (lifted) {
    const pose = lifted.fx.shown;
    drawBattleCard(pose, lifted.fx.id, lifted.out, true);
    bindHandCard(pose, lifted, false);
  }
}

export function queueStamp(line: Combo | null, order: number) {
  if (line?.phase !== 'stamp' || order > line.at) return;
  const result = line.cards[order]?.result;
  if (result === 'right' || result === 'wrong') return result;
}

function advanceQueueCue(line: Combo | null, dt: number) {
  if (line?.phase !== 'stamp') {
    queueCue = undefined;
  } else if (queueCue?.line === line && queueCue.at === line.at) {
    queueCue.age += dt;
  } else {
    queueCue = { line, at: line.at, age: 0 };
    const result = queueStamp(line, line.at);
    if (result) playBattleSound(result === 'right' ? 'verdictRight' : 'verdictWrong');
  }
}

function previewQueue(staged: QueuedCard[], canPick: boolean, dt: number) {
  const ready = canPick ? staged.filter(s => s.order >= 0 && !s.moving).reverse() : [];
  // 按上一帧实际层级命中，展开后伸出的部分也能保持悬停和撤回。
  const pointed = ready.find(({ fx }) => fx.preview?.pointed && hoverCard(fx.preview))
    ?? ready.find(({ fx }) => hoverCard(fx.preview ?? fx.shown));
  const extra = QUEUE.scale * (QUEUE.zoom - 1);
  for (const s of staged) {
    const { fx } = s;
    if (!canPick || s.moving || s.order < 0 || (!pointed && !fx.preview)) {
      fx.preview = undefined;
      continue;
    }
    const home = fx.shown, last = fx.preview ?? home;
    const focus = s === pointed;
    const side = pointed ? Math.sign(s.order - pointed.order) : 0;
    const follow = reduceMotion() ? 1 : 1 - Math.exp(-dt * (focus ? 34 : 23));
    const x = lerp(last.x, home.x + side * HAND.w * extra / 2, follow);
    const scale = lerp(last.scale, home.scale + (focus ? extra : 0), follow);
    // 上沿固定，向战场中央展开，避开顶栏。
    fx.preview = Math.abs(x - home.x) < 0.1 && Math.abs(scale - home.scale) < 0.001 ? undefined : {
      x, y: home.y + HAND.h * (scale - home.scale) / 2, scale, rot: home.rot, pointed: focus,
    };
  }
  return pointed;
}

function drawQueuedCards(staged: QueuedCard[], canPick: boolean, { replay, count, gap }: QueueLayout, dt: number) {
  // 自左向右覆盖；撤回的牌在叠牌下方飞，已落位的牌才接收点击。
  staged.sort((a, b) => a.order - b.order);
  const pointed = previewQueue(staged, canPick, dt);
  const active = replay?.phase === 'effect' && replay.at >= 0
    ? staged.find((s) => s.comboOrder === replay.at)
    : undefined;
  const age = queueCue?.age ?? 0;
  const still = reduceMotion();
  const draw = (s: QueuedCard, focused: boolean) => {
    const result = queueStamp(replay, s.comboOrder);
    const current = replay?.phase === 'stamp' && s.comboOrder === replay.at;
    const p = current && !still ? clamp01(age * 1000 / COMBO_STAMP_MS) : 1;
    const shake = result === 'wrong' && current && !still ? Math.sin(p * Math.PI * 6) * (1 - p) * 8 : 0;
    const home = s.fx.preview ?? s.fx.shown;
    s.fx.focused = undefined;
    const focusProgress = still ? Number(focused) : clamp01((s.fx.focusProgress ?? 0)
      + (focused ? 1 : -1) * dt / QUEUE_FOCUS.time);
    s.fx.focusProgress = focusProgress;
    let pose = home;
    const enter = easeOut(focusProgress);
    if (focusProgress > 0) {
      pose = s.fx.focused = {
        ...home, y: home.y - QUEUE_FOCUS.lift * enter, scale: home.scale * (1 + QUEUE_FOCUS.grow * enter),
      };
    }
    if (focused) {
      const { w, h } = boundsOf(pose);
      g.save();
      g.translate(pose.x, pose.y);
      g.rotate(pose.rot);
      g.beginPath();
      cutOutline(g, -w / 2 - 2, -h / 2 - 2, w + 4, h + 4);
      g.strokeStyle = withAlpha(C.gold, 0.92);
      g.lineWidth = 1.5;
      g.stroke();
      g.restore();
    } else if (shake) {
      pose = { ...home, x: home.x + shake, rot: home.rot + shake * 0.005 };
    }
    drawBattleCard(pose, s.fx.id, s.out, focused || s === pointed || current, s.applied);
    if (result) {
      const { x, y, w, h } = boundsOf(pose);
      const visibleW = s.order >= 0 && s.order < count - 1 ? gap : w;
      drawCardStamp(x, y, w, h, result, p, visibleW);
      if (current && age === 0 && dt > 0) sendAnswerToHud(x - (w - visibleW) / 2, y - h / 2 - 8, result);
    }
    if (canPick && s.order >= 0 && !s.moving) {
      bindHandCard(pose, s, true);
    }
  };
  const top = active ?? pointed;
  for (const s of staged) if (s !== top) draw(s, false);
  if (top) draw(top, top === active);
  if (pointed) setBattleTooltip(null);
}

/** 每个空闲帧只准备一张起手牌，不推进发牌动画或触发音效。 */
export function* openingHandArt() {
  for (const id of new Set(G.hand)) {
    prepareCardFace(defOf(id), HAND.w, HAND.h, isUpgraded(id));
    yield;
  }
}

export function prepareHand(dt: number, hidden: number) {
  const queue = layoutQueue();
  advanceQueueCue(queue.replay, dt);
  return { queue, ...advanceHandCards(dt, queue, hidden) };
}

export function drawHand(dt: number, hand: ReturnType<typeof prepareHand>, ready: boolean, blocked: boolean) {
  drawFanCards(hand.fan, ready && hasPlayStamina() && !blocked, dt);
  drawQueuedCards(hand.staged, ready, hand.queue, dt);
}

function drawBattleCard(pose: CardPose, id: string, out: EffOut, highlighted: boolean, applied = false) {
  g.save();
  g.translate(pose.x, pose.y);
  g.rotate(pose.rot);
  drawHandFace(pose.scale, defOf(id), out, isUpgraded(id), highlighted, applied);
  g.restore();
}

/** 队列、翻题和弃牌共用原手牌卡面，缩放时不重新排版或换皮。 */
export function drawHandFace(scale: number, card: CardDef, out: EffOut, up: boolean, highlighted = false, applied?: boolean) {
  g.save();
  g.scale(scale, scale);
  drawCard(-HAND.w / 2, -HAND.h / 2, HAND.w, HAND.h, card, out, {
    up, highlighted, applied,
  });
  g.restore();
}

/** 前段快速砸落，落地稍微回弹；勾与叉都直接画路径，不依赖系统字形。 */
function drawCardStamp(x: number, y: number, w: number, h: number, result: 'right' | 'wrong', p: number, exposed: number) {
  const size = Math.min(w * .4, exposed * .78);
  const strike = Math.min(1, p / .47);
  const scale = size / 32 * (1 + (1 - strike * strike) * .55);
  g.save();
  g.globalAlpha *= .5 + strike * .5;
  hudMark(result, x - w / 2 + exposed - size * .52, y + h * .39 - (1 - strike) * 20, scale);
  g.restore();
}

export function drawDiscardCard(f: DiscardFx) {
  const { x, y, rot, scale, alpha } = discardPose(f);
  g.save();
  g.globalAlpha *= alpha;
  g.translate(x, y);
  g.rotate(rot);
  drawHandFace(scale, f.card, f.out, f.up, false, f.applied);
  g.restore();
}
