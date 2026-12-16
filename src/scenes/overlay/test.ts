import { basicDeck, defOf, TEST_DECK_SIZE, testCardPool, testCopyLimit, validTestDeck } from '../../core/cards';
import { planStrike } from '../../core/combat';
import { G } from '../../core/infra';
import { bankTopicTitle, runLabel, sourceBank } from '../../core/library';
import { confirmEndTest, startEndlessTest } from '../../core/journey';
import type { Panel } from '../../core/model';
import { g, VH, VW } from '../../gfx/canvas';
import { drawArtIcon } from '../../gfx/art/icons';
import { paperFace } from '../../gfx/foreground';
import { ARCHIVE, C, PRINT } from '../../gfx/theme';
import { drawCard, action, BTN_H, cutRule, text } from '../../gfx/ui';
import { hover, onClick } from '../../input';
import { confirmFrame, hint, menuFace, menuFrame, overflowAffordance, PANEL_W, scrollArea } from './common';

export const TEST_CATALOG_SCROLL = 'test-catalog';

export function drawTestDeck(p: Extract<Panel, { k: 'test-deck' }>) {
  const w = 1456, h = 802;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const left = x + 40, right = x + w - 40 - 288;
  const bank = sourceBank();
  const title = runLabel(p.picks.map(topic => bankTopicTitle(bank, topic)));
  menuFrame(x, y, w, h, '组建测试牌组', { icon: 'cards' });

  const replaceDeck = (next: typeof p.deck) => {
    if (p.deck.length === next.length && next.every((id, i) => p.deck[i] === id)) return;
    const undo = p.undo ??= [];
    undo.push(p.deck);
    if (undo.length > 30) undo.shift();
    p.deck = next;
    p.msg = undefined;
  };
  const catalog = testCardPool();
  const counts = new Map<string, number>();
  for (const id of p.deck) counts.set(id, (counts.get(id) ?? 0) + 1);
  const space = p.deck.length < TEST_DECK_SIZE;
  const cols = 4, cw = 180, ch = 236, gap = 14, rowH = ch + 38;
  const rail = right - 294;
  const previewW = 252;
  let focus = p.deck[0] ?? catalog[0]?.id;
  const headingY = y + 112;
  const width = cols * (cw + gap) - gap;
  text('可选卡牌', left, headingY, { size: 20, weight: 700, color: PRINT.parchment });
  text('卡牌预览', rail + previewW / 2, headingY, { size: 20, weight: 700, color: PRINT.parchment, align: 'center' });
  const view = scrollArea(left, y + 142, width, rowH * 2, Math.ceil(catalog.length / cols) * rowH,
    TEST_CATALOG_SCROLL);
  let blocked = '';
  catalog.forEach((card, i) => {
    const cx = left + i % cols * (cw + gap);
    const cy = view.y + Math.floor(i / cols) * rowH;
    if (cy + rowH < view.y0 || cy >= view.y0 + view.h) return;
    const top = Math.max(view.y0, cy);
    const visibleH = Math.min(view.y0 + view.h, cy + ch) - top;
    const n = counts.get(card.id) ?? 0;
    const cap = testCopyLimit(card.id);
    const addable = space && n < cap;
    const hot = visibleH > 0 && hover(cx, top, cw, visibleH);
    if (hot) focus = card.id;
    if (hot && !addable) blocked = space
      ? `「${card.name}」最多可加入 ${cap} 张。`
      : '牌组已满，请先移除一张牌。';
    g.save();
    if (!addable) g.globalAlpha *= hot ? 1 : .84;
    drawCard(cx, cy, cw, ch, card, planStrike(card.id, { noBoost: true }), {
      highlighted: hot,
    });
    g.restore();
    if (n) paperFace(cx + 30, cy + ch + 4, cw - 60, 27, ARCHIVE.selected, ARCHIVE.edge);
    text(`${n} / ${cap} 张`, cx + cw / 2, cy + ch + 18, {
      align: 'center', size: 15, weight: 600, color: n ? C.numRule : C.ink2,
    });
    if (visibleH > 0 && addable) onClick(cx, top, cw, visibleH,
      () => replaceDeck([...p.deck, card.id]), `test-add:${card.id}`);
  });
  view.restore();
  overflowAffordance(view, left, width, { fill: ARCHIVE.panel });

  menuFace(right, y + 142, 288, 534);
  text('本局牌组', right + 18, headingY, { size: 19, weight: 700, color: C.ink });
  text(`${p.deck.length} / ${TEST_DECK_SIZE}`, right + 270, headingY, {
    size: 18, weight: 700, color: p.deck.length === TEST_DECK_SIZE ? C.gold : C.dim, align: 'right',
  });
  if (!counts.size) {
    drawArtIcon('cards', right + 144, y + 363, 72, ARCHIVE.rim);
    text(`从左侧选满 ${TEST_DECK_SIZE} 张`, right + 144, y + 440, { size: 18, color: PRINT.parchment, align: 'center' });
  }
  [...counts].forEach(([id, n], i) => {
    const yy = y + 159 + i * 50;
    const lit = hover(right + 232, yy, 44, 44);
    const preview = hover(right + 12, yy, 220, 44);
    menuFace(right + 12, yy, 264, 44, lit || preview, n >= testCopyLimit(id));
    if (preview || lit) focus = id;
    text(defOf(id).name, right + 22, yy + 22, { size: 16, color: C.ink, maxW: 150 });
    text(`×${n}`, right + 212, yy + 22, { size: 16, color: C.numRule, align: 'right' });
    text('−', right + 254, yy + 22, { align: 'center', size: 24, color: lit ? C.red : C.ink2 });
    onClick(right + 232, yy, 44, 44, () => {
      const next = p.deck.slice();
      next.splice(next.lastIndexOf(id), 1);
      replaceDeck(next);
    }, `test-remove:${id}`);
  });

  if (focus) {
    const previewH = 408;
    drawCard(rail, y + 142 + (534 - previewH) / 2, previewW, previewH, defOf(focus), planStrike(focus, { noBoost: true }));
  }
  cutRule(left, y + 720, w - 80, ARCHIVE.rim, .65);
  if (p.msg) hint(p.msg, left, y + 699, false, width);
  else if (blocked) text(blocked, left, y + 699, { color: C.gold, size: 16, maxW: width });
  else text(`测试范围：${title}`, left, y + 699, { color: C.ink2, size: 14, maxW: width });
  action(left, y + h - 69, 144, BTN_H, '使用默认牌组', () => replaceDeck(basicDeck()));
  action(left + 156, y + h - 69, 102, BTN_H, '清空', () => replaceDeck([]),
    'ghost', { disabled: !p.deck.length });
  action(left + 270, y + h - 69, 102, BTN_H, '撤销', () => {
    const previous = p.undo?.pop();
    if (previous) { p.deck = previous; p.msg = undefined; }
  }, 'ghost', { disabled: !p.undo?.length });
  action(right, y + h - 69, 288, BTN_H, '开始无尽测试', () => {
    if (!startEndlessTest(p.picks, p.deck)) p.msg = '题库或卡牌已变更，请返回确认测试范围和牌组。';
  }, 'primary', { disabled: !validTestDeck(p.deck) });
}

export function drawEndTest(p: Extract<Panel, { k: 'test-end' }>) {
  const w = PANEL_W.dialog, h = 244;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  confirmFrame(x, y, w, h, '结束这次测试？', 'turn', '已提交的答案会计入结算，本次挑战不能继续。');
  action(x + 34, y + 157, 211, BTN_H, '继续挑战', () => { G.panel = p.from; });
  action(x + 265, y + 157, 211, BTN_H, '结束并结算', confirmEndTest, 'primary');
}
