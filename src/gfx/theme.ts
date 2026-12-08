/** 一套颜色和字体，所有绘制都从这里取，改主题只改这一处。 */
export const C = {
  void: '#0c0e0d',
  bg: '#141614',
  panel: '#20231f',
  panelHi: '#2b3029',
  line: '#474c40',
  lineHi: '#777c68',

  ink: '#f6ebd2',
  ink2: '#e0d4bb',
  dim: '#c1b59e',
  faint: '#a99e88',

  gold: '#dfbc7f',
  goldDim: '#a48756',
  red: '#e58d79',
  redDim: '#c77d70',
  green: '#a2bf92',
  blue: '#91bbca',
  purple: '#c2a5bd',
  cyan: '#98c5b4',
  orange: '#e6a979',

  // 战斗护盾叠在深色舞台上，使用独立的浅色。
  numBlk: '#a6dcff',

  // 血量条专用：旧纸 / 铜 / 朱砂 / 灰紫，都是降过饱和的档案色。
  // 原先直接拿 green / gold / red 填胶囊，荧光色在深蓝黑底上比立绘还亮：
  // HUD 抢了画面，也和「细金线 + 衬线字」的全局语言对不上。
  hpCalm: '#d7bd8b',
  hpWarn: '#c68a52',
  hpDanger: '#b95048',
  hpFoe: '#ab5049',
  hpBoss: '#9b7088',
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
  sheet: '#191d19',
  cut: '#d1af77',
  groove: '#131613',
  stock: '#c8ae7c',
} as const;

export const UI_EDGE = {
  foreground: 'rgba(246,235,210,.48)',
  control: 'rgba(246,235,210,.20)',
  hover: 'rgba(246,235,210,.48)',
  divider: 'rgba(246,235,210,.12)',
} as const;

/** 档案封面、纸签和阅读区域的印色。 */
export const ARCHIVE = {
  panel: '#24231e',
  inset: '#1e1c18',
  row: '#2b2821',
  hover: '#353024',
  edge: withAlpha(PRINT.paper[3], 0.42),
  backing: '#80664e',
  label: '#d9bd8d',
  labelHover: '#edcfa1',
  labelEdge: '#e9ce9e',
} as const;

/** 卡纸沿用旧铜边，浅纸上的印色用深色，叠成手牌后也能分清字和印记。 */
export const CARD_PAPER = {
  face: '#d8c198', lit: '#ecd6ac', junk: '#c8bba3', edge: '#826646',
  ink: '#2a2119', body: '#44372a', brass: '#795023',
  attack: '#823c31', defense: '#2d5158', skill: '#544261', muted: '#5d5145', heal: '#3c5938',
  back: '#413729', backInk: '#dfc295',
} as const;

/**
 * 全屏遮罩的**氛围**不透明度。它只负责让书架纹理退到面板后面，不负责挡字——`scenes/layers.ts`
 * 在只留背景的面板下根本不画世界层，所以底层没有文字可透出来。
 * 答题面板走 `dimQuestion()` 的渐变，让周围的战场退到背景。
 */
export const SCRIM = 0.27;

export const FONT_UI =
  '"Noto Sans SC","PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif';
export const FONT_TITLE =
  '"Noto Serif SC","Songti SC","Source Han Serif SC","SimSun",Georgia,serif';
export const FONT_NUM = '"SF Mono",ui-monospace,"Cascadia Mono",Consolas,monospace';

export const font = (size: number, weight = 400, family = FONT_UI) =>
  `${weight} ${size}px ${family}`;

/** 主题色：同一主题在牌、结算里颜色一致，形成视觉记忆。 */
const TOPIC_COLORS = [C.blue, C.green, C.gold, C.purple, '#da9cab', C.cyan, C.orange];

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
