import { G } from '../core/infra';
import { canEndTest, canReturnHome, requestEndTest, requestReturnHome } from '../core/journey';
import { currentStudyChapter, runQuestionProgress } from '../core/library';
import { curFloor } from '../core/map';
import { stageOf } from '../core/model';
import { drawArtIcon, type ArtIconName } from '../gfx/art/icons';
import { battleFigure } from '../gfx/battle-ui';
import { g, VW } from '../gfx/canvas';
import { paperFace } from '../gfx/foreground';
import { ARCHIVE, C, FONT_TITLE, UI_EDGE } from '../gfx/theme';
import { drawHoverDetail, hoverLabel, text, type HoverDetail } from '../gfx/ui';
import { hover, onClick } from '../input';
import { resetAnswerReviewScroll } from './overlay/answer-review';
import { drawRelicStrip } from './relic-strip';

export const RUN_HUD = { x: 0, y: 0, w: VW, h: 48 };
const RELIC_LEFT = 24;
const RELIC_TOP = RUN_HUD.h + 8;
export const RUN_RELIC = { x: RELIC_LEFT + 16, y: RELIC_TOP + 16 };
let relicDetail: HoverDetail | undefined;
export const runRelicDetail = () => relicDetail;
const CY = RUN_HUD.h / 2;
const button = (x: number, w: number) => ({ x, y: 4, w, h: RUN_HUD.h - 8 });
const RECORDS = button(1054, 70);
const UNANSWERED = button(1126, 70);
const MAP = button(1248, 46);
const RELICS = button(1302, 68);
export const RUN_DECK = button(1378, 88);
const HOME = button(1530, 48);

export function runHudProgress() {
  return { floor: G.endless ? G.endless.kills + 1 : curFloor(), ...runQuestionProgress() };
}

function control(box: ReturnType<typeof button>, icon: ArtIconName, label: string,
  available: boolean, run: () => void, count?: number, active = false, key = label) {
  const { x, y, w, h } = box;
  const lit = available && hover(x, y, w, h);
  paperFace(x, y, w, h,
    lit || active ? ARCHIVE.hover : ARCHIVE.inset, lit || active ? ARCHIVE.edge : UI_EDGE.divider, 1);
  drawArtIcon(icon, x + (count === undefined ? w / 2 : 19), CY, 24, lit || active ? C.gold : C.ink2);
  if (count !== undefined) battleFigure(count, x + w - 9, CY, { align: 'right', size: 19 });
  if (available) onClick(x, y, w, h, run, key);
  if (lit) hoverLabel(label, x + w / 2, RUN_HUD.h + 5);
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

  g.save();
  g.fillStyle = ARCHIVE.panel;
  g.fillRect(0, 0, VW, RUN_HUD.h);
  g.fillStyle = ARCHIVE.edge;
  g.fillRect(0, RUN_HUD.h - 3, VW, 1);
  g.fillStyle = ARCHIVE.backing;
  g.fillRect(0, RUN_HUD.h - 2, VW, 2);
  g.fillStyle = UI_EDGE.divider;
  for (const x of [208, 500, 1224, 1497]) g.fillRect(x, 11, 1, 25);

  text(title, 24, topic ? 16 : CY, { size: 20, family: FONT_TITLE, weight: 700, maxW: 169 });
  if (topic) text(topic, 24, 34, { size: 13, color: C.dim, maxW: 169 });
  drawArtIcon('heart', 235, CY, 22, C.red);
  battleFigure(`${Math.max(0, G.hp)}/${G.maxHp}`, 252, CY, { color: C.red, size: 20 });
  drawArtIcon('coin', 350, CY, 22, C.gold);
  battleFigure(G.gold, 368, CY, { color: C.gold, size: 20 });
  drawArtIcon(G.endless ? 'turn' : 'floor', 443, CY, 20, C.ink2);
  battleFigure(floor, 458, CY, { size: 19 });
  if (ready && hover(428, 4, 65, 40)) hoverLabel(G.endless ? '场次' : '当前层', 459, RUN_HUD.h + 5);
  if (G.endless) {
    control(button(513, 44), 'close', '结束测试', interactive && canEndTest(), requestEndTest);
  }

  control(RECORDS, 'records', '本局已答', ready && (answered > 0 || G.runAnswers.length > 0), reviewAnswers, answered);
  drawArtIcon('ask', UNANSWERED.x + 19, CY, 21, C.dim);
  battleFigure(unanswered, UNANSWERED.x + UNANSWERED.w - 9, CY, { align: 'right', size: 19, color: C.dim });
  if (ready && hover(UNANSWERED.x, UNANSWERED.y, UNANSWERED.w, UNANSWERED.h)) {
    hoverLabel('尚未作答', UNANSWERED.x + UNANSWERED.w / 2, RUN_HUD.h + 5);
  }
  if (G.map.length) {
    const preview = mapVisible && G.screen === 'battle';
    const canView = ready || (interactive && G.screen === 'battle' && G.panel.k === 'reward' && !G.busy);
    control(MAP, 'map', preview ? '关闭路线图' : '路线图', canView, showMap, undefined, preview, preview ? '收起地图' : '路线图');
  }
  control(RELICS, 'bag', '查看宝物', ready, () => { G.panel = { k: 'relics' }; }, G.powers.length);
  control(RUN_DECK, 'cards', '查看牌组', ready, () => { G.panel = { k: 'deck' }; }, G.deck.length, false, 'deck');
  control(HOME, 'home', '回到首页', interactive && canReturnHome(), requestReturnHome);
  g.restore();

  relicDetail = drawRelicStrip(G.powers, RELIC_LEFT, RELIC_TOP, VW - RELIC_LEFT * 2, ready);
  if (relicDetail) drawHoverDetail(relicDetail);
}
