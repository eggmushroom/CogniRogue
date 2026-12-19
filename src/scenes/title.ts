import { viewport, VW } from '../gfx/canvas';
import { C, FONT_NUM, FONT_TITLE, PRINT } from '../gfx/theme';
import { action, bar, iconAction, text } from '../gfx/ui';
import { holding } from '../gfx/controls';
import { archiveCover } from '../gfx/art/archive';
import { reduceMotion } from '../gfx/motion';
import { homeStart } from '../gfx/home-ui';
import { drawArtIcon } from '../gfx/art/icons';
import { drawTitleWordmark } from '../gfx/title-wordmark';
import { hover, onClick } from '../input';
import { G } from '../core/infra';
import { resumeRun, runSaveStatus } from '../core/journey';
import { bankProgress, sourceBank } from '../core/library';
import { growthLevel } from '../core/cards/pack';

// Visual polish informed by Unslop by Damir Sokolovsky (CC BY 4.0).

export function drawTitle(openSettings: () => void, openPack?: () => void) {
  const cx = VW / 2;
  drawTitleWordmark(cx, 114);

  const startNew = () => { G.panel = { k: 'boon' }; };
  const status = runSaveStatus();
  if (status.state === 'ready') {
    const save = status.info;
    homeStart(cx, 348, '继续这一局', resumeRun,
      `${save.stageName} · 第 ${save.floor} 层 · ${save.hp}/${save.maxHp} 生命`);
    action(cx - 106, 456, 212, 42, '开始新的一局', startNew, 'ghost', { size: 18 });
  } else if (status.state !== 'empty') {
    homeStart(cx, 348, '重新读取存档', () => location.reload(),
      status.state === 'invalid' ? '存档格式异常，已保留原数据' : '存档暂时无法读取，请检查浏览器存储权限');
    action(cx - 106, 456, 212, 42, '开始新的一局', startNew, 'ghost', { size: 18 });
  } else {
    homeStart(cx, 348, '开始游戏', startNew);
  }

  drawArchive(cx, 528, openPack);
  const right = viewport.x + viewport.w;
  iconAction(right - 72, viewport.y + 22, 48, 44, 'settings', '设置', openSettings);
}


function drawArchive(cx: number, y: number, openPack?: () => void) {
  const bankW = 466, growthW = 336, gap = 28, h = 190;
  const x = cx - (bankW + growthW + gap) / 2;
  const gx = x + bankW + gap;
  const bank = sourceBank();
  const progress = bankProgress(bank);
  const level = growthLevel();
  const bankLit = !!openPack && hover(x, y, bankW, h);
  const growthLit = hover(gx, y, growthW, h);
  const lift = (lit: boolean) => lit && !reduceMotion() ? holding(lit) ? 1 : 5 : 0;
  const by = y - lift(bankLit);
  const gy = y - lift(growthLit);
  archiveCover(x, by, true, bankLit);
  archiveCover(gx, gy, false, growthLit);

  const left = x + 202, right = x + bankW - 42;
  const bw = right - left;
  const heading = { size: 25, weight: 700, family: FONT_TITLE, color: '#ffebbf' };
  const small = { size: 16, color: '#e1d5be' };
  text('题库', left, by + 38, heading);
  text(bank.name, left, by + 73, { size: 20, color: '#f2e9ce', maxW: bw });
  text('已掌握', left, by + 107, small);
  text(`${progress.mastered} / ${progress.total}`, right, by + 106, {
    size: 20, weight: 600, family: FONT_NUM, color: C.numRule, align: 'right', maxW: bw - 58,
  });
  const pct = progress.total ? progress.mastered / progress.total : 0;
  bar(left, by + 124, bw, 7, pct > 0 ? Math.max(6 / bw, pct) : 0, C.gold);
  if (progress.answers > 0) {
    text(`作答 ${progress.answers} 次`, left, by + 147, { ...small, maxW: bw - 101 });
    text(`正确率 ${Math.round(progress.ok / progress.answers * 100)}%`, right, by + 147,
      { ...small, align: 'right' });
  }
  if (openPack) {
    drawArtIcon('forward', right - 6, by + 38, 25, bankLit ? C.numRule : PRINT.parchment);
    onClick(x, y, bankW, h, openPack, '题库');
  }

  text('成长档案', gx + 112, gy + 62, heading);
  drawArtIcon('forward', gx + 288, gy + 62, 25, growthLit ? C.numRule : PRINT.parchment);
  text(`Lv. ${level.level}`, gx + 112, gy + 110, { size: 28, family: FONT_NUM, weight: 700, color: C.numRule });
  text(level.next ? `${level.xp} / ${level.next.xp} XP` : `${level.xp} XP`, gx + 112, gy + 145,
    { size: 19, family: FONT_NUM, color: '#f2e9ce', maxW: 185 });
  onClick(gx, y, growthW, h, () => { G.panel = { k: 'growth' }; }, '成长档案');
}
