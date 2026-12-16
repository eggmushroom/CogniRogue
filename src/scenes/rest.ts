import { cardPickSlots, openCardPick, restHeal, restWanted } from '../core/journey';
import { G } from '../core/infra';
import { g, viewport } from '../gfx/canvas';
import { cutOutline } from '../gfx/foreground';
import { reduceMotion } from '../gfx/motion';
import { C, FONT_TITLE, PRINT, tone, withAlpha } from '../gfx/theme';
import { drawArtIcon } from '../gfx/art/icons';
import { cutRule, text } from '../gfx/ui';
import { menuFace } from './overlay/common';
import { stud, workbench } from './overlay/workbench';
import { hover, onClick, pointer } from '../input';

const WIDTH = 446;
const HEIGHT = 130;
const GAP = 14;
const TOP = 280;
const ART_W = 180;
const ART_H = HEIGHT - 16;
const COPY_X = 210;

const choices = [
  { title: '休息', label: '休息', paint: drawCharger, wall: '#354d47', run: restHeal },
  { title: '精炼', label: '精炼一张卡', paint: drawRefinery, wall: '#5b4034', run: () => openCardPick('up', { k: 'rest' }) },
  { title: '遗忘', label: '遗忘', paint: drawDisassembly, wall: '#494452', run: () => openCardPick('rm', { k: 'rest' }) },
] as const;
const lift = choices.map(() => 0);

export function drawRestScene(dt: number) {
  if (G.panel.k !== 'rest') {
    lift.fill(0);
    return;
  }

  const refineCount = cardPickSlots('up').length;
  const canRefine = refineCount > 0;
  const canForget = cardPickSlots('rm').length > 0;
  const healing = Math.min(restWanted(), G.maxHp - G.hp);
  const descriptions = [
    healing ? `回复 ${healing} 点生命` : '生命已满',
    canRefine ? `${refineCount} 张可精炼` : '没有可精炼的卡牌',
    canForget ? '移除一张卡牌' : '至少保留四张牌',
  ];
  const available = [true, canRefine, canForget];
  const x = Math.min(946, viewport.x + viewport.w - WIDTH - 92);
  workbench(x - 26, TOP - 96, WIDTH + 52, 3 * HEIGHT + GAP * 2 + 124, '营地', 'campfire', { exit: null, pad: 32 });
  const still = reduceMotion();
  choices.forEach((choice, i) => {
    const y = TOP + i * (HEIGHT + GAP);
    const enabled = available[i];
    const hot = enabled && hover(x, y - 4, WIDTH, HEIGHT + 8);
    const pressed = hot && pointer.down && pointer.dragDist < 8;
    const target = hot ? 1 : 0;
    lift[i] = still ? target : target + (lift[i] - target) * Math.exp(-22 * dt);
    const offset = still ? 0 : -4 * lift[i] + (pressed ? 2 : 0);

    g.save();
    g.translate(x, y + offset);
    g.save();
    if (!enabled) g.globalAlpha *= .64;
    menuFace(0, 0, WIDTH, HEIGHT, hot);
    g.translate(8, 8);
    g.beginPath();
    cutOutline(g, 0, 0, ART_W, ART_H);
    g.clip();
    // The three actions share one quiet camp palette; the scene illustration
    // carries their material distinction instead of giving each row a new UI color.
    g.fillStyle = tone(choice.wall, hot ? .08 : 0);
    g.fillRect(0, 0, ART_W, ART_H);
    line([0, 78, 180, 78], withAlpha(PRINT.ink, .65), 2);
    g.fillStyle = withAlpha(PRINT.ink, .25);
    g.fillRect(0, 80, 180, 28);
    line([0, 92, 180, 92, 180, 102, 0, 102], withAlpha(PRINT.ink, .26));
    for (const x of [9, 23, 146, 160, 174]) {
      line([x, 35, x - 8, 60], withAlpha(PRINT.parchment, .1));
    }
    choice.paint();
    g.restore();

    for (const py of [18, HEIGHT - 18]) stud(188, py);
    text(choice.title, COPY_X, 43, {
      size: 25, family: FONT_TITLE, weight: 700, color: enabled ? C.ink : C.dim,
    });
    cutRule(COPY_X, 66, 164, PRINT.brass, hot ? .68 : .38);
    text(descriptions[i], COPY_X, 92, { size: 17, color: enabled ? C.ink2 : C.dim, maxW: 184 });
    if (enabled) drawArtIcon('forward', WIDTH - 32, HEIGHT / 2, 24, hot ? PRINT.brass : C.ink2);
    g.restore();
    if (enabled) onClick(x, y - 4, WIDTH, HEIGHT + 8, choice.run, choice.label);
  });
}

function trace(points: number[]) {
  g.beginPath();
  g.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) g.lineTo(points[i], points[i + 1]);
}

function piece(points: number[], fill: string) {
  trace(points);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.strokeStyle = PRINT.ink;
  g.lineWidth = 1.7;
  g.stroke();
}

function line(points: number[], color: string, width = 1) {
  trace(points);
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

function drawCharger() {
  const [dark, shadow, metal, edge] = PRINT.jade;
  // 倾斜的充电座，底托、触点和电缆沿同一个角度落在桌面上。
  line([23, 81, 31, 88, 43, 88, 63, 76, 72, 65], PRINT.ink, 5);
  line([23, 80, 31, 86, 43, 86, 63, 75], shadow, 2);
  piece([45, 79, 68, 64, 130, 64, 149, 77, 146, 88, 53, 91, 45, 86], dark);
  piece([45, 79, 69, 66, 131, 66, 149, 77, 134, 82, 55, 85], metal);
  piece([61, 69, 79, 24, 125, 24, 136, 33, 118, 74, 73, 78], dark);
  piece([61, 69, 79, 24, 125, 24, 108, 69], edge);
  piece([72, 62, 84, 32, 114, 32, 102, 62], shadow);
  piece([96, 36, 84, 48, 93, 48, 86, 58, 104, 45, 95, 45, 101, 36], PRINT.parchment);
  line([80, 26, 121, 26], PRINT.parchment);
  line([56, 82, 72, 81], edge, 2);
  line([116, 84, 136, 83], PRINT.ward, 2);
  line([65, 83, 64, 87, 90, 87], PRINT.ink, 1.4);
}

function drawRefinery() {
  const [dark, shadow, metal, edge] = PRINT.bronze;
  // 压印台上保留一张露出边缘的卡纸，压头与卡纸的轴线对齐。
  piece([38, 81, 53, 71, 123, 71, 142, 82, 140, 91, 43, 91], dark);
  piece([38, 81, 53, 70, 123, 70, 142, 82, 108, 84, 43, 85], metal);
  piece([55, 77, 67, 64, 112, 64, 126, 76, 113, 80], PRINT.parchment);
  line([66, 75, 91, 75], edge, 1.4);
  piece([49, 72, 49, 28, 61, 17, 114, 17, 125, 26, 125, 70, 114, 70, 114, 37, 61, 37, 61, 71], shadow);
  piece([49, 28, 61, 17, 114, 17, 125, 26, 115, 31, 60, 31], edge);
  line([53, 34, 53, 68], metal, 2);
  line([119, 38, 119, 65], metal, 2);
  piece([80, 28, 97, 28, 97, 53, 105, 58, 105, 64, 72, 64, 72, 58, 80, 53], dark);
  line([84, 39, 84, 52], edge, 3);
  line([99, 42, 134, 25, 145, 25], PRINT.ink, 6);
  line([99, 41, 134, 24, 145, 24], metal, 2);
  piece([136, 21, 150, 22, 150, 28, 136, 28], edge);
  line([75, 62, 102, 62], PRINT.brass, 2);
}

function drawDisassembly() {
  const [dark, shadow, metal, edge] = PRINT.plum;
  // 两片卡纸的切口彼此呼应，撕开的印线顺着缺口断开。
  piece([32, 82, 63, 70, 113, 71, 147, 85, 144, 91, 47, 92], dark);
  piece([32, 82, 63, 70, 113, 71, 147, 85, 116, 88, 43, 88], shadow);
  piece([46, 71, 62, 22, 91, 27, 82, 37, 91, 45, 76, 52, 81, 62, 65, 65, 67, 78], '#ccb99b');
  piece([95, 26, 125, 31, 141, 73, 113, 84, 101, 79, 104, 67, 91, 63, 99, 54, 94, 46, 103, 40], PRINT.parchment);
  line([54, 67, 66, 29, 81, 32], metal, 1.3);
  line([106, 34, 120, 37, 131, 70, 114, 77], metal, 1.3);
  line([64, 48, 77, 52, 70, 57, 60, 54], shadow, 2);
  line([104, 54, 117, 53, 121, 61, 108, 66], shadow, 2);
  piece([84, 68, 93, 71, 89, 79, 81, 76], edge);
  piece([90, 82, 96, 81, 101, 85, 94, 89], metal);
}
