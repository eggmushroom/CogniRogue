/** 领域模型。这一层不认识 canvas，也不认识 DOM。 */

import type { EffOut } from './effects';

export interface Question {
  /** 单道题的稳定编号，作答记录按它保存。 */
  qid: string;
  /** 这道题属于哪一章。 */
  topic: string;
  topicTitle?: string;
  /** 同一主题的不同题目可以共用一个知识点。 */
  knowledgeId?: string;
  q: string;
  options: string[];
  answer: number;
  explain: string;
  /**
   * 选项语义依赖自己的位置（「以上都对」）。由题库 DSL 的 `! 固定顺序`
   * 显式声明，解析期校验；出题视图只读这个标记，不猜选项文案。
   */
  noShuffle?: boolean;
  disabled?: boolean;
}

/** 每次出题打乱选项后的视图；题面、判定、反馈必须读同一份。 */
export interface QView {
  options: string[];
  originalIndices: number[];
  answer: number;
}

/**
 * 题库：按主题分组的题目，加一份格式诊断。
 *
 * `issues` 非空时 `loadQuestionBank` 整体拒绝：写题人得知道自己哪一行错了。
 * 主题不存在时该章回退到全部题目，所以题库只限制格式，不限制主题。
 */
export interface AgentQuestionUse {
  dueAt: number;
  step: number;
  cycleAt?: number;
  resetId?: string;
}

export interface QuestionBank {
  name: string;
  byTopic: Record<string, Question[]>;
  /** 格式问题（带行号与题目标识）。空数组 = 格式合格。 */
  issues: string[];
  agentQuestions?: Record<string, Record<string, AgentQuestionUse>>;
}

/**
 * 卡牌身份，管规则不管数值：能不能答题、能不能被获取。
 * 与 `CardType`（类别）是两条独立的轴。
 */
export type CardKind = 'knowledge' | 'junk' | 'basic';

/** 卡牌类别：攻击 / 防御 / 技能。按效果自动归类，见 `cardType()`。 */
export type CardType = 'attack' | 'defense' | 'skill';

/** 图标、配色与出牌演出。它不隐式添加打击、抽牌或穿透。 */
export type Eff = 'strike' | 'pierce' | 'guard' | 'drain' | 'chain' | 'focus';

export type CardResource = 'block' | 'drawn' | 'strikes' | 'selfPaid' | 'played' | 'battleDrawn' | 'battleSelfPaid';

/** 固定量，或「基础值 + 每 N 个资源增加 M」；资源不是消耗。 */
export type CardAmount = number | {
  from: CardResource;
  base?: number;
  every?: number;
  per?: number;
};

export interface CardAttack {
  /** 每次打击的伤害，不是整张牌的总伤害。 */
  damage: CardAmount;
  /** 每张攻击牌必须显式给定打击次数，跟 art 无关。 */
  count: number;
  pierce?: boolean;
  /** 每次实际造成生命伤害时，最多回复的生命。 */
  drain?: number;
}

export interface CardPreparation {
  addDamage?: number;
  damageMultiplier?: number;
  extraHits?: number;
  blockMultiplier?: number;
}

export interface CardEffects {
  attack?: CardAttack;
  block?: CardAmount;
  draw?: number;
  heal?: number;
  selfHp?: number;
  /** 锋芒：本回合后续的每次打击加几点伤害。 */
  edge?: number;
  prepare?: CardPreparation;
}

/** 已累积的临时效果。攻击和格挡各自消费，不会互相抢走。 */
export interface StrikeBoost {
  mul: number;
  add: number;
  hits: number;
  guardMul?: number;
}

/** 精炼增量；只改变显式列出的能力，不自动往牌上加另一种效果。 */
export interface CardUp {
  damage?: number;
  count?: number;
  block?: number;
  drain?: number;
  draw?: number;
  heal?: number;
  selfHp?: number;
  edge?: number;
  prepare?: CardPreparation;
}

/** 知识卡只保存设计，不含题目。存档通过稳定 ID 还原牌，包括精炼副本。 */
export interface CardDef {
  id: string;
  name: string;
  eff: Eff;
  effects: CardEffects;
  up?: CardUp;
  kind: CardKind;
  type?: CardType;
}

export type ModeId = 'study' | 'review' | 'test';

/** 宝物：一局内每种只持有一件，不抽、不占牌位。 */
export type PowerId =
  | 'index' | 'mirrorcard' | 'lamp'
  | 'paperweight' | 'dogear' | 'bookmark' | 'sticky' | 'syllabus' | 'eraser'
  // 答错相关 + 学习向
  | 'slipcase' | 'scratch' | 'loupe' | 'margin' | 'corner' | 'mend'
  // 按作用域补齐
  | 'press' | 'code' | 'nightlight' | 'board' | 'tab' | 'stamp' | 'tea'
  | 'shelf' | 'polish' | 'gluepot' | 'seal' | 'whistle' | 'felt'
  | 'brush' | 'ledger' | 'atlas' | 'wish' | 'spine' | 'exlibris' | 'slim' | 'resin'
  // 局内节奏：回合结束、洗牌、效果放大
  | 'feather' | 'ink' | 'archive' | 'seed' | 'ribbon';

/**
 * 宝物多久兑现一次：`always` 常驻（由 `rulesOf` 折成数字）、`fight` 每场一次、
 * `stage` 每幕一次、`run` 整局一次、`instant` 拾取即结算。
 *
 * stagecheck 会检查声明 `always` 的宝物是否真的进了 `rulesOf`，否则构建失败。
 */
type PowerScope = 'always' | 'fight' | 'stage' | 'run' | 'instant';

export interface PowerDef {
  /** 仅在有答题环节的对局中投放。 */
  quizOnly?: true;
  id: PowerId;
  name: string;
  /**
   * 卡面那句 `card` 装不下的**边界**：每场一次、只对基础牌、划掉的不含正确答案。
   * 没有边界就不写 —— 复述 `card` 只会给"再补一句理由"留位置，而掉落面板上
   * 那三行字一旦开始解释设计，就成了作者在自言自语。
   */
  desc?: string;
  /** 宝物的效果句 */
  card: string;
  color: string;
  /** 多久兑现一次。见 `PowerScope` */
  scope: PowerScope;
}

export interface Pack {
  name: string;
  cards: CardDef[];
}

/**
 * 卡牌**定义** id（`c05` / `base:strike`），不是副本 id。
 * 牌组、手牌、抽牌堆、弃牌堆都是 id 数组；同名的另一份就是数组里的另一项，
 * 这一项的下标才是副本身份。精炼过的那一份用 `+` 后缀区分；未精炼的同名副本
 * 共用同一个 id。
 */
export type CardId = string;

type MoveKind = 'atk' | 'def' | 'jam' | 'buff';

export interface Move {
  k: MoveKind;
  /**
   * 这一招每段的伤害 = 它自己的 `dmg` **加**这个数（不写 = 0）。
   * 早先这里是倍率（`m: 0.55`），于是"轻击"在第四幕打出的数比第一幕多一倍半；
   * 加减法让招式的轻重在整局里保持同一个差值。
   */
  add?: number;
  /** 格挡值 / buff 值 */
  v?: number;
  /** 杂念张数 */
  n?: number;
  /** 多段 */
  times?: number;
}

/**
 * 敌人机制，每条只改一件玩家已经会做的决定：
 *   reviewer 一回合没答对就多挨 3 点 · pierce 你的格挡先少 6 点 · leech 你答错它回血
 *   oblivion 抓你错得最多的主题 · lethe 你每错一次它 +1 攻 · thorns 打它被反伤
 *   bulwark 你答错它叠格挡 · fog 每回合少抽 1 张
 *   haste 每回合 +1 攻
 *
 * 注释里的数字只是默认值；真正生效的量和玩家读到的那句话都由
 * `model/data.ts` 的 `mechAmt()` / `mechNote()` 给出，怪身上写了 `mechV` 就用它自己的。
 */
export type Mech =
  | 'reviewer' | 'pierce' | 'oblivion' | 'leech' | 'lethe'
  | 'thorns' | 'bulwark' | 'fog' | 'haste';

/** 每幕有自己的色相与机制母题。 */
export interface StageDef {
  /** 1..5 */
  i: number;
  key: string;
  /** 幕名，画在地图标题与战斗顶栏 */
  name: string;
  /** 一句话的场地描述，地图左栏用 */
  sub: string;
  /** 本幕主色：地图高光、幕名、节点底色都从这里取 */
  color: string;
  /** 立绘色相偏移；同一幕的怪共用一个色相 */
  hue: number;
}

/** 敌人的专属剪纸造型，和怪物 key 对应。 */
export type ArtKey =
  | 'shard' | 'examiner' | 'grub' | 'drift' | 'indexkite' | 'puncher' | 'inquisitor' | 'rereader' | 'bellwarden' | 'cataloguer'
  | 'bookmoth' | 'damp' | 'grubqueen' | 'stitchworm' | 'shelfspider' | 'moldcap' | 'wormking' | 'copyist' | 'shelfmantis' | 'devourer'
  | 'ghostprint' | 'typeblock' | 'compositor' | 'carbon' | 'inkroller' | 'typeswarm' | 'duplex' | 'stereotype' | 'rotary' | 'imprinter'
  | 'gluebeast' | 'stitchdoll' | 'leathercover' | 'gluepot' | 'waxcrab' | 'needlejack' | 'binder' | 'press' | 'seamcutter' | 'bound'
  | 'whisperer' | 'blankleaf' | 'ashencopy' | 'fgotten' | 'lockbox' | 'redactor' | 'silencer' | 'lethe' | 'sandkeeper' | 'oblivion';

export interface FoeTpl {
  key: string;
  name: string;
  type: 'fight' | 'elite' | 'boss';
  art: ArtKey;
  /** 属于第几幕（1..5）。同一种怪只在一幕里出现 —— 换幕就换一整套物种。 */
  stage: number;
  tag: string;
  hp: number;
  /** 幕内每上一个强度台阶（5 层），血量加几点。见 `foe.ts` 的 `TIER`。 */
  hpStep: number;
  dmg: number;
  moves: Move[];
  mech?: Mech;
  /**
   * 机制的量。不写就用 `BAL.mech` 的默认值；同一条机制在不同幕可以有不同强度。
   */
  mechV?: number;
  hue?: number;
}

export interface Foe extends FoeTpl {
  /** 开战时的攻击值；后续 e.dmg 增加的部分显示为强化层数。 */
  baseDmg: number;
  maxHp: number;
  hp: number;
  block: number;
  mv: number;
}

export interface EventOpt {
  t: string;
  /**
   * 副标题**一律是函数**，渲染时求值。
   *
   * 早先是 `string | (() => string)`：默认写字符串，只有会随增益变的那条改函数。
   * 结果是渲染处要 `typeof` 分叉，而且新加选项时没人提醒该用哪种 —— 静态字符串
   * 会悄悄锁死拿到增益之前的数字。统一成函数，分叉和「记得用对」一起消失。
   *
   * 文案里的数值只能来自本文件的代价常量，不能写字面量：守卫
   * （`content/no-literal-hp`）会扫 `\d+ 点生命`。
   */
  sub: () => string;
  /**
   * 这个选项要付多少点生命。**付不起就不可选**，不是"能付多少付多少"。
   *
   * 事件扣血有下限 1（随机事件不该终结一局），于是它曾经造成一个洞：
   * 文案承诺「失去 8 点生命」，1 血时照样给卡、只扣 0 点 —— 付不起的代价
   * 变成了免费。声明在这里之后，`chooseEventOption()` 统一拦截，
   * 文案写多少就必须真的扣多少。
   *
   * 选牌后才付的那几个（`G.pendingCost`）也要声明，因为玩家是在**选之前**
   * 就该知道这一下付不付得起。
   */
  payHp?: number;
  /** 除生命代价外的不可选原因；返回 null 表示没有限制。 */
  blocked?: () => string | null;
  /** 返回 null 表示这个选项没有被消费，面板留在原地让玩家重选 */
  run: () => string | null;
}

export interface EventDef {
  id: string;
  title: string;
  text: string;
  minStage?: number;
  opts: EventOpt[];
}

export type NodeType = 'fight' | 'elite' | 'rest' | 'event' | 'shop' | 'boss';

export interface MapNode {
  r: number;
  i: number;
  key: string;
  col: number;
  type: NodeType;
  next: number[];
}

/* ── 运行状态：只描述形状，唯一的可变实例在 `infra/state.ts` ── */

export interface Feedback {
  idx: number;
  /** 这一手问的题号 */
  qid: string;
  choice: number;
  right: boolean;
  /** 总伤害（分段结算后相加） */
  dmg: number;
  absorbed: number;
  blk: number;
  /** 这一手触发的是哪种效果 */
  eff: Eff;
  /** 每段原始伤害（结算前），只用于分段演出；展示请读 `parts`。 */
  hits: number[];
  /** 每段实际伤害与被格挡吸收的量；多段攻击不能拿 `hits` 当总伤。 */
  parts: { d: number; a: number }[];
  /** 内化回的血 */
  heal: number;
  /** 专注抽的牌 */
  draw: number;
  note: string;
  explain: string;
  question: string;
  options: string[];
  answer: number;
  topic: string;
}

export interface ReportRow { t: string; ok: number; bad: number; mast: number }

export interface GrowthParts {
  attempts: number;
  accuracy: number;
  exploration: number;
  victory: number;
}

export interface RunGrowth extends GrowthParts {
  before: number;
  total: number;
}

export interface ChapterRef {
  index: number;
  total: number;
  title: string;
}

export interface PracticeRun {
  /** 学习走完整五幕，未标记的是自选主题复习短关。 */
  study?: true;
  battle: number;
  lastAsked: Record<string, number>;
  /** 学习题源见底时避免紧接着重复上一题。 */
  lastQuestion?: string;
}

interface EndlessTest {
  kills: number;
  firstCorrect: number;
}

export interface ReportData {
  gameOnly?: { deckSize: number };
  win: boolean;
  bankId: string;
  test?: EndlessTest & { reason: 'quit' | 'dead'; answered: number; total: number };
  practice?: true;
  study?: { remaining: number; total: number };
  /** 结算时的全局层号，包含正在挑战的首领层。 */
  floor: number;
  /** 走到第几幕（1..5） */
  stage: number;
  /** 这一局最后一章的题目主题 */
  stageTopic: string;
  runOk: number;
  runBad: number;
  mastery: number;
  rows: ReportRow[];
  growth: RunGrowth;
  /** 本局收集的宝物 id。 */
  powers: PowerId[];
}

/** 选牌面板取消后回到哪里；不写表示直接关闭（调试入口 / 没有来源）。 */
export type CardPickFrom = { k: 'rest' } | { k: 'event'; ev: EventDef };
export type CardPickMode = 'up' | 'rm' | 'copy';

export interface ModelForm {
  baseUrl: string;
  model: string;
  key: string;
  /** 密钥是否明文。 */
  reveal: boolean;
  connection: boolean;
  ids: string[];
  search: string;
  page: number;
  picking: boolean;
  busy?: boolean;
}

export interface ComboCard {
  id: CardId;
  result: 'pending' | 'right' | 'wrong' | 'skipped' | 'direct';
  /** 已提交的答案快照，等整批答完才结算。 */
  response?: { choice: number; q: Question; view: QView };
  /** 只给实际发动的牌，保留到整组弃置。 */
  applied?: EffOut;
  recover?: boolean;
}

export interface Combo {
  /** 原始手牌下标，在整组记账前保持不变；筛掉的牌只先从画面离场。 */
  slots: number[];
  cards: ComboCard[];
  /** 原始连招索引；没有当前展示或执行的牌时为 -1。 */
  at: number;
  phase: 'answer' | 'stamp' | 'filter' | 'effect' | 'discard';
}

export type ShopOffer = ({ k: 'card'; id: CardId } | { k: 'relic'; id: PowerId }) & {
  price: number;
  sold?: boolean;
};

interface ShopPanel {
  k: 'shop';
  offers: ShopOffer[];
  browsing: boolean;
  notice?: string;
}

type QuestionPanel = { k: 'question'; idx: number; qid: string; topic: string; q: Question; view: QView };
export type StopPanel = ShopPanel | CardPickFrom;
export type HomeReturnPanel = QuestionPanel | ShopPanel | { k: 'none' | 'rest' } | { k: 'event'; ev: EventDef };

export interface RunAnswer {
  type: 'answer';
  qid: string;
  right: boolean;
  /** 洗牌前的 1-based 选项下标。 */
  choice: number;
  /** 本次显示顺序对应的原始下标（从 0 开始），旧记录没有此字段。 */
  optionOrder?: number[];
}

export interface ReviewQuestion<T> {
  /** 最近一次在前，切换历史作答不改变题目所属分类。 */
  attempts: T[];
  misses: number;
}
export type ReviewGroups<T> = Record<'wrong' | 'right' | 'reset', ReviewQuestion<T>[]>;

export type Panel =
  | { k: 'none' }
  | { k: 'boon'; msg?: string }
  | { k: 'replace-save'; from: Extract<Panel, { k: 'boon' | 'topic' }>; topics?: string[] }
  /**
   * 开局选主题。`picks` 是**勾选顺序**，不是集合：先勾的先出题，
   * 所以顺序有语义，别改成排序后存。
   */
  | { k: 'topic'; mode: 'review' | 'test'; picks: string[]; draft?: CardId[]; undo?: CardId[][]; msg?: string }
  | { k: 'test-deck'; picks: string[]; deck: CardId[]; undo?: CardId[][]; msg?: string }
  | { k: 'test-end'; from: QuestionPanel | { k: 'none' } }
  | { k: 'run-home'; from: HomeReturnPanel }
  /** `q` 是点开那一刻抽到的题目快照，答题期间不随题库变。 */
  | QuestionPanel
  | { k: 'answer-review'; resume?: StopPanel; groups: ReviewGroups<RunAnswer>; index: number; attempt: number; filter: 'right' | 'wrong' }
  | { k: 'reward'; cards: CardDef[]; ledger?: boolean; gold?: number }
  | ShopPanel
  | { k: 'relics'; resume?: StopPanel; from?: ReportData; focus?: { id: PowerId; viaList?: boolean } }
  /**
   * 精英 / Boss 掉落；只有一个 id，没有"要不要拿"。
   *
   * `cards` 是宝物当场放进牌组的卡：这一屏先展示宝物本身，
   * 关掉之后再把那几张牌的牌面摆出来，否则玩家只知道「藏书 生效」。
   */
  | { k: 'powerdrop'; id: PowerId; cards?: CardId[]; gold?: number; nextStageGold?: number }
  /**
   * 白送进牌组的卡。
   *
   * 早先只把卡名塞进一句会飘走的提示里，玩家读完也不知道那张牌打出来是几点 ——
   * 名字不等于牌面。这一屏把卡本身摆出来，看过才回到节点。
   */
  | { k: 'cardget'; ids: CardId[]; note?: string; title?: string; returnShop?: ShopPanel; nextStageGold?: number }
  | { k: 'rest' }
  | { k: 'cardpick'; mode: CardPickMode; from?: CardPickFrom; pick?: number }
  | { k: 'event'; ev: EventDef }
  | { k: 'deck'; resume?: StopPanel }
  | { k: 'pile'; kind: 'draw' | 'discard' }
  | { k: 'help'; page?: number; fromSettings?: { msg: string; ok: boolean } }
  | { k: 'growth'; from?: ReportData; level?: number }
  | { k: 'pack'; msg: string; ok: boolean; loading?: boolean;
    page?: BankPage;
    deletion?: { id: string; name: string; fromDocument: boolean; pending: boolean } }
  | { k: 'settings'; msg: string; ok: boolean; display?: true; shortcuts?: { editing?: string; note?: string }; form?: ModelForm }
  | { k: 'plan'; data: PlanView; returnPage?: BankPage }
  | { k: 'report'; data: ReportData };

export interface BankPage {
  bankId: string;
  topic?: string;
  question?: string;
  questionSource?: QuestionSourceView;
  sourceReader?: QuestionSourceReader;
  lastTopic?: string;
}

export interface QuestionSource {
  documentName: string;
  sections: Array<{ id: string; title: string; excerpt: string; pages: number[] }>;
}

export interface QuestionSourceSection { id: string; title: string; text: string; pages: number[] }

type QuestionSourceReader = { id: string; title: string; documentName: string } & (
  { state: 'loading' | 'empty' | 'error' } | { state: 'ready'; section: QuestionSourceSection }
);

export type QuestionSourceView = { qid: string } & (
  { state: 'loading' | 'empty' | 'error' } | { state: 'ready'; source: QuestionSource }
);

/** 划分计划里的一节：候选主题。 */
export interface PlanTopicView {
  sourceNodeId?: string;
  missingPageIds?: string[];
  auxiliary?: boolean;
  id: string;
  title: string;
  pageFrom?: number;
  pageTo?: number;
  summary: string;
  subtopics?: Array<{ title: string; summary: string; pageFrom?: number; pageTo?: number }>;
}

export interface PdfNode {
  id: string; title: string; level: number; children: PdfNode[]; code?: string;
  printedPage?: string | number | null; pdfPage: number | null; rangeSource: string | null;
}

export interface PdfEdits {
  offsets: Record<string, number>;
  overrides: Record<string, number>;
}

/** 服务端提供原始目录和各层投影；本地只额外记录当前层级与尚未提交的修改。 */
export interface PdfDirectory {
  previewId: string;
  pageCount: number;
  source: 'bookmark' | 'printed';
  structure: PdfNode[];
  offsetGroups: Record<string, string[]>;
  maxLevel: number;
  levelOptions: Record<string, PlanTopicView[]>;
  missingPages: Array<{ id: string; title: string; printed: number | string | null; canMap: boolean; reason?: string }>;
}

export type PdfPageAnchor = { printed: number; pdf: number };

export interface PdfPreview extends PdfDirectory {
  label: string;
  level: number;
  edits: PdfEdits;
  pages: Record<string, number>;
}

/** 预览与题库复用同一份主题清单；只有已导入的计划可以提交出题。 */
export interface PlanView {
  docId: string;
  name: string;
  pdfWarning?: string;
  pdfDirectory?: boolean;
  pdfPreview?: PdfPreview;
  /** 这一份计划是怎么切出来的：目录 / 模型 / 固定大小。 */
  tier: 'toc' | 'agentic' | 'fixed' | '';
  agenticWindow: number;
  agenticOverlapChars: number;
  agenticOverlapInput?: string;
  chars: number;
  topics: PlanTopicView[];
  /** 回落原因之类的说明。空数组 = 一切按计划。 */
  notes: string[];
  /** 没有目录时还能让模型分章；配了模型才有这条路。 */
  canAgentic: boolean;
  imported: boolean;
  selected: Set<number>;
  busy: 'plan' | 'submit' | 'reset' | 'delete' | '';
  confirmAction?: 'reset' | 'delete';
  msg: string;
  ok: boolean;
  /** 服务端那份计划的 id，出题时要带回去。 */
  planId: string;
}

export interface GameState {
  screen: 'title' | 'map' | 'battle' | 'rest' | 'shop' | 'event' | 'report' | 'atlas';
  /** 开局模式，决定初始宝物。 */
  mode: ModeId | null;
  /** 整局出牌方式，独立于开局宝物和题库是否为空。 */
  cardPlay: 'quiz' | 'direct';
  /** 当前幕（1..5），地图只装这一幕。 */
  stage: number;
  /** 旧局开头按原长度生成的幕数，包含尚未走完的旧地图。 */
  legacyStages: number;
  /** 当前章节或所选主题的显示名。 */
  stageTopic: string;
  /** 学习章节或短复习。 */
  practice: PracticeRun | null;
  /** 无尽测试单局状态，不写入节点存档。 */
  endless: EndlessTest | null;
  panel: Panel;
  /** 牌组：只有 id；精炼过的那一张带 `+` 后缀，所以精炼只作用于被挑中的那张。 */
  deck: CardId[];
  /** 这一局持有的宝物。沿用 powers 存档字段，跨战斗保留，新局重置。 */
  powers: PowerId[];
  hp: number;
  maxHp: number;
  /** 局内钱包：跨幕保留，不带进下一局。 */
  gold: number;
  block: number;
  stamina: number;
  /** 排牌阶段的手牌下标，按点击顺序。 */
  selected: number[];
  combo: Combo | null;
  /** 学习模式：本回合已问过的题不能再分给另一张牌。 */
  studyAskedThisTurn: Set<string>;
  /** 本回合已出过的牌，下回合才参与洗牌，避免抽牌无限重抽自己。 */
  spentCards: CardId[];
  turn: number;
  enemy: Foe | null;
  /** 三个牌堆同样只放 id，表现层按 id 认飞行记录。 */
  draw: CardId[];
  discard: CardId[];
  hand: CardId[];
  map: MapNode[][];
  pos: { r: number; i: number } | null;
  node: MapNode | null;
  seen: Record<string, boolean>;
  /**
   * 本局已经遇过的事件 id，只用于"先抽没见过的"。
   * 一局有十几二十个事件节点，四个模板轮着来，玩家会把事件当补给站；
   * 池子抽空之前不重复，事件才回到"这次会遇到什么"。
   */
  eventsSeen: string[];
  /** 本场还没点开过的新题；用完不锁牌，`takeQuestion` 会改问被问得最少的题。 */
  qLeft: Question[];
  /** 本局每题被抽到几次；到 3 次不再进新题池。跨场保留，`startRun` 清。 */
  qPicked: Record<string, number>;
  /**
   * 开局固定的抽题范围：学习用整份题库，复习/测试为玩家所选主题。
   */
  topics: string[];
  /** 本局题号队列：开局按主题排列；学习可将新题追加到末尾，不替换旧题。 */
  runQuestions: Question[];
  /** 来源题库固定到本局，避免切换题库后续档时把作答归到别处。 */
  runBankId: string;
  /** 本局答题记录的分组键；续档时保持不变。 */
  runId: string;
  /** 队列游标。它是**唯一的**消耗位置，抽题只许往前走。 */
  runCursor: number;
  /** 本局实际提交过答案的题号（对错都算；不把抽取或重答当成覆盖新题）。 */
  qAnswered: Record<string, true>;
  /** 按提交顺序保留每次作答（含重答）。与学习记忆及上传队列独立。 */
  runAnswers: RunAnswer[];
  /**
   * 本局已经答对过的题：优先让位给没答对的题，题池用尽时才复用。
   */
  qSolved: Record<string, true>;
  topicWrong: Record<string, number>;
  okThisTurn: number;
  /** 本回合答对了「本局错得最多的主题」；存主题名，每回合清零。 */
  topOkTopic: string | null;
  /** 「一场一次」的增益，哪些这一场用掉了。读写只走 `onceThisFight`。 */
  onceUsed: Partial<Record<PowerId, boolean>>;
  /** 「一幕一次」的增益：账本 / 地图册。过幕清。 */
  onceStage: Partial<Record<PowerId, boolean>>;
  /** 「整局一次」的增益：许愿条。开局清。 */
  onceRun: Partial<Record<PowerId, boolean>>;
  /** 索引贴留下的格挡：`endTurn` 记，`startTurn` 兑现。 */
  carryBlock: number;
  /** 抛光布让精炼多给几点；`defOf` 读它。放 G 上是为了不反向依赖 `rulesOf`。 */
  upGrade: number;
  /** 本局靠答对额外抽到的张数，只给结算页用 */
  answerDraws: number;
  /** 本回合靠答对抽了几张，受 `BAL.answerDrawCap` 限制，`startTurn` 清零 */
  answerDrawsThisTurn: number;
  /** 本回合实际抽到手的牌（含起手）。 */
  drawnThisTurn: number;
  /** 本回合已结算的攻击次数；打进格挡也算一次。 */
  strikesThisTurn: number;
  /** 本回合因卡牌代价而实际失去的生命，不包括敌人的反伤。 */
  selfPaidThisTurn: number;
  /** 本场实际抽到手的牌（含每回合起手）。 */
  drawnThisBattle: number;
  /** 本场因卡牌代价实际失去的生命，不包括敌人伤害。 */
  selfPaidThisBattle: number;
  /** 本场首次作答 / 首次答对的题号，按题号收经验凭据以支持结算恢复。 */
  /** 最近一场战斗结算实际发放的经验，仅用于结算界面展示。 */
  lastBattleXp: number;
  /** 本回合后续每段伤害的固定加数。 */
  edge: number;
  /** 本回合真正生效的牌数（答错不计）。 */
  cardsThisTurn: number;
  /** 本场每张牌打出过几次，按牌种记（剥掉 `+`）；`grow` 读它，`startBattle` 清。 */
  cardPlays: Record<string, number>;
  /** 已积累、留给下一张实际有攻击段的牌的加成。 */
  nextBoost: StrikeBoost | null;
  /** 本场每回合少抽几张（fog）。`startBattle` 按怪物机制写入，跨场必须清零。 */
  drawCut: number;
  runOk: number;
  runBad: number;
  /** 本章本局答对 / 答错；过幕清零、随断点存。结算页的“本章答题”只读它。 */
  floors: number;
  pending: null | 'clear' | 'win' | 'dead';
  /** 事件里"选完牌才付的血"，>0 表示有一笔待付。放 G 上是因为取消要跨层读写。 */
  pendingCost: number;
  /** 事件里"选完牌才回的血"，和 pendingCost 同一条结算路径；取消时一起丢掉。 */
  pendingHeal: number;
  busy: boolean;
}
