import { g, VH, VW, wrapText } from '../../gfx/canvas';
import { ARCHIVE, C, CARD_PAPER, font, FONT_NUM, FONT_UI } from '../../gfx/theme';
import { action, BTN_H, choiceCard, cutRule, text } from '../../gfx/ui';
import { hover, onClick } from '../../input';
import { MODES, POWER_BY_ID } from '../../core/model';
import { G } from '../../core/infra';
import { sourceBank } from '../../core/library';
import { chapterPicker, randomChapters } from '../../core/journey/chapters';
import { basicDeck } from '../../core/cards';
import { confirmReturnHome, runSaveFailed, runSaveInfo, runSavePending, runSaveStatus, startReview, startStudy } from '../../core/journey';
import type { Panel } from '../../core/model';
import {
  confirmFrame, hint, menuFace, menuFrame, overflowAffordance,
  PANEL_W, resetScroll, scrollArea,
} from './common';
import { TEST_CATALOG_SCROLL } from './test';

export function drawRunHome(p: Extract<Panel, { k: 'run-home' }>) {
  const w = PANEL_W.dialog, h = 244;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  const note = G.cardPlay === 'direct' ? '本局不会保存，返回首页后将结束本局。'
    : G.endless ? '本次测试将结束，已提交的答案会保留。'
    : runSavePending() ? '正在保存题库，请稍候再关闭页面。'
    : runSaveFailed() || !runSaveInfo() ? '最新进度尚未存档，已提交的答案会保留。'
      : G.screen === 'battle' ? '续玩时从上一处断点开始，本场需要重打。'
        : '已保存断点，可从首页继续。';
  confirmFrame(x, y, w, h, '回到首页？', 'home', note);
  action(x + 34, y + 157, 211, BTN_H, '留下', () => { G.panel = p.from; });
  action(x + 265, y + 157, 211, BTN_H, '确认返回首页', confirmReturnHome, 'primary');
}

function beginSavedRun(from: Extract<Panel, { k: 'boon' | 'topic' }>, topics?: string[], confirmed = false) {
  const { state } = runSaveStatus(true);
  if (!confirmed && (state === 'invalid' || state === 'unavailable')) {
    G.panel = { k: 'replace-save', from, topics };
    return;
  }
  if (topics ? startReview(topics) : startStudy()) return;
  from.msg = topics ? '所选主题没有可复习的题。' : '当前题库没有可学习的题目，请切换题库或从文档建题库。';
  G.panel = from;
}

export function drawReplaceSave(p: Extract<Panel, { k: 'replace-save' }>) {
  const w = PANEL_W.dialog, h = 244;
  const x = (VW - w) / 2, y = (VH - h) / 2;
  confirmFrame(x, y, w, h, '覆盖原存档？', 'home', '旧存档无法读取。新局保存后，旧进度将无法恢复。');
  action(x + 34, y + 157, 211, BTN_H, '保留原存档', () => { G.panel = p.from; });
  action(x + 265, y + 157, 211, BTN_H, '确认覆盖并开始', () => beginSavedRun(p.from, p.topics, true), 'primary');
}

/** 学习直接进入章节，复习和测试先选范围。 */
export function drawBoon(msg?: string) {
  const w = PANEL_W.menu;
  const h = msg ? 556 : 524;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  const { state } = runSaveStatus();
  menuFrame(x, y, w, h, '选择模式', { icon: 'map', pad: 44,
    sub: state === 'empty' ? undefined : state === 'ready' ? '新开学习或复习会替换旧断点；测试不会覆盖。'
      : '旧存档无法读取。学习或复习需确认覆盖；测试不影响存档。',
  });

  const pad = 44;
  const gap = 26;
  const cw = (w - pad * 2 - gap * 2) / 3;
  const ch = 346;
  const cy = y + (state === 'empty' ? 116 : 134);
  MODES.forEach((m, i) => {
    const cx = x + pad + i * (cw + gap);
    choiceCard(cx, cy, cw, ch, {
      color: m.color,
      icon: m.id === 'study' ? 'book' : m.id === 'review' ? 'records' : 'crossedBlades',
      title: m.name,
      desc: m.desc,
      hovered: hover(cx, cy, cw, ch),
      powers: m.powers.map(id => POWER_BY_ID[id]?.name ?? id),
    });
    onClick(cx, cy, cw, ch, () => {
      if (m.id === 'study') {
        beginSavedRun({ k: 'boon' });
      } else G.panel = { k: 'topic', mode: m.id, picks: [] };
    }, `mode:${m.id}`);
  });
  if (msg) hint(msg, x + pad, y + h - 40);
}

function beginSelectedRun(p: Extract<Panel, { k: 'topic' }>, picked: string[]) {
  if (!picked.length) return;
  if (p.mode === 'review') {
    beginSavedRun(p, picked);
    return;
  }
  if (!p.draft) resetScroll(TEST_CATALOG_SCROLL);
  G.panel = { k: 'test-deck', picks: picked, deck: p.draft ?? basicDeck(), undo: p.undo };
}

export function drawTopics(p: Extract<Panel, { k: 'topic' }>) {
  const src = sourceBank();
  const { names, picked, limit, choice, toggle } = chapterPicker(src, p.picks);
  const testing = p.mode === 'test';
  const pad = 44;
  const gap = 16;
  const cardH = 110;
  const w = PANEL_W.menu;
  // 列数按主题数取：题库里的 `## 主题` 数量不设限，三列在 5 个主题时最像一排卡，
  // 再多就该加列而不是把面板拉出屏幕。
  const cols = names.length <= 3 ? Math.max(1, names.length)
    : names.length <= 8 ? 3
      : names.length <= 15 ? 4 : 5;
  const rows = Math.max(1, Math.ceil(names.length / cols));
  const contentH = rows * (cardH + gap) - gap;
  // 面板最高 780：再高就压到屏幕上沿，宁可让网格自己滚
  const gridH = Math.min(contentH, 780 - 188 - 76);
  const h = 188 + gridH + 76;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  const gridW = w - pad * 2;
  const cw = (gridW - gap * (cols - 1)) / cols;

  menuFrame(x, y, w, h, p.mode === 'review' ? '选择复习主题' : '选择测试主题', { icon: testing ? 'crossedBlades' : 'records', pad, sub:
    testing ? '按选择顺序出题，每题只计首次作答。' : '优先复习尚未掌握的错题。',
  });

  const view = scrollArea(x + pad, y + 144, gridW, gridH, contentH, 'topic');
  names.forEach((name, i) => {
    const cx = view.x + (i % cols) * (cw + gap);
    const cy = view.y + Math.floor(i / cols) * (cardH + gap);
    const top = Math.max(cy, view.y0), bottom = Math.min(cy + cardH, view.y0 + view.h);
    if (bottom <= top) return;
    const { at, available, total, left, title } = choice(name, testing);
    const on = at >= 0;
    const hv = available && hover(cx, top, cw, bottom - top);
    menuFace(cx + 1, cy + 1, cw - 3, cardH - 3, hv, on);
    const mx = cx + cw - 35, my = cy + cardH - 27;
    if (on) {
      // 书签只在选中时出现；测试的出题顺序与书签编号一致。
      g.save();
      g.translate(mx, cy + 1);
      g.beginPath();
      g.moveTo(-16, 0);
      g.lineTo(16, 0);
      g.lineTo(16, 46);
      g.lineTo(0, 38);
      g.lineTo(-16, 46);
      g.closePath();
      g.fillStyle = '#d5b47c';
      g.fill();
      g.strokeStyle = CARD_PAPER.brass;
      g.stroke();
      text(String(at + 1), 0, 21, {
        size: 20, weight: 700, color: CARD_PAPER.ink, align: 'center', family: FONT_NUM,
      });
      g.restore();
    }

    // 主题名是题库作者写的，长度不受控 —— 真语料里有
    // 「使用包、Crate 和模块管理不断增长的项目」这种，单行不截断会直接压到隔壁牌上。
    // 两行封顶，再放不下就把第二行收成省略号：截断必须留痕，静默截断会被读成"本来就叫这个"。
    const nameW = cw - 40 - (on ? 40 : 0);
    g.save();
    g.font = font(18, 700, FONT_UI);
    const wrapped = wrapText(title, nameW);
    g.restore();
    const titleLines = wrapped.length > 2 ? [wrapped[0], `${wrapped[1]}…`] : wrapped;
    titleLines.forEach((ln, k) => {
      text(ln, cx + 20, cy + (titleLines.length === 1 ? 35 : 24) + k * 23,
        { size: 18, weight: 700, color: on || hv ? C.numRule : available ? C.ink : C.dim, maxW: nameW });
    });
    const count = testing ? `${total} 道题` : left ? `未掌握 ${left} / ${total}` : '已全部掌握';
    text(count, cx + 20, my, { size: 16, color: left ? C.ink2 : C.green, maxW: cw - 40 });
    if (available) onClick(cx, top, cw, bottom - top, () => { p.picks = toggle(name); }, `topic:${i}`);
  });
  view.restore();
  overflowAffordance(view, x + pad, gridW, { fill: ARCHIVE.panel });

  const fy = y + h - 76;
  const bw = 190;
  cutRule(x + pad, fy - 18, gridW, C.lineHi);

  if (names.length) {
    action(x + w - pad - bw * 2 - 14, fy, bw, BTN_H, '随机挑几个', () => {
      p.picks = randomChapters(src);
    }, 'ghost', { size: 15 });
  }

  action(x + w - pad - bw, fy, bw, BTN_H, testing ? '下一步：组牌' : '开始这一局', () => beginSelectedRun(p, picked),
    'primary', { size: 18, disabled: !picked.length, mark: 'forward' });
  if (p.msg) hint(p.msg, x + pad, fy + BTN_H / 2, false, gridW - bw * 2 - 34);
  else text(`已选 ${picked.length} / ${limit}`, x + pad, fy + BTN_H / 2,
    { size: 18, weight: 600, color: picked.length ? C.numRule : C.ink2 });
}
