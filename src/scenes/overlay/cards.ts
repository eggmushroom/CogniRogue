import { VH, VW } from '../../gfx/canvas';
import { C } from '../../gfx/theme';
import { hudMark } from '../../gfx/art/run-hud';
import { legend, workbench } from './workbench';
import { action, BTN_H, drawCard, text } from '../../gfx/ui';
import { drawArtIcon } from '../../gfx/art/icons';
import { playBattleSound } from '../../gfx/battle-audio';
import { hover, onClick } from '../../input';
import { G } from '../../core/infra';
import { defOf, isUpgraded, upgradedId } from '../../core/cards';
import { planStrike } from '../../core/combat/preview';
import {
  cancelPreview, cardPickSlots, copyPickedCard, forgetCard, previewUpgrade,
  upgradeCard,
} from '../../core/journey';
import type { Panel } from '../../core/model';
import { menuFrame, overflowAffordance, PANEL_W, resetScroll, scrollArea } from './common';

type CardPickPanel = Extract<Panel, { k: 'cardpick' }>;
let lastPick: CardPickPanel | undefined;

/** 同一面板内从精炼预览返回时保留滚动位置，重新打开则从头开始。 */
export function drawCardPick(panel: CardPickPanel) {
  const { mode, pick } = panel;
  if (lastPick !== panel) {
    resetScroll('cardpick');
    lastPick = panel;
  }
  if (mode === 'up' && pick !== undefined) { drawUpPreview(pick); return; }
  const copy = mode === 'copy';
  const pending = G.pendingCost;

  // 每一份副本单独一格；精炼按张，`i`（牌组下标）才是身份。
  const items = cardPickSlots(mode)
    .map(i => ({ id: G.deck[i], i, d: defOf(G.deck[i]) }))
    .sort((a, b) => a.d.name.localeCompare(b.d.name) || a.i - b.i);

  // 空态没有网格可摆，用窄一档的面板。
  const w = items.length ? PANEL_W.wide : PANEL_W.narrow;

  // 初始牌组能放进两排，不用滚动。
  const cols = 5;
  const cw = 196;
  const ch = 248;
  const gapx = 26;
  const gapy = 32;
  const totalW = cols * cw + (cols - 1) * gapx;
  const rows = Math.ceil(items.length / cols);
  const gridH = items.length ? rows * (ch + gapy) - gapy : 0;
  // 面板跟着内容收高：可选的牌不足两排时不撑满，空态只留一行字的高度。
  const gridTop = pending ? 130 : 106;
  const bottomPad = 28;
  const h = items.length ? Math.min(740, gridTop + gridH + bottomPad) : 300;
  const x = (VW - w) / 2;
  const y = 90 + (740 - h) / 2;
  const visibleCols = Math.min(cols, items.length);
  const gx0 = x + (w - totalW + (cols - visibleCols) * (cw + gapx)) / 2;
  workbench(x, y, w, h,
    mode === 'up' ? '精炼卡牌' : copy ? '复制卡牌' : '遗忘卡牌',
    mode === 'up' ? 'flame' : copy ? 'cards' : 'discard');
  if (pending > 0) {
    text(`生命 −${pending}`, x + w - 44, y + 88, {
      size: 16, color: C.red, weight: 700, align: 'right',
    });
  }

  const areaH = h - gridTop - bottomPad;
  const area = scrollArea(x + 30, y + gridTop, w - 60, areaH, gridH, 'cardpick');

  items.forEach((o, k) => {
    const col = k % cols;
    const row = Math.floor(k / cols);
    const px = gx0 + col * (cw + gapx);
    const py = area.y + row * (ch + gapy);
    const top = Math.max(py, area.y0);
    const bot = Math.min(py + ch, area.y0 + area.h);
    if (bot <= top) return;
    drawCard(px, py, cw, ch, o.d, planStrike(o.id, { noBoost: true }), {
      highlighted: hover(px, top, cw, bot - top), up: isUpgraded(o.id),
    });
    // 热区只登记当前露在列表里的那一段；按整卡登记会点到被裁掉的牌。
    onClick(px, top, cw, bot - top, () => {
      const picked = mode === 'up' ? previewUpgrade(o.i) : copy ? copyPickedCard(o.i) : forgetCard(o.i);
      if (picked) playBattleSound('select');
    }, 'pick', o.i);
  });
  area.restore();
  overflowAffordance(area, x + 30, w - 60);

  if (!items.length) {
    text(mode === 'up' ? '所有能精炼的牌都精炼过了。' : copy ? '没有可以复制的牌。' : '没有可以移除的牌。',
      x + w / 2, y + h / 2, { size: 17, align: 'center', color: C.faint });
  }
}

/**
 * 精炼预览：左边原样、右边精炼后，两张卡并排比。
 *
 * **不再单独列一行「伤害 4 → 10」**：卡面本身已经写着两边的数，
 * 再排一行等于把同一件事说两遍。玩家读两张卡就知道变了什么。
 */
function drawUpPreview(i: number) {
  const id = G.deck[i];
  if (!id) { cancelPreview(); return; }
  const before = defOf(id);
  const after = defOf(upgradedId(id));

  const w = 920, h = 624;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  workbench(x, y, w, h, '精炼预览', 'flame');
  const cw = 300, chh = 372;
  const cy = y + 142;
  const lx = VW / 2 - cw - 55, rx = VW / 2 + 55;
  legend('当前', lx, cy - 32, cw, C.ink2);
  legend('精炼后', rx, cy - 32, cw, C.numRule);
  drawCard(lx, cy, cw, chh, before, planStrike(id, { noBoost: true }));
  drawCard(rx, cy, cw, chh, after, planStrike(upgradedId(id), { noBoost: true }), { up: true });
  for (const offset of [-10, 10]) {
    drawArtIcon('forward', VW / 2 + offset, cy + chh / 2, 52, offset < 0 ? C.goldDim : C.numRule);
  }
  if (G.pendingCost > 0) text(`消耗 ${G.pendingCost} 点生命`, x + w - 40, y + 44, {
    size: 17, color: C.red, align: 'right', weight: 600,
  });
  action(VW / 2 - 108, y + h - 76, 216, BTN_H, '确认精炼', () => upgradeCard(i), 'primary', { mark: 'flame' });
}

/* ── 牌组 / 牌堆 ──────────────────────────────────────────── */

export function drawGallery(p: Extract<Panel, { k: 'deck' | 'pile' }>) {
  const title = p.k === 'deck' ? '牌组' : p.kind === 'draw' ? '抽牌堆' : '弃牌堆';
  const list = p.k === 'deck' ? G.deck : p.kind === 'draw' ? G.draw.slice().reverse() : [...G.discard, ...G.spentCards];
  const cols = Math.min(5, Math.max(1, list.length));
  const cw = 196;
  const ch = 252;
  const gapx = 26;
  const gapy = 26;
  const totalW = cols * cw + (cols - 1) * gapx;
  const w = Math.max(PANEL_W.narrow, totalW + 120);
  const rows = Math.max(1, Math.ceil(list.length / cols));
  const gridH = list.length ? rows * (ch + gapy) : 0;
  // 面板跟着内容收高：牌堆只有几张牌时不该撑出一整屏空白；两排及以上仍是满高。
  const h = list.length ? Math.min(740, 130 + gridH + 54) : 300;
  const x = (VW - w) / 2;
  const y = 80 + (740 - h) / 2;
  const gx0 = x + (w - totalW) / 2;
  const nCards = list.filter((id) => defOf(id).kind !== 'junk').length;
  const nJunk = list.length - nCards;
  const icon = title === '牌组' ? 'cards' : title === '抽牌堆' ? 'draw' : 'discard';
  menuFrame(x, y, w, h, title, { icon });
  text(`${list.length} 张${nJunk ? `（含 ${nJunk} 张杂念）` : ''}`, x + w - 90, y + 44,
    { size: 19, color: C.numRule, weight: 600, align: 'right' });

  const areaH = h - 144;
  const area = scrollArea(x + 30, y + 108, w - 60, areaH, gridH, `gallery:${title}`);

  list.forEach((id, k) => {
    const col = k % cols;
    const row = Math.floor(k / cols);
    const rowCols = Math.min(cols, list.length - row * cols);
    const px = gx0 + (cols - rowCols) * (cw + gapx) / 2 + col * (cw + gapx);
    const py = area.y + row * (ch + gapy);
    if (py + ch <= area.y0 || py >= area.y0 + area.h) return;
    const d = defOf(id);
    drawCard(px, py, cw, ch, d, planStrike(id, { noBoost: true }), { up: isUpgraded(id) });
  });
  area.restore();
  overflowAffordance(area, x + 30, w - 60);

  if (!list.length) {
    hudMark('deck', VW / 2, y + 151, 1.6);
    text(`${title}为空`, VW / 2, y + 207, { size: 19, align: 'center', color: C.ink2 });
  }
}
