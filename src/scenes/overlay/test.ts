import { basicDeck, defOf, TEST_DECK_SIZE, testCardPool, testCopyLimit, validTestDeck } from '../../core/cards';
import { planStrike } from '../../core/combat';
import { G } from '../../core/infra';
import { bankTopicTitle, runLabel, sourceBank } from '../../core/library';
import { confirmEndTest, startEndlessTest } from '../../core/journey';
import type { Panel } from '../../core/model';
import { VH, VW } from '../../gfx/canvas';
import { ARCHIVE, C } from '../../gfx/theme';
import { drawCard, action, BTN_H, text } from '../../gfx/ui';
import { hover, onClick } from '../../input';
import { box, heading, hint, menuFace, menuFrame, overflowAffordance, PANEL_W, scrollArea } from './common';

export const TEST_CATALOG_SCROLL = 'test-catalog';

export function drawTestDeck(p: Extract<Panel, { k: 'test-deck' }>) {
  const w = PANEL_W.menu, h = 728;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + 40, right = x + w - 40 - 288;
  const bank = sourceBank();
  const title = runLabel(p.picks.map(topic => bankTopicTitle(bank, topic)));
  menuFrame(x, y, w, h, '组建测试牌组');

  const catalog = testCardPool();
  const counts = new Map<string, number>();
  for (const id of p.deck) counts.set(id, (counts.get(id) ?? 0) + 1);
  const space = p.deck.length < TEST_DECK_SIZE;
  // 卡面收窄到 160，1104 宽的面板里目录和右侧牌组列表之间才留得出 48px。
  const cols = 4, cw = 160, ch = 179, gap = 16, rowH = ch + 39;
  const width = cols * (cw + gap) - gap;
  const view = scrollArea(left, y + 141, width, rowH * 2, Math.ceil(catalog.length / cols) * rowH,
    TEST_CATALOG_SCROLL);
  catalog.forEach((card, i) => {
    const cx = left + i % cols * (cw + gap);
    const cy = view.y + Math.floor(i / cols) * rowH;
    if (cy + rowH < view.y0 || cy >= view.y0 + view.h) return;
    const shown = cy >= view.y0 && cy + ch <= view.y0 + view.h;
    const n = counts.get(card.id) ?? 0;
    const cap = testCopyLimit(card.id);
    const addable = shown && space && n < cap;
    drawCard(cx, cy, cw, ch, card, planStrike(card.id, { noBoost: true }), {
      highlighted: addable && hover(cx, cy, cw, ch),
    });
    text(`${n} / ${cap} 张`, cx + cw / 2, cy + ch + 18, {
      align: 'center', size: 13, color: n ? C.gold : C.dim,
    });
    if (addable) onClick(cx, cy, cw, ch, () => { p.deck.push(card.id); p.msg = undefined; }, `test-add:${card.id}`);
  });
  view.restore();
  overflowAffordance(view, left, width, { fill: ARCHIVE.panel });

  menuFace(right, y + 122, 288, 488);
  text('本局牌组', right + 18, y + 152, { size: 19, weight: 700, color: C.ink });
  text(`${p.deck.length} / ${TEST_DECK_SIZE}`, right + 270, y + 152, {
    size: 18, weight: 700, color: p.deck.length === TEST_DECK_SIZE ? C.gold : C.dim, align: 'right',
  });
  if (!counts.size) text('从左侧选卡', right + 18, y + 205, { size: 14, color: C.dim });
  [...counts].forEach(([id, n], i) => {
    const yy = y + 176 + i * 39;
    const lit = hover(right + 232, yy, 44, 34);
    menuFace(right + 12, yy, 264, 34, lit, true);
    text(defOf(id).name, right + 22, yy + 17, { size: 15, color: C.ink2, maxW: 166 });
    text(`×${n}`, right + 221, yy + 17, { size: 14, color: C.gold, align: 'right' });
    text('−', right + 254, yy + 17, { align: 'center', size: 23, color: lit ? C.gold : C.ink2 });
    onClick(right + 232, yy, 44, 34, () => { p.deck.splice(p.deck.lastIndexOf(id), 1); p.msg = undefined; }, `test-remove:${id}`);
  });

  if (p.msg) hint(p.msg, left, y + h - 93, false, width);
  else text(`测试范围：${title}`, left, y + h - 93, { color: C.ink2, size: 14, maxW: width });
  action(left, y + h - 69, 144, BTN_H, '使用默认牌组', () => { p.deck = basicDeck(); p.msg = undefined; });
  action(left + 156, y + h - 69, 102, BTN_H, '清空', () => { p.deck = []; p.msg = undefined; },
    'ghost', { disabled: !p.deck.length });
  action(right, y + h - 69, 288, BTN_H, '开始无尽测试', () => {
    if (!startEndlessTest(p.picks, p.deck)) p.msg = '题库或卡牌已变更，请返回确认测试范围和牌组。';
  }, 'primary', { disabled: !validTestDeck(p.deck) });
}

export function drawEndTest(p: Extract<Panel, { k: 'test-end' }>) {
  const w = PANEL_W.dialog, h = 244;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  box(x, y, w, h);
  heading('结束这次测试？', x, y + 63, '已提交的答案会计入结算，本次挑战不能继续。', undefined, { inset: 34 });
  action(x + 34, y + 157, 211, BTN_H, '继续挑战', () => { G.panel = p.from; });
  action(x + 265, y + 157, 211, BTN_H, '结束并结算', confirmEndTest, 'primary');
}
