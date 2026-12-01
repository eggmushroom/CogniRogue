import { basicDeck, defOf, TEST_DECK_SIZE, testCardPool, testCopyLimit, validTestDeck } from '../../core/cards';
import { planStrike } from '../../core/combat';
import { G } from '../../core/infra';
import { bankTopicTitle, runLabel, sourceBank } from '../../core/library';
import { confirmEndTest, startEndlessTest } from '../../core/journey';
import type { Panel } from '../../core/model';
import { VH, VW } from '../../gfx/canvas';
import { C, withAlpha } from '../../gfx/theme';
import { action, drawCard, panel, text } from '../../gfx/ui';
import { hover, onClick } from '../../input';
import { box, heading, overflowAffordance, scrollArea } from './common';

export const TEST_CATALOG_SCROLL = 'test-catalog';

export function drawTestDeck(p: Extract<Panel, { k: 'test-deck' }>) {
  const w = 1140, h = 728;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + 40, right = x + 812;
  const bank = sourceBank();
  const title = runLabel(p.picks.map(topic => bankTopicTitle(bank, topic)));
  box(x, y, w, h, C.gold);
  heading('组建测试牌组', left, y + 61, '点击卡面加入牌组；点击右侧的 − 移除。只可使用已解锁的卡。');

  const catalog = testCardPool();
  const counts = new Map<string, number>();
  for (const id of p.deck) counts.set(id, (counts.get(id) ?? 0) + 1);
  const space = p.deck.length < TEST_DECK_SIZE;
  const cols = 4, cw = 168, ch = 188, gap = 16, rowH = ch + 39;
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
  overflowAffordance(view, left, width);

  panel(right, y + 122, 288, 488, { fill: withAlpha(C.void, 0.38), stroke: C.line });
  text('本局牌组', right + 18, y + 152, { size: 19, weight: 700, color: C.ink });
  text(`${p.deck.length} / ${TEST_DECK_SIZE}`, right + 270, y + 152, {
    size: 18, weight: 700, color: p.deck.length === TEST_DECK_SIZE ? C.gold : C.dim, align: 'right',
  });
  if (!counts.size) text('从左侧选卡', right + 18, y + 205, { size: 14, color: C.dim });
  [...counts].forEach(([id, n], i) => {
    const yy = y + 176 + i * 39;
    panel(right + 12, yy, 264, 34, { fill: C.panelHi, stroke: 'none' });
    text(defOf(id).name, right + 22, yy + 17, { size: 15, color: C.ink2, maxW: 166 });
    text(`×${n}`, right + 221, yy + 17, { size: 14, color: C.gold, align: 'right' });
    const lit = hover(right + 232, yy, 44, 34);
    text('−', right + 254, yy + 17, { align: 'center', size: 23, color: lit ? C.gold : C.ink2 });
    onClick(right + 232, yy, 44, 34, () => { p.deck.splice(p.deck.lastIndexOf(id), 1); p.msg = undefined; }, `test-remove:${id}`);
  });

  text(p.msg ?? `测试范围：${title}`, left, y + h - 93,
    { color: p.msg ? C.red : C.ink2, size: 14, maxW: width });
  action(left, y + h - 69, 144, 44, '使用默认牌组', () => { p.deck = basicDeck(); p.msg = undefined; });
  action(left + 156, y + h - 69, 102, 44, '清空', () => { p.deck = []; p.msg = undefined; },
    'ghost', { disabled: !p.deck.length });
  action(right, y + h - 69, 288, 44, '开始无尽测试', () => {
    if (!startEndlessTest(p.picks, p.deck)) p.msg = '题库或卡牌已变更，请返回确认测试范围和牌组。';
  }, 'primary', { disabled: !validTestDeck(p.deck) });
}

export function drawEndTest(p: Extract<Panel, { k: 'test-end' }>) {
  const w = 510, h = 244;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  box(x, y, w, h, C.gold);
  heading('结束这次测试？', x + 34, y + 63, '已提交的答案会计入结算，本次挑战不能继续。');
  action(x + 34, y + 151, 211, 50, '继续挑战', () => { G.panel = p.from; });
  action(x + 265, y + 151, 211, 50, '结束并结算', confirmEndTest, 'primary');
}
