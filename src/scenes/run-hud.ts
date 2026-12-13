import { G } from '../core/infra';
import { canEndTest, canReturnHome, requestEndTest, requestReturnHome } from '../core/journey';
import { groupRunAnswers, runQuestionProgress } from '../core/library';
import { curFloor } from '../core/map';
import type { PowerId, ReviewGroups, RunAnswer } from '../core/model';
import { drawArtIcon, type ArtIconName } from '../gfx/art/icons';
import { battleFigure } from '../gfx/battle-ui';
import { g, viewport } from '../gfx/canvas';
import { paperFace } from '../gfx/foreground';
import { ARCHIVE, C, UI_EDGE, withAlpha } from '../gfx/theme';
import { reduceMotion } from '../gfx/motion';
import { hoverLabel, type HoverDetail } from '../gfx/ui';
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
export const runDeck = () => before(homeButton(), 88, GROUP_GAP);
/** 计数框要放下「图标 + 数字」：固定 70px 时三位数会贴住图标，按位数放宽。 */
const countBox = (n: number) => Math.max(70, 46 + String(Math.max(0, n)).length * 12);

export function runHudProgress() {
  return { floor: G.endless ? G.endless.kills + 1 : curFloor(), ...runQuestionProgress() };
}

function control(box: ReturnType<typeof button>, icon: ArtIconName, label: string,
  available: boolean, run: () => void, count?: number, active = false, key = label, tint?: string) {
  const { x, y, w, h } = box;
  const cy = y + h / 2;
  const lit = available && hover(x, y, w, h);
  paperFace(x, y, w, h,
    lit || active ? ARCHIVE.hover : ARCHIVE.inset, lit || active ? ARCHIVE.edge : UI_EDGE.divider, 1);
  drawArtIcon(icon, x + (count === undefined ? w / 2 : 19), cy, 24, lit || active ? C.gold : tint ?? C.ink2);
  if (count !== undefined) battleFigure(count, x + w - 9, cy, { align: 'right', size: 19 });
  if (available) onClick(x, y, w, h, run, key);
  if (lit) hoverLabel(label, x + w / 2, hudBottom() + 5);
}

type Verdict = 'wrong' | 'right';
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
    const tx = box.x + 19, ty = box.y + box.h / 2;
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

function reviewAnswers(filter: Verdict) {
  G.panel = { k: 'answer-review', groups: runReview(), index: 0, attempt: 0, filter };
  resetAnswerReviewScroll();
}

/** 地图、战斗和局内面板共用同一个坐标系。 */
export function drawRunHud(interactive: boolean, mapVisible: boolean, showMap: () => void, showMapButton = true,
  showRelics = true, dt = 1 / 60,
) {
  const ready = interactive && G.panel.k === 'none' && !G.busy && !G.pending;
  const { floor, answered, unanswered } = runHudProgress();
  const { x: left, y: top, w, h } = runTopbar();
  const start = left + RUN_EDGE_INSET;
  const cy = top + h / 2;
  const home = homeButton();
  const deck = runDeck();
  const map = G.map.length ? before(deck, 46) : undefined;
  const navigation = map ?? deck;
  const unansweredBox = before(navigation, countBox(unanswered), GROUP_GAP);
  const { wrong, right } = runReview();
  const rightBox = before(unansweredBox, countBox(right.length));
  const wrongBox = before(rightBox, countBox(wrong.length));

  g.save();
  g.fillStyle = ARCHIVE.panel;
  g.fillRect(left, top, w, h);
  g.fillStyle = ARCHIVE.edge;
  g.fillRect(left, top + h - 3, w, 1);
  g.fillStyle = ARCHIVE.backing;
  g.fillRect(left, top + h - 2, w, 2);
  g.fillStyle = UI_EDGE.divider;
  const dividers = [navigation.x - GROUP_GAP / 2, home.x - GROUP_GAP / 2];
  if (G.endless) dividers.push(start + 276);
  for (const x of dividers) g.fillRect(x, cy - 12, 1, 24);
  g.restore();

  const openRelics = ready ? (id: PowerId) => { G.panel = { k: 'relics', focus: { id } }; } : undefined;
  relicDetail = showRelics
    ? drawRelicStrip(G.powers, start, relicTop(), w - RUN_EDGE_INSET * 2, openRelics, dt)
    : undefined;
  drawArtIcon('heart', start + 11, cy, 22, C.red);
  battleFigure(`${Math.max(0, G.hp)}/${G.maxHp}`, start + 28, cy, { color: C.red, size: 20 });
  const shelf = G.panel.k === 'shop' && G.panel.browsing;
  if (!shelf) {
    drawArtIcon('coin', start + 126, cy, 22, C.gold);
    battleFigure(G.gold, start + 144, cy, { color: C.gold, size: 20 });
  }
  const floorX = start + (shelf ? 126 : 219);
  drawArtIcon(G.endless ? 'turn' : 'floor', floorX, cy, 20, C.ink2);
  battleFigure(floor, floorX + 15, cy, { size: 19 });
  if (ready && hover(floorX - 15, cy - 20, 65, 40)) hoverLabel(G.endless ? '场次' : '当前层', floorX + 16, hudBottom() + 5);
  if (G.endless) {
    control(button(start + 289, 44), 'close', '结束测试', interactive && canEndTest(), requestEndTest);
  }

  control(wrongBox, 'close', '本局错题', ready && wrong.length > 0, () => reviewAnswers('wrong'), wrong.length, false, '本局错题', C.red);
  control(rightBox, 'check', '本局答对', ready && right.length > 0, () => reviewAnswers('right'), right.length, false, '本局答对', C.green);
  drawAnswerTrails(wrongBox, rightBox, dt);
  drawArtIcon('ask', unansweredBox.x + 19, cy, 21, C.dim);
  battleFigure(unanswered, unansweredBox.x + unansweredBox.w - 9, cy, { align: 'right', size: 19, color: C.dim });
  if (ready && hover(unansweredBox.x, unansweredBox.y, unansweredBox.w, unansweredBox.h)) {
    hoverLabel('已答 ' + answered + '  ·  尚未作答 ' + unanswered, unansweredBox.x + unansweredBox.w / 2, hudBottom() + 5);
  }
  if (map && showMapButton) {
    const preview = mapVisible && G.screen === 'battle';
    const canView = ready || (interactive && G.screen === 'battle' && G.panel.k === 'reward' && !G.busy);
    control(map, 'map', preview ? '关闭路线图' : '路线图', canView, showMap, undefined, preview, preview ? '收起地图' : '路线图');
  }
  control(deck, 'cards', '查看牌组', ready, () => { G.panel = { k: 'deck' }; }, G.deck.length, false, 'deck');
  control(home, 'home', '回到首页', interactive && canReturnHome(), requestReturnHome);
}

export function drawPassiveRelics(dt = 1 / 60) {
  const { x, w } = runTopbar();
  drawRelicStrip(G.powers, x + RUN_EDGE_INSET, relicTop(), w - RUN_EDGE_INSET * 2, undefined, dt);
}
