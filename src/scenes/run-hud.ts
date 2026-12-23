import { G } from '../core/infra';
import { canEndTest, canReturnHome, requestEndTest, requestReturnHome } from '../core/journey';
import { groupRunAnswers, runQuestionProgress } from '../core/library';
import { curFloor } from '../core/map';
import type { PowerId, StopPanel, ReviewGroups, RunAnswer } from '../core/model';
import { drawArtIcon } from '../gfx/art/icons';
import { hudMark, hudRail, type HudMark } from '../gfx/art/run-hud';
import { drawLifePop } from '../gfx/fx';
import { battleFigure } from '../gfx/battle-ui';
import { g, viewport } from '../gfx/canvas';
import { controlFace } from '../gfx/controls';
import { C, PRINT, withAlpha } from '../gfx/theme';
import { reduceMotion } from '../gfx/motion';
import { hoverLabel, text, type HoverDetail } from '../gfx/ui';
import { hover, onClick } from '../input';
import { resetAnswerReviewScroll } from './overlay/answer-review';
import { drawRelicStrip } from './relic-strip';

export const RUN_EDGE_INSET = 32;
const CONTROL_INSET_Y = 12;
const CONTROL_HEIGHT = 36;
export const RUN_HUD_HEIGHT = CONTROL_HEIGHT + CONTROL_INSET_Y * 2;
const CONTROL_GAP = 12;
const GROUP_GAP = 24;
export const runTopbar = () => ({ x: viewport.x, y: viewport.y, w: viewport.w, h: RUN_HUD_HEIGHT });
const hudBottom = () => viewport.y + RUN_HUD_HEIGHT;
const relicTop = () => hudBottom() + 12;
export const runRelic = () => ({ x: viewport.x + RUN_EDGE_INSET + 16, y: relicTop() + 16 });
let relicDetail: HoverDetail | undefined;
export const runRelicDetail = () => relicDetail;
const button = (x: number, w: number) => ({ x, y: viewport.y + CONTROL_INSET_Y, w, h: CONTROL_HEIGHT });
const before = (box: ReturnType<typeof button>, w: number, gap = CONTROL_GAP) => button(box.x - gap - w, w);
const homeButton = () => button(viewport.x + viewport.w - RUN_EDGE_INSET - 48, 48);
const countBox = (n: number) => 52 + Math.max(3, String(n).length) * 13;
export const runDeck = () => before(homeButton(), countBox(G.deck.length), GROUP_GAP);

export function runHudProgress() {
  const floor = G.endless ? G.endless.kills + 1 : curFloor();
  return G.cardPlay === 'quiz' ? { floor, ...runQuestionProgress() } : { floor };
}

type HudBox = ReturnType<typeof button>;
type Verdict = 'wrong' | 'right';
const MARK_OFFSET = 21;
let deckCueUntil = 0;

export function pulseDeck() {
  deckCueUntil = performance.now() + 420;
}

function control(box: HudBox, mark: HudMark | 'close', label: string,
  available: boolean, run: () => void, count?: number, active = false, key = label) {
  const { x, y, w, h } = box;
  const lit = available && hover(x, y, w, h);
  const received = mark === 'deck' && !reduceMotion() ? Math.max(0, (deckCueUntil - performance.now()) / 420) : 0;
  const review = mark === 'wrong' || mark === 'right';
  g.save();
  const top = review && !lit ? y : controlFace(x, y, w, h, active ? 'selected' : 'ghost', lit);
  const cy = top + h / 2;
  if (!available && !review) g.globalAlpha *= .64 + .36 * received;
  const mx = x + (count === undefined ? w / 2 : MARK_OFFSET);
  if (mark === 'close') drawArtIcon(mark, mx, cy, 26, C.red);
  else hudMark(mark, mx, cy, lit ? 1.06 : .94 + .14 * received);
  if (count !== undefined) battleFigure(count, mx + 23, cy + 1, {
    size: 21, color: !count ? C.ink2 : received ? C.gold : lit ? PRINT.parchment : C.ink,
  });
  g.restore();
  if (available) onClick(x, y, w, h, run, key);
  if (lit) hoverLabel(label, x + w / 2, hudBottom() + 5);
}

let lifeCue: { delta: number; started: number } | undefined;
export function pulseLife(delta: number) {
  if (delta) lifeCue = { delta, started: performance.now() };
}

function resources(start: number, cy: number, floor: number, ready: boolean, interactive: boolean) {
  const hp = `${Math.max(0, G.hp)}/${G.maxHp}`;
  hudMark('heart', start + 16, cy);
  battleFigure(hp, start + 41, cy + 1, { color: '#f2a18a', size: 22 });
  if (lifeCue) {
    const age = (performance.now() - lifeCue.started) / 1000;
    if (age >= .88) lifeCue = undefined;
    else drawLifePop(start + 64, relicTop() + 78, lifeCue.delta, age);
  }
  let x = start + Math.max(134, 61 + hp.length * 13);
  if (G.panel.k !== 'shop' || !G.panel.browsing) {
    hudMark('coin', x + 16, cy);
    battleFigure(G.gold, x + 40, cy + 1, { color: '#f1c178', size: 22 });
    x += Math.max(110, 60 + String(G.gold).length * 13);
  }
  hudMark(G.endless ? 'hourglass' : 'stairs', x + 16, cy);
  battleFigure(floor, x + 40, cy + 1, { size: 21 });
  const unitX = x + 43 + String(floor).length * 13;
  text(G.endless ? '场' : '层', unitX, cy + 1, { size: 16, weight: 600, color: C.ink2 });
  if (ready && hover(x, cy - 18, unitX + 20 - x, 36)) {
    hoverLabel(G.endless ? '场次' : '当前层', x + 36, hudBottom() + 5);
  }
  if (G.endless) {
    control(button(unitX + 36, 44), 'close', '结束测试', interactive && canEndTest(), requestEndTest);
  }
}
const answerTrails: { x: number; y: number; age: number; result: Verdict }[] = [];
export function sendAnswerToHud(x: number, y: number, result: Verdict) {
  // 印章落下后再发光，避免光流先于卡面判定出现。
  if (!reduceMotion()) answerTrails.push({ x, y, result, age: -.09 });
}
export function resetAnswerTrails() { answerTrails.length = 0; }

function drawAnswerTrails(wrong: ReturnType<typeof button>, right: ReturnType<typeof button>, dt: number) {
  if (!answerTrails.length) return;
  if (G.screen !== 'battle' || G.panel.k !== 'none' || reduceMotion()) return resetAnswerTrails();
  g.save();
  g.lineCap = 'round';
  for (let i = answerTrails.length - 1; i >= 0; i--) {
    const trail = answerTrails[i];
    trail.age += dt;
    if (trail.age < 0) continue;
    const box = trail.result === 'right' ? right : wrong;
    const color = trail.result === 'right' ? C.green : C.red;
    const t = trail.age / .64;
    if (t >= 1) { answerTrails.splice(i, 1); continue; }
    const tx = box.x + MARK_OFFSET, ty = box.y + box.h / 2;
    // 先从牌顶抬起，再向图标收拢。整条轨迹都在队列上方。
    const at = (u: number) => ({
      x: trail.x + (tx - trail.x) * u * (.6 + .4 * u),
      y: trail.y + (ty - trail.y) * u * (1.65 - .65 * u),
    });
    const head = at(t);
    const fade = Math.min(1, t * 10, (1 - t) * 7);
    const tail = Math.min(t, .22);
    const start = at(t - tail);
    const ink = g.createLinearGradient(start.x, start.y, head.x, head.y);
    ink.addColorStop(0, withAlpha(color, 0));
    ink.addColorStop(1, color);
    g.strokeStyle = ink;
    g.beginPath();
    g.moveTo(start.x, start.y);
    for (let j = 1; j <= 6; j++) {
      const point = at(t - tail * (1 - j / 6));
      g.lineTo(point.x, point.y);
    }
    g.globalAlpha = .12 * fade;
    g.lineWidth = 6;
    g.stroke();
    g.globalAlpha = .62 * fade;
    g.lineWidth = 1.8;
    g.stroke();
    const glow = g.createRadialGradient(head.x, head.y, 0, head.x, head.y, 7);
    glow.addColorStop(0, color);
    glow.addColorStop(1, withAlpha(color, 0));
    g.fillStyle = glow;
    g.fillRect(head.x - 7, head.y - 7, 14, 14);
  }
  g.restore();
}

// 本局明细只追加，续档和新局会换数组。顶栏和详情共用同一份分组。
let cachedReview: { records: RunAnswer[]; size: number; groups: ReviewGroups<RunAnswer> } | undefined;
function runReview() {
  const records = G.runAnswers;
  if (cachedReview?.records !== records || cachedReview.size !== records.length) {
    cachedReview = { records, size: records.length, groups: groupRunAnswers(records) };
  }
  return cachedReview.groups;
}

export function stopPanel(): StopPanel | undefined {
  const p = G.panel;
  return p.k === 'rest' || p.k === 'shop' || p.k === 'event' ? p : undefined;
}

function reviewAnswers(filter: Verdict, resume?: StopPanel) {
  G.panel = { k: 'answer-review', groups: runReview(), index: 0, attempt: 0, filter, resume };
  resetAnswerReviewScroll();
}

function divider(x: number, cy: number) {
  g.save();
  g.fillStyle = '#171919';
  g.fillRect(x - GROUP_GAP / 2, cy - 11, 2, 22);
  g.fillStyle = '#837055';
  g.fillRect(x - GROUP_GAP / 2 + 2, cy - 11, 1, 22);
  g.restore();
}

function drawQuizProgress(left: number, w: number, cy: number, answered: number, unanswered: number,
  ready: boolean, resume: StopPanel | undefined, dt: number) {
  const { wrong, right } = runReview();
  // 三栏预留三位数字，首次答题和跨十位时图标、命中区和光轨终点保持不动。
  const wrongW = countBox(wrong.length), rightW = countBox(right.length);
  const pendingW = countBox(unanswered) + 42;
  const totalW = wrongW + rightW + pendingW + GROUP_GAP * 2;
  const wrongBox = button(left + Math.round((w - totalW) / 2), wrongW);
  const rightBox = button(wrongBox.x + wrongW + GROUP_GAP, rightW);
  const pending = button(rightBox.x + rightW + GROUP_GAP, pendingW);

  divider(rightBox.x, cy);
  divider(pending.x, cy);
  control(wrongBox, 'wrong', '本局错题', ready && wrong.length > 0, () => reviewAnswers('wrong', resume), wrong.length);
  control(rightBox, 'right', '本局答对', ready && right.length > 0, () => reviewAnswers('right', resume), right.length);
  drawAnswerTrails(wrongBox, rightBox, dt);
  hudMark('note', pending.x + MARK_OFFSET, cy, .88);
  text('未答', pending.x + 40, cy + 1, { size: 16, weight: 600, color: C.ink2 });
  battleFigure(unanswered, pending.x + 80, cy + 1, { size: 21 });
  if (ready && hover(pending.x, pending.y, pending.w, pending.h)) {
    hoverLabel('已答 ' + answered + '  ·  尚未作答 ' + unanswered, pending.x + pending.w / 2, hudBottom() + 5);
  }
}

/** 地图、战斗和局内面板共用同一个坐标系。 */
export function drawRunHud(interactive: boolean, mapVisible: boolean, showMap: () => void, showMapButton = true,
  showRelics = true, dt = 1 / 60,
) {
  const resume = stopPanel();
  const ready = interactive && (G.panel.k === 'none' || !!resume) && !G.busy && !G.pending;
  const progress = runHudProgress();
  const { x: left, y: top, w, h } = runTopbar();
  const start = left + RUN_EDGE_INSET;
  const cy = top + h / 2;
  const home = homeButton();
  const deck = runDeck();
  const map = G.map.length && showMapButton ? before(deck, 52) : undefined;
  hudRail(left, top, w, h);
  divider(home.x, cy);

  const openRelics = ready ? (id: PowerId) => { G.panel = { k: 'relics', resume, focus: { id } }; } : undefined;
  relicDetail = showRelics
    ? drawRelicStrip(G.powers, start, relicTop(), w - RUN_EDGE_INSET * 2, openRelics, dt)
    : undefined;
  resources(start, cy, progress.floor, ready, interactive);
  if ('answered' in progress) {
    drawQuizProgress(left, w, cy, progress.answered, progress.unanswered, ready, resume, dt);
  } else resetAnswerTrails();
  if (map) {
    const preview = mapVisible && G.screen !== 'map';
    const canView = ready || (interactive && G.screen === 'battle' && G.panel.k === 'reward' && !G.busy);
    control(map, 'route', preview ? '关闭路线图' : '路线图', canView, showMap, undefined, preview, preview ? '收起地图' : '路线图');
  }
  control(deck, 'deck', '查看牌组', ready, () => { G.panel = { k: 'deck', resume }; }, G.deck.length, false, 'deck');
  control(home, 'home', '回到首页', interactive && canReturnHome(), requestReturnHome);
}

export function drawPassiveRelics(dt = 1 / 60) {
  const { x, w } = runTopbar();
  drawRelicStrip(G.powers, x + RUN_EDGE_INSET, relicTop(), w - RUN_EDGE_INSET * 2, undefined, dt);
}
