import { BAL } from './balance';
import type {
  Foe, FoeTpl, Mech, ModeId, NodeType, PowerId, StageDef,
} from './types';
export { BAL, LINK_POWER } from './balance';
export { POWERS, POWER_BY_ID } from './power-data';

/** 每幕含首领在内共 15 层。 */
export const STAGE_ROWS = 15;
/** 旧断点保留已经生成的当前幕；之后的幕按新长度生成。 */
export const LEGACY_STAGE_ROWS = 20;

/** 五幕各自一套物种与招式表，共用一个 hue；第一幕不教机制，只教一张牌 = 一道题。 */
export const STAGES: StageDef[] = [
  {
    i: 1, key: 'catalogue', name: '目录厅', sub: '明亮、整齐，纸还是新的',
    color: '#62c3be', hue: 0,
  },
  {
    i: 2, key: 'stacks', name: '虫蛀的借阅区', sub: '潮气、木屑，书脊里有东西在动',
    color: '#85b676', hue: 130,
  },
  {
    i: 3, key: 'periodicals', name: '报刊与副本', sub: '冷白的灯，铅字的味道，同一页在无限复制',
    color: '#80a2d7', hue: 205,
  },
  {
    i: 4, key: 'bindery', name: '修复室', sub: '胶、线、皮革，还有一台从不熄火的熔炉',
    color: '#cb865d', hue: 25,
  },
  {
    i: 5, key: 'forbidden', name: '禁书区', sub: '灯照不到的地方，书页自己在翻',
    color: '#9378e3', hue: 320,
  },
];

export const stageOf = (i: number): StageDef => STAGES[Math.max(0, Math.min(STAGES.length - 1, i - 1))];

/**
 * 敌人表：按幕分组，一幕内「小怪 → 精英 → Boss」；moves 是循环表，下一步可见。
 * 前两幕保留入门强度；第三幕起提高生命和攻击，应对成型牌组及成长奖励。
 */
export const FOES: FoeTpl[] = [

  /* ── 第 1 幕 · 目录厅 ── */
  {
    key: 'shard', name: '记忆的碎片', type: 'fight', art: 'shard', stage: 1, tag: '普通', hp: 28, hpStep: 3, dmg: 9, moves: [{ k: 'atk' }],
  },
  {
    key: 'examiner', name: '复习官', type: 'fight', art: 'examiner', stage: 1, tag: '普通', hp: 32, hpStep: 4, dmg: 10, moves: [{ k: 'atk' }], mech: 'reviewer',
  },
  {
    key: 'grub', name: '书蛀', type: 'fight', art: 'grub', stage: 1, tag: '普通', hp: 31, hpStep: 4, dmg: 9, moves: [{ k: 'atk', add: -2 }, { k: 'atk' }], mech: 'leech',
  },
  {
    key: 'drift', name: '走神', type: 'fight', art: 'drift', stage: 1, tag: '普通', hp: 25, hpStep: 3, dmg: 7, moves: [{ k: 'jam', n: 1 }, { k: 'jam', n: 1 }, { k: 'atk' }],
  },
  {
    key: 'indexkite', name: '索引纸鸢', type: 'fight', art: 'indexkite', stage: 1, tag: '普通', hp: 27, hpStep: 3, dmg: 9, moves: [{ k: 'atk', add: -4, times: 2 }, { k: 'def', v: 6 }],
  },
  {
    key: 'puncher', name: '打孔兽', type: 'fight', art: 'puncher', stage: 1, tag: '普通', hp: 33, hpStep: 3, dmg: 9, moves: [{ k: 'def', v: 8 }, { k: 'atk', add: 4 }],
  },
  {
    key: 'inquisitor', name: '主考官', type: 'elite', art: 'inquisitor', stage: 1, tag: '精英', hp: 58, hpStep: 7, dmg: 14, moves: [{ k: 'atk', add: 4 }, { k: 'def', v: 14 }, { k: 'atk', add: -4, times: 2 }], mech: 'reviewer',
  },
  {
    key: 'rereader', name: '复读者', type: 'elite', art: 'rereader', stage: 1, tag: '精英', hp: 53, hpStep: 6, dmg: 11, moves: [{ k: 'atk', add: 1 }, { k: 'atk', add: -5, times: 3 }, { k: 'jam', n: 2 }],
  },
  {
    key: 'bellwarden', name: '铜铃门卫', type: 'elite', art: 'bellwarden', stage: 1, tag: '精英', hp: 56, hpStep: 6, dmg: 13, moves: [{ k: 'atk' }, { k: 'def', v: 12 }, { k: 'atk', add: 5 }],
  },
  {
    key: 'cataloguer', name: '编目者', type: 'boss', art: 'cataloguer', stage: 1, tag: 'BOSS', hp: 68, hpStep: 8, dmg: 15, moves: [{ k: 'atk' }, { k: 'jam', n: 2 }, { k: 'atk', add: 5 }], mech: 'reviewer',
  },

  /* ── 第 2 幕 · 虫蛀的借阅区 ── */
  {
    key: 'bookmoth', name: '蠹蛾', type: 'fight', art: 'bookmoth', stage: 2, tag: '普通', hp: 49, hpStep: 2, dmg: 10, moves: [{ k: 'jam', n: 1 }, { k: 'atk' }], mech: 'fog',
  },
  {
    key: 'damp', name: '湿页', type: 'fight', art: 'damp', stage: 2, tag: '普通', hp: 54, hpStep: 2, dmg: 10, moves: [{ k: 'def', v: 12 }, { k: 'atk', add: 1 }],
  },
  {
    key: 'grubqueen', name: '书蛀母', type: 'fight', art: 'grubqueen', stage: 2, tag: '普通', hp: 58, hpStep: 2, dmg: 12, moves: [{ k: 'atk', add: -2 }, { k: 'atk' }], mech: 'leech',
  },
  {
    key: 'stitchworm', name: '线虫', type: 'fight', art: 'stitchworm', stage: 2, tag: '普通', hp: 52, hpStep: 2, dmg: 10, moves: [{ k: 'atk', add: -4, times: 2 }, { k: 'atk' }], hue: 100,
  },
  {
    key: 'shelfspider', name: '架角蛛', type: 'fight', art: 'shelfspider', stage: 2, tag: '普通', hp: 51, hpStep: 2, dmg: 11, moves: [{ k: 'atk', add: -5, times: 2 }, { k: 'def', v: 9 }, { k: 'atk' }],
  },
  {
    key: 'moldcap', name: '霉帽', type: 'fight', art: 'moldcap', stage: 2, tag: '普通', hp: 55, hpStep: 2, dmg: 11, moves: [{ k: 'jam', n: 1 }, { k: 'def', v: 9 }, { k: 'atk', add: 3 }],
  },
  {
    key: 'wormking', name: '蠹王', type: 'elite', art: 'wormking', stage: 2, tag: '精英', hp: 99, hpStep: 3, dmg: 14, moves: [{ k: 'jam', n: 1 }, { k: 'atk', add: 3 }, { k: 'atk', add: -6, times: 2 }], mech: 'fog', hue: 150,
  },
  {
    key: 'copyist', name: '抄书吏', type: 'elite', art: 'copyist', stage: 2, tag: '精英', hp: 92, hpStep: 3, dmg: 13, moves: [{ k: 'atk', add: 2 }, { k: 'def', v: 14 }], mech: 'bulwark', mechV: 8, hue: 130,
  },
  {
    key: 'shelfmantis', name: '书架螳', type: 'elite', art: 'shelfmantis', stage: 2, tag: '精英', hp: 96, hpStep: 3, dmg: 14, moves: [{ k: 'atk', add: -6, times: 2 }, { k: 'def', v: 12 }, { k: 'atk', add: 5 }],
  },
  {
    key: 'devourer', name: '饕餮书虫', type: 'boss', art: 'devourer', stage: 2, tag: 'BOSS', hp: 123, hpStep: 4, dmg: 15, moves: [{ k: 'atk' }, { k: 'jam', n: 2 }, { k: 'atk', add: -5, times: 2 }], mech: 'leech', hue: 110,
  },

  /* ── 第 3 幕 · 报刊与副本 ── */
  {
    key: 'ghostprint', name: '影印', type: 'fight', art: 'ghostprint', stage: 3, tag: '普通', hp: 85, hpStep: 1, dmg: 16, moves: [{ k: 'atk', add: -6, times: 3 }], mech: 'thorns', mechV: 1, hue: 205,
  },
  {
    key: 'typeblock', name: '铅字块', type: 'fight', art: 'typeblock', stage: 3, tag: '普通', hp: 96, hpStep: 2, dmg: 16, moves: [{ k: 'def', v: 14 }, { k: 'atk', add: 1 }],
  },
  {
    key: 'compositor', name: '排字工', type: 'fight', art: 'compositor', stage: 3, tag: '普通', hp: 90, hpStep: 2, dmg: 17, moves: [{ k: 'atk' }, { k: 'jam', n: 2 }], mech: 'pierce', hue: 205,
  },
  {
    key: 'carbon', name: '复写纸', type: 'fight', art: 'carbon', stage: 3, tag: '普通', hp: 83, hpStep: 2, dmg: 16, moves: [{ k: 'atk', add: 1 }, { k: 'atk', add: 1 }], hue: 205,
  },
  {
    key: 'inkroller', name: '滚墨兽', type: 'fight', art: 'inkroller', stage: 3, tag: '普通', hp: 91, hpStep: 2, dmg: 16, moves: [{ k: 'def', v: 11 }, { k: 'atk', add: 4 }],
  },
  {
    key: 'typeswarm', name: '游字群', type: 'fight', art: 'typeswarm', stage: 3, tag: '普通', hp: 86, hpStep: 2, dmg: 16, moves: [{ k: 'atk', add: -7, times: 3 }, { k: 'def', v: 9 }, { k: 'jam', n: 1 }],
  },
  {
    key: 'duplex', name: '双面印刷机', type: 'elite', art: 'duplex', stage: 3, tag: '精英', hp: 143, hpStep: 3, dmg: 19, moves: [{ k: 'atk', add: -7, times: 3 }, { k: 'def', v: 16 }], mech: 'thorns', mechV: 3, hue: 210,
  },
  {
    key: 'stereotype', name: '铅版巨人', type: 'elite', art: 'stereotype', stage: 3, tag: '精英', hp: 152, hpStep: 3, dmg: 20, moves: [{ k: 'atk', add: 4 }, { k: 'buff', v: 2 }], mech: 'haste', hue: 205,
  },
  {
    key: 'rotary', name: '轮转机', type: 'elite', art: 'rotary', stage: 3, tag: '精英', hp: 148, hpStep: 3, dmg: 19, moves: [{ k: 'def', v: 15 }, { k: 'atk', add: -6, times: 2 }, { k: 'atk', add: 5 }],
  },
  {
    key: 'imprinter', name: '压印之主', type: 'boss', art: 'imprinter', stage: 3, tag: 'BOSS', hp: 182, hpStep: 4, dmg: 21, moves: [{ k: 'atk' }, { k: 'atk', add: -8, times: 3 }, { k: 'def', v: 18 }], mech: 'thorns', mechV: 3, hue: 195,
  },

  /* ── 第 4 幕 · 修复室 ── */
  {
    key: 'gluebeast', name: '胶合兽', type: 'fight', art: 'gluebeast', stage: 4, tag: '普通', hp: 126, hpStep: 2, dmg: 22, moves: [{ k: 'atk' }, { k: 'def', v: 16 }], hue: 20,
  },
  {
    key: 'stitchdoll', name: '缝线傀儡', type: 'fight', art: 'stitchdoll', stage: 4, tag: '普通', hp: 131, hpStep: 2, dmg: 22, moves: [{ k: 'atk', add: -6, times: 2 }, { k: 'buff', v: 2 }], mech: 'haste', hue: 25,
  },
  {
    key: 'leathercover', name: '皮革封面', type: 'fight', art: 'leathercover', stage: 4, tag: '普通', hp: 140, hpStep: 2, dmg: 22, moves: [{ k: 'def', v: 18 }, { k: 'atk', add: 3 }], mech: 'bulwark', mechV: 10, hue: 25,
  },
  {
    key: 'gluepot', name: '熔胶炉', type: 'fight', art: 'gluepot', stage: 4, tag: '普通', hp: 120, hpStep: 2, dmg: 23, moves: [{ k: 'atk', add: 3 }, { k: 'atk', add: 3 }],
  },
  {
    key: 'waxcrab', name: '封蜡蟹', type: 'fight', art: 'waxcrab', stage: 4, tag: '普通', hp: 133, hpStep: 2, dmg: 22, moves: [{ k: 'def', v: 16 }, { k: 'atk', add: -5, times: 2 }],
  },
  {
    key: 'needlejack', name: '针线人偶', type: 'fight', art: 'needlejack', stage: 4, tag: '普通', hp: 124, hpStep: 2, dmg: 22, moves: [{ k: 'atk', add: 2 }, { k: 'def', v: 12 }, { k: 'atk', add: -8, times: 3 }],
  },
  {
    key: 'binder', name: '装订师', type: 'elite', art: 'binder', stage: 4, tag: '精英', hp: 187, hpStep: 3, dmg: 25, moves: [{ k: 'atk', add: 3 }, { k: 'def', v: 18 }, { k: 'atk', add: -7, times: 2 }], mech: 'bulwark', mechV: 12, hue: 25,
  },
  {
    key: 'press', name: '压书机', type: 'elite', art: 'press', stage: 4, tag: '精英', hp: 197, hpStep: 3, dmg: 26, moves: [{ k: 'atk', add: 5 }, { k: 'buff', v: 3 }], mech: 'haste', hue: 20,
  },
  {
    key: 'seamcutter', name: '裁书剪', type: 'elite', art: 'seamcutter', stage: 4, tag: '精英', hp: 192, hpStep: 3, dmg: 25, moves: [{ k: 'atk', add: 6 }, { k: 'def', v: 15 }, { k: 'atk', add: -6, times: 2 }],
  },
  {
    key: 'bound', name: '装订之兽', type: 'boss', art: 'bound', stage: 4, tag: 'BOSS', hp: 241, hpStep: 4, dmg: 27, moves: [{ k: 'atk' }, { k: 'def', v: 20 }, { k: 'atk', add: -7, times: 2 }], mech: 'bulwark', mechV: 14, hue: 25,
  },

  /* ── 第 5 幕 · 禁书区 ── */
  {
    key: 'whisperer', name: '低语者', type: 'fight', art: 'whisperer', stage: 5, tag: '普通', hp: 164, hpStep: 2, dmg: 28, moves: [{ k: 'jam', n: 2 }, { k: 'atk', add: 2 }], hue: 320,
  },
  {
    key: 'blankleaf', name: '空页', type: 'fight', art: 'blankleaf', stage: 5, tag: '普通', hp: 172, hpStep: 2, dmg: 28, moves: [{ k: 'atk', add: 1 }, { k: 'def', v: 20 }], hue: 320,
  },
  {
    key: 'ashencopy', name: '灰烬的抄本', type: 'fight', art: 'ashencopy', stage: 5, tag: '普通', hp: 159, hpStep: 2, dmg: 28, moves: [{ k: 'atk', add: -6, times: 3 }], mech: 'pierce', hue: 300,
  },
  {
    key: 'fgotten', name: '遗忘的读者', type: 'fight', art: 'fgotten', stage: 5, tag: '普通', hp: 155, hpStep: 1, dmg: 28, moves: [{ k: 'atk' }, { k: 'jam', n: 2 }, { k: 'atk' }], mech: 'lethe', hue: 320,
  },
  {
    key: 'lockbox', name: '锁链书匣', type: 'fight', art: 'lockbox', stage: 5, tag: '普通', hp: 168, hpStep: 2, dmg: 28, moves: [{ k: 'def', v: 18 }, { k: 'atk', add: 5 }, { k: 'jam', n: 1 }],
  },
  {
    key: 'redactor', name: '遮字抄本', type: 'fight', art: 'redactor', stage: 5, tag: '普通', hp: 161, hpStep: 2, dmg: 28, moves: [{ k: 'jam', n: 1 }, { k: 'atk', add: -6, times: 2 }, { k: 'def', v: 14 }],
  },
  {
    key: 'silencer', name: '缄默者', type: 'elite', art: 'silencer', stage: 5, tag: '精英', hp: 232, hpStep: 3, dmg: 31, moves: [{ k: 'atk', add: 3 }, { k: 'atk', add: -6, times: 2 }], hue: 320,
  },
  {
    key: 'lethe', name: '忘川', type: 'elite', art: 'lethe', stage: 5, tag: '精英', hp: 242, hpStep: 3, dmg: 31, moves: [{ k: 'atk' }, { k: 'jam', n: 2 }, { k: 'atk', add: -7, times: 2 }, { k: 'buff', v: 2 }], mech: 'lethe',
  },
  {
    key: 'sandkeeper', name: '漏刻守夜人', type: 'elite', art: 'sandkeeper', stage: 5, tag: '精英', hp: 238, hpStep: 3, dmg: 31, moves: [{ k: 'def', v: 19 }, { k: 'atk', add: 6 }, { k: 'atk', add: -9, times: 3 }],
  },
  {
    key: 'oblivion', name: '遗忘', type: 'boss', art: 'oblivion', stage: 5, tag: 'BOSS', hp: 330, hpStep: 4, dmg: 34, moves: [{ k: 'atk' }, { k: 'atk', add: -9, times: 2 }, { k: 'buff', v: 2 }], mech: 'oblivion',
  },
];


interface ModeDef {
  id: ModeId;
  icon: string;
  name: string;
  color: string;
  desc: string;
  /** 开局直接获得的宝物。 */
  powers: PowerId[];
}

/**
 * 模式提供各自的学习入口，排牌和体力规则共用。
 */
export const MODES: ModeDef[] = [
  {
    id: 'study', icon: '学', name: '学习', color: '#97c0af',
    desc: `固定 ${STAGE_ROWS * STAGES.length} 层，按题库顺序逐章掌握。`,
    powers: ['syllabus', 'paperweight'],
  },
  {
    id: 'review', icon: '复', name: '复习', color: '#d7c07d',
    desc: '自行选择主题，打一轮短关，优先复习错题。',
    powers: ['syllabus'],
  },
  {
    id: 'test', icon: '测', name: '测试', color: '#cb9090',
    desc: '自选主题和牌组，连续应战，直到主动结束或阵亡。',
    powers: [],
  },
];

export const MODE_BY_ID = Object.fromEntries(
  MODES.map((m) => [m.id, m]),
) as Record<ModeId, ModeDef>;

/**
 * 这条机制在这一只怪身上是多少。**数值的唯一入口**：结算（`foe.ts` / `play.ts` /
 * `settlement.ts`）和界面说明（`scenes/battle.ts`）都读它，谁都不许再写
 * `e.mechV ?? BAL.mech[x]`。
 *
 * 分开之前界面只有两条路：要么照抄一遍默认值，于是改了 `BAL.mech` 界面就开始
 * 骗人；要么自己写一句「无视一半格挡」这种听着对、和系数无关的说法 ——
 * 而实际实现是固定点数。两件事都发生过。
 */
export function mechAmt(e: Foe): number {
  if (!e.mech) return 0;
  if (e.mechV !== undefined) return e.mechV;
  return (BAL.mech as Partial<Record<Mech, number>>)[e.mech] ?? 0;
}
/**
 * 敌人状态牌上那一行机制说明。**玩家看到的那句话和结算读同一个数**：
 * 这里的 `mechAmt(e)` 就是 `foe.ts` 真正扣的那几点，`BAL.mech.oblivionReduce`
 * 就是 `attackOf()` 真正削回去的几点。
 *
 * 文案只许写「什么条件换什么数」：不写比例（「无视一半格挡」），也不写
 * 「已计入意图」这种替玩家解释的句子 —— 意图气泡上本来就写着总数。
 */
export function mechNote(e: Foe): string | null {
  if (!e.mech) return null;
  const v = mechAmt(e);
  switch (e.mech) {
    case 'leech': return `你答错，它回 ${v} 点血`;
    case 'thorns': return `你每打出一次攻击，自己挨 ${v} 点（击杀不反伤；你的格挡挡不住）`;
    case 'bulwark': return `你答错，它 +${v} 格挡`;
    case 'fog': return `每回合少抽 ${v} 张`;
    case 'haste': return `每回合攻击 +${v}`;
    case 'reviewer': return `一回合没答对，额外 ${v} 点`;
    // 穿透是固定点数，不是比例：格挡先减 v，剩下的才吸收。写「一半」会让
    // 玩家按血条残量去估，而实际扣的是常数。
    case 'pierce': return `你的格挡少 ${v} 点`;
    case 'oblivion':
      return `错题主题：它 +${v}；该主题答对则 −${BAL.mech.oblivionReduce}`;
    case 'lethe': return `你错一次，它永久 +${v} 攻`;
    default: return null;
  }
}

/**
 * 节点类型的名字与身份色。**图标不在这里**：节点图标是 `gfx/art/icons` 的
 * `skull / book / ask / crown / strike`，和卡面效果图标同一套 24×24 描边。
 * 这里原来还留着一个 emoji 字段（⚔☠✦?✺），从未被绘制过 —— 它只会让人以为
 * "改这里的字符就能换图标"，实际改了没有任何反应。
 */
export const NODE_META: Record<NodeType, { k: string; color: string }> = {
  fight: { k: '战斗', color: '#b77a5c' },
  elite: { k: '精英', color: '#c66562' },
  rest: { k: '营地', color: '#62c3be' },
  event: { k: '事件', color: '#9378e3' },
  shop: { k: '商店', color: '#97c193' },
  boss: { k: '首领', color: '#d2ae62' },
};
