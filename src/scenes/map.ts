import { g, roundRect, VW } from '../gfx/canvas';
import { C, PRESS, FONT_TITLE, withAlpha } from '../gfx/theme';
import { action, bar, panel, text } from '../gfx/ui';
import { playBattleSound } from '../gfx/battle-audio';
import { drawArtIcon } from '../gfx/art/icons';
import { drawPowerIcon } from '../gfx/art/powers';
import { reduceMotion } from '../gfx/motion';
import type { ArtIconName } from '../gfx/art/icons';
import { consumeDragY, consumeWheel, hover, onClick } from '../input';
import { NODE_META, POWER_BY_ID, STAGES, STAGE_ROWS, stageOf } from '../core/model';
import { G } from '../core/infra';
import { FLOOR_MAX, MAP_COLS, availableNodes, curFloor, floorOf } from '../core/map';
import { currentStudyChapter } from '../core/library';
import { canReturnHome, enterNode, requestReturnHome, runSaveFailed } from '../core/journey';
import type { MapNode } from '../core/model';

/**
 * 节点图标来自 `gfx/art` 的图标库，和卡面效果图标共用 24×24 坐标系与线宽。
 * 之前地图自己手画了一套：战斗那把剑在 30px 半径里只看得见护手和柄，
 * 一整屏橙色十字，读起来像治疗点。地图不该有第二套图标语言。
 */
const NODE_ICON: Record<MapNode['type'], ArtIconName> = {
  fight: 'strike',
  elite: 'skull',
  rest: 'book',
  event: 'ask',
  shop: 'shop',
  boss: 'crown',
};


const TOP_Y = 132;
const BOT_Y = 788;
/**
 * 列距与行距是**一对**，不能单独改：跨列的线斜率 = DX / ROW_GAP。
 * 150 / 92 ≈ 1.6（约 58°）：每一条连线都朝上走，"往上爬"在形状上成立。
 * 列数从 3 加到 5 之后列距必须收，否则五列铺到屏幕外。
 */
const DX = 150;
/**
 * 地图的中心取左面板右侧那块可用区的中心（面板 340 结束，右边界留给滚动条）：
 * 屏幕居中会让五列整体偏左，左边贴着面板、右边空一大块。
 */
const MAP_CX = 930;
/** 五列的左端：入口与 Boss 都落在中间那一列 */
const X0 = MAP_CX - ((MAP_COLS - 1) / 2) * DX;
/** 一行 92px：半径 30 的节点之间留 32px，正好一屏 8 行 —— 也是 README 里写的那个数。 */
const ROW_GAP = 92;
const VISIBLE = Math.floor((BOT_Y - TOP_Y) / ROW_GAP) + 1;
/** 普通 / Boss 节点的底盘半径。也跟着行距收了一档，让两者都留得出空。 */
const NODE_R = 30;
const BOSS_R = 38;

/**
 * 纵向镜头：一幕 20 行，一次只显示 8 行，可以滚轮、按住拖动。
 * 玩家手动调过镜头之后（`camManual`）不再自动跟随当前层。
 */
let cam = 0;
/** 玩家手动调过镜头之后，就不再自动跟随当前层。 */
let camManual = false;
/** 上一帧聚焦的那一行。变了就说明走了一步，自动跟随该复位。 */
let lastFocus = -1;
/** 上一帧是哪一幕。换幕要把镜头复位。 */
let camStage = 0;
/** 上一帧画的是哪张地图（数组身份）。重开一局也会换一张，同样要复位。 */
let camMap: MapNode[][] | null = null;
const openedAt = new WeakMap<MapNode, number>();

const clampCam = (v: number) => Math.max(0, Math.min(G.map.length - VISIBLE, v));
const followRow = (r: number) => clampCam(r - 2);

/**
 * 每帧更新镜头：拖动是像素级的，直接当行号会打滑；自动跟随是一步跳两行，硬切会闪。
 */
function updateCam(dt: number) {
  // 换幕 / 重开一局：镜头复位，否则新地图会带着上一张图的滚动位置打开。
  if (camStage !== G.stage || camMap !== G.map) {
    camStage = G.stage;
    camMap = G.map;
    cam = followRow(G.pos ? G.pos.r : 0);
    camManual = false;
    lastFocus = G.pos ? G.pos.r : -1;
  }
  const focus = G.pos ? G.pos.r : G.node ? G.node.r : 0;
  if (focus !== lastFocus) {
    // 走了一步：恢复自动跟随。这样"边走边看"不需要玩家自己把镜头拨回来。
    lastFocus = focus;
    camManual = false;
  }

  // 有面板盖在地图上时不取滚轮：面板长在地图上，取走等于它的列表滚不动。
  // 关掉面板时要防的那一格由 main 负责清掉。
  if (G.panel.k !== 'none') {
    consumeDragY(); // 拖动只有地图认，面板不用，留着反而会在关掉后拽一下镜头
    return;
  }
  const wheel0 = consumeWheel();
  const dy0 = consumeDragY();

  // 滚轮：一格接近一行；向下滚 = 往塔底看
  if (wheel0) { cam -= wheel0 / (ROW_GAP * 1.2); camManual = true; }

  // 拖动：纸往下走，露出的是上面那几层
  if (dy0) { cam += dy0 / ROW_GAP; camManual = true; }

  const target = camManual ? clampCam(cam) : followRow(focus);
  // 手动时 target 就是 cam，只需收敛浮点尾巴
  cam += (target - cam) * (camManual ? 1 : 1 - Math.exp(-dt * 9));
  cam = clampCam(cam);
}

/**
 * 调试/冒烟用：当前镜头行号与是否被手动拨过。
 * 冒烟测试读它，因为"能不能滚"从命中矩形上看不出来。
 */
export function mapCam() {
  return { cam, manual: camManual };
}

const yOf = (r: number) => BOT_Y - (r - cam) * ROW_GAP;
const xOf = (c: number) => X0 + c * DX;

/**
 * 视野边缘的淡出：视野内是 1，越出上下边界后 46px 内线性消失。
 * 比"在边缘盖一块渐变"稳 —— 矩形渐隐有自己的左右硬边，顶部会露出一块方形的暗；
 * 按元素算的话，边界就是节点和连线自己的形状。
 */
const edgeFade = (y: number) => {
  const d = y < TOP_Y ? TOP_Y - y : y - BOT_Y;
  return d <= 0 ? 1 : Math.max(0, 1 - d / 46);
};

/** 世界层：节点、连线和 HUD；书架由 layers.ts 的背景层统一画。 */
export function drawMap(t: number, dt = 1 / 60) {
  updateCam(dt);
  const st = stageOf(G.stage);

  header(st);
  leftPanel();

  const avail = new Set(availableNodes());
  const cur = G.pos ? G.map[G.pos.r][G.pos.i].key : null;
  const lo = Math.max(0, Math.floor(cam) - 1);
  const hi = Math.min(G.map.length - 1, Math.ceil(cam) + VISIBLE);

  // 连线先画，节点压在上面
  for (let r = lo; r < hi; r++) {
    for (const nd of G.map[r]) {
      const a = { x: xOf(nd.col), y: yOf(nd.r) };
      const walked = G.seen[nd.key];
      for (const j of nd.next) {
        const next = G.map[r + 1][j];
        const b = { x: xOf(next.col), y: yOf(r + 1) };
        const live = (walked && G.seen[next.key]) || (nd.key === cur && avail.has(next.key));
        g.save();
        g.globalAlpha = edgeFade(Math.min(a.y, b.y));
        g.beginPath();
        g.moveTo(a.x, a.y);
        // 控制点跟着行距走，但要**朝对面的 x 靠一点**：只往竖直方向偏移时，
        // 两个控制点在同一条竖线上，曲线中段的切线就接近水平 —— 跨一列的边
        // 会读成一条横线，几行连起来像电网。带一点 x 偏移之后，整条边都朝上。
        const bow = ROW_GAP * 0.52;
        const drift = (b.x - a.x) * 0.34;
        g.bezierCurveTo(a.x + drift, a.y - bow, b.x - drift, b.y + bow, b.x, b.y);
        // 实线和虚线分开已通与未通，不只靠颜色区分。
        if (!live) g.setLineDash([4, 5]);
        g.strokeStyle = live ? withAlpha(C.gold, 0.82) : withAlpha(C.lineHi, 0.55);
        g.lineWidth = live ? 2 : 1.25;
        g.stroke();
        g.restore();
      }
    }
  }

  for (let r = lo; r <= hi; r++) {
    if (!G.map[r]) continue;
    for (const nd of G.map[r]) {
      drawNode(nd, avail.has(nd.key), nd.key === cur, t);
    }
  }

  // 层号标尺：一条竖轴 + 每 5 层一支刻度，数字挂在轴左。
  // 之前只有一个飘着的数字，读者既不知道它是层号，也不知道它指着哪一行。
  const axisX = X0 - NODE_R - 32;
  g.fillStyle = withAlpha(C.gold, 0.2);
  g.fillRect(axisX, TOP_Y, 1, BOT_Y - TOP_Y);
  for (let r = lo; r <= hi; r++) {
    if (r !== 0 && (r + 1) % 5 !== 0 && r !== G.map.length - 1) continue;
    const ty = yOf(r);
    // 滚动到中段时，视野外的刻度会飘到屏幕顶上（数字跑到标题那一行），跟着淡出
    const f = edgeFade(ty);
    if (f <= 0.02) continue;
    const last = r === G.map.length - 1;
    g.save();
    g.globalAlpha = f;
    g.fillStyle = withAlpha(last ? C.gold : C.lineHi, last ? 0.7 : 0.45);
    g.fillRect(axisX - 7, ty - 0.5, 7, 1);
    text(`${floorOf(G.stage, r)}`, axisX - 12, ty + 4, {
      size: 11, align: 'right', color: last ? withAlpha(C.gold, 0.85) : C.faint, weight: 600,
    });
    g.restore();
  }

  scrollBar();
  if (G.map.length > VISIBLE) {
    text('滚轮或拖动查看楼层', VW - 60, 854, { size: 13, align: 'right', color: C.dim });
  }
}

/**
 * 右侧滚动条：回答"我现在看到的是 20 层里的哪一段"。
 */
function scrollBar() {
  if (G.map.length <= VISIBLE) return;
  const x = VW - 60;
  const top = TOP_Y - 10;
  const h = BOT_Y - TOP_Y + 20;
  roundRect(x, top, 4, h, 2);
  g.fillStyle = 'rgba(255,255,255,.06)';
  g.fill();
  const span = VISIBLE / G.map.length;
  const thumbH = Math.max(36, h * span);
  // cam 越大 = 看到的位置越高（行号大），而屏幕上方是"上面"，所以进度要反过来。
  const prog = (G.map.length - VISIBLE - cam) / (G.map.length - VISIBLE);
  const ty = top + (h - thumbH) * prog;
  roundRect(x, ty, 4, thumbH, 2);
  g.fillStyle = withAlpha(C.lineHi, camManual ? 0.95 : 0.6);
  g.fill();
}

/**
 * 节点底盘形状：先用轮廓区分类型，颜色只是第二层。
 * 圆 = 战斗，六边 = 精英，圆角方 = 复习，虚线圆 = 事件，大双环 = 首领。
 */
function platePath(type: MapNode['type'], x: number, y: number, r: number) {
  if (type === 'elite') {
    // 六边形：尖角轮廓本身就是"危险"，不用读骷髅
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 3;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.closePath();
    return;
  }
  if (type === 'rest') {
    // 圆角方：全场唯一的"方"：安全点不该长得像一场战斗
    roundRect(x - r, y - r, r * 2, r * 2, r * 0.42);
    return;
  }
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
}

function drawNode(nd: MapNode, avail: boolean, isCur: boolean, t: number) {
  const x = xOf(nd.col);
  const y = yOf(nd.r);
  const fade = edgeFade(y);
  // 完全在视野外的行不必画，也不必挂命中区
  if (fade <= 0.02) return;
  g.save();
  g.globalAlpha = fade;
  const meta = NODE_META[nd.type];
  const seen = !!G.seen[nd.key];
  const baseR = nd.type === 'boss' ? BOSS_R : NODE_R;
  const hv = avail && hover(x - baseR - 8, y - baseR - 8, (baseR + 8) * 2, (baseR + 8) * 2);

  if (avail) {
    if (!openedAt.has(nd)) openedAt.set(nd, t);
    const age = reduceMotion() ? 1 : Math.min(1, (t - openedAt.get(nd)!) / 0.38);
    const press = 1 - (1 - age) ** 3;
    g.save();
    g.globalAlpha *= 0.55 + 0.45 * press;
    platePath(nd.type, x, y, baseR + 6 + (1 - press) * 8);
    g.strokeStyle = hv ? C.ink : C.gold;
    g.lineWidth = 2;
    g.stroke();
    g.restore();
  }

  // 底盘
  const rr = baseR;
  platePath(nd.type, x, y, rr);
  g.fillStyle = hv ? C.panelHi : PRESS.sheet;
  g.fill();
  g.fillStyle = withAlpha(meta.color, avail ? 0.21 : seen ? 0.14 : 0.045);
  g.fill();
  g.strokeStyle = avail || seen ? withAlpha(meta.color, 0.85) : withAlpha(meta.color, 0.28);
  g.lineWidth = avail ? 2.4 : 1.6;
  if (nd.type === 'event') g.setLineDash([7, 6]);
  g.stroke();
  g.setLineDash([]);

  // 还没走到的节点也要读得出类型：地图得回答"那边有什么"，玩家才能选。
  // 退后的层次交给底盘灰度和边框透明度，图标本身别压到像一颗空圈。
  const col = avail || seen ? meta.color : withAlpha(meta.color, 0.78);
  g.save();
  g.globalAlpha = fade * (avail || seen ? 1 : 0.92);
  // 图标库是 24×24 满框构图，1.3 倍半径会顶到边框内侧；1.14 留出一圈底盘。
  glyph(nd.type, x, y, rr * 1.14, col);
  g.restore();

  // 已走过的打勾：底色用面板色、勾用走过的路那支金，不用荧光绿 ——
  // 绿色在整屏「暗金 + 身份色」里是最跳的一点，会把「已过」读成「奖励」。
  if (seen && !avail) {
    g.beginPath();
    g.arc(x + rr * 0.75, y - rr * 0.75, 9, 0, Math.PI * 2);
    g.fillStyle = PRESS.sheet;
    g.fill();
    g.strokeStyle = withAlpha(C.gold, 0.55);
    g.lineWidth = 1;
    g.stroke();
    drawArtIcon('check', x + rr * 0.75, y - rr * 0.75, 14, C.gold);
  }

  if (isCur) {
    // 贴着底盘，避免压住下一行的节点。
    const tw = 52;
    panel(x - tw / 2, y + baseR + 6, tw, 19, { fill: PRESS.sheet, stroke: C.goldDim });
    text('这里', x, y + baseR + 16, { size: 11, align: 'center', color: C.gold, weight: 700 });
  }

  if (avail) {
    if (hv) text(meta.k, x, y - baseR - 16, { size: 14, align: 'center', color: meta.color, weight: 700 });
    onClick(x - baseR - 8, y - baseR - 8, (baseR + 8) * 2, (baseR + 8) * 2, () => {
      if (enterNode(nd.key)) playBattleSound('route');
    }, 'node');
  }
  g.restore();
}

/** 节点图标统一走 `gfx/art` 的图标库；这一层只负责把类型映射过去。 */
function glyph(type: MapNode['type'], x: number, y: number, s: number, col: string) {
  drawArtIcon(NODE_ICON[type], x, y, s, col);
}

function header(st: { name: string; sub: string; color: string }) {
  action(VW - 168, 31, 128, 38, '回到首页', requestReturnHome, 'ghost', { size: 14, disabled: !canReturnHome() });
  text('记忆的档案馆', 40, 52, { size: 34, weight: 700, family: FONT_TITLE, color: C.ink });
  const floor = curFloor();
  const study = G.practice?.study;
  const review = G.practice && !study;
  const chapter = study && currentStudyChapter();
  // 幕名是这一屏最重要的一个字：它告诉玩家"换地方了"，层号只回答"爬了多远"
  text(chapter ? `章节 ${chapter.index} / ${chapter.total} · ${chapter.title}`
    : study ? G.stageTopic : review ? `复习 · ${G.stageTopic}` : `第 ${G.stage} 幕 · ${st.name}`,
  40, 86, { size: 16, color: st.color, weight: 700, maxW: VW - 80 });
  text(review ? `第 ${floor} / ${G.map.length} 层`
    : `第 ${floor} / ${FLOOR_MAX} 层${study ? '' : ` · ${G.stageTopic}`}`,
  40, 110, { size: 13, color: C.dim, maxW: runSaveFailed() ? VW / 2 - 52 : VW - 80 });
  if (runSaveFailed()) text('本次进度未保存 · 已有存档不受影响', VW - 40, 110,
    { size: 14, color: C.hpWarn, align: 'right' });
  // 一道短金线把标题和层级收在一起，和地图里"走过的路"同一个颜色
  g.fillStyle = withAlpha(st.color, 0.55);
  g.fillRect(40, 122, 46, 2);
}

function leftPanel() {
  const x = 40;
  const y = 140;
  const w = 300;
  const preview = G.powers.slice(0, 6);
  const rows = Math.ceil(preview.length / 3);
  const sy = y + 180 + rows * 20;
  const review = G.practice && !G.practice.study;
  const ly = sy + (review ? 44 : 204);
  const h = ly + 108 - y;

  panel(x, y, w, h, { fill: PRESS.sheet, accent: stageOf(G.stage).color });

  // 生命与局内钱包
  text('生命', x + 20, y + 28, { size: 13, color: C.dim, weight: 600 });
  drawArtIcon('coin', x + w - 104, y + 28, 16, C.gold);
  text(`金币 ${G.gold}`, x + w - 91, y + 28, { size: 13, color: C.gold, weight: 600 });
  const pct = G.hp / G.maxHp;
  bar(x + 20, y + 42, w - 40, 18, pct,
    pct > 0.5 ? C.hpCalm : pct > 0.25 ? C.hpWarn : C.hpDanger, {
      label: `${G.hp} / ${G.maxHp}`,
    });

  function collection(rowY: number, label: string, value: string, kind: 'deck' | 'relics') {
    const lit = hover(x + 16, rowY, w - 32, 36);
    panel(x + 16, rowY, w - 32, 36, { radius: 6, fill: lit ? C.panelHi : PRESS.groove, stroke: lit ? C.lineHi : C.line });
    text(label, x + 28, rowY + 18, { size: 14, color: lit ? C.ink : C.ink2 });
    text(value, x + w - 48, rowY + 18, { size: 13, color: C.dim, align: 'right' });
    drawArtIcon('forward', x + w - 32, rowY + 18, 13, lit ? C.gold : C.dim);
    onClick(x + 16, rowY, w - 32, 36, () => { G.panel = { k: kind }; }, `查看${label}`);
  }
  collection(y + 80, '牌组', `${G.deck.length} 张`, 'deck');
  collection(y + 124, '宝物', `${G.powers.length} 件`, 'relics');
  preview.forEach((id, i) => {
    const ex = x + 20 + (i % 3) * 88;
    const ey = y + 176 + Math.floor(i / 3) * 20;
    drawPowerIcon(ex, ey - 8, 16, id);
    text(POWER_BY_ID[id].name, ex + 20, ey, { size: 11, color: C.ink2, maxW: 64 });
  });

  // ── 五幕进度 ─────────────────────────────────────────────
  // 只给当前幕画进度，已完成的幕用勾标记；未来的幕不画空槽。
  if (review) {
    text('复习挑战', x + 20, sy, { size: 13, color: C.dim, weight: 600 });
    const finished = G.pos ? G.pos.r + 1 : 0;
    text(`${finished} / ${G.map.length} 层`, x + w - 22, sy, { size: 12, color: C.dim, align: 'right' });
    bar(x + 20, sy + 16, w - 40, 7, finished / G.map.length, C.gold);
  } else text('全塔', x + 20, sy, { size: 13, color: C.dim, weight: 600 });
  if (!review) STAGES.forEach((s, i) => {
    const ry = sy + 16 + i * 36;
    const now = s.i === G.stage;
    const done = s.i < G.stage;
    if (now) {
      roundRect(x + 14, ry - 4, w - 28, 34, 8);
      g.fillStyle = withAlpha(s.color, 0.12);
      g.fill();
    }
    text(`${s.i}`, x + 28, ry + 12, { size: 13, color: now ? s.color : C.dim, weight: 600 });
    text(s.name, x + 48, ry + 12, { size: 13, color: now ? C.ink : C.ink2, weight: now ? 600 : 400 });
    if (done) drawArtIcon('check', x + w - 28, ry + 12, 14, C.dim);
    if (now) {
      const step = G.pos ? G.pos.r + 1 : 1;
      text(`${step} / ${STAGE_ROWS}`, x + w - 24, ry + 12, { size: 11, align: 'right', color: s.color });
      const bw = w - 72;
      g.fillStyle = C.line;
      g.fillRect(x + 48, ry + 23, bw, 2);
      g.fillStyle = withAlpha(s.color, 0.8);
      g.fillRect(x + 48, ry + 23, bw * step / STAGE_ROWS, 2);
    }
  });

  // 图例
  g.beginPath();
  g.moveTo(x + 20, ly);
  g.lineTo(x + w - 20, ly);
  g.strokeStyle = C.line;
  g.lineWidth = 1;
  g.stroke();
  text('节点', x + 20, ly + 22, { size: 12, color: C.dim, weight: 600 });
  const kinds: Array<keyof typeof NODE_META> = ['fight', 'elite', 'rest', 'event', 'shop', 'boss'];
  kinds.forEach((k, i) => {
    const cx = x + 32 + (i % 3) * 88;
    const cy = ly + 48 + Math.floor(i / 3) * 28;
    // 图例必须和地图上用同一套轮廓：否则"六边形是精英"这件事在图上认得出，
    // 在图例里查不到。形状先于颜色，图例是它唯一的说明书。
    platePath(k, cx, cy, 12);
    g.fillStyle = 'rgba(10,12,18,.9)';
    g.fill();
    g.strokeStyle = withAlpha(NODE_META[k].color, 0.7);
    g.lineWidth = 1.3;
    if (k === 'event') g.setLineDash([4, 4]);
    g.stroke();
    g.setLineDash([]);
    glyph(k, cx, cy, 16, NODE_META[k].color);
    text(NODE_META[k].k, cx + 20, cy, { size: 12, color: C.ink2 });
  });
}
