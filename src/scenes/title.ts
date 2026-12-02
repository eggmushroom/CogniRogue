import { VH, VW } from '../gfx/canvas';
import { C, PRESS, FONT_TITLE } from '../gfx/theme';
import { action, bar, cutRule, panel, text } from '../gfx/ui';
import { drawArtIcon } from '../gfx/art/icons';
import { hover, onClick } from '../input';
import { G } from '../core/infra';
import { resumeRun, runSaveInfo } from '../core/journey';
import { bankProgress, countQuestions, sourceBank } from '../core/library';
import { growthLevel } from '../core/cards/pack';

// Visual polish informed by Unslop by Damir Sokolovsky (CC BY 4.0).

/**
 * 世界层：只画标题、入口、学习进度和它们的热区；书架由 layers.ts 的背景层统一画。
 *
 * 首页只回答三件事：**接着打还是开新的**、**这些题是哪来的**、**我学到哪了**。
 * 本机服务可用时，题库名放在管理入口里；离线时只显示当前内置题库。
 *
 * 玩法说明没有消失，它搬进了「设置」：那是一页说明，不是每天要按的东西。
 */
export function drawTitle(openSettings: () => void, openPack?: () => void) {
  const cx = VW / 2;

  panel(cx - 24, 126, 48, 48, { r: 1, fill: PRESS.vermilion, stroke: C.gold });
  drawArtIcon('book', cx, 150, 28, C.ink);
  cutRule(cx - 146, 150, 100, C.gold);
  cutRule(cx + 46, 150, 100, C.gold);

  text('COGNIROGUE', cx, 236, {
    size: 96, weight: 700, align: 'center', color: C.ink, family: FONT_TITLE,
  });

  cutRule(cx - 230, 295, 460, C.gold, 0.68);

  const bw = 460;
  const bx = cx - bw / 2;
  const bh = 64;

  /*
   * 有断点时整列上提，并在「继续」和「题库」之间插一行小字「开始新的一局」。
   *
   * 100 层的一局接近一小时，首页上「继续」比「开始」更常用；反过来，一旦按错
   * 「开始新的一局」，代价不是十分钟，是整座塔 —— 所以它是小字，不是按钮。
   */
  const save = runSaveInfo();
  let by: number;
  if (save) {
    action(bx, 352, bw, bh, '继续这一局', () => { resumeRun(); }, 'primary', {
      size: 23, sub: `${save.stageName} · 第 ${save.floor} 层 · ${save.hp}/${save.maxHp} 生命`,
    });
    drawNewRunLink(432);
    by = 448;
  } else {
    action(bx, 388, bw, bh, '开始游戏', () => { G.panel = { k: 'boon' }; }, 'primary', { size: 23 });
    by = 468;
  }

  const src = sourceBank();
  const bankLabel = `${src.name} · ${countQuestions(src)} 道题 / ${Object.keys(src.byTopic).length} 个主题`;
  if (openPack) action(bx, by, bw, bh, '题库', openPack, 'ghost', { size: 21, sub: bankLabel });
  else text(bankLabel, cx, by + bh / 2, { size: 15, align: 'center', color: C.dim, maxW: bw });
  action(bx, by + 80, bw, bh, '设置', openSettings, 'ghost', {
    size: 21, sub: openPack ? '玩法说明 · 出题模型' : '玩法说明 · 游戏音效',
  });

  // 进度条的位置两种版式一致：多了一个断点，它不该跟着往下跳
  drawProgress(664);
  const progress = growthLevel();
  action(bx, 736, bw, 60, '成长档案', () => { G.panel = { k: 'growth' }; }, 'ghost', {
    size: 18, sub: `${progress.level ? `Lv. ${progress.level}` : '初始'} · ${progress.xp} XP`,
  });

  // 版本和许可合成右下角一行。技术栈对玩家没有意义，读源码的人看 README。
  text('v0.2.1 · MIT License', VW - 40, VH - 28, { size: 12, color: C.faint, align: 'right' });
}

/**
 * 「开始新的一局」：一行小字，不是按钮。它会丢掉断点，所以不配和「继续」抢注意力。
 */
function drawNewRunLink(y: number) {
  const w = 160;
  const x = VW / 2 - w / 2;
  const hv = hover(x, y - 16, w, 24);
  text('开始新的一局', VW / 2, y, { size: 13, align: 'center', color: hv ? C.gold : C.dim });
  onClick(x, y - 16, w, 24, () => { G.panel = { k: 'boon' }; }, '开始新的一局');
}

/**
 * 学到哪了：已掌握的题从学习题池移出，首页累计显示这个进度。
 * 一个学习游戏，首页上一眼看到自己攒了多少，比知道题库有几百道题重要得多。
 */
function drawProgress(y: number) {
  const w = 460;
  const x = VW / 2 - w / 2;
  const p = bankProgress();
  const rate = p.answers ? Math.round((p.ok / p.answers) * 100) : 0;

  text(`已掌握 ${p.mastered} / ${p.total} 题`, x, y, { size: 13, weight: 600, color: C.ink2 });
  if (p.answers) {
    text(`正确率 ${rate}%`, x + w, y, { size: 13, color: C.dim, align: 'right' });
  }

  bar(x, y + 13, w, 8, p.total && p.mastered ? Math.max(8 / w, p.mastered / p.total) : 0, C.gold);

  text(p.answers ? `累计 ${p.answers} 次答题` : '还没答过题', x, y + 42, {
    size: 12, color: C.faint,
  });
}
