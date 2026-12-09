import { G } from '../core/infra';
import { canEndTest, canReturnHome, requestEndTest, requestReturnHome } from '../core/journey';
import { currentStudyChapter, runQuestionProgress } from '../core/library';
import { curFloor } from '../core/map';
import { stageOf } from '../core/model';
import { drawArtIcon, type ArtIconName } from '../gfx/art/icons';
import { battleFigure } from '../gfx/battle-ui';
import { g, viewport, VW } from '../gfx/canvas';
import { paperFace } from '../gfx/foreground';
import { ARCHIVE, C, FONT_TITLE, UI_EDGE } from '../gfx/theme';
import { drawHoverDetail, hoverLabel, text, type HoverDetail } from '../gfx/ui';
import { hover, onClick } from '../input';
import { resetAnswerReviewScroll } from './overlay/answer-review';
import { drawRelicStrip } from './relic-strip';

export const RUN_HUD_HEIGHT = 48;
const RELIC_LEFT = 24;
export const runTopbar = () => ({ x: viewport.x, y: viewport.y, w: viewport.w, h: RUN_HUD_HEIGHT });
const hudBottom = () => viewport.y + RUN_HUD_HEIGHT;
export const runRelic = () => ({ x: viewport.x + RELIC_LEFT + 16, y: hudBottom() + 24 });
let relicDetail: HoverDetail | undefined;
export const runRelicDetail = () => relicDetail;
const button = (x: number, w: number) => ({ x, y: viewport.y + 4, w, h: RUN_HUD_HEIGHT - 8 });
const rightButton = (x: number, w: number) => button(viewport.x + viewport.w - (VW - x), w);
export const runDeck = () => rightButton(1378, 88);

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
export function drawRunHud(interactive: boolean, mapVisible: boolean, showMap: () => void) {
  const ready = interactive && G.panel.k === 'none' && !G.busy && !G.pending;
  const { floor, answered, unanswered } = runHudProgress();
  const chapter = G.practice?.study ? currentStudyChapter() : undefined;
  const title = G.endless ? '无尽测试' : G.practice && !G.practice.study ? '复习挑战' : stageOf(G.stage).name;
  const topic = chapter?.title ?? G.stageTopic;
  const { x: left, y: top, w, h } = runTopbar();
  const end = left + w;
  const cy = top + h / 2;

  g.save();
  g.fillStyle = ARCHIVE.panel;
  g.fillRect(left, top, w, h);
  g.fillStyle = ARCHIVE.edge;
  g.fillRect(left, top + h - 3, w, 1);
  g.fillStyle = ARCHIVE.backing;
  g.fillRect(left, top + h - 2, w, 2);
  g.fillStyle = UI_EDGE.divider;
  for (const x of [left + 208, left + 500, end - 376, end - 103]) g.fillRect(x, top + 11, 1, 25);

  text(title, left + 24, topic ? top + 16 : cy, { size: 20, family: FONT_TITLE, weight: 700, maxW: 169 });
  if (topic) text(topic, left + 24, top + 34, { size: 13, color: C.dim, maxW: 169 });
  drawArtIcon('heart', left + 235, cy, 22, C.red);
  battleFigure(`${Math.max(0, G.hp)}/${G.maxHp}`, left + 252, cy, { color: C.red, size: 20 });
  drawArtIcon('coin', left + 350, cy, 22, C.gold);
  battleFigure(G.gold, left + 368, cy, { color: C.gold, size: 20 });
  drawArtIcon(G.endless ? 'turn' : 'floor', left + 443, cy, 20, C.ink2);
  battleFigure(floor, left + 458, cy, { size: 19 });
  if (ready && hover(left + 428, top + 4, 65, 40)) hoverLabel(G.endless ? '场次' : '当前层', left + 459, hudBottom() + 5);
  if (G.endless) {
    control(button(left + 513, 44), 'close', '结束测试', interactive && canEndTest(), requestEndTest);
  }

  control(rightButton(1054, 70), 'records', '本局已答', ready && (answered > 0 || G.runAnswers.length > 0), reviewAnswers, answered);
  const unansweredBox = rightButton(1126, 70);
  drawArtIcon('ask', unansweredBox.x + 19, cy, 21, C.dim);
  battleFigure(unanswered, unansweredBox.x + unansweredBox.w - 9, cy, { align: 'right', size: 19, color: C.dim });
  if (ready && hover(unansweredBox.x, unansweredBox.y, unansweredBox.w, unansweredBox.h)) {
    hoverLabel('尚未作答', unansweredBox.x + unansweredBox.w / 2, hudBottom() + 5);
  }
  if (G.map.length) {
    const preview = mapVisible && G.screen === 'battle';
    const canView = ready || (interactive && G.screen === 'battle' && G.panel.k === 'reward' && !G.busy);
    control(rightButton(1248, 46), 'map', preview ? '关闭路线图' : '路线图', canView, showMap, undefined, preview, preview ? '收起地图' : '路线图');
  }
  control(rightButton(1302, 68), 'bag', '查看宝物', ready, () => { G.panel = { k: 'relics' }; }, G.powers.length);
  control(runDeck(), 'cards', '查看牌组', ready, () => { G.panel = { k: 'deck' }; }, G.deck.length, false, 'deck');
  control(rightButton(1530, 48), 'home', '回到首页', interactive && canReturnHome(), requestReturnHome);
  g.restore();

  relicDetail = drawRelicStrip(G.powers, left + RELIC_LEFT, hudBottom() + 8, w - RELIC_LEFT * 2, ready);
  if (relicDetail) drawHoverDetail(relicDetail);
}
