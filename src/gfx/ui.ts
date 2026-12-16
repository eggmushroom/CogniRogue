import { g, roundRect, viewport, wrapText } from './canvas';
import { onClick, hover, pointer } from '../input';
import { ARCHIVE, C, CARD_PAPER, CONTROL, PRESS, PRINT, UI_EDGE, font, FONT_TITLE, FONT_UI, FONT_NUM, withAlpha } from './theme';
import { paperFace, paperSurface } from './foreground';
import { controlFace, routeButton, toolIcon } from './controls';
import { effFace } from '../core/model';
import { drawCardFrame } from './art/card-frame';
import { CARD_TYPE_META, cardKind, cardType } from '../core/cards';
import { cardRuleOf, dynamicAmount } from '../core/cards/synergy';
import type { CardDef, EffOut } from '../core/model';
import { drawArtIcon, type ArtIconName } from './art/icons';
import { reduceMotion } from './motion';
import { modePrint, type ModePrint } from './art/modes';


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
  const tone = opts.disabled ? 'disabled' : kind;
  const paper = tone === 'primary';
  const ink = hv && tone === 'ghost' ? PRINT.parchment : CONTROL[tone].ink;
  const weight = kind === 'primary' ? 700 : 600;
  const family = kind === 'primary' ? FONT_TITLE : FONT_UI;
  let size = opts.size ?? 20;
  const arrow = (opts.mark === 'forward' || opts.mark === 'back') && w >= 3 * h;
  const icon = Math.min(h - 10, Math.round(size * 1.25));
  const gap = arrow ? h : opts.mark ? icon + 7 : 0;
  const maxW = w - (w < 48 ? 10 : 18) - gap;
  g.save();
  g.font = font(size, weight, family);
  const measured = g.measureText(label).width;
  if (measured > maxW && size > 14) {
    size = Math.max(14, Math.floor(size * maxW / measured));
    g.font = font(size, weight, family);
  }
  const line = squeeze(label, maxW);
  const width = g.measureText(line).width;
  g.restore();
  const top = arrow ? routeButton(x, y, w, h, opts.mark === 'back', tone, hv)
    : controlFace(x, y, w, h, tone, hv, opts.floating, opts.sub ? w : width + gap);
  const mid = top + h / 2;
  const trailing = opts.mark === 'forward';
  const tx = x + w / 2 + (trailing ? -1 : 1) * (arrow ? h * .23 : gap / 2);
  if (opts.mark && !arrow) {
    const mx = tx + (trailing ? 1 : -1) * (width / 2 + 7 + icon / 2);
    drawArtIcon(opts.mark, mx, mid, icon, paper ? CARD_PAPER.brass : hv ? C.numRule : ink);
  }
  text(line, tx, mid - (opts.sub ? 8 : 0), { size, weight, family, align: 'center', color: ink });
  if (opts.sub) text(opts.sub, tx, mid + 10, {
    size: 14, align: 'center', color: paper ? CARD_PAPER.body : C.ink2, maxW,
  });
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
  const w = Math.min(viewport.w - 24, Math.ceil(g.measureText(label).width) + 30);
  g.restore();
  const x = Math.max(viewport.x + 12, Math.min(viewport.x + viewport.w - w - 12, cx - w / 2));
  const top = Math.max(viewport.y + 8, Math.min(viewport.y + viewport.h - 42, y));
  paperSurface(x, top, w, 34, ARCHIVE.panel, true, ARCHIVE.rim);
  text(label, x + w / 2, top + 17, { size: 17, weight: 600, align: 'center', color: PRINT.parchment, maxW: w - 24 });
}

export interface HoverDetail {
  cx: number;
  y: number;
  title?: string;
  detail: string;
  color?: string;
  above?: boolean;
}

export function drawHoverDetail({ cx, y: anchor, title, detail, color = C.ink, above }: HoverDetail) {
  if (!title) return hoverLabel(detail, cx, above ? anchor - 34 : anchor);
  const w = 316;
  const x = Math.max(viewport.x + 12, Math.min(viewport.x + viewport.w - w - 12, cx - w / 2));
  g.save();
  g.font = font(17);
  const lines = detail.split('\n').flatMap(line => wrapText(line, w - 32));
  const h = 77 + Math.max(0, lines.length - 1) * 25;
  const y = Math.max(viewport.y + 12, Math.min(viewport.y + viewport.h - h - 12, above ? anchor - h : anchor));
  paperSurface(x, y, w, h, ARCHIVE.panel, true, ARCHIVE.rim);
  text(title, x + 16, y + 20, { size: 18, weight: 700, color, maxW: w - 32 });
  cutRule(x + 16, y + 36, w - 32, PRINT.brass);
  lines.forEach((line, i) => text(line, x + 16, y + 55 + i * 25, { size: 17, color: C.ink }));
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
  const top = controlFace(x, y, w, h, disabled ? 'disabled' : paper ? 'primary' : 'ghost', lit, true);
  const cy = top + h / 2;
  const ink = disabled ? C.faint : paper ? CARD_PAPER.ink : lit ? C.numRule : C.ink;
  const mx = x + (count === undefined ? w / 2 : 21);
  toolIcon(mark, mx, cy, Math.min(h - 12, 32), ink);
  if (count !== undefined) {
    text(String(count), x + w - 12, cy, {
      size: 19, family: FONT_NUM, weight: 600, align: 'right', color: ink, maxW: w - 49,
    });
  }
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

function effectTextLayout(label: string, s: number, bodySize: number, numberSize: number) {
  const fonts = [font(Math.round(bodySize * s), 500, FONT_UI), font(Math.round(numberSize * s), 700, FONT_NUM)];
  const parts = label.split(CARD_NUMBER);
  const runs: EffectRun[] = [];
  let width = 0;
  for (const [i, text] of parts.entries()) {
    if (!text) continue;
    const f = fonts[i % 2];
    runs.push({ text, font: f, number: i % 2 === 1, offset: width });
    g.font = f;
    width += g.measureText(text).width;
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
  title: string;
  rules: ReturnType<typeof effectTextLayout>[];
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
  // 标题永远单行，给精炼标记留宽；牌名不参与插画定位。
  const preferred = Math.round(20 * s);
  g.font = font(preferred, 700, FONT_TITLE);
  const size = preferred * Math.min(1, (bodyW - 42 * s) / g.measureText(card.name + '+').width);
  const nameFont = font(Math.floor(size), 700, FONT_TITLE);
  const title = up ? card.name + '+' : card.name;
  const rule = cardRuleOf(card);
  const measure = (line: string) => effectTextLayout(line, s, 18, 20).width;
  let ruleLines = wrapText(rule, bodyW, measure);
  if (ruleLines.some((line) => measure(line) > bodyW)) {
    ruleLines = wrapText(rule, bodyW - 18 * s, measure);
  }
  // 避免只剩一个字或数字独占末行；只在不增加行数时收窄断行宽度。
  if (ruleLines.length > 1 && measure(ruleLines.at(-1)!) < bodyW * .36) {
    for (let width = bodyW - 12 * s; width > bodyW * .55; width -= 12 * s) {
      const next = wrapText(rule, width, measure);
      if (next.length > ruleLines.length) break;
      if (next.every((line) => measure(line) <= bodyW)) ruleLines = next;
      if (measure(ruleLines.at(-1)!) >= bodyW * .52) break;
    }
  }
  // 长规则在横向有余地时少折一行，避免为一两个尾字缩小所有行。
  if (ruleLines.length >= 3) {
    const wider = wrapText(rule, bodyW * 1.16, measure);
    if (wider.length < ruleLines.length && wider.every(line => measure(line) <= bodyW * 1.2)) {
      ruleLines = wider;
    }
  }
  // 条件与结果能各占一行时，在标点处断行，保留「4 张牌」「2 点格挡」等完整词组。
  const clauses = rule.split(/(?<=[，：])\s*/);
  if (clauses.length > 1 && clauses.length <= ruleLines.length
    && clauses.every(line => measure(line) <= bodyW * 1.2)) {
    ruleLines = clauses;
  }
  const rules = ruleLines.map((line) => effectTextLayout(line, s, 18, 20));
  g.restore();
  const layout = { nameFont, title, rules };
  sizes.set(key, layout);
  return layout;
}

type CardEffectLine = [label: string, valueColor?: string];

function cardEffectLines(effects: CardDef['effects'], face: FaceView, applied: boolean): CardEffectLine[] {
  const lines: CardEffectLine[] = [];
  const { per, hits, blk, pierce, healMax, drawMax, selfHp } = face;
  if (per > 0 || (applied && effects.attack)) {
    const prefix = !applied && dynamicAmount(effects.attack?.damage) ? '当前 ' : '造成 ';
    const damage = hits > 1 ? `${per}×${hits}` : String(per);
    lines.push([`${prefix}${damage} 点伤害`, C.numDmg]);
  }
  if (blk > 0 || (applied && effects.block !== undefined)) {
    const prefix = !applied && dynamicAmount(effects.block) ? '当前 ' : '获得 ';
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
  const kind = junk ? 'junk' : cardType(card);
  const s = w / 220;
  const pad = 17 * s;
  const left = x + pad;
  const bodyW = w - 2 * pad;
  const mid = x + w / 2;
  const ink = '#f2e6cd';
  g.save();
  g.textBaseline = 'middle';
  const { nameFont, title, rules } = cardTextLayout(card, w, s, bodyW, opts.up ?? false);
  g.save();
  g.translate(x, y); g.scale(s, s);
  drawCardFrame(card.id, kind, CARD_SEALS[kind].icon, h / s, !!opts.highlighted);
  g.restore();

  g.textAlign = 'center';
  g.font = nameFont;
  g.lineJoin = 'round';
  if (opts.up) {
    g.lineWidth = 3 * s;
    g.strokeStyle = '#49341d';
    g.strokeText(title, mid + 3 * s, y + 23 * s);
  }
  g.fillStyle = opts.up ? '#ffdd63' : CARD_PAPER.ink;
  g.fillText(title, mid + 3 * s, y + 23 * s);
  g.font = font(Math.round(14 * s), 600, FONT_UI);
  g.fillStyle = '#252b2b';
  g.fillText(kind === 'junk' ? '杂念' : CARD_TYPE_META[kind].name, mid, y + 147 * s);

  const footerFont = font(Math.round(16 * s), 600, FONT_UI);
  g.font = footerFont;
  const notes = opts.note ? wrapText(opts.note, bodyW).slice(0, 2) : [];
  const lines: CardEffectLine[] = junk
    ? [['无法打出']]
    : cardEffectLines(card.effects, effFace(out), opts.applied ?? false);
  const simple = lines.length === 1 && !rules.length;
  const footerY = y + h - (notes.length ? 18 + notes.length * 19 : 17) * s;
  const top = y + 161 * s;
  const space = footerY - top;
  const compact = lines.length * 26 + rules.length * 22 + 3 > space / s;
  const step = simple ? space : (compact ? 21 : 26) * s;
  const ruleHeight = (compact ? 19 : 22) * s;
  const gap = lines.length && rules.length ? (compact ? 1 : 3) * s : 0;
  const contentHeight = lines.length * step + gap + rules.length * ruleHeight;
  const fit = Math.min(1, space / Math.max(1, contentHeight));
  let lineY = top + (space - contentHeight * fit) / 2;
  for (const [label, value] of lines) {
    const layout = effectTextLayout(label, s, simple ? 19 : 18, simple ? 22 : 20);
    const scale = Math.min(fit, bodyW / Math.max(1, layout.width));
    g.save();
    g.translate(mid - layout.width * scale / 2, lineY + step * fit / 2);
    g.scale(scale, scale);
    paintEffectText(layout.runs, 0, 0, ink, value ?? ink);
    g.restore();
    lineY += step * fit;
  }
  lineY += gap * fit;
  const ruleStep = ruleHeight * fit;
  for (const { runs, width } of rules) {
    const scale = Math.min(fit, bodyW / Math.max(1, width));
    g.save();
    g.translate(mid - width * scale / 2, lineY + ruleStep / 2);
    g.scale(scale, scale);
    paintEffectText(runs, 0, 0, ink, C.numRule);
    g.restore();
    lineY += ruleStep;
  }

  if (notes.length) {
    cutRule(left, footerY, bodyW, ink, 0.24);
    g.font = footerFont;
    g.fillStyle = ink;
    g.textAlign = 'left';
    notes.forEach((line, i) => g.fillText(squeeze(line, bodyW), left, footerY + (13 + 19 * i) * s));
  }
  g.restore();
}

/** 三选一的模式卡。 */
interface ChoiceCardOpts {
  /** 身份色：刻线、边框和徽记。 */
  color: string;
  icon: ModePrint;
  title: string;
  desc: string;
  hovered: boolean;
  powers: string[];
}

/**
 * 三张卡的说明行数可以不同，但宝物行用同一锚点，底边始终对齐。
 */
export function choiceCard(x: number, y: number, w: number, h: number, o: ChoiceCardOpts) {
  const pad = 24;
  const pressed = o.hovered && pointer.down && pointer.dragDist < 8;
  g.save();
  if (o.hovered && !reduceMotion()) g.translate(0, pressed ? 1 : -4);
  const tone = o.icon === 'book' ? '#304f4b' : o.icon === 'records' ? '#544633' : '#543a36';
  paperFace(x, y, w, h, o.hovered ? '#37433e' : '#1c2627', o.hovered ? PRINT.parchment : '#826e52', pressed ? 0 : 4, true);
  paperFace(x + 6, y + 6, w - 12, 144, tone, withAlpha(o.color, .46), 0, true);
  g.save();
  g.translate(x + w / 2, y + 78);
  g.scale(1.34, 1.34);
  modePrint(o.icon, 0, 0);
  g.restore();
  text(o.title, x + pad, y + 182, {
    size: 27, weight: 700, family: FONT_TITLE, color: o.color, maxW: w - pad * 2,
  });
  g.font = font(18, 400, FONT_UI);
  wrapText(o.desc, w - pad * 2).forEach((ln, i) => {
    text(ln, x + pad, y + 222 + i * 26, { size: 18, color: C.ink });
  });
  const fy = y + h - 62;
  cutRule(x + pad, fy, w - pad * 2, o.color, .46);
  text('初始宝物', x + pad, fy + 30, { size: 16, color: C.ink2 });
  text(o.powers.join(' · ') || '无', x + w - pad, fy + 30, {
    size: 17, weight: 600, color: o.powers.length ? PRINT.parchment : C.ink2, align: 'right', maxW: w - pad * 2 - 80,
  });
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
