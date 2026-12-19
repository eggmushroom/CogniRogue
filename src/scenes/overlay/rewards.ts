import { g, VH, VW, wrapText } from '../../gfx/canvas';
import { C, font, FONT_NUM, FONT_TITLE, FONT_UI } from '../../gfx/theme';
import { hudMark } from '../../gfx/art/run-hud';
import { legend, workbench } from './workbench';
import { action, BTN_H, cutRule, drawCard, text } from '../../gfx/ui';
import { drawPowerIcon, relicTint } from '../../gfx/art/powers';
import { playBattleSound } from '../../gfx/battle-audio';
import { hover, onClick } from '../../input';
import { easeOut } from '../../gfx/geom';
import { reduceMotion } from '../../gfx/motion';
import { POWER_BY_ID } from '../../core/model';
import { clamp, G } from '../../core/infra';
import { defOf, isUpgraded, UP_MARK } from '../../core/cards';
import { planStrike } from '../../core/combat/preview';
import { ackCardGet, ackPower, acknowledgeStageReward, skipReward, takeCard } from '../../core/journey';
import type { Panel } from '../../core/model';
import { PANEL_W } from './common';
import { RELIC_SCOPE } from './relics';
import { pulseDeck } from '../run-hud';

export function drawReward(p: Extract<Panel, { k: 'reward' }>, age: number) {
  const isElite = G.node?.type === 'elite';

  const w = PANEL_W.stage;
  const h = 640;
  const x = (VW - w) / 2;
  const y = 130;
  workbench(x, y, w, h, '战斗结束', 'crown', { exit: null, divider: false });
  revealRule(x + 40, y + 77, w - 80, C.lineHi, age);
  legend('选择一张卡加入牌组', x + w / 2 - 245, y + 112, 490);
  let end = x + w - 42;
  if (G.lastBattleXp > 0) {
    text(`+${G.lastBattleXp} XP`, end, y + 45,
      { size: 22, weight: 700, family: FONT_NUM, color: C.cyan, align: 'right' });
    end -= 136;
  }
  if (p.gold) {
    hudMark('coin', end - 84, y + 44, .9);
    text(`+${p.gold}`, end, y + 45, { size: 22, family: FONT_NUM, weight: 700, color: C.numRule, align: 'right' });
  }

  // 张数是活的；四张时按可用宽度等比缩放，保留面板左右两侧的留白。
  const n = p.cards.length;
  const baseCw = 280;
  const baseCh = 356;
  const baseGap = 34;
  const pad = 72;
  const natural = n * baseCw + (n - 1) * baseGap;
  const k = Math.min(1, (w - pad * 2) / Math.max(1, natural));
  const cw = Math.floor(baseCw * k);
  const ch = Math.floor(baseCh * k);
  const gap = Math.floor(baseGap * k);
  const totalW = n * cw + (n - 1) * gap;
  const cx0 = x + (w - totalW) / 2;
  const cy = y + 142 + (baseCh - ch) / 2;

  p.cards.forEach((c, i) => {
    const px = cx0 + i * (cw + gap);
    const still = reduceMotion();
    const settle = still ? 1 : easeOut(clamp((age - i * .04) / .22, 0, 1));
    const baseY = cy + (1 - settle) * 14;
    const lift = still ? 0 : 8;
    const hv = hover(px, baseY - lift, cw, ch + lift);
    const faceY = baseY - (hv ? lift : 0);
    // 预览用牌本身的数值；直接画 c.atk 会和入牌组后的卡面不一致。
    const id = p.ledger ? c.id + UP_MARK : c.id;
    const face = defOf(id);
    g.save();
    g.globalAlpha *= .48 + .52 * settle;
    drawCard(px, faceY, cw, ch, face, planStrike(id, { noBoost: true }), {
      highlighted: hv, up: p.ledger,
    });
    g.restore();
    onClick(px, faceY, cw, ch + (hv ? lift : 0), () => {
      // 精英奖励会接着亮出宝物，优先让掉落提示响一次。
      if (!takeCard(i)) return;
      pulseDeck();
      if (G.panel.k !== 'powerdrop') playBattleSound('select');
    }, 'rewardcard');
  });

  const notes = [p.ledger && '账本：选中的牌自动精炼', isElite && '跳过选牌仍可获得宝物'].filter(Boolean);
  if (notes.length) text(notes.join('  ·  '), VW / 2, y + h - 109, {
    size: 17, color: C.numRule, align: 'center',
  });
  action(x + w / 2 - 110, y + h - 84, 220, 50, '跳过选牌', skipReward, 'ghost', { size: 21, mark: 'forward' });
}

/* ── 宝物掉落 ─────────────────────────────────────────────── */

function revealRule(x: number, y: number, w: number, color: string, age: number) {
  const k = reduceMotion() ? 1 : easeOut(clamp(age / 0.36, 0, 1));
  cutRule(x, y, Math.max(6, w * k), color, 0.44);
}

export function drawPowerDrop(p: Extract<Panel, { k: 'powerdrop' }>, age: number) {
  const pw = POWER_BY_ID[p.id];
  if (!pw) return;
  const w = PANEL_W.narrow;
  const pad = 36;
  const size = 112;
  const gap = 24;
  const width = w - pad * 2 - size - gap;
  g.font = font(17);
  const effect = wrapText(pw.card, width);
  const earnings = [
    p.gold ? `金币 +${p.gold}` : '',
    G.lastBattleXp > 0 ? `经验 +${G.lastBattleXp} XP` : '',
  ].filter(Boolean).join(' · ');
  const rowTop = 99;
  const effectTop = 42;
  const detailTop = effectTop + effect.length * 24 + 4;
  const textH = earnings ? detailTop + 10 : detailTop - 18;
  const rowH = Math.max(size, textH);
  const h = rowTop + rowH + 78;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  workbench(x, y, w, h, '获得宝物', 'power', { pad, exit: null, divider: false });
  text(RELIC_SCOPE[pw.scope], x + w - pad, y + 44, { size: 17, align: 'right', color: C.ink2 });
  revealRule(x + pad, y + 77, w - pad * 2, relicTint(pw.id), age);

  const tx = x + pad + size + gap;
  const ty = y + rowTop;
  const textY = ty + (rowH - textH) / 2;
  drawPowerIcon(x + pad, ty + (rowH - size) / 2, size, pw.id);
  text(pw.name, tx, textY + 12, { size: 24, weight: 700, family: FONT_TITLE, color: C.ink });
  effect.forEach((ln, i) => text(ln, tx, textY + effectTop + i * 24, { size: 17 }));
  if (earnings) text(earnings, tx, textY + detailTop, { size: 14, color: C.gold });
  action(x + w / 2 - 92, y + h - 62, 184, BTN_H, '知道了', () => {
    if (p.nextStageGold !== undefined) acknowledgeStageReward();
    else ackPower();
  }, 'primary');
}

/* ── 白送的卡 ─────────────────────────────────────────────── */

/**
 * 把刚进牌组的那几张牌摆出来。
 *
 * 事件给的是随机卡，选项上只能写「获得一张随机知识卡」—— 卡名要到选完才知道；
 * 宝物「藏书票」也会给牌。只报名字，玩家仍然不知道那张牌打出来是几点。
 * 这一屏让他看见牌面本身。
 *
 * 没有"要不要"：卡在发的时候就进牌组了，按哪里都是同一个结果。
 */
export function drawCardGet(p: Extract<Panel, { k: 'cardget' }>) {
  const n = p.ids.length;
  const cw = 300;
  const chh = 372;
  const gap = 44;
  const rowW = n * cw + (n - 1) * gap;
  const w = Math.max(PANEL_W.narrow, rowW + 160);
  const lines = p.note && G.screen !== 'event' ? wrapText(p.note, w - 120).slice(0, 3) : [];
  const top = 118;
  const h = top + chh + (lines.length ? 34 + lines.length * 24 : 0) + 134;
  const x = (VW - w) / 2;
  const y = (VH - h) / 2;
  workbench(x, y, w, h, p.title ?? (n === 1 ? '拿到一张卡' : `拿到 ${n} 张卡`), 'cards', { exit: null });

  const x0 = x + (w - rowW) / 2;
  p.ids.forEach((id, i) => {
    const cx = x0 + i * (cw + gap);
    const cy = y + top;
    const hv = hover(cx, cy, cw, chh);
    drawCard(cx, cy, cw, chh, defOf(id), planStrike(id, { noBoost: true }), {
      up: isUpgraded(id), highlighted: hv,
    });
    onClick(cx, cy, cw, chh, () => {
      if (p.nextStageGold !== undefined) acknowledgeStageReward();
      else ackCardGet();
    }, `cardget:${i}`);
  });

  g.font = font(14, 400, FONT_UI);
  lines.forEach((ln, i) => {
    text(ln, x + 60, y + top + chh + 34 + i * 24, { size: 14, color: C.ink2 });
  });

  action(x + w / 2 - 110, y + h - 78, 220, BTN_H, p.returnShop ? '返回商店' : '知道了', () => {
    if (p.nextStageGold !== undefined) acknowledgeStageReward();
    else ackCardGet();
  }, 'primary');
}
