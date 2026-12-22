import rules from './study-rules.json';
import type { Mech } from './types';

/**
 * 全局强度旋钮：数值调整集中在这里。
 *
 * **整个数值体系只有加、减、整数乘**。血量成长是"每上一个台阶 +N 点"，复习点是
 * "上限减 N 点"，免死是"以 N 点活下来"。没有百分比、没有倍率：一个数在卡面上
 * 怎么写，结算就怎么算。
 *
 * **只动血量、不动伤害**：伤害管"挡不挡得住"，血量管"打不打得完"。
 */
export const BAL = {
  /** 玩家初始血量、每回合答错额度。 */
  baseHp: 70, staminaPerTurn: 5,
  economy: {
    start: 25, fight: 15, elite: 28, boss: 45,
    stock: 4, relicStock: 3, cardPrice: 55, growthPrice: 70, relicPrice: 180,
  },
  /**
   * 敌人血量 / 伤害的整体偏移，只给 `npm run tool -- sim --hp=6` 这类平衡实验用；
   * 正式数值写在 `FOES` 里，默认 0 表示不加不减。
   */
  foeHpAdd: 0, foeDmgAdd: 0,
  /** 双面镜的规则：答对后抽几张、每回合最多几次；基础状态不生效。 */
  answerDraw: 1, answerDrawCap: 1,
  /** 每回合抽牌数，三种模式共用。 */
  drawPerTurn: 5,
  /** 长明灯每回合给的格挡 */
  lampBlock: 1,
  /** 第一批增益的数值（镇纸 / 折角 / 书签 / 橡皮）。 */
  paperweightBlock: 2, dogearDraw: 2, bookmarkBlock: 2, eraserBlock: 3,
  /** 索引卡：「手牌少于几张」的阈值。原来写死在 `handLeft <= 2`。 */
  indexHand: 2,
  /** 批注：每场第一次答对时额外抽牌 */
  marginDraw: 1,
  /** 草稿纸：每场第一次答错补抽几张 */
  scratchDraw: 1,
  /** 护角：精英 / BOSS 战开局额外格挡 */
  cornerBlock: 4,
  /** 一场预抽几道题：牌组每 `qOf` 张可出手牌领 `qPer` 道，另加 `qPad` 道余量。 */
  qPer: 3, qOf: 5, qPad: 3,
  /**
   * 达到最低作答次数、且答对多于答错才算掌握；学习不再抽取。
   * 这是**题库寿命**的阈值，不是局内防重复：局内那个上限是
   * `combat/questions.ts` 的 `MAX_PICK_PER_RUN`，两件事各有一个数。
   */
  retireAt: rules.retireAt,
  /**
   * 复习和测试最多选择的主题数；最少随机抽取数用于完整塔的无选择启动路径。
   */
  topicsMin: 2, topicsMax: 5,
  /**
   * 每个主题往临时题库里放几道。整局按主题**连续**消费：先把一个主题走完再走下一个，
   * 所以这个数决定"一局会在一个主题里待多久"，而不是总共几道。
   */
  runTopicQuota: 20,
  /** 修书胶：复习点回复量**额外**加几点（叠在 `restHp` 上，是加不是乘） */
  mendRest: 10,
  /** 便签：战后选卡多给几个选项 */
  stickyChoice: 1,
  /* ── 第三批：数值按"多久响一次"分级（常驻 1 点，每场一次 2–3 点） ── */

  /** 压书石：每张牌伤害 +几点（常驻，所以只能是 1） */
  pressAtk: 1,
  /** 校规：每张牌格挡 +几点 */
  codeBlk: 1,
  /** 夜灯：每次挨打少受几点（最低 0） */
  nightCut: 1,
  /** 板书：每回合额外抽几张 */
  boardDraw: 1,
  /** 索引卡：手牌少于 3 张时额外抽几张 */
  indexDraw: 2,
  /** 索引贴：回合结束保留几点格挡到下一回合 */
  tabCarry: 2,
  /** 藏书印：每击杀一个敌人回复几点 */
  stampHeal: 3,
  /** 茶：过幕时最大生命额外加几点（叠在 `stageMaxHp` 上） */
  teaMaxHp: 10,
  /** 书挡：同种卡上限 +几 */
  shelfCopies: 1,
  /** 抛光布：精炼一次额外加几点攻/挡 */
  polishUp: 2,
  /** 封蜡 / 毡垫 / 毛笔：一场一次 */
  sealCut: 8,
  feltJunk: 2,
  brushRepeat: 1,
  /** 第四批：节奏型增益的数值 */
  featherBlock: 2,
  archiveBlock: 2,
  /** 账本：每幕第一次战后奖励多给几张 */
  ledgerPicks: 1,
  /** 地图册：每幕第一次复习额外回多少 */
  atlasHeal: 15,
  /** 许愿条：整局一次免死，活下来时留几点生命 */
  wishHp: 30,
  /** 书脊 / 藏书票 / 裁纸刀：拾取即结算的三个数 */
  spineHp: 18,
  exlibrisCards: 2,
  slimRemove: 2, slimMinDeck: 5,
  /** 放大镜至少要保留一正一误两个选项。 */
  loupeMinOptions: 3,
  /** 战后奖励的底数选项数，便签在这个数上加 `stickyChoice`。 */
  rewardPicks: 3,
  /** 战后奖励给已解锁成长卡预留一个候选位的概率（1–100）。 */
  growthRewardChance: 25,
  /** 跨局 XP：每道题整局只计一次，节点推进给探索分，最终通关给一次额外奖励。 */
  growthXp: { attemptsPerXp: 8, correctPerXp: 4, floor: 1, victory: 30, reviewVictory: 6 },
  /** 每场战斗开局白送的格挡。 */
  startBlock: 4,
  /**
   * 第一回合敌人不出攻击。默认关，`sim --set calm=1` 做平衡实验用。
   * 它和「口哨」是两套：开关只改结果，口哨按自己的条件结账 —— 打开这个开关时
   * 口哨照样会消费，不会因为短路变成一张白拿的牌。
   */
  calmFirstTurn: false,
  /** 同一种卡最多几张。 */
  maxCopies: 3,
  /** 过幕时最大生命 +多少，并回满血。 */
  stageMaxHp: 14,
  /** 复习点的起始回复量，每爬完 restFloorStep 层 +1，不随生命上限变化。 */
  restHp: 45, restFloorStep: 5,
  /**
   * 各机制的量；怪身上写了 `mechV` 就用它自己的，没写读这里。
   *
   * `mechAmt()` 直接拿 `e.mech` 查这张表，所以**键名由 `Mech` 联合类型强制**：
   * `Record<Mech, number>` 少一个键、多一个键、拼错一个键，`tsc` 立刻报错。
   * 之前这里是裸对象字面量，穿透被写成 `pierceBlock`（控件 id 是 `pierce`），
   * 查表静默返回 0 —— 状态牌上写「你的格挡少 0 点」，结算也真的不剪格挡。
   */
  mech: {
    thorns: 1, bulwark: 8, haste: 1, leech: 4,
    reviewer: 3, fog: 1, lethe: 1, oblivion: 4, oblivionReduce: 3, pierce: 6,
  } satisfies Record<Mech, number> & { oblivionReduce: number },
};

/** 增益改资源，不检查出牌类别或顺序。 */
export const LINK_POWER = { drawBlock: 2, selfHpCut: 2, guardAdd: 2, extraHits: 1 } as const;
