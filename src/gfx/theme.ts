/** 一套颜色和字体，所有绘制都从这里取，改主题只改这一处。 *
 *
 * 配色不是凭感觉定的，规则来自三组证据：
 *   1. 明度只有两档时（黑底 + 亮米色卡），卡和按钮像"贴"上去的 —— 所以暗部给四档明度，
 *      纸面单独一档，文字与背景的对比度按 WCAG 公式卡过：正文 ≥7:1，次要 ≥4.5:1，控件描边 ≥3:1。
 *   2. 强调色泛滥等于没有强调 —— 全站只有一个暖色（gold），只用在"现在能点"和关键数值上；
 *      面板外框、刻线、标题这些装饰一律走中性线色（lineHi）。
 *   3. 大面积高饱和色会加速视觉疲劳；暗底上的红字最累、黄/白字最省眼；
 *      冷色线索更能维持注意，暖色只适合短促地"看一眼"。所以背景统一在冷中性家族里，
 *      语义色压到四种且等明度、低饱和。
 */

import type { NodeType } from '../core/model';


/**
 * 暗部是压低饱和度的炭墨衬纸，文字、卡面和场景印色各自独立。
 * 不用纯黑：纯黑配纯白的对比峰值会在散光人群里产生光晕。
 */
export const C = {
  void: '#0b0d0e',
  bg: '#121517',
  panel: '#2b2926',
  panelHi: '#36332e',
  /** 装饰性分隔线（不必达 3:1）。 */
  line: '#574f45',
  /** 控件描边与需要识别的边线（≥3:1）。 */
  lineHi: '#91836f',

  /** 暗底文字：暖白而非纯白，正文不用红色。 */
  ink: '#e2ddd1',
  ink2: '#c6c1b5',
  dim: '#a39e92',
  faint: '#9d998f',

  /** 唯一强调色：暖琥珀。留给"现在能点"和关键数值。 */
  gold: '#e2a55c',
  goldDim: '#b0844c',

  /** 语义色：四种用途（攻/防/技/疗），低饱和、等明度，暗底上都能当文字。 */
  red: '#d98f7c',
  redDim: '#c98576',
  green: '#90b89c',
  blue: '#8ab4c6',
  purple: '#a99bc6',
  cyan: '#8fc0b8',
  orange: '#d99a6c',

  // 战斗护盾叠在深色舞台上，使用独立的浅色。
  ward: '#a8cfe0',

  // 卡面数字印在深色说明区；地图和宝物的浅纸面另用 CARD_PAPER.danger。
  numDmg: '#ffab89',
  numBlk: '#9adcf6',
  numDraw: '#dbc3ff',
  numHeal: '#a3e3b8',
  numCost: '#ffa2ae',
  numRule: '#ffda88',

  // 血量条专用：旧纸 / 铜 / 朱砂 / 灰紫，都是降过饱和的档案色。
  hpCalm: '#a8bfa0',
  hpWarn: '#d3a25f',
  hpDanger: '#c7705f',
  hpFoe: '#c27a6a',
  hpBoss: '#a993b8',
} as const;

/** 版画立绘按墨、暗面、承光面、材料边缘排色；小面积印记用独立的朱砂或铜色。 */
export const PRINT = {
  ink: '#15181a', black: '#242627', parchment: '#f1d8a1', brass: '#d1a266',
  stamp: '#9d443f', cord: '#ed866a', ward: '#a9d8d5', wardDark: '#345b62',
  jade: ['#233e43', '#386168', '#578782', '#a4b2a0', '#e1b773'],
  paper: ['#3c3636', '#66504c', '#aa806e', '#ead4a6', '#dc7960'],
  bronze: ['#373234', '#624542', '#a16a51', '#d5a675', '#eb9c60'],
  sage: ['#293d3a', '#3d5350', '#768573', '#c2bd92', '#d9b479'],
  plum: ['#3c3243', '#634855', '#986a7d', '#d1a3a0', '#e2aa80'],
  steel: ['#2c3642', '#474f63', '#758194', '#b8c1bd', '#e0b078'],
} as const;

/** 界面印色比立绘更平，给密集规则文字留足对比度。 */
export const PRESS = {
  sheet: C.panel,
  cut: C.lineHi,
  groove: '#171613',
  stock: '#c4b594',
} as const;

/**
 * 控件描边用 ink 的透明度叠在面板上：control 已经调到约 3:1，
 * 装饰性的 divider 保持很淡，不去抢文字。
 */
export const UI_EDGE = {
  foreground: 'rgba(226,221,209,.56)',
  control: 'rgba(226,221,209,.40)',
  hover: 'rgba(226,221,209,.52)',
  divider: 'rgba(226,221,209,.12)',
} as const;

/** 档案封面、纸签和阅读区域的印色。 */
export const ARCHIVE = {
  panel: '#273232',
  inset: '#1c2627',
  row: '#222d2d',
  hover: '#37433e',
  selected: '#33534d',
  rim: '#a48a61',
  paper: '#bfb398',
  ink: '#2c251e',
  mutedInk: '#493e30',
  codePaper: '#a9a58f',
  codeInk: '#103935',
  correctInk: '#163d34',
  wrongInk: '#602b21',
  correct: '#aeb69f',
  wrong: '#c0a391',
  secondary: '#c2c6b9',
  edge: withAlpha(C.ink, 0.28),
  backing: '#594b3d',
  label: '#b5a382',
  labelHover: '#c6b593',
  labelEdge: '#d6c8a8',
} as const;

/** 画布和原生表单使用相同的平面印色，状态变化不改变控件尺寸。 */
export const CONTROL = {
  primary: { fill: '#dec394', hover: '#edd5a5', down: '#cba979', edge: '#ebce99', ink: '#1f1811' },
  ghost: { fill: '#243232', hover: '#33504b', down: '#203733', edge: '#927b5c', ink: C.ink },
  selected: { fill: ARCHIVE.selected, hover: '#3a6159', down: '#274841', edge: '#77978a', ink: C.ink },
  danger: { fill: '#452d2a', hover: '#633831', down: '#382421', edge: '#b97c68', ink: '#ffc1ab' },
  disabled: { fill: '#2c302e', hover: '#2c302e', down: '#2c302e', edge: '#575953', ink: C.faint },
} as const;
export const CONTROL_FOCUS = PRINT.brass;

/**
 * 卡纸：正极性（深字浅底）—— 需要阅读的内容一律用纸面，
 * 小字号下深字浅底比浅字深底更省眼。纸面压到中明度并偏暖，
 * 和暖色战场是同一族色，卡面不再像一块发光的亮片。
 */
export const CARD_PAPER = {
  face: '#a3906f', lit: '#b3a07d', hi: '#c4b28d', junk: '#948a76', edge: '#5f4c36',
  /** 纸下的垫层：原来用冷灰，暖色场景里会发青。 */
  under: '#3d2f22',
  ink: '#1f1811', body: '#2e251c', brass: '#5a3d1b', muted: '#463c30',
  attack: '#8a3729', defense: '#28505c', skill: '#54426a', heal: '#385a3a', danger: '#7a261b',
  back: '#3b3327', backInk: '#d8c49c',
} as const;

/**
 * 血量条：槽是暖色纸板，填充是一条档案色的纸，掉血残影是纸上还没干的一层浅色。
 * 原来的槽底用冷黑（PRESS.groove），放在暖色战场里会发青，像另一套 HUD。
 */
export const HP_BAR = {
  plate: '#2b2219',
  plateEdge: withAlpha(C.ink, 0.2),
  groove: '#1a1410',
  /** 刚掉的那一截：比填充浅、比槽底亮，收拢时像墨迹褪掉。 */
  trail: '#e6d5b0',
  /** 数字压在纸上是深墨，压在空槽上是暖白，跨在分界线上也不会被切开。 */
  inkOnFill: CARD_PAPER.ink,
  inkOnGroove: C.ink,
} as const;

/**
 * 地图：草纸摊在深色木桌上，墨是暖褐。
 * 外围原来用冷黑（PRESS.groove），纸像漂在黑里；换成一档暖褐后才是"摊在桌上"。
 * 节点只用很淡的水彩晕染区分类型——纸片的层次留给战场，地图保持"画在纸上"的平。
 */
export const MAP = {
  deskLight: '#281e16',
  deskDark: '#150f0b',
  sheetTop: '#d8caa6',
  sheetBottom: '#c6b48d',
  /** 未走的路与节点：偏淡的暖褐墨，让它退到纸里。 */
  ink: CARD_PAPER.muted,
  /** 当前所在、已走过的路、能点的节点：最实的一档墨。 */
  inkStrong: CARD_PAPER.ink,
  /** 朱砂只标记下一步。 */
  open: CARD_PAPER.attack,
  /** 节点水彩晕染的不透明度：只做底色，不抢墨线。 */
  wash: 0.2,
  /** 当前所在节点的晕染重一档，一眼能认出"我在这"。 */
  washHere: 0.32,
} as const;

/** 节点类型的水彩底色：沿用卡面数字那几族色，地图和卡牌的颜色记忆一致。 */
export const NODE_TINT: Record<NodeType, string> = {
  fight: CARD_PAPER.attack,
  elite: CARD_PAPER.skill,
  rest: CARD_PAPER.heal,
  shop: CARD_PAPER.brass,
  event: CARD_PAPER.defense,
  boss: CARD_PAPER.danger,
};

/**
 * 全屏遮罩的**氛围**不透明度。它只负责让书架纹理退到面板后面，不负责挡字——`scenes/layers.ts`
 * 在只留背景的面板下根本不画世界层，所以底层没有文字可透出来。
 * 答题面板走 `dimQuestion()` 的渐变，让周围的战场退到背景。
 */
export const SCRIM = 0.42;

/**
 * 字体只留两族：界面与标题共用无衬线（黑体在屏幕上的辨认阈值最低，小字号尤其明显），
 * 数字用等宽保证列对齐。层级靠字重和字号，不再混宋体。
 */
export const FONT_UI =
  '"Noto Sans SC","PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif';
export const FONT_TITLE = FONT_UI;
export const FONT_NUM = '"SF Mono",ui-monospace,"Cascadia Mono",Consolas,monospace';

export const font = (size: number, weight = 400, family = FONT_UI) =>
  `${weight} ${size}px ${family}`;

/** 主题色：同一主题在牌、结算里颜色一致，形成视觉记忆。色相数量压到五个。 */
const TOPIC_COLORS = [C.blue, C.green, C.gold, C.purple, C.red];

export function topicColor(topic: string): string {
  let h = 0;
  for (let i = 0; i < topic.length; i++) h = (h * 31 + topic.charCodeAt(i)) >>> 0;
  return TOPIC_COLORS[h % TOPIC_COLORS.length];
}

export function withAlpha(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** 把颜色往白（k>0）或黑（k<0）推一点：纸面的受光面与背光面。 */
export function tone(hex: string, k: number): string {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  const mix = (c: number) => Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k));
  return `rgb(${mix((n >> 16) & 255)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
}
