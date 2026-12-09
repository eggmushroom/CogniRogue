import { viewport, VW } from '../gfx/canvas';
import { ARCHIVE, C, FONT_NUM, FONT_TITLE } from '../gfx/theme';
import { bar, iconAction, paperLabel, text } from '../gfx/ui';
import { paperFace, paperSurface } from '../gfx/foreground';
import { homeStart } from '../gfx/home-ui';
import { drawArtIcon } from '../gfx/art/icons';
import { drawTitleWordmark } from '../gfx/title-wordmark';
import { hover, onClick } from '../input';
import { G } from '../core/infra';
import { resumeRun, runSaveInfo } from '../core/journey';
import { bankProgress, sourceBank } from '../core/library';
import { growthLevel } from '../core/cards/pack';

// Visual polish informed by Unslop by Damir Sokolovsky (CC BY 4.0).

export function drawTitle(openSettings: () => void, openPack?: () => void) {
  const cx = VW / 2;
  drawTitleWordmark(cx, 114);

  const startNew = () => { G.panel = { k: 'boon' }; };
  const save = runSaveInfo();
  if (save) {
    homeStart(cx, 348, '继续这一局', resumeRun,
      `${save.stageName} · 第 ${save.floor} 层 · ${save.hp}/${save.maxHp} 生命`);
    drawNewRunLink(cx, 450, startNew);
  } else {
    homeStart(cx, 348, '开始游戏', startNew);
  }

  drawArchive(cx, 528, openPack);
  const right = viewport.x + viewport.w;
  iconAction(right - 72, viewport.y + 22, 48, 44, 'settings', '设置', openSettings);
  text('v0.3.0 · MIT License', right - 40, viewport.y + viewport.h - 28, { size: 12, color: C.faint, align: 'right' });
}

function drawNewRunLink(cx: number, y: number, run: () => void) {
  const w = 168, h = 40;
  const x = cx - w / 2;
  const lit = hover(x, y, w, h);
  if (lit) paperFace(x, y, w, h, ARCHIVE.hover, ARCHIVE.edge);
  text('开始新的一局', cx, y + h / 2, {
    size: 19, weight: 600, family: FONT_TITLE, align: 'center', color: lit ? C.ink : C.ink2,
  });
  onClick(x, y, w, h, run, '开始新的一局');
}

function drawArchive(cx: number, y: number, openPack?: () => void) {
  const w = 720, h = 172;
  const x = cx - w / 2;
  const bankW = 430;
  const gap = 20;
  const growthX = x + bankW + gap;
  const growthW = w - bankW - gap;
  const left = x + 24;
  const right = x + w - 24;
  const bankEnd = x + bankW - 24;
  const bank = sourceBank();
  const progress = bankProgress(bank);
  const level = growthLevel();
  const bankLit = !!openPack && hover(x, y, bankW, h);
  const growthLit = hover(growthX, y, growthW, h);
  paperSurface(x, y, bankW, h, bankLit ? ARCHIVE.hover : ARCHIVE.panel);
  paperSurface(growthX, y, growthW, h, growthLit ? ARCHIVE.hover : ARCHIVE.panel);

  paperLabel('题库', left, y + 36, 21, bankW - 80, bankLit);
  text(bank.name, left, y + 76, { size: 19, color: C.ink2, maxW: bankEnd - left });
  text('已掌握', left, y + 110, { size: 17, color: C.dim });
  text(`${progress.mastered} / ${progress.total}`, bankEnd, y + 110, {
    size: 20, weight: 600, family: FONT_NUM, color: C.gold, align: 'right',
  });
  const bw = bankEnd - left;
  const pct = progress.total ? progress.mastered / progress.total : 0;
  bar(left, y + 128, bw, 7, pct > 0 ? Math.max(6 / bw, pct) : 0, C.gold);
  if (progress.answers > 0) {
    text(`累计作答 ${progress.answers} 次`, left, y + 148, { size: 16, color: C.dim, maxW: bw - 112 });
    text(`正确率 ${Math.round(progress.ok / progress.answers * 100)}%`, bankEnd, y + 148,
      { size: 16, color: C.dim, align: 'right' });
  }
  if (openPack) {
    drawArtIcon('forward', bankEnd - 8, y + 36, 22, bankLit ? C.gold : C.dim);
    onClick(x, y, bankW, h, openPack, '题库');
  }

  const gx = growthX + 24;
  paperLabel('成长档案', gx, y + 36, 21, growthW - 80, growthLit);
  drawArtIcon('forward', right - 8, y + 36, 22, growthLit ? C.gold : C.dim);
  text(`Lv. ${level.level}`, gx, y + 92, { size: 30, family: FONT_NUM, weight: 600, color: C.gold });
  text(`${level.xp} XP`, gx, y + 128, { size: 18, family: FONT_NUM, color: C.ink2 });
  onClick(growthX, y, growthW, h, () => { G.panel = { k: 'growth' }; }, '成长档案');
}
