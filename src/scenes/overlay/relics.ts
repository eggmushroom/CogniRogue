import { G } from '../../core/infra';
import { POWER_BY_ID } from '../../core/model';
import type { Panel, PowerDef } from '../../core/model';
import { drawPowerIcon } from '../../gfx/art/powers';
import { fillViewport, g, VH, viewport, VW, withContext, wrapText } from '../../gfx/canvas';
import { cardStock, paperFace } from '../../gfx/foreground';
import { C, CARD_PAPER, font, FONT_TITLE, PRINT, withAlpha } from '../../gfx/theme';
import { cutRule, text } from '../../gfx/ui';
import { hover, onBlock, onClick, onDismiss } from '../../input';
import { drawExitControl } from '../exit-control';
import { panelExit } from '../navigation';
import { overflowAffordance, PANEL_W, scrollArea } from './common';

type RelicPanel = Extract<Panel, { k: 'relics' }>;

export const RELIC_SCOPE: Record<PowerDef['scope'], string> = {
  always: '持有时生效',
  fight: '每场一次',
  stage: '每幕一次',
  run: '每局一次',
  instant: '获得时结算',
};

/** 战斗结束后 onceUsed 要到下一场开局才清空，地图上不沿用上一场的状态。 */
export function relicSpent(p: PowerDef) {
  switch (p.scope) {
    case 'fight': return G.screen === 'battle' && G.onceUsed[p.id] ? '本场已触发' : '';
    case 'stage': return G.onceStage[p.id] ? '本幕已触发' : '';
    case 'run': return G.onceRun[p.id] ? '本局已触发' : '';
    default: return '';
  }
}

/** 两句都放得下时，把触发条件和结果各排一行，避免只剩「格挡」等尾词。 */
export function relicEffectLines(effect: string, width: number) {
  const lines = wrapText(effect, width);
  if (lines.length !== 2) return lines;
  const split = effect.search(/[，：]/);
  if (split < 0) return lines;
  const clauses = [effect.slice(0, split + 1), effect.slice(split + 1)];
  return clauses.every(s => g.measureText(s).width <= width) ? clauses : lines;
}

// 用插画本身的透明轮廓裁出纸白。仅保留当前一件，逐帧绘制不重复扩边。
let specimen: { id: PowerDef['id']; paper: HTMLCanvasElement } | undefined;
function specimenPrint(id: PowerDef['id']) {
  if (specimen?.id === id) return specimen.paper;
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = 256;
  const mask = stamp.getContext('2d')!;
  withContext(mask, () => drawPowerIcon(16, 16, 224, id));
  const paper = document.createElement('canvas');
  paper.width = paper.height = 256;
  const ctx = paper.getContext('2d')!;
  // 纸边跟随剪影，保留镂空，不给所有宝物套同一个外框。
  for (let i = 0; i < 24; i++) {
    const a = i * Math.PI / 12;
    ctx.drawImage(stamp, 5 * Math.cos(a), 5 * Math.sin(a));
  }
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#f4eddd';
  ctx.fillRect(0, 0, 256, 256);
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(stamp, 0, 0);
  specimen = { id, paper };
  return paper;
}

function drawSpecimen(p: PowerDef, cx: number, cy: number) {
  g.save();
  g.translate(cx, cy);
  g.rotate(-.055);
  g.shadowColor = withAlpha(CARD_PAPER.ink, .48);
  g.shadowBlur = 5;
  g.shadowOffsetX = 3;
  g.shadowOffsetY = 5;
  g.drawImage(specimenPrint(p.id), -128, -128);
  g.restore();
}

export function drawRelicDetail(p: PowerDef, panel: RelicPanel) {
  const exit = panelExit();
  const w = 448, cx = VW / 2, x = cx - w / 2;
  const spent = panel.from ? '' : relicSpent(p);
  g.save();
  g.font = font(22, 600);
  const effect = relicEffectLines(p.card, w - 72);
  g.font = font(17);
  const note = p.desc ? wrapText(p.desc, w - 80) : [];
  const h = 374 + effect.length * 32 + (note.length ? 32 + note.length * 26 : 0) + 62;
  const y = (VH - h) / 2;
  g.fillStyle = withAlpha(C.void, .79);
  fillViewport();
  onDismiss(viewport.x, viewport.y, viewport.w, viewport.h, () => exit?.run(), '收起宝物');
  onBlock(x, y, w, h);
  g.save();
  g.translate(cx, VH / 2);
  g.rotate(-.035);
  paperFace(-w / 2, -h / 2 + 5, w, h, CARD_PAPER.junk, CARD_PAPER.edge, 3, true);
  g.restore();
  cardStock(x, y, w, h, CARD_PAPER.lit, CARD_PAPER.edge, CARD_PAPER.muted);
  drawExitControl(x, y, w, exit);
  text(p.name, cx, y + 48, { size: 32, family: FONT_TITLE, weight: 700, align: 'center', color: CARD_PAPER.ink });
  text([RELIC_SCOPE[p.scope], spent].filter(Boolean).join(' · '), cx, y + 84,
    { size: 17, align: 'center', weight: 600, color: C.numDmg });
  drawSpecimen(p, cx, y + 218);
  cutRule(x + 46, y + 333, w - 92, CARD_PAPER.brass, .46);
  let lineY = y + 360;
  for (const line of effect) {
    text(line, cx, lineY, { size: 22, weight: 600, align: 'center', color: CARD_PAPER.ink });
    lineY += 32;
  }
  if (note.length) {
    cutRule(cx - 36, lineY + 1, 72, CARD_PAPER.attack, .65);
    lineY += 32;
    for (const line of note) {
      text(line, cx, lineY, { size: 17, align: 'center', color: CARD_PAPER.body });
      lineY += 26;
    }
  }
  const footer = y + h - 42;
  const lit = hover(cx - 82, footer - 20, 164, 40);
  paperFace(cx - 82, footer - 20, 164, 40, lit ? CARD_PAPER.attack : PRINT.paper[1], CARD_PAPER.edge, 2, true);
  text(`全部宝物 · ${(panel.from?.powers ?? G.powers).length}`, cx, footer,
    { size: 17, align: 'center', weight: 600, color: CARD_PAPER.hi });
  onClick(cx - 82, footer - 20, 164, 40, () => { G.panel = { k: 'relics', from: panel.from }; }, '全部宝物');
  g.restore();
}

function drawRelicItem(p: PowerDef, x: number, y: number, w: number) {
  g.save();
  drawPowerIcon(x + 12, y + 8, 68, p.id);
  text(p.name, x + 92, y + 30, { size: 21, weight: 700, family: FONT_TITLE, color: CARD_PAPER.ink });
  text(RELIC_SCOPE[p.scope], x + 92, y + 53, { size: 14, color: C.numDmg });
  g.font = font(16);
  const lines = wrapText(p.card, w - 32);
  const effectY = y + 84;
  lines.forEach((ln, i) => text(ln, x + 16, effectY + i * 20, { size: 16, color: CARD_PAPER.body }));
  g.restore();
}

export function drawRelicList(panel: RelicPanel) {
  const ids = panel.from?.powers ?? G.powers;
  const w = PANEL_W.stage, pad = 40, gap = 14, cols = 3;
  const hItem = 156, wList = w - pad * 2;
  const wItem = (wList - gap * (cols - 1)) / cols;
  const contentH = ids.length ? Math.ceil(ids.length / cols) * (hItem + gap) - gap : 0;
  // 面板跟着内容收高：两三件宝物不该撑出一整屏空白；装不下时仍然是满高 + 滚动。
  const h = ids.length ? Math.min(722, 132 + contentH + 34) : 300;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  cardStock(x, y, w, h, CARD_PAPER.lit, CARD_PAPER.edge, CARD_PAPER.muted);
  const exit = panelExit();
  drawExitControl(x, y, w, exit);
  text('本局宝物', x + (exit?.kind === 'back' ? 80 : pad), y + 51,
    { size: 27, family: FONT_TITLE, weight: 700, color: CARD_PAPER.ink });
  cutRule(x + pad, y + 111, w - pad * 2, CARD_PAPER.brass, .6);
  if (!ids.length) {
    text('还没有宝物。击败精英、过幕首领，或在商店购买。', VW / 2, y + 132 + (h - 166) / 2,
      { size: 17, color: CARD_PAPER.body, align: 'center' });
    return;
  }
  const view = scrollArea(x + pad, y + 132, wList, h - 166, contentH, 'owned-relics');
  ids.forEach((id, i) => {
    const iy = view.y + Math.floor(i / cols) * (hItem + gap);
    if (iy + hItem < view.y0 || iy > view.y0 + view.h) return;
    const ix = view.x + i % cols * (wItem + gap);
    const hitY = Math.max(iy, view.y0);
    const hitH = Math.min(iy + hItem, view.y0 + view.h) - hitY;
    if (hover(ix, hitY, wItem, hitH)) {
      paperFace(ix + 2, iy + 2, wItem - 4, hItem - 6, CARD_PAPER.hi, CARD_PAPER.edge, 2, true);
    }
    drawRelicItem(POWER_BY_ID[id], ix, iy, wItem);
    onClick(ix, hitY, wItem, hitH, () => {
      G.panel = { ...panel, focus: { id, viaList: true } };
    }, '查看宝物详情', i);
  });
  view.restore();
  overflowAffordance(view, x + pad, wList, { fill: CARD_PAPER.lit });
}
