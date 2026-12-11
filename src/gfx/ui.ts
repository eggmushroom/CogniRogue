import { g, roundRect, viewport, wrapText } from './canvas';
import { onClick, hover, pointer } from '../input';
import { ARCHIVE, C, CARD_PAPER, PRESS, UI_EDGE, font, FONT_TITLE, FONT_UI, FONT_NUM, withAlpha } from './theme';
import { cutOutline, cardStock, paperFace, paperSurface } from './foreground';
import { EFFS, effFace } from '../core/model';
import { CARD_TYPE_META, cardKind, cardType } from '../core/cards';
import { cardRuleOf, dynamicAmount } from '../core/cards/synergy';
import type { CardDef, EffOut } from '../core/model';
import { drawArtIcon, type ArtIconName } from './art/icons';
import { reduceMotion } from './motion';


export function text(
  s: string, x: number, y: number,
  opts: { size?: number; color?: string; weight?: number; align?: CanvasTextAlign; family?: string; alpha?: number; maxW?: number } = {},
) {
  g.save();
  g.font = font(opts.size ?? 20, opts.weight ?? 400, opts.family ?? FONT_UI);
  g.fillStyle = opts.color ?? C.ink;
  g.textAlign = opts.align ?? 'left';
  if (opts.alpha !== undefined) g.globalAlpha = opts.alpha;
  g.fillText(opts.maxW ? squeeze(s, opts.maxW) : s, x, y);
  g.restore();
}

/** 单行截断，避免卡面文字溢出。 */
export function squeeze(s: string, maxW: number): string {
  if (g.measureText(s).width <= maxW) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (g.measureText(s.slice(0, mid) + '…').width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return s.slice(0, lo) + '…';
}

/** 标题印在封面的裁纸签上，宽度跟随标题。dark=true 时改成暗签，用在纸面面板上。 */
export function paperLabel(s: string, x: number, cy: number, size: number, maxW: number, lit = false, dark = false) {
  const h = size + 14;
  const pad = 14;
  g.save();
  g.font = font(size, 700, FONT_TITLE);
  const w = Math.min(maxW, Math.ceil(g.measureText(s).width) + pad * 2 + 4);
  g.restore();
  if (dark) {
    paperFace(x, cy - h / 2, w, h, C.panel, UI_EDGE.control, 0, false);
    text(s, x + pad, cy, { size, family: FONT_TITLE, weight: 700, color: C.ink, maxW: w - pad * 2 });
    return w;
  }
  paperFace(x, cy - h / 2, w, h, lit ? ARCHIVE.labelHover : ARCHIVE.label, ARCHIVE.labelEdge, 2, true);
  text(s, x + pad, cy, { size, family: FONT_TITLE, weight: 700, color: CARD_PAPER.ink, maxW: w - pad * 2 });
  return w;
}

/** 刻痕留在边缘，不穿过正文。装饰线一律走中性色，不占用强调色。 */
export function cutRule(x: number, y: number, w: number, color: string = C.lineHi, alpha = 0.42) {
  g.save();
  g.fillStyle = withAlpha(color, alpha);
  g.fillRect(x, y, w, 1);
  g.fillRect(x, y - 2, 3, 5);
  g.fillRect(x + w - 3, y - 2, 3, 5);
  g.restore();
}

export function panel(
  x: number, y: number, w: number, h: number,
  opts: { r?: number; radius?: number; fill?: string; stroke?: string; accent?: string } = {},
) {
  g.save();
  const r = Math.max(0, opts.radius ?? Math.min(3, opts.r ?? 3));
  roundRect(x, y, w, h, r);
  g.fillStyle = opts.fill ?? C.panel;
  g.fill();
  g.shadowBlur = 0;
  if (opts.stroke !== 'none') {
    g.strokeStyle = opts.stroke ?? C.line;
    g.lineWidth = 1;
    g.stroke();
  }
  if (opts.accent) {
    const edge = opts.accent;
    g.strokeStyle = withAlpha(edge, 0.26);
    g.strokeRect(x + 6.5, y + 6.5, w - 13, h - 13);
    cutRule(x + 16, y + 7, Math.min(64, w / 4), edge, 0.8);
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const px = x + w - 12 - i * 4;
      g.moveTo(px, y + h - 7);
      g.lineTo(px - 4, y + h - 12);
    }
    g.stroke();
  }

  g.restore();
}

export type BtnKind = 'primary' | 'ghost' | 'danger';
/**
 * 按钮高度只有两档：面板主操作 44、行内小按钮 32。
 * 之前全站散着 26/32/34/36/40/42/44/46/48/50/54/56 十二种，同一块面板里都对不齐。
 */
export const BTN_H = 44;
export const BTN_H_SM = 32;
type ButtonOpts = { size?: number; sub?: string; mark?: ArtIconName; disabled?: boolean; floating?: boolean };

export function button(
  x: number, y: number, w: number, h: number, label: string,
  kind: BtnKind = 'ghost', opts: ButtonOpts = {},
) {
  const hv = !opts.disabled && hover(x, y, w, h);
  const pressed = hv && pointer.down && pointer.dragDist < 8;
  g.save();
  if (pressed && !reduceMotion()) g.translate(0, 2);

  const paper = kind === 'primary' && !opts.disabled;
  const base = opts.disabled ? ARCHIVE.row : paper ? (hv ? CARD_PAPER.hi : CARD_PAPER.face)
    : kind === 'danger' ? (hv ? '#3a2a26' : '#281f1e') : hv ? ARCHIVE.hover : ARCHIVE.inset;
  const edge = opts.disabled ? UI_EDGE.divider
    : kind === 'danger' ? withAlpha(C.red, hv ? 0.85 : 0.48)
      : kind === 'primary' || hv ? UI_EDGE.hover : opts.floating ? UI_EDGE.foreground : UI_EDGE.control;
  if (opts.floating && !paper) paperSurface(x, y, w, h, base, true, edge);
  else paperFace(x, y, w, h, base, paper ? CARD_PAPER.edge : edge, paper ? 3 : 0, paper, CARD_PAPER.under);
  if (opts.mark) drawArtIcon(opts.mark, x + 20, y + h / 2, 18,
    paper ? CARD_PAPER.brass : opts.disabled ? C.dim : hv ? C.ink : C.ink2);

  const tx = x + w / 2 + (opts.mark ? 10 : 0);
  const cy = opts.sub ? y + h / 2 - 9 : y + h / 2;
  text(label, tx, cy, {
    size: opts.size ?? 20,
    weight: paper ? 700 : 600,
    family: paper ? FONT_TITLE : undefined,
    align: 'center',
    color: paper ? CARD_PAPER.ink : opts.disabled ? C.dim : C.ink2,
    maxW: w - (opts.mark ? 46 : 20),
  });
  if (opts.sub) {
    text(opts.sub, tx, y + h / 2 + 14, { size: 14, align: 'center', color: paper ? CARD_PAPER.body : C.dim });
  }
  g.restore();
  return hv;
}

/** 可点击按钮，内部把 onClick 注册到回调。 */
export function action(
  x: number, y: number, w: number, h: number, label: string, fn: () => void,
  kind: BtnKind = 'ghost', opts: ButtonOpts = {},
) {
  button(x, y, w, h, label, kind, opts);
  if (!opts.disabled) onClick(x, y, w, h, fn, label);
}

export function hoverLabel(label: string, cx: number, y: number) {
  g.save();
  g.font = font(17, 600);
  const w = Math.ceil(g.measureText(label).width) + 28;
  g.restore();
  const x = Math.max(viewport.x + 12, Math.min(viewport.x + viewport.w - w - 12, cx - w / 2));
  paperSurface(x, y, w, 34, ARCHIVE.inset, true);
  text(label, x + w / 2, y + 17, { size: 17, weight: 600, align: 'center' });
}

export interface HoverDetail {
  cx: number;
  y: number;
  title: string;
  detail: string;
  color?: string;
  above?: boolean;
}

export function drawHoverDetail({ cx, y: anchor, title, detail, color = C.ink, above }: HoverDetail) {
  const w = 316;
  const x = Math.max(viewport.x + 12, Math.min(viewport.x + viewport.w - w - 12, cx - w / 2));
  g.save();
  g.font = font(17);
  const lines = detail.split('\n').flatMap(line => wrapText(line, w - 32));
  const h = 61 + Math.max(0, lines.length - 1) * 25;
  const y = Math.max(viewport.y + 12, Math.min(viewport.y + viewport.h - h - 12, above ? anchor - h : anchor));
  paperSurface(x, y, w, h, ARCHIVE.panel, true);
  text(title, x + 16, y + 17, { size: 18, weight: 600, color, maxW: w - 32 });
  lines.forEach((line, i) => text(line, x + 16, y + 40 + i * 25, { size: 17, color: C.ink2 }));
  g.restore();
}

export function iconAction(
  x: number, y: number, w: number, h: number, mark: ArtIconName, label: string, run: () => void,
  { disabled = false, above = false, count, paper = false, tooltip = true }: {
    disabled?: boolean; above?: boolean; count?: number; tooltip?: boolean;
    /** 压在浅色纸面上时用卡纸色：暗色按钮放在地图纸面上像另一套界面。 */
    paper?: boolean;
  } = {},
) {
  const lit = !disabled && hover(x, y, w, h);
  paperSurface(x, y, w, h,
    paper ? (lit ? CARD_PAPER.lit : CARD_PAPER.face) : lit ? ARCHIVE.hover : ARCHIVE.panel,
    true, paper ? CARD_PAPER.edge : ARCHIVE.edge);
  const cy = y + h / 2;
  const ink = paper ? (lit ? CARD_PAPER.attack : CARD_PAPER.ink) : lit ? C.gold : disabled ? C.faint : C.ink;
  drawArtIcon(mark, x + (count === undefined ? w / 2 : 20), cy, 24, ink);
  if (count !== undefined) text(String(count), x + w - 12, cy, {
    size: 20, family: FONT_NUM, weight: 600, align: 'right', color: paper ? CARD_PAPER.ink : C.ink,
  });
  if (!disabled) onClick(x, y, w, h, run, label);
  if (lit && tooltip) hoverLabel(label, x + w / 2, above ? y - 42 : y + h + 8);
}

/**
 * 进度 / 血量槽，全站共用（战斗血条、地图生命、结算掌握度）。
 * 造型是「档案尺」：微圆角细金框 + 哑光填充 + 淡金刻度 + 当前值游标。
 * 旧版是荧光色胶囊加半条白色高光、黑色粗刻度和发光描边，像另一套手游 HUD；
 * 这里刻意不加任何发光，颜色和线宽都跟模式面板、卡牌外框取同一套。
 */
export function bar(
  x: number, y: number, w: number, h: number, pct: number,
  color: string, opts: { bg?: string; r?: number; label?: string; ticks?: number } = {},
) {
  const r = opts.r ?? 1;
  const p = Math.max(0, Math.min(1, pct));
  g.save();

  // 槽底压到跟面板一个明度：读的是「剩多少」，不是「槽本身有多亮」。
  roundRect(x, y, w, h, r);
  g.fillStyle = opts.bg ?? PRESS.groove;
  g.fill();

  if (p > 0.001) {
    const fw = Math.max(2, w * p);
    g.save();
    // 裁在整个槽内而不是填充块内，两端才不会顶出圆角。
    roundRect(x, y, w, h, r);
    g.clip();
    g.fillStyle = withAlpha(color, 0.64);
    g.fillRect(x, y, fw, h);
    g.fillStyle = withAlpha(color, 0.85);
    g.fillRect(x, y, fw, 1);
    g.restore();
    // 当前值游标：血量停在哪一格一眼可读，也顶替了粗黑刻度的功能。
    if (p < 0.999) {
      g.fillStyle = withAlpha(C.ink, 0.72);
      g.fillRect(Math.round(x + fw) - 1, y + 1, 1, h - 2);
    }
  }

  // 刻度：极细中性线，压在全槽上；不再把血条切成黑边四段。
  if (opts.ticks && opts.ticks > 1) {
    g.save();
    roundRect(x, y, w, h, r);
    g.clip();
    g.strokeStyle = withAlpha(C.lineHi, 0.5);
    g.lineWidth = 1;
    for (let i = 1; i < opts.ticks; i++) {
      const tx = Math.round(x + (w * i) / opts.ticks) + 0.5;
      g.beginPath();
      g.moveTo(tx, y + 2);
      g.lineTo(tx, y + h - 2);
      g.stroke();
    }
    g.restore();
  }

  // 1px 细框，和模式面板 / 卡牌外框同一条语言。
  roundRect(x + 0.5, y + 0.5, w - 1, h - 1, r);
  g.strokeStyle = withAlpha(C.lineHi, 0.62);
  g.lineWidth = 1;
  g.stroke();

  if (opts.label) {
    // 等宽数字 + 一层极淡暗影当描边；压在填充上和空槽上都能读，不用粗白大字。
    g.shadowColor = 'rgba(4,6,10,.85)';
    g.shadowBlur = 3;
    text(opts.label, x + w / 2, y + h / 2 + 1, {
      size: Math.min(h * 0.78, 19), align: 'center', weight: 700,
      family: FONT_NUM, color: C.ink,
    });
  }
  g.restore();
}

/* ── 卡牌 ─────────────────────────────────────────────────── */

interface CardOpts {
  up?: boolean;
  highlighted?: boolean;
  /** 卡内底部注脚，精炼和奖励的数值预览用。 */
  note?: string;
  /** 数字来自实际结算，不再用「最多」等前缀；卡牌自己的规则不变。 */
  applied?: boolean;
}

type FaceView = ReturnType<typeof effFace>;

export const CARD_SEALS = {
  attack: { icon: 'strike', ink: CARD_PAPER.attack },
  defense: { icon: 'guard', ink: CARD_PAPER.defense },
  skill: { icon: 'focus', ink: CARD_PAPER.skill },
  junk: { icon: 'junk', ink: CARD_PAPER.muted },
} as const;

// 乘数和正负号跟随数字，不落成普通正文，例如 3×5、×2、+1。
const CARD_NUMBER = /([+−×-]?\d+(?:\.\d+)?(?:×\d+)?)/g;

interface EffectRun { text: string; font: string; number: boolean; offset: number }

function effectTextLayout(label: string, s: number, bodySize: number, numberSize: number, measureLine = true) {
  const fonts = [font(Math.round(bodySize * s), 500, FONT_UI), font(Math.round(numberSize * s), 700, FONT_NUM)];
  const parts = label.split(CARD_NUMBER);
  const runs: EffectRun[] = [];
  let width = 0;
  for (const [i, text] of parts.entries()) {
    if (!text) continue;
    const f = fonts[i % 2];
    runs.push({ text, font: f, number: i % 2 === 1, offset: width });
    if (measureLine || i < parts.length - 1) {
      g.font = f;
      width += g.measureText(text).width;
    }
  }
  return { runs, width };
}

function paintEffectText(runs: readonly EffectRun[], x: number, y: number, body: string, value: string) {
  g.textAlign = 'left';
  for (const run of runs) {
    g.font = run.font;
    g.fillStyle = run.number ? value : body;
    g.fillText(run.text, x + run.offset, y);
  }
}

interface CardTextLayout {
  nameFont: string;
  nameLines: string[];
  lastNameWidth: number;
  rules: EffectRun[][];
}

// 卡牌定义与主题字体固定；各界面使用固定逻辑宽度，动画仅缩放绘制坐标。
// 只缓存静态排版，规则显示几行与实时数值仍由本帧的结算结果决定。
const cardTextLayouts = new WeakMap<CardDef, Map<number, CardTextLayout>>();

function cardTextLayout(card: CardDef, w: number, s: number, bodyW: number, up: boolean) {
  let sizes = cardTextLayouts.get(card);
  const key = up ? -w : w;
  const cached = sizes?.get(key);
  if (cached) return cached;
  if (!sizes) { sizes = new Map(); cardTextLayouts.set(card, sizes); }

  g.save();
  const nameW = bodyW - (up ? 50 : 36) * s;
  g.font = font(Math.round(27 * s), 700, FONT_TITLE);
  const size = Math.max(23 * s, Math.min(27 * s, 27 * s * nameW / (g.measureText(card.name).width || 1)));
  const nameFont = g.font = font(Math.floor(size), 700, FONT_TITLE);
  const nameLines = wrapText(card.name, nameW).slice(0, 2).map((line) => squeeze(line, nameW));
  const lastNameWidth = g.measureText(nameLines.at(-1) ?? '').width;
  const rule = cardRuleOf(card);
  const measure = (line: string) => effectTextLayout(line, s, 17, 18).width;
  let ruleLines = wrapText(rule, bodyW, measure);
  // 通用断行允许逗号悬挂；卡纸边距小，溢出时给标点预留一个字宽。
  if (ruleLines.some((line) => measure(line) > bodyW)) {
    ruleLines = wrapText(rule, bodyW - 17 * s, measure);
  }
  const rules = ruleLines.map((line) => effectTextLayout(line, s, 17, 18, false).runs);
  g.restore();
  const layout = { nameFont, nameLines, lastNameWidth, rules };
  sizes.set(key, layout);
  return layout;
}

type CardEffectLine = [label: string, valueColor?: string];

function cardEffectLines(effects: CardDef['effects'], face: FaceView, applied: boolean): CardEffectLine[] {
  const lines: CardEffectLine[] = [];
  const { per, hits, blk, pierce, healMax, drawMax, selfHp } = face;
  if (per > 0 || (applied && effects.attack)) {
    const prefix = !applied && dynamicAmount(effects.attack?.damage) ? '当前 ' : '';
    const damage = hits > 1 ? `${per}×${hits}` : String(per);
    lines.push([`${prefix}${damage} 点伤害`, C.numDmg]);
  }
  if (blk > 0 || (applied && effects.block !== undefined)) {
    const prefix = !applied && dynamicAmount(effects.block) ? '当前 ' : '';
    lines.push([`${prefix}${blk} 点格挡`, C.numBlk]);
  }
  if (pierce && per > 0) lines.push(['无视格挡']);
  // 预览显示上限，结算后显示实际回血/抽牌，包含没有回到或抽到的 0。
  const cap = applied ? '' : '最多';
  if (healMax > 0 || (applied && (effects.heal || effects.attack?.drain))) {
    lines.push([`${cap}回复 ${healMax} 点生命`, C.numHeal]);
  }
  if (drawMax > 0 || (applied && effects.draw)) {
    lines.push([`${cap}抽 ${drawMax} 张牌`, C.numDraw]);
  }
  if (selfHp > 0) lines.push([`失去 ${selfHp} 点生命`, C.numCost]);
  return lines;
}

/** 手牌、奖励、牌组共用一种卡面；颜色按三类，不泄露知识归属。 */
export function drawCard(
  x: number, y: number, w: number, h: number,
  card: CardDef, out: EffOut, opts: CardOpts = {},
) {
  const junk = cardKind(card) === 'junk';
  const seal = CARD_SEALS[junk ? 'junk' : cardType(card)];
  const s = w / 220;
  const pad = 17 * s;
  const left = x + pad;
  const bodyW = w - 2 * pad;
  const fill = opts.highlighted ? CARD_PAPER.lit : junk ? CARD_PAPER.junk : CARD_PAPER.face;
  const edge = opts.highlighted ? C.gold : opts.up ? CARD_PAPER.hi : CARD_PAPER.edge;

  g.save();
  cardStock(x, y, w, h, fill, edge, seal.ink);
  const { nameFont, nameLines, lastNameWidth, rules } = cardTextLayout(card, w, s, bodyW, opts.up ?? false);
  const titleX = left + 36 * s;
  const titleY = y + 34 * s;
  const lastTitleY = titleY + (nameLines.length - 1) * 26 * s;
  const ruleY = lastTitleY + 19 * s;
  // 抬头一条浅色带：卡面有了印刷品的版头，不再是一整块平色。
  g.save();
  g.beginPath();
  cutOutline(g, x, y, w, h);
  g.clip();
  g.fillStyle = withAlpha(seal.ink, 0.1);
  g.fillRect(x, y, w, ruleY - y);
  g.restore();
  g.font = nameFont;
  g.fillStyle = CARD_PAPER.ink;
  g.textAlign = 'left';
  nameLines.forEach((line, i) => g.fillText(line, titleX, titleY + i * 26 * s));
  if (opts.up) {
    text('+', titleX + lastNameWidth + 2 * s, lastTitleY, {
      size: Math.round(23 * s), weight: 800, color: CARD_PAPER.brass,
    });
  }
  const sealW = 27 * s;
  paperFace(left, titleY - sealW / 2, sealW, sealW, seal.ink, 'transparent');
  // 印章内圈一道亮线：小方块才像盖章，不像一块色块。
  g.beginPath();
  cutOutline(g, left + 2, titleY - sealW / 2 + 2, sealW - 4, sealW - 4);
  g.strokeStyle = withAlpha(CARD_PAPER.hi, 0.36);
  g.lineWidth = 1;
  g.stroke();
  drawArtIcon(seal.icon, left + sealW / 2, titleY, 22 * s, CARD_PAPER.lit);
  cutRule(left, ruleY, bodyW, seal.ink, 0.48);

  const footerFont = font(Math.round(14 * s), 600, FONT_UI);
  g.font = footerFont;
  const notes = opts.note ? wrapText(opts.note, bodyW).slice(0, 2) : [];
  const footerY = y + h - (26 + notes.length * 16) * s;
  let lineY = lastTitleY + 39 * s;
  const lines: CardEffectLine[] = junk
    ? [['无法打出']]
    : cardEffectLines(card.effects, effFace(out), opts.applied ?? false);
  for (const [label, value] of lines) {
    paintEffectText(effectTextLayout(label, s, 18, 26, false).runs,
      left, lineY, CARD_PAPER.body, value ?? CARD_PAPER.body);
    lineY += 27 * s;
  }
  if (lines.length && rules.length) lineY += 3 * s;
  // 规则比数值行紧凑，卡片较短时均分正文余下的空间。
  const ruleStep = Math.max(17 * s, Math.min(23 * s, (footerY - lineY) / Math.max(1, rules.length)));
  for (const runs of rules) {
    paintEffectText(runs, left, lineY, CARD_PAPER.body, C.numRule);
    lineY += ruleStep;
  }

  const room = footerY - lineY;
  if (room > 38 * s) {
    const art = junk ? 'junk' : (EFFS[card.eff] ?? EFFS.strike).key;
    const size = Math.min(96 * s, room * 0.82);
    const cx = x + w / 2;
    const cy = lineY + room * 0.52;
    // 徽记：双环 + 居中图形，比整块淡印更像一枚印章。
    const ring = size * 0.62;
    g.beginPath();
    g.arc(cx, cy, ring, 0, Math.PI * 2);
    g.strokeStyle = withAlpha(seal.ink, 0.28);
    g.lineWidth = 1;
    g.stroke();
    g.beginPath();
    g.arc(cx, cy, ring - 4 * s, 0, Math.PI * 2);
    g.strokeStyle = withAlpha(seal.ink, 0.13);
    g.stroke();
    drawArtIcon(art, cx, cy, size * 0.78, seal.ink, { alpha: 0.26 });
  }
  cutRule(left, footerY, bodyW, seal.ink, 0.24);
  if (!notes.length) {
    // 页脚：类别名压在左下，菱形钉在横线中点。
    const typeName = junk ? '杂念' : CARD_TYPE_META[cardType(card)].name;
    g.font = font(Math.round(12 * s), 600, FONT_UI);
    g.fillStyle = withAlpha(seal.ink, 0.62);
    g.textAlign = 'left';
    g.fillText(typeName, left, footerY + 14 * s);
    const mx = x + w / 2;
    g.beginPath();
    g.moveTo(mx, footerY - 3.5 * s);
    g.lineTo(mx + 3.5 * s, footerY);
    g.lineTo(mx, footerY + 3.5 * s);
    g.lineTo(mx - 3.5 * s, footerY);
    g.closePath();
    g.fillStyle = withAlpha(seal.ink, 0.5);
    g.fill();
  }
  if (notes.length) {
    g.font = footerFont;
    g.fillStyle = CARD_PAPER.body;
    notes.forEach((line, i) => g.fillText(squeeze(line, bodyW), left, footerY + (13 + 16 * i) * s));
  }
  g.restore();
}

/** 闭合的裁纸封面与正面的旧铜边相接。 */
export function drawCardBack(x: number, y: number, w: number, h: number) {
  const pad = w * 0.075;
  g.save();
  paperFace(x, y, w, h, CARD_PAPER.back, CARD_PAPER.backInk, 3, true, CARD_PAPER.under);
  g.beginPath();
  cutOutline(g, x + pad, y + pad, w - 2 * pad, h - 2 * pad);
  g.strokeStyle = withAlpha(CARD_PAPER.backInk, 0.45);
  g.lineWidth = 1;
  g.stroke();
  const cx = x + w / 2;
  const cy = y + h / 2;
  const mark = w * 0.48;
  cutRule(cx - mark / 2, cy - mark / 2, mark, CARD_PAPER.backInk, 0.65);
  cutRule(cx - mark / 2, cy + mark / 2, mark, CARD_PAPER.backInk, 0.65);
  drawArtIcon('cards', cx, cy, mark * 0.76, CARD_PAPER.backInk);
  g.restore();
}

/** 三选一的模式卡。 */
interface ChoiceCardOpts {
  /** 身份色：刻线、边框和徽记。 */
  color: string;
  icon: ArtIconName;
  title: string;
  desc: string;
  hovered: boolean;
  /** 底部事实行：标签（如「初始增益 · 2」）+ 值（如「镇纸 · 课表」） */
  factLabel: string;
  fact: string;
  /** 值为"空"时压暗，不假装这是一条正经信息 */
  factMuted?: boolean;
}

/**
 * 三张卡的说明行数可以不同，但事实行用同一锚点，底边始终对齐。
 */
export function choiceCard(x: number, y: number, w: number, h: number, o: ChoiceCardOpts) {
  const pad = 30;
  g.save();
  paperFace(x, y, w, h, o.hovered ? ARCHIVE.hover : ARCHIVE.inset,
    o.hovered ? ARCHIVE.edge : UI_EDGE.control, 2);

  drawArtIcon(o.icon, x + pad + 16, y + 41, 32, o.color);
  text(o.title, x + pad + 48, y + 42, {
    size: 28, weight: 700, family: FONT_TITLE, color: C.ink, maxW: w - pad * 2 - 48,
  });
  cutRule(x + pad, y + 70, w - pad * 2, o.color, 0.44);

  g.font = font(18, 400, FONT_UI);
  g.fillStyle = C.ink2;
  g.textAlign = 'left';
  wrapText(o.desc, w - pad * 2).forEach((ln, i) => {
    g.fillText(ln, x + pad, y + 101 + i * 27);
  });

  const fy = y + h - 105;
  cutRule(x + pad, fy, w - pad * 2, o.color, 0.26);

  text(o.factLabel, x + pad, fy + 23, { size: 15, weight: 600, color: C.dim });
  text(o.fact, x + pad, fy + 48, {
    size: 17, weight: 600, color: o.factMuted ? C.dim : C.ink2, maxW: w - pad * 2,
  });

  drawArtIcon('forward', x + w - pad, y + h - 24, 22, o.hovered ? o.color : C.dim);

  g.restore();
}

const HUD_ICONS = {
  attack: 'strike', shield: 'guard', junk: 'junk', buff: 'power', check: 'check',
  extraHits: 'chain', damageMultiplier: 'focus', guardMultiplier: 'boostGuard',
  heart: 'heart', flame: 'flame', cards: 'cards', draw: 'draw', discard: 'discard', turn: 'turn', floor: 'floor',
} as const;

export type IconName = keyof typeof HUD_ICONS;

export function icon(name: IconName, cx: number, cy: number, s: number, col: string) {
  drawArtIcon(HUD_ICONS[name], cx, cy, s * 1.65, col);
}
