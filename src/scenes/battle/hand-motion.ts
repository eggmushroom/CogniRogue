import { playBattleSound } from '../../gfx/battle-audio';
import { clamp01, lerp, smooth } from '../../gfx/geom';
import { CARD_TRANSFER_MS, reduceMotion } from '../../gfx/motion';
import * as FX from '../../gfx/fx';
import { G } from '../../core/infra';
import { handPreview, planStrike } from '../../core/combat/preview';
import { defOf, isUpgraded } from '../../core/cards';
import { canPlanTurn, CARD_DRAW_MS, cardDrawGap, COMBO_SWEEP_MS, comboSweepGap, keepsComboCard, remainingHand } from '../../core/combat';
import type { CardDef, Combo, EffOut } from '../../core/model';
import { resetAnswerTrails } from '../run-hud';
import { arena, HAND, QUEUE, type Point } from './arena';

const QUEUE_TRAVEL = { enter: CARD_TRANSFER_MS / 1000, back: 0.24, land: 0.8 };

interface Slot { x: number; y: number; rot: number; i: number }
export interface CardPose { x: number; y: number; scale: number; rot: number }
interface QueueMove {
  from: CardPose;
  /** null 表示撤回，终点跟随原手牌槽。 */
  targetX: number | null;
  offsetX: number;
  progress: number;
}

/** 每个槽位有独立的动画记录，同名副本不共享姿态。 */
export interface DrawFx {
  readonly id: string;
  age: number;
  cue: boolean;
  /** 扇形中的归位姿态，不受入队和悬停影响。 */
  home: CardPose;
  pointed?: boolean;
  hoverProgress?: number;
  hoverShift?: number;
  /** 常规绘制姿态：下一段队列飞行和翻题从这里接续。 */
  shown: CardPose;
  /** 悬停展开与两侧让位不改变队列落点和出招强调。 */
  preview?: CardPose & { pointed: boolean };
  /** 出招时的叠层姿态，不改变这张牌在队列里的落点。 */
  focused?: CardPose;
  focusProgress?: number;
  queueMove?: QueueMove;
  /** 上一帧画出来的卡面数值：离手动画要沿用它，别在加成已兑现后重算成旧数字。 */
  out?: EffOut;
}

/** 飞行起点与终点跟随操作栏上的牌堆按钮。 */
const DRAW_DUR = CARD_DRAW_MS / 1000;
const DISCARD_DUR = COMBO_SWEEP_MS / 1000;

function cardArc(from: Point, to: Point, p: number, lift: number) {
  return { x: lerp(from.x, to.x, p), y: lerp(from.y, to.y, p) - lift * 4 * p * (1 - p) };
}

/** 出牌在逻辑层是瞬时的；不补这段飞行，牌就是凭空消失。 */
export interface DiscardFx extends CardPose {
  card: CardDef;
  cue?: boolean;
  /** 离手瞬间的卡面数值快照。 */
  out: EffOut;
  applied?: boolean;
  up: boolean;
  /** 整组收尾时才统一记账，提前飞走的错牌还不计入弃牌堆。 */
  counted: boolean;
  /** 负数 = 还在排队 */
  age: number;
}

let handFx: DrawFx[] = [];
const discardFx: DiscardFx[] = [];
let prevTurn = G.turn;
let prevPhase: Combo['phase'] | undefined;
/** 同步出牌产生的手牌变化已在结算时选过音效，飞行只负责画面。 */
let cardHandChange = false;
export function markCardHandChange() { cardHandChange = true; }
let discardPulse = 0;

/** 错牌飞走后队列会收拢，结算和盖章仍按原连招下标取牌。 */
export function layoutQueue() {
  const line = G.combo;
  const bySlot = new Map<number, { order: number; comboOrder: number }>();
  const hidden = new Set<number>();
  const slots = line?.phase === 'discard' ? [] : line?.slots ?? G.selected;
  const filtered = line?.phase === 'filter' || line?.phase === 'effect';
  slots.forEach((slot, comboOrder) => {
    if (filtered && !keepsComboCard(line.cards[comboOrder])) hidden.add(slot);
    else bySlot.set(slot, { order: bySlot.size, comboOrder });
  });
  const count = bySlot.size;
  const gap = Math.min(QUEUE.spread, QUEUE.span / Math.max(1, count - 1));
  const replay = line && line.phase !== 'answer' && line.phase !== 'discard' ? line : null;
  return { bySlot, hidden, count, gap, replay };
}
export type QueueLayout = ReturnType<typeof layoutQueue>;

function layoutHand(size: number, { bySlot, hidden }: QueueLayout): Slot[] {
  const n = size - bySlot.size - hidden.size;
  // 已排队的槽位仍保留原索引，但不占据底部位置。
  const spread = n <= 1 ? 0 : Math.min(HAND.spread, arena.handSpan / (n - 1));
  const halfSpan = Math.max(0, (n - 1) * spread / 2);
  const radius = Math.max(190, halfSpan);
  const depth = HAND.depth * halfSpan / radius;
  let rank = 0;
  const slots: Slot[] = [];
  for (let i = 0; i < size; i++) {
    if (hidden.has(i)) continue;
    if (bySlot.has(i)) {
      slots.push({ x: HAND.cx, y: arena.handY, rot: 0, i });
      continue;
    }
    const dx = rank++ * spread - halfSpan;
    const x = HAND.cx + dx;
    const rot = dx / radius * HAND.maxTilt;
    const y = arena.handY - depth * (1 - (halfSpan ? (dx / halfSpan) ** 2 : 0));
    slots.push({ x, y, rot, i });
  }
  return slots;
}

const sameHand = () => G.turn === prevTurn && G.hand.length === handFx.length
  && handFx.every((fx, i) => fx.id === G.hand[i]);

export function boundsOf({ x, y, scale, rot }: CardPose) {
  return { x, y, w: HAND.w * scale, h: HAND.h * scale, rotation: rot };
}
function queuePose(order: number, { count, gap }: QueueLayout): CardPose {
  return {
    x: QUEUE.x + (order - (count - 1) / 2) * gap,
    y: arena.queueY,
    rot: 0, scale: QUEUE.scale,
  };
}

function moveViaQueue(fx: DrawFx, to: CardPose | null, dt: number): CardPose {
  const hand = fx.home;
  let move = fx.queueMove;
  if (!to && !move) return hand;
  if (!move || (move.targetX === null) !== (to === null)) {
    move = fx.queueMove = { from: fx.preview ?? fx.shown, targetX: to?.x ?? null, offsetX: 0, progress: 0 };
    fx.preview = undefined;
  }
  // 连选时只调整横向落点，不重启飞行。让位中的邻牌从屏幕上的实际位置收拢。
  const still = reduceMotion();
  if (to && move.targetX !== null && (move.targetX !== to.x || move.offsetX)) {
    const start = fx.preview?.x ?? move.targetX + move.offsetX;
    const dx = (start - to.x) * Math.exp(-dt * 32);
    move.offsetX = still || Math.abs(dx) < 0.5 ? 0 : dx;
    move.targetX = to.x;
  }
  const duration = to ? QUEUE_TRAVEL.enter : QUEUE_TRAVEL.back;
  const p = move.progress = still ? 1 : clamp01(move.progress + dt / duration);
  const end = to && move.offsetX ? { ...to, x: to.x + move.offsetX } : to ?? hand;
  if (p === 1) {
    if (!to) fx.queueMove = undefined;
    return end;
  }
  // 入队越过落点少许，再下沉落稳；撤回则直接展开回手牌。
  const { from } = move;
  const { land } = QUEUE_TRAVEL;
  const e = smooth(to ? clamp01(p / land) : p);
  const settle = to ? 6 * (1 - smooth(clamp01((p - land) / (1 - land)))) : 0;
  const arc = cardArc(from, end, e, Math.min(38, Math.abs(end.y - from.y) * 0.12));
  return {
    x: arc.x, y: arc.y - settle * e,
    scale: lerp(from.scale, end.scale, e), rot: lerp(from.rot, end.rot, e),
  };
}

export const isQueueMoving = ({ queueMove: move }: DrawFx) =>
  !!move && !reduceMotion() && (move.progress < 1 || move.offsetX !== 0);

function flyDiscard(fx: DrawFx, cue: boolean, age: number, counted: boolean,
  played?: Combo['cards'][number]) {
  if (reduceMotion()) {
    if (cue) playBattleSound('discard');
    return;
  }
  const { id } = fx;
  discardFx.push({
    card: defOf(id), out: played?.applied ?? fx.out ?? planStrike(id, { noBoost: true }), up: isUpgraded(id),
    applied: !!played?.applied,
    ...(fx.focused ?? fx.preview ?? fx.shown),
    counted, cue, age,
  });
}

function flyComboDiscards(line: Combo) {
  // 筛选时只飞走错牌；最终收牌时只飞走留下结算的牌。
  const finalSweep = line.phase === 'discard';
  const leaving = line.cards.flatMap((card, i) => keepsComboCard(card) === finalSweep ? [i] : []);
  const gap = comboSweepGap(leaving.length) / 1000;
  let lane = 0;
  for (const order of leaving) {
    const card = line.cards[order];
    const fx = handFx[line.slots[order]];
    if (!fx) continue;
    flyDiscard(fx, lane === 0, -lane * gap, finalSweep, card);
    lane += 1;
  }
}

function syncHandFx() {
  const { hand, turn, combo: line } = G;
  const newTurn = turn !== prevTurn;
  const withCard = cardHandChange && !newTurn;
  cardHandChange = false;

  // 错牌先飞走，直到整组结算才移除槽位。每个阶段只触发一次。
  if (line && line.phase !== prevPhase) {
    if (line.phase === 'filter' || line.phase === 'discard') flyComboDiscards(line);
    if (line.phase === 'discard') handFx = remainingHand(handFx, line);
  }
  prevPhase = line?.phase;
  if (sameHand()) return;

  // 收牌不改变剩余牌序；抽牌和返还只追加。跨回合的同名牌、调试时原位换的牌都是新牌。
  const leaving: DrawFx[] = [];
  const arriving: number[] = [];
  for (let i = 0; i < Math.max(handFx.length, hand.length); i++) {
    const fx = handFx[i];
    if (!newTurn && fx?.id === hand[i]) continue;
    if (fx?.age > 0) leaving.push(fx);
    if (i < hand.length) arriving.push(i);
  }
  const gap = comboSweepGap(leaving.length) / 1000;
  const clearing = !withCard && (newTurn || !hand.length);
  leaving.forEach((fx, i) => flyDiscard(fx, clearing && i === 0, -i * gap, true));

  // 从最远的空位开始错峰起飞，不改变手牌顺序。
  const drawGap = cardDrawGap(arriving.length) / 1000;
  handFx.length = hand.length;
  arriving.reverse().forEach((i, lane) => {
    handFx[i] = {
      id: hand[i], age: -lane * drawGap, cue: !withCard && lane === 0,
      home: arena.drawStart, shown: arena.drawStart,
    };
  });
  prevTurn = turn;
}

interface HandCard { idx: number; fx: DrawFx; out: EffOut }
export interface FanCard extends HandCard { last: CardPose; flying: boolean }
export interface QueuedCard extends HandCard { order: number; comboOrder: number; moving: boolean; applied: boolean }

export function advanceHandCards(dt: number, queue: QueueLayout, hidden: number) {
  const slots = layoutHand(handFx.length, queue);
  // 就算敌人这回合没出手，也先让弃牌碰到牌堆，再让抽牌飞出并发声。
  const holdDraw = FX.enemyBusy() || discardFx.length > 0;
  const still = reduceMotion();
  const staged: QueuedCard[] = [];
  const fan: FanCard[] = [];
  const preview = handPreview();

  for (const s of slots) {
    const fx = handFx[s.i];
    const { id } = fx;
    // 排队中的牌也要推进 age；先 continue 再推进，牌会永远停在队列里，一手牌不落位。
    const entering = fx.age < DRAW_DUR;
    if (!holdDraw && entering) fx.age = still ? DRAW_DUR : Math.min(DRAW_DUR, fx.age + dt);
    if (fx.age <= 0) continue; // 还在队列里，这张牌此刻不存在
    if (fx.cue && !holdDraw) {
      fx.cue = false;
      playBattleSound('draw');
    }
    // 手牌、待打队列都读当前战场；不预演排在前面的牌。已打出的牌保留结算快照。
    const pos = queue.bySlot.get(s.i);
    const order = pos?.order ?? -1;
    const comboOrder = pos?.comboOrder ?? -1;
    const applied = queue.replay?.cards[comboOrder]?.applied;
    const out = applied ?? preview(id);
    fx.out = out;

    fx.home = advanceDrawPose(fx.home, s, dt, entering ? fx.age : undefined, still);
    const offHand = !!fx.queueMove || !!pos;
    const target = pos ? queuePose(order, queue) : null;
    const last = fx.shown;
    fx.shown = moveViaQueue(fx, target, dt);
    if (s.i === hidden) continue;
    if (!offHand) {
      fan.push({ idx: s.i, fx, last, flying: fx.age < DRAW_DUR, out });
    } else {
      staged.push({ idx: s.i, order, comboOrder, fx, moving: isQueueMoving(fx), out, applied: !!applied });
      fx.pointed = false;
      fx.hoverProgress = fx.hoverShift = 0;
    }
  }
  return { fan, staged };
}

function advanceDrawPose(home: CardPose, s: Slot, dt: number, drawAge: number | undefined, still: boolean): CardPose {
  if (drawAge !== undefined) {
    const start = arena.drawStart;
    const e = smooth(clamp01(drawAge / DRAW_DUR));
    const lift = Math.min(66, (s.x - start.x) * 0.1);
    return {
      ...cardArc(start, s, e, lift),
      rot: lerp(start.rot, s.rot, e) - 0.16 * 4 * e * (1 - e),
      scale: lerp(start.scale, 1, smooth(e)),
    };
  }
  if (home.x === s.x && home.y === s.y && home.rot === s.rot) return home;
  const k = still ? 1 : 1 - Math.exp(-dt * 23);
  const x = lerp(home.x, s.x, k), y = lerp(home.y, s.y, k);
  // 收敛到实际落点，避免静止后窄牌边的热区仍在亚像素漂移。
  return {
    x: Math.abs(x - s.x) <= 1 ? s.x : x,
    y: Math.abs(y - s.y) <= 1 ? s.y : y,
    rot: Math.abs(home.rot - s.rot) <= .002 ? s.rot : lerp(home.rot, s.rot, k),
    scale: 1,
  };
}

/** 计数、落堆音和堆边反馈在同一帧更新，不在牌还在路上时提前加计数。 */
function advanceDiscards(dt: number) {
  discardPulse = Math.max(0, discardPulse - dt * 5);

  for (let i = discardFx.length - 1; i >= 0; i--) {
    const f = discardFx[i];
    f.age += dt;
    if (f.age >= DISCARD_DUR) {
      discardFx.splice(i, 1);
      if (f.cue) playBattleSound('discard');
      discardPulse = 1;
    }
  }
}

export function discardPose(f: DiscardFx) {
  const p = clamp01(f.age / DISCARD_DUR);
  const travel = smooth(p);
  // 手牌先轻抬再送走，高位的连招牌则沿较浅的弧线落下。
  const lift = lerp(44, 18, clamp01(Math.abs(f.y - arena.discardTarget.y) / 320));
  const tuck = smooth(clamp01((p - 0.24) / 0.76));
  return {
    ...cardArc(f, arena.discardTarget, travel, lift),
    rot: lerp(f.rot, 0.08, tuck) + 0.30 * 4 * travel * (1 - travel),
    scale: lerp(f.scale, 0.25, tuck),
    alpha: 1 - smooth(clamp01((p - 0.78) / 0.22)),
  };
}

/** 调试/冒烟用：在飞的牌数量以及实际绘制姿态。 */
export function fxCount() {
  return {
    hand: handFx.length,
    discard: discardFx.length,
    discardCards: discardFx.map(discardPose),
    drawCards: handFx.flatMap((f, idx) => f.age > 0 && f.age < DRAW_DUR
      ? [{ ...f.shown, idx }] : []),
  };
}

/**
 * 调试/冒烟用：所有牌飞完且离落点不到 1px。测试不能拿 sleep 当状态，
 * 慢机器会点到半空中的牌。
 */
export function handSettled() {
  // 调试工具会原位换牌；旧牌的坐标即使已经对齐，也不能当作新牌的热区。
  if (!sameHand()) return false;
  for (const s of layoutHand(G.hand.length, layoutQueue())) {
    const fx = handFx[s.i];
    if (fx.age < DRAW_DUR || isQueueMoving(fx)) return false;
    const { x, y, rot } = fx.home;
    if (Math.abs(x - s.x) > 1 || Math.abs(y - s.y) > 1 || Math.abs(rot - s.rot) > .002) return false;
  }
  return true;
}

export function resetHandFx() {
  handFx = [];
  prevTurn = G.turn;
  cardHandChange = false;
  prevPhase = undefined;
  resetAnswerTrails();
  discardFx.length = 0;
  discardPulse = 0;
}

/** 结算只等离手动画，不等绘制。地图预览或浮层遮住战场时也继续计时。 */
export function tickHand(dt: number) {
  syncHandFx();
  advanceDiscards(dt);
}

export const handCleared = () => !handFx.length && !discardFx.length;
export const battleControlsReady = () => canPlanTurn() && handFx.every(fx => fx.age >= DRAW_DUR);
export const handCards = (): readonly DrawFx[] => handFx;
export const discarding = (): { cards: readonly DiscardFx[]; pulse: number } => ({ cards: discardFx, pulse: discardPulse });

/** 由同一张实体牌的显示姿态翻到题面，避免同名副本串位。 */
export function questionPose(idx: number) {
  const fx = handFx[idx];
  if (!fx || fx.id !== G.hand[idx]) return;
  const queue = layoutQueue();
  const pos = queue.bySlot.get(idx);
  return fx.preview ?? (pos && !isQueueMoving(fx) ? queuePose(pos.order, queue) : fx.shown);
}
