import { BAL, LINK_POWER } from './balance';
import type { PowerDef } from './types';

/** 短文案沿用中文计数，超出一位数时直接显示数字。 */
const count = (n: number) => '零一二三四五六七八九'[n] ?? String(n);

/** 宝物是独立藏品，不进牌组；scope 决定兑现时机。 */
export const POWERS: PowerDef[] = [
  {
    id: 'index', name: '索引卡', color: '#80a2d7',
    scope: 'always',
    get card() { return `手牌少于 ${BAL.indexHand + 1} 张时，每回合多抽 ${BAL.indexDraw} 张`; },
    desc: '打空之后，下一回合补回来。',
  },
  {
    id: 'mirrorcard', quizOnly: true, name: '双面镜', color: '#9378e3',
    scope: 'always',
    get card() { return `每回合答对抽 ${BAL.answerDraw} 张，每回合最多抽 ${BAL.answerDrawCap} 张`; },
    desc: '抽到的牌当回合就能打。',
  },
  {
    id: 'lamp', name: '长明灯', color: '#d7c07d',
    scope: 'always',
    get card() { return `每回合开始获得 ${BAL.lampBlock} 点格挡`; },
    desc: '和卡牌给的格挡叠加。',
  },
  {
    id: 'paperweight', name: '镇纸', color: '#97afc0',
    scope: 'always',
    get card() { return `每场战斗开局多 ${BAL.paperweightBlock} 点格挡`; },
  },
  {
    id: 'dogear', name: '折角', color: '#c49e60',
    scope: 'always',
    get card() { return `每场战斗第一回合多抽 ${BAL.dogearDraw} 张`; },
  },
  {
    id: 'bookmark', quizOnly: true, name: '书签', color: '#89baa6',
    scope: 'fight',
    get card() { return `每场战斗第一次答对，获得 ${BAL.bookmarkBlock} 点格挡`; },
  },
  {
    id: 'eraser', quizOnly: true, name: '橡皮', color: '#cb9090',
    scope: 'fight',
    get card() { return `每场战斗第一次答错，补 ${BAL.eraserBlock} 点格挡`; },
    // 「补的格挡挡不了这一下」会被读成"挡不了敌人这一下"—— 正好相反，
    // 这 3 点就是在敌人回合用的。救不回来的是已经作废的那一手。
    get desc() { return `作废的这一手救不回来，这 ${BAL.eraserBlock} 点是给敌人回合的。`; },
  },
  {
    id: 'syllabus', name: '课表', color: '#939ec7',
    scope: 'always',
    get card() { return `卡牌自身效果每抽到 1 张牌，获得 ${LINK_POWER.drawBlock} 点格挡`; },
    desc: '不计回合起手和宝物额外抽到的牌。',
  },
  {
    id: 'sticky', name: '便签', color: '#d2c36e',
    scope: 'always',
    get card() { return `战后选卡从${count(BAL.rewardPicks)}张变${count(BAL.rewardPicks + BAL.stickyChoice)}张`; },
    desc: '也可以跳过。',
  },
  /* ── 第二批：拆答错线（书套 / 草稿纸 / 放大镜），另补答对与硬仗 ── */
  {
    id: 'slipcase', quizOnly: true, name: '书套', color: '#b095b2',
    scope: 'fight',
    card: '每场首次答错时，「遗忘」忽略这次错答',
    desc: '答题结果仍会写入学习记录。',
  },
  {
    id: 'scratch', quizOnly: true, name: '草稿纸', color: '#c0af97',
    scope: 'fight',
    get card() { return `每场战斗第一次答错，补抽 ${BAL.scratchDraw} 张`; },
  },
  {
    id: 'loupe', quizOnly: true, name: '放大镜', color: '#7ebbc9',
    scope: 'fight',
    get card() { return `每场战斗首次遇到至少 ${BAL.loupeMinOptions} 个选项的题，去掉一个错误选项`; },
    // 内置题库全是四选一，但导入的题库可以只有两个选项 —— 那种题不动它，
    // 名额也不消耗，留给第一道够删的题。
    desc: '划掉的是错误选项。两个选项的题跳过，名额留给下一道。',
  },
  {
    id: 'margin', quizOnly: true, name: '批注', color: '#ce906e',
    scope: 'fight',
    get card() { return `每场战斗第一次答对，额外抽 ${BAL.marginDraw} 张牌`; },
    desc: '与卡牌本身的抽牌效果叠加。',
  },
  {
    id: 'corner', name: '护角', color: '#9f95b2',
    scope: 'always',
    get card() { return `精英 / 首领战开局多 ${BAL.cornerBlock} 点格挡`; },
    get desc() { return `和镇纸、开局那 ${BAL.startBlock} 点叠加。`; },
  },
  {
    id: 'mend', name: '修书胶', color: '#b89978',
    scope: 'always',
    get card() { return `在营地休息时额外回复 ${BAL.mendRest} 点生命`; },
  },

  /* ── 常驻：每张牌、每一击 ── */
  {
    id: 'press', name: '压书石', color: '#a1907f',
    scope: 'always',
    get card() { return `卡牌每段伤害 +${BAL.pressAtk}`; },
  },
  {
    id: 'code', name: '校规', color: '#96a8b9',
    scope: 'always',
    get card() { return `每张牌的格挡 +${BAL.codeBlk}`; },
    desc: '纯攻击牌不加。',
  },
  {
    id: 'nightlight', name: '夜灯', color: '#bbad79',
    scope: 'always',
    get card() { return `每次受到攻击，伤害 -${BAL.nightCut}`; },
    // 原来写着"多段攻击的每一下都减"，代码从来只减一次 —— 一句补出来的解释
    // 编了一条不存在的规则。这里换成它真正装不下的边界：减伤发生在格挡之前。
    desc: '先减伤，再算格挡。',
  },
  {
    id: 'board', name: '板书', color: '#839a8a',
    scope: 'always',
    get card() { return `每回合多抽 ${BAL.boardDraw} 张`; },
  },
  {
    id: 'tab', name: '索引贴', color: '#bd9eb1',
    scope: 'always',
    get card() { return `敌人行动后，最多保留 ${BAL.tabCarry} 点剩余格挡`; },
    desc: '格挡只在这一处跨回合。',
  },
  {
    id: 'stamp', name: '藏书印', color: '#a68d76',
    scope: 'always',
    // 一场只有一个敌人，"每击杀一个"是在承诺一件不会发生的事；而 desc 又写
    // "一场最多触发一次"，两句话互相否认。说清一次就够。
    get card() { return `击杀敌人时，回复 ${BAL.stampHeal} 点生命`; },
  },
  {
    id: 'tea', name: '茶', color: '#b6a582',
    scope: 'always',
    get card() { return `过幕时最大生命额外 +${BAL.teaMaxHp}`; },
    // 原来写「和过幕的 +14 叠加」—— 14 是 `BAL.stageMaxHp` 的手抄副本，改数值就骗人。
    // 真正装不下的是：过幕加完上限会回满，这 10 点不是账面数字。
    get desc() { return `加上限的同时回满，这 ${BAL.teaMaxHp} 点当场就是血。`; },
  },
  {
    id: 'shelf', name: '书挡', color: '#909da4',
    scope: 'always',
    get card() { return `奖励牌池中，同名卡牌上限 +${BAL.shelfCopies}`; },
  },
  {
    id: 'polish', name: '抛光布', color: '#bfb99c',
    scope: 'instant',
    get card() { return `精炼提高的伤害和格挡各再 +${BAL.polishUp}`; },
    desc: '立即惠及已精炼的牌，也适用于后来精炼的牌。',
  },

  /* ── 每场一次：答对 / 答错之外的时机 ── */
  {
    id: 'gluepot', quizOnly: true, name: '胶水壶', color: '#a6ac94',
    scope: 'fight',
    card: '每场战斗第一次答错，那张牌留在手里',
    desc: '这一回合还能再打；回合结束进弃牌堆。',
  },
  {
    id: 'seal', name: '封蜡', color: '#af8181',
    scope: 'fight',
    get card() { return `每场战斗第一次受到攻击，伤害 -${BAL.sealCut}`; },
    get desc() { return `多段攻击按这次的总伤害减 ${BAL.sealCut}，不是每段各减一次。`; },
  },
  {
    id: 'whistle', name: '口哨', color: '#beb28a',
    scope: 'fight',
    card: '每场战斗第一回合，敌人的第一次攻击落空',
    desc: '首动不是攻击则不触发。',
  },
  {
    id: 'felt', name: '毡垫', color: '#9d988b',
    scope: 'fight',
    get card() { return `每场战斗第一次洗牌时，清掉弃牌堆里的 ${BAL.feltJunk} 张杂念`; },
    desc: '弃牌堆里没有杂念就不算用过。',
  },
  {
    id: 'brush', quizOnly: true, name: '毛笔', color: '#ae917a',
    scope: 'fight',
    get card() { return `每场战斗第一次答对，这张牌额外结算${count(BAL.brushRepeat)}次`; },
    desc: '锋芒和蓄势也会重复，自伤只扣一次。',
  },

  /* ── 每幕一次 ── */
  {
    id: 'ledger', name: '账本', color: '#a1937f',
    scope: 'stage',
    get card() { return `每幕第一次战后奖励多${count(BAL.ledgerPicks)}个选项，并让选中的牌直接精炼`; },
  },
  {
    id: 'atlas', name: '地图册', color: '#8c98a4',
    scope: 'stage',
    get card() { return `每幕首次在营地休息时额外回复 ${BAL.atlasHeal} 点生命`; },
    desc: '与休息的回复量合并计算，不超过生命上限。',
  },

  /* ── 整局一次 ── */
  {
    id: 'wish', name: '许愿条', color: '#be9cb6',
    scope: 'run',
    get card() { return `整局一次：致死时以 ${BAL.wishHp} 点生命活下来`; },
  },

  /* ── 拾取即结算：不挂时机，直接改这一局的底盘 ── */
  {
    id: 'spine', name: '书脊', color: '#9a8c7e',
    scope: 'instant',
    get card() { return `最大生命 +${BAL.spineHp}，并立即回复 ${BAL.spineHp} 点`; },
  },
  {
    id: 'exlibris', name: '藏书票', color: '#bfa891',
    scope: 'instant',
    get card() { return `立即获得 ${BAL.exlibrisCards} 张随机奖励牌`; },
    get desc() { return `每种卡有上限，牌池挑不满时给到的会少于 ${BAL.exlibrisCards} 张。`; },
  },
  {
    id: 'slim', name: '裁纸刀', color: '#a7adb3',
    scope: 'instant',
    get card() { return `移除至多 ${BAL.slimRemove} 张同名副本，牌组至少留 ${BAL.slimMinDeck} 张`; },
    desc: '优先移除未精炼的副本，同名牌至少留 1 张。',
  },
  {
    id: 'resin', name: '树脂', color: '#ae9d7a',
    scope: 'instant',
    card: '立即精炼当前牌组的所有牌',
  },

  /* ── 局内节奏：结束回合、洗牌、效果放大 ── */
  {
    id: 'feather', name: '羽毛', color: '#c4b597',
    scope: 'always',
    get card() { return `回合结束时若没有格挡，获得 ${BAL.featherBlock} 点格挡`; },
    // 玩家容易把「回合结束」读成"敌人已经打完了" —— 这 2 点是在敌人出招前补的。
    desc: '在敌人出招之前补上，挡得住这一下。',
  },
  {
    id: 'ink', name: '墨水瓶', color: '#8590a2',
    scope: 'always',
    get card() { return `卡牌造成的自伤减少 ${LINK_POWER.selfHpCut} 点`; },
  },
  {
    id: 'archive', name: '档案盒', color: '#a1977f',
    scope: 'always',
    get card() { return `每次洗牌，获得 ${BAL.archiveBlock} 点格挡`; },
  },
  {
    id: 'seed', name: '种纸', color: '#93ab8f',
    scope: 'always',
    get card() { return `卡牌自身提供格挡后，为下一张伤害牌蓄势：每段 +${LINK_POWER.guardAdd} 伤`; },
  },
  {
    id: 'ribbon', name: '缎带', color: '#ba9f8c',
    scope: 'always',
    get card() { return `卡牌蓄势增加打击段数时，额外 +${LINK_POWER.extraHits} 次`; },
  },
];

export const POWER_BY_ID = Object.fromEntries(POWERS.map((p) => [p.id, p])) as Record<string, PowerDef>;
