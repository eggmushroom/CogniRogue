import { g, roundRect, wrapText } from './canvas';
import { onClick, hover, pointer } from '../input';
import { C, PRESS, font, FONT_TITLE, FONT_UI, FONT_NUM, withAlpha } from './theme';
import { EFFS, effFace } from '../core/model';
import { cardKind, cardType, CARD_TYPE_META } from '../core/cards';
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

/** 刻痕留在边缘，不穿过正文。 */
export function cutRule(x: number, y: number, w: number, color: string = C.gold, alpha = 0.42) {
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
type ButtonOpts = { size?: number; sub?: string; mark?: ArtIconName; disabled?: boolean; r?: number };

export function button(
  x: number, y: number, w: number, h: number, label: string,
  kind: BtnKind = 'ghost', opts: ButtonOpts = {},
) {
  const hv = !opts.disabled && hover(x, y, w, h);
  const pressed = hv && pointer.down && pointer.dragDist < 8;
  g.save();
  if (pressed && !reduceMotion()) g.translate(0, 2);

  const base = kind === 'primary' ? (hv ? PRESS.vermilionHi : PRESS.vermilion)
    : kind === 'danger' ? withAlpha(C.red, hv ? 0.24 : 0.1)
      : hv ? C.panelHi : PRESS.sheet;
  const edge = kind === 'danger' ? C.red : C.gold;
  panel(x, y, w, h, {
    radius: opts.r,
    fill: opts.disabled ? C.panel : base,
    stroke: opts.disabled ? C.lineHi : hv ? edge : withAlpha(edge, kind === 'ghost' ? 0.37 : 0.7),
  });
  if (!opts.disabled && w >= 64 && h >= 30) {
    cutRule(x + 7, y + h - 6, w - 14, edge, pressed ? 1 : hv ? 0.78 : 0.34);
  }
  if (opts.mark) drawArtIcon(opts.mark, x + 24, y + h / 2, 20, opts.disabled ? C.dim : hv ? C.ink : C.gold);

  const cy = opts.sub ? y + h / 2 - 9 : y + h / 2;
  text(label, x + w / 2, cy, {
    size: opts.size ?? 20,
    weight: 600,
    align: 'center',
    color: opts.disabled ? C.dim : kind === 'primary' ? C.ink : C.ink2,
  });
  if (opts.sub) {
    text(opts.sub, x + w / 2, y + h / 2 + 14, { size: 14, align: 'center', color: !opts.disabled && kind === 'primary' ? C.ink : C.dim });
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
      g.fillStyle = 'rgba(255,255,255,.55)';
      g.fillRect(Math.round(x + fw) - 1, y + 1, 1, h - 2);
    }
  }

  // 刻度：极细淡金线，压在全槽上；不再把血条切成黑边四段。
  if (opts.ticks && opts.ticks > 1) {
    g.save();
    roundRect(x, y, w, h, r);
    g.clip();
    g.strokeStyle = withAlpha(C.gold, 0.22);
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

  // 1px 细金框，和模式面板 / 卡牌外框同一条语言。
  roundRect(x + 0.5, y + 0.5, w - 1, h - 1, r);
  g.strokeStyle = withAlpha(C.gold, 0.32);
  g.lineWidth = 1;
  g.stroke();

  if (opts.label) {
    // 等宽数字 + 一层极淡暗影当描边；压在填充上和空槽上都能读，不用粗白大字。
    g.shadowColor = 'rgba(4,6,10,.85)';
    g.shadowBlur = 3;
    text(opts.label, x + w / 2, y + h / 2 + 1, {
      size: Math.min(h * 0.68, 16), align: 'center', weight: 600,
      family: FONT_NUM, color: '#f5edda',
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

type CardKindView = ReturnType<typeof cardKind>;
type FaceView = ReturnType<typeof effFace>;
type EffView = (typeof EFFS)[keyof typeof EFFS];

function drawCardFrame(
  x: number, y: number, w: number, h: number, tc: string, opts: CardOpts,
) {
  const edge = opts.up ? C.gold : tc;
  const raised = opts.highlighted;
  panel(x, y + 4, w, h, { fill: C.void, stroke: 'none' });
  panel(x, y, w, h, {
    fill: raised ? C.panelHi : PRESS.card,
    stroke: withAlpha(edge, opts.up || raised ? 1 : 0.56),
    accent: edge,
  });
  if (raised) cutRule(x + 12, y + h - 8, w - 24, edge, 0.82);
}

function drawCardHeader(
  x: number, y: number, w: number, s: number, pad: number,
  kind: CardKindView, typeMeta: { name: string; color: string }, eff: EffView, badgeWidth: number,
) {
  // 右上角写类别；知识卡的徽章按效果着色。
  const badgeName = typeMeta.name;
  const badgeColor = kind === 'basic' ? typeMeta.color : eff.color;
  if (kind !== 'junk') {
    const lw = badgeWidth + 24 * s;
    const bh = 18 * s;
    const bx = x + w - pad - lw;
    const by = y + 21 * s;
    panel(bx, by, lw, bh, { r: 1, fill: PRESS.sheet, stroke: withAlpha(badgeColor, 0.5) });
    g.fillStyle = badgeColor;
    g.fillRect(bx + 6 * s, by + 6 * s, 2 * s, bh - 12 * s);
    text(badgeName, bx + 14 * s, by + bh / 2 + 0.5, {
      size: Math.round(11 * s), align: 'left', color: badgeColor, weight: 700,
    });
  }
}

function drawCardNote(x: number, y: number, w: number, h: number, r: number, pad: number, s: number, note: string) {
  g.save();
  roundRect(x, y, w, h, r);
  g.clip();
  const nh = 58 * s;
  const ng = g.createLinearGradient(0, y + h - nh, 0, y + h);
  ng.addColorStop(0, 'rgba(7,9,14,0)');
  ng.addColorStop(0.55, 'rgba(7,9,14,.6)');
  ng.addColorStop(1, 'rgba(7,9,14,.92)');
  g.fillStyle = ng;
  g.fillRect(x, y + h - nh, w, nh);
  g.font = font(Math.round(12.5 * s), 600, FONT_UI);
  // 注脚和牌名共用左栏；长句允许两行，避免截掉规则。
  g.textAlign = 'left';
  g.fillStyle = C.ink2;
  const noteLines = wrapText(note, w - pad * 2).slice(0, 2);
  noteLines.forEach((ln, i) => {
    g.fillText(squeeze(ln, w - pad * 2), x + pad, y + h - (20 + (noteLines.length - 1 - i) * 15) * s);
  });
  g.restore();
}

// 乘数和正负号跟随数字，不落成普通正文，例如 3×5、×2、+1。
const CARD_NUMBER = /([+−×-]?\d+(?:\.\d+)?(?:×\d+)?)/g;

interface EffectRun { text: string; font: string; number: boolean; offset: number }

function effectTextLayout(label: string, s: number, numberSize: number, measureLine = true) {
  const fonts = [font(Math.round(14 * s), 400, FONT_UI), font(Math.round(numberSize * s), 700, FONT_NUM)];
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
  nameWidth: number;
  badgeWidth: number;
  rules: EffectRun[][];
}

// 卡牌定义与主题字体固定；各界面使用固定逻辑宽度，动画仅缩放绘制坐标。
// 只缓存静态排版，规则显示几行与实时数值仍由本帧的结算结果决定。
const cardTextLayouts = new WeakMap<CardDef, Map<number, CardTextLayout>>();

function cardTextLayout(card: CardDef, w: number, s: number, pad: number, kind: CardKindView, badge: string) {
  let sizes = cardTextLayouts.get(card);
  const cached = sizes?.get(w);
  if (cached) return cached;
  if (!sizes) { sizes = new Map(); cardTextLayouts.set(card, sizes); }

  g.save();
  const nameFont = font(Math.round(21 * s), 700, FONT_TITLE);
  g.font = nameFont;
  const maxW = w - pad * 2;
  const nameLines = kind === 'junk' ? ['杂念'] : wrapText(card.name, maxW).slice(0, 2);
  const nameWidth = g.measureText(nameLines[0] ?? '').width;
  g.font = font(Math.round(11 * s), 700, FONT_UI);
  const badgeWidth = kind === 'junk' ? 0 : g.measureText(badge).width;
  const rule = kind === 'junk' ? '' : cardRuleOf(card);
  const rules = rule
    ? wrapText(rule, maxW, (line) => effectTextLayout(line, s, 16).width)
      .map((line) => effectTextLayout(line, s, 16, false).runs)
    : [];
  g.restore();
  const layout = { nameFont, nameLines, nameWidth, badgeWidth, rules };
  sizes.set(w, layout);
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
  const kind = cardKind(card);
  const typeMeta = CARD_TYPE_META[cardType(card)];
  const tc = kind === 'junk' ? C.faint : typeMeta.color;
  const eff = EFFS[card.eff] ?? EFFS.strike;
  // 卡面不再自己折算：调用方传的就是 planStrike 给结算用的同一份 EffOut。
  const face = effFace(out);
  const r = 3;

  g.save();
  drawCardFrame(x, y, w, h, tc, opts);

  const pad = w * 0.09;
  const s = w / 220;

  const lh = 26 * s;
  const eh = 24 * s;

  const { nameFont, nameLines, nameWidth, badgeWidth, rules } = cardTextLayout(card, w, s, pad, kind, typeMeta.name);
  drawCardHeader(x, y, w, s, pad, kind, typeMeta, eff, badgeWidth);
  g.font = nameFont;
  const by0 = y + 71 * s;
  const effectsY = by0 + nameLines.length * lh + 9 * s;
  const bottomY = y + h - 15 * s;
  const lines = kind === 'junk' ? [] : cardEffectLines(card.effects, face, opts.applied ?? false);

  // 排版和绘制共用效果行；杂念的不可打出提示不挤占水印空间。
  const freeRows = Math.max(0, Math.floor((bottomY - effectsY) / eh) - lines.length);
  const ruleLines = rules.length <= freeRows ? rules : rules.slice(0, freeRows);
  const textBot = effectsY + (lines.length + ruleLines.length) * eh;
  const room = Math.max(0, bottomY - textBot);
  const artS = Math.min(h * 0.42, Math.max(h * 0.22, room * 1.05));
  drawArtIcon(
    kind === 'junk' ? 'junk' : eff.key,
    x + w * 0.5, textBot + room * 0.5, artS,
    tc,
    { alpha: kind === 'junk' ? 0.18 : 0.08 },
  );

  const bodyCol = kind === 'junk' ? C.faint : C.ink2;

  g.fillStyle = kind === 'junk' ? C.dim : C.ink;
  g.textAlign = 'left';
  nameLines.forEach((ln, i) => g.fillText(ln, x + pad, by0 + i * lh));

  // 精炼标记放在名字后，右上角留给类别徽章。
  if (opts.up) {
    text('+', x + pad + nameWidth + 1.5 * s, by0, {
      size: Math.round(21 * s), weight: 800, color: C.gold,
    });
  }

  // 名字下的短线是分隔符，不是装饰框。
  if (kind !== 'junk') {
    const lineWidth = Math.max(40 * s, Math.min(w - pad * 2, nameWidth));
    cutRule(x + pad, by0 + (nameLines.length - 1) * lh + 9.5 * s, lineWidth, C.gold, 0.35);
  }

  let lineY = effectsY;
  const paintLine = (label: string, value: string = bodyCol) => {
    paintEffectText(effectTextLayout(label, s, 19, false).runs, x + pad, lineY, bodyCol, value);
    lineY += eh;
  };
  if (kind === 'junk') {
    paintLine('无法打出');
  } else {
    for (const [label, value] of lines) paintLine(label, value);
    for (const runs of ruleLines) {
      paintEffectText(runs, x + pad, lineY, bodyCol, C.numRule);
      lineY += eh;
    }
    cutRule(x + pad, bottomY, w - pad * 2, tc, 0.22);
  }

  // 说明画在卡内底部，用向下压暗的渐变托底。
  if (opts.note) drawCardNote(x, y, w, h, r, pad, s, opts.note);
  g.restore();
}

/** 三选一用的目录卡：序号 + 徽记 + 标题 + 说明 + 底部事实行 + 动作提示。 */
interface ChoiceCardOpts {
  /** 身份色：刻线、边框和徽记。 */
  color: string;
  /** 左上角序号，读成"目录里的第几条" */
  tag: string;
  /** 右上角徽记的一个字 */
  mark: string;
  title: string;
  desc: string;
  hovered: boolean;
  /** 底部事实行：标签（如「初始增益 · 2」）+ 值（如「镇纸 · 课表」） */
  factLabel: string;
  fact: string;
  /** 值为"空"时压暗，不假装这是一条正经信息 */
  factMuted?: boolean;
  /** 说明占几行槽位（默认 3）。槽位是排版锚点：卡高按它算，不留多余空档。 */
  descLines?: number;
  /** 动作提示：常态 / hover 两版 */
  cta: [string, string];
}

/**
 * 三张卡的说明行数可以不同，但事实行用同一锚点，底边始终对齐。
 */
export function choiceCard(x: number, y: number, w: number, h: number, o: ChoiceCardOpts) {
  const pad = 30;
  g.save();
  // 抬升只动画，不动命中矩形：鼠标停在原处时卡不会自己跑开再回来
  if (o.hovered && !reduceMotion()) g.translate(0, pointer.down ? -3 : -7);

  panel(x, y, w, h, {
    accent: o.color, fill: o.hovered ? C.panelHi : PRESS.sheet,
    stroke: withAlpha(o.color, o.hovered ? 0.95 : 0.48),
  });

  text(o.tag, x + pad, y + 42, { size: 12, weight: 700, color: withAlpha(o.color, 0.72) });

  // 徽记和增益徽记右上角那个标签同一个位置：玩家已经学会"右上角是身份"
  const mx = x + w - pad - 16;
  const my = y + 38;
  panel(mx - 17, my - 17, 34, 34, { r: 1, fill: withAlpha(o.color, 0.14), stroke: o.color });
  text(o.mark, mx, my + 1, {
    size: 19, weight: 700, align: 'center', family: FONT_TITLE, color: o.color,
  });

  cutRule(x + pad, y + 60, w - pad * 2, o.color, 0.44);

  text(o.title, x + pad, y + 106, {
    size: 27, weight: 700, family: FONT_TITLE, color: C.ink,
  });
  g.font = font(27, 700, FONT_TITLE);
  const tw = Math.min(w - pad * 2 - 40, g.measureText(o.title).width);
  cutRule(x + pad, y + 118, tw + 14, o.color, o.hovered ? 0.84 : 0.44);

  g.font = font(13, 400, FONT_UI);
  g.fillStyle = C.ink2;
  g.textAlign = 'left';
  // 装不下的说明必须留省略号：静默截断的文案会被读成"这句本来就这样"
  const maxLines = o.descLines ?? 3;
  const lines = wrapText(o.desc, w - pad * 2);
  lines.slice(0, maxLines).forEach((ln, i) => {
    const cut = i === maxLines - 1 && lines.length > maxLines;
    g.fillText(cut ? ln.slice(0, -1) + '…' : ln, x + pad, y + 140 + i * 21);
  });

  const fy = y + h - 92;
  cutRule(x + pad, fy, w - pad * 2, o.color, 0.26);

  text(o.factLabel, x + pad, fy + 24, { size: 11, weight: 700, color: C.faint });
  text(o.fact, x + pad, fy + 48, {
    size: 13, weight: 600, color: o.factMuted ? C.faint : C.ink2, maxW: w - pad * 2,
  });

  text(o.hovered ? o.cta[1] : o.cta[0], x + w - pad, y + h - 20, {
    size: 12, align: 'right', weight: 700,
    color: o.hovered ? o.color : C.faint,
  });

  g.restore();
}

const HUD_ICONS = {
  attack: 'strike', shield: 'guard', junk: 'disrupt', buff: 'power', check: 'check',
  heart: 'heart', flame: 'flame', cards: 'cards', discard: 'discard', turn: 'turn', floor: 'floor',
} as const;

export type IconName = keyof typeof HUD_ICONS;

export function icon(name: IconName, cx: number, cy: number, s: number, col: string) {
  drawArtIcon(HUD_ICONS[name], cx, cy, s * 1.65, col);
}
