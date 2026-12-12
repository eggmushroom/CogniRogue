import { G } from '../core/infra';
import { canEndTest, canReturnHome, requestEndTest, requestReturnHome } from '../core/journey';
import { runQuestionProgress } from '../core/library';
import { curFloor } from '../core/map';
import type { PowerId } from '../core/model';
import { drawArtIcon, type ArtIconName } from '../gfx/art/icons';
import { battleFigure } from '../gfx/battle-ui';
import { g, viewport } from '../gfx/canvas';
import { paperFace } from '../gfx/foreground';
import { ARCHIVE, C, UI_EDGE } from '../gfx/theme';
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
  available: boolean, run: () => void, count?: number, active = false, key = label) {
  const { x, y, w, h } = box;
  const cy = y + h / 2;
  const lit = available && hover(x, y, w, h);
  paperFace(x, y, w, h,
    lit || active ? ARCHIVE.hover : ARCHIVE.inset, lit || active ? ARCHIVE.edge : UI_EDGE.divider, 1);
  drawArtIcon(icon, x + (count === undefined ? w / 2 : 19), cy, 24, lit || active ? C.gold : C.ink2);
  if (count !== undefined) battleFigure(count, x + w - 9, cy, { align: 'right', size: 19 });
  if (available) onClick(x, y, w, h, run, key);
  if (lit) hoverLabel(label, x + w / 2, hudBottom() + 5);
}

function reviewAnswers() {
  const entries = G.runAnswers.slice().reverse().sort((a, b) => Number(a.right) - Number(b.right));
  G.panel = { k: 'answer-review', entries, index: 0 };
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
  const answeredBox = before(unansweredBox, countBox(answered));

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
  drawArtIcon('coin', start + 126, cy, 22, C.gold);
  battleFigure(G.gold, start + 144, cy, { color: C.gold, size: 20 });
  drawArtIcon(G.endless ? 'turn' : 'floor', start + 219, cy, 20, C.ink2);
  battleFigure(floor, start + 234, cy, { size: 19 });
  if (ready && hover(start + 204, cy - 20, 65, 40)) hoverLabel(G.endless ? '场次' : '当前层', start + 235, hudBottom() + 5);
  if (G.endless) {
    control(button(start + 289, 44), 'close', '结束测试', interactive && canEndTest(), requestEndTest);
  }

  control(answeredBox, 'records', '本局已答', ready && (answered > 0 || G.runAnswers.length > 0), reviewAnswers, answered);
  drawArtIcon('ask', unansweredBox.x + 19, cy, 21, C.dim);
  battleFigure(unanswered, unansweredBox.x + unansweredBox.w - 9, cy, { align: 'right', size: 19, color: C.dim });
  if (ready && hover(unansweredBox.x, unansweredBox.y, unansweredBox.w, unansweredBox.h)) {
    hoverLabel('尚未作答', unansweredBox.x + unansweredBox.w / 2, hudBottom() + 5);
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
