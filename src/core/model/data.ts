import type {
  Foe, FoeTpl, Mech, ModeId, NodeType, PowerDef, PowerId, StageDef,
} from './types';

/** 每一幕 20 层，五幕共 100 层。 */
export const STAGE_ROWS = 20;

/** 五幕各自一套物种与招式表，共用一个 hue；第一幕不教机制，只教一张牌 = 一道题。 */
export const STAGES: StageDef[] = [
  {
    i: 1, key: 'catalogue', name: '目录厅', sub: '明亮、整齐，纸还是新的',
    color: '#4fd6cf', hue: 0,
    mix: { fight: 38, event: 20, rest: 26, elite: 16 },
  },
  {
    i: 2, key: 'stacks', name: '虫蛀的借阅区', sub: '潮气、木屑，书脊里有东西在动',
    color: '#7fc26a', hue: 130,
    mix: { fight: 34, event: 22, rest: 28, elite: 16 },
  },
  {
    i: 3, key: 'periodicals', name: '报刊与副本', sub: '冷白的灯，铅字的味道，同一页在无限复制',
    color: '#6f9ee8', hue: 205,
    mix: { fight: 36, event: 16, rest: 28, elite: 20 },
  },
  {
    i: 4, key: 'bindery', name: '修复室', sub: '胶、线、皮革，还有一台从不熄火的熔炉',
    color: '#e08048', hue: 25,
    mix: { fight: 34, event: 14, rest: 28, elite: 24 },
  },
  {
    i: 5, key: 'forbidden', name: '禁书区', sub: '灯照不到的地方，书页自己在翻',
    color: '#a78bfa', hue: 320,
    mix: { fight: 32, event: 12, rest: 28, elite: 28 },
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
    key: 'drift', name: '走神', type: 'fight', art: 'moth', stage: 1, tag: '普通', hp: 25, hpStep: 3, dmg: 7, moves: [{ k: 'jam', n: 1 }, { k: 'jam', n: 1 }, { k: 'atk' }],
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
    key: 'rereader', name: '复读者', type: 'elite', art: 'examiner', stage: 1, tag: '精英', hp: 53, hpStep: 6, dmg: 11, moves: [{ k: 'atk', add: 1 }, { k: 'atk', add: -5, times: 3 }, { k: 'jam', n: 2 }],
  },
  {
    key: 'bellwarden', name: '铜铃门卫', type: 'elite', art: 'bellwarden', stage: 1, tag: '精英', hp: 56, hpStep: 6, dmg: 13, moves: [{ k: 'atk' }, { k: 'def', v: 12 }, { k: 'atk', add: 5 }],
  },
  {
    key: 'cataloguer', name: '编目者', type: 'boss', art: 'cataloguer', stage: 1, tag: 'BOSS', hp: 68, hpStep: 8, dmg: 15, moves: [{ k: 'atk' }, { k: 'jam', n: 2 }, { k: 'atk', add: 5 }], mech: 'reviewer',
  },

  /* ── 第 2 幕 · 虫蛀的借阅区 ── */
  {
    key: 'bookmoth', name: '蠹蛾', type: 'fight', art: 'moth', stage: 2, tag: '普通', hp: 49, hpStep: 2, dmg: 10, moves: [{ k: 'jam', n: 1 }, { k: 'atk' }], mech: 'fog',
  },
  {
    key: 'damp', name: '湿页', type: 'fight', art: 'shard', stage: 2, tag: '普通', hp: 54, hpStep: 2, dmg: 10, moves: [{ k: 'def', v: 12 }, { k: 'atk', add: 1 }],
  },
  {
    key: 'grubqueen', name: '书蛀母', type: 'fight', art: 'grub', stage: 2, tag: '普通', hp: 58, hpStep: 2, dmg: 12, moves: [{ k: 'atk', add: -2 }, { k: 'atk' }], mech: 'leech',
  },
  {
    key: 'stitchworm', name: '线虫', type: 'fight', art: 'grub', stage: 2, tag: '普通', hp: 52, hpStep: 2, dmg: 10, moves: [{ k: 'atk', add: -4, times: 2 }, { k: 'atk' }], hue: 100,
  },
  {
    key: 'shelfspider', name: '架角蛛', type: 'fight', art: 'shelfspider', stage: 2, tag: '普通', hp: 51, hpStep: 2, dmg: 11, moves: [{ k: 'atk', add: -5, times: 2 }, { k: 'def', v: 9 }, { k: 'atk' }],
  },
  {
    key: 'moldcap', name: '霉帽', type: 'fight', art: 'moldcap', stage: 2, tag: '普通', hp: 55, hpStep: 2, dmg: 11, moves: [{ k: 'jam', n: 1 }, { k: 'def', v: 9 }, { k: 'atk', add: 3 }],
  },
  {
    key: 'wormking', name: '蠹王', type: 'elite', art: 'grub', stage: 2, tag: '精英', hp: 99, hpStep: 3, dmg: 14, moves: [{ k: 'jam', n: 1 }, { k: 'atk', add: 3 }, { k: 'atk', add: -6, times: 2 }], mech: 'fog', hue: 150,
  },
  {
    key: 'copyist', name: '抄书吏', type: 'elite', art: 'examiner', stage: 2, tag: '精英', hp: 92, hpStep: 3, dmg: 13, moves: [{ k: 'atk', add: 2 }, { k: 'def', v: 14 }], mech: 'bulwark', mechV: 8, hue: 130,
  },
  {
    key: 'shelfmantis', name: '书架螳', type: 'elite', art: 'shelfmantis', stage: 2, tag: '精英', hp: 96, hpStep: 3, dmg: 14, moves: [{ k: 'atk', add: -6, times: 2 }, { k: 'def', v: 12 }, { k: 'atk', add: 5 }],
  },
  {
    key: 'devourer', name: '饕餮书虫', type: 'boss', art: 'devourer', stage: 2, tag: 'BOSS', hp: 123, hpStep: 4, dmg: 15, moves: [{ k: 'atk' }, { k: 'jam', n: 2 }, { k: 'atk', add: -5, times: 2 }], mech: 'leech', hue: 110,
  },

  /* ── 第 3 幕 · 报刊与副本 ── */
  {
    key: 'ghostprint', name: '影印', type: 'fight', art: 'shard', stage: 3, tag: '普通', hp: 85, hpStep: 1, dmg: 16, moves: [{ k: 'atk', add: -6, times: 3 }], mech: 'thorns', mechV: 1, hue: 205,
  },
  {
    key: 'typeblock', name: '铅字块', type: 'fight', art: 'typeblock', stage: 3, tag: '普通', hp: 96, hpStep: 2, dmg: 16, moves: [{ k: 'def', v: 14 }, { k: 'atk', add: 1 }],
  },
  {
    key: 'compositor', name: '排字工', type: 'fight', art: 'examiner', stage: 3, tag: '普通', hp: 90, hpStep: 2, dmg: 17, moves: [{ k: 'atk' }, { k: 'jam', n: 2 }], mech: 'pierce', hue: 205,
  },
  {
    key: 'carbon', name: '复写纸', type: 'fight', art: 'moth', stage: 3, tag: '普通', hp: 83, hpStep: 2, dmg: 16, moves: [{ k: 'atk', add: 1 }, { k: 'atk', add: 1 }], hue: 205,
  },
  {
    key: 'inkroller', name: '滚墨兽', type: 'fight', art: 'inkroller', stage: 3, tag: '普通', hp: 91, hpStep: 2, dmg: 16, moves: [{ k: 'def', v: 11 }, { k: 'atk', add: 4 }],
  },
  {
    key: 'typeswarm', name: '游字群', type: 'fight', art: 'typeswarm', stage: 3, tag: '普通', hp: 86, hpStep: 2, dmg: 16, moves: [{ k: 'atk', add: -7, times: 3 }, { k: 'def', v: 9 }, { k: 'jam', n: 1 }],
  },
  {
    key: 'duplex', name: '双面印刷机', type: 'elite', art: 'examiner', stage: 3, tag: '精英', hp: 143, hpStep: 3, dmg: 19, moves: [{ k: 'atk', add: -7, times: 3 }, { k: 'def', v: 16 }], mech: 'thorns', mechV: 3, hue: 210,
  },
  {
    key: 'stereotype', name: '铅版巨人', type: 'elite', art: 'inquisitor', stage: 3, tag: '精英', hp: 152, hpStep: 3, dmg: 20, moves: [{ k: 'atk', add: 4 }, { k: 'buff', v: 2 }], mech: 'haste', hue: 205,
  },
  {
    key: 'rotary', name: '轮转机', type: 'elite', art: 'rotary', stage: 3, tag: '精英', hp: 148, hpStep: 3, dmg: 19, moves: [{ k: 'def', v: 15 }, { k: 'atk', add: -6, times: 2 }, { k: 'atk', add: 5 }],
  },
  {
    key: 'imprinter', name: '压印之主', type: 'boss', art: 'imprinter', stage: 3, tag: 'BOSS', hp: 182, hpStep: 4, dmg: 21, moves: [{ k: 'atk' }, { k: 'atk', add: -8, times: 3 }, { k: 'def', v: 18 }], mech: 'thorns', mechV: 3, hue: 195,
  },

  /* ── 第 4 幕 · 修复室 ── */
  {
    key: 'gluebeast', name: '胶合兽', type: 'fight', art: 'grub', stage: 4, tag: '普通', hp: 126, hpStep: 2, dmg: 22, moves: [{ k: 'atk' }, { k: 'def', v: 16 }], hue: 20,
  },
  {
    key: 'stitchdoll', name: '缝线傀儡', type: 'fight', art: 'moth', stage: 4, tag: '普通', hp: 131, hpStep: 2, dmg: 22, moves: [{ k: 'atk', add: -6, times: 2 }, { k: 'buff', v: 2 }], mech: 'haste', hue: 25,
  },
  {
    key: 'leathercover', name: '皮革封面', type: 'fight', art: 'shard', stage: 4, tag: '普通', hp: 140, hpStep: 2, dmg: 22, moves: [{ k: 'def', v: 18 }, { k: 'atk', add: 3 }], mech: 'bulwark', mechV: 10, hue: 25,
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
    key: 'binder', name: '装订师', type: 'elite', art: 'examiner', stage: 4, tag: '精英', hp: 187, hpStep: 3, dmg: 25, moves: [{ k: 'atk', add: 3 }, { k: 'def', v: 18 }, { k: 'atk', add: -7, times: 2 }], mech: 'bulwark', mechV: 12, hue: 25,
  },
  {
    key: 'press', name: '压书机', type: 'elite', art: 'inquisitor', stage: 4, tag: '精英', hp: 197, hpStep: 3, dmg: 26, moves: [{ k: 'atk', add: 5 }, { k: 'buff', v: 3 }], mech: 'haste', hue: 20,
  },
  {
    key: 'seamcutter', name: '裁书剪', type: 'elite', art: 'seamcutter', stage: 4, tag: '精英', hp: 192, hpStep: 3, dmg: 25, moves: [{ k: 'atk', add: 6 }, { k: 'def', v: 15 }, { k: 'atk', add: -6, times: 2 }],
  },
  {
    key: 'bound', name: '装订之兽', type: 'boss', art: 'bound', stage: 4, tag: 'BOSS', hp: 241, hpStep: 4, dmg: 27, moves: [{ k: 'atk' }, { k: 'def', v: 20 }, { k: 'atk', add: -7, times: 2 }], mech: 'bulwark', mechV: 14, hue: 25,
  },

  /* ── 第 5 幕 · 禁书区 ── */
  {
    key: 'whisperer', name: '低语者', type: 'fight', art: 'examiner', stage: 5, tag: '普通', hp: 164, hpStep: 2, dmg: 28, moves: [{ k: 'jam', n: 2 }, { k: 'atk', add: 2 }], hue: 320,
  },
  {
    key: 'blankleaf', name: '空页', type: 'fight', art: 'shard', stage: 5, tag: '普通', hp: 172, hpStep: 2, dmg: 28, moves: [{ k: 'atk', add: 1 }, { k: 'def', v: 20 }], hue: 320,
  },
  {
    key: 'ashencopy', name: '灰烬的抄本', type: 'fight', art: 'grub', stage: 5, tag: '普通', hp: 159, hpStep: 2, dmg: 28, moves: [{ k: 'atk', add: -6, times: 3 }], mech: 'pierce', hue: 300,
  },
  {
    key: 'fgotten', name: '遗忘的读者', type: 'fight', art: 'moth', stage: 5, tag: '普通', hp: 155, hpStep: 1, dmg: 28, moves: [{ k: 'atk' }, { k: 'jam', n: 2 }, { k: 'atk' }], mech: 'lethe', hue: 320,
  },
  {
    key: 'lockbox', name: '锁链书匣', type: 'fight', art: 'lockbox', stage: 5, tag: '普通', hp: 168, hpStep: 2, dmg: 28, moves: [{ k: 'def', v: 18 }, { k: 'atk', add: 5 }, { k: 'jam', n: 1 }],
  },
  {
    key: 'redactor', name: '遮字抄本', type: 'fight', art: 'redactor', stage: 5, tag: '普通', hp: 161, hpStep: 2, dmg: 28, moves: [{ k: 'jam', n: 1 }, { k: 'atk', add: -6, times: 2 }, { k: 'def', v: 14 }],
  },
  {
    key: 'silencer', name: '缄默者', type: 'elite', art: 'inquisitor', stage: 5, tag: '精英', hp: 232, hpStep: 3, dmg: 31, moves: [{ k: 'atk', add: 3 }, { k: 'atk', add: -6, times: 2 }], hue: 320,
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

/** 增益改资源，不检查出牌类别或顺序。 */
export const LINK_POWER = { drawBlock: 2, selfHpCut: 2, guardAdd: 2, extraHits: 1 } as const;

/** 宝物是独立藏品，不进牌组；scope 决定兑现时机。 */
export const POWERS: PowerDef[] = [
  {
    id: 'index', name: '索引卡', color: '#6f9ee8',
    scope: 'always',
    card: '手牌少于 3 张时，每回合多抽 2 张',
    desc: '打空之后，下一回合补回来。',
  },
  {
    id: 'mirrorcard', name: '双面镜', color: '#a78bfa',
    scope: 'always',
    card: '每回合第一次答对，抽 1 张',
    desc: '抽到的牌当回合就能打。',
  },
  {
    id: 'lamp', name: '长明灯', color: '#e8c86c',
    scope: 'always',
    card: '每回合开始获得 1 点格挡',
    desc: '和卡牌给的格挡叠加。',
  },
  {
    id: 'paperweight', name: '镇纸', color: '#8fb0c8',
    scope: 'always',
    card: '每场战斗开局多 2 点格挡',
  },
  {
    id: 'dogear', name: '折角', color: '#d8a24c',
    scope: 'always',
    card: '每场战斗第一回合多抽 2 张',
  },
  {
    id: 'bookmark', name: '书签', color: '#7fc4a8',
    scope: 'fight',
    card: '每场战斗第一次答对，获得 2 点格挡',
  },
  {
    id: 'eraser', name: '橡皮', color: '#d98b8b',
    scope: 'fight',
    card: '每场战斗第一次答错，补 3 点格挡',
    // 「补的格挡挡不了这一下」会被读成"挡不了敌人这一下"—— 正好相反，
    // 这 3 点就是在敌人回合用的。救不回来的是已经作废的那一手。
    desc: '作废的这一手救不回来，这 3 点是给敌人回合的。',
  },
  {
    id: 'syllabus', name: '课表', color: '#9aa7d8',
    scope: 'always',
    card: `卡牌自身效果每抽到 1 张牌，获得 ${LINK_POWER.drawBlock} 点格挡`,
    desc: '不计回合起手、双面镜等宝物额外抽到的牌。',
  },
  {
    id: 'sticky', name: '便签', color: '#e6d05a',
    scope: 'always',
    card: '战后选卡从三张变四张',
    desc: '也可以跳过。',
  },
  /* ── 第二批：拆答错线（书套 / 草稿纸 / 放大镜），另补答对与硬仗 ── */
  {
    id: 'slipcase', name: '书套', color: '#b58fb8',
    scope: 'fight',
    card: '每场战斗第一次答错的那道题，不记进错题簿',
    desc: '「遗忘」按错题簿挑主题；这一题不算。',
  },
  {
    id: 'scratch', name: '草稿纸', color: '#c8b08f',
    scope: 'fight',
    card: '每场战斗第一次答错，补抽 1 张',
  },
  {
    id: 'loupe', name: '放大镜', color: '#6fc4d8',
    scope: 'fight',
    card: '每场战斗第一次答题，去掉一个错误选项',
    // 内置题库全是四选一，但导入的题库可以只有两个选项 —— 那种题不动它，
    // 名额也不消耗，留给第一道够删的题。
    desc: '划掉的是错误选项。两个选项的题跳过，名额留给下一道。',
  },
  {
    id: 'margin', name: '批注', color: '#e08a5c',
    scope: 'fight',
    card: '每场战斗第一次答对，额外抽 1 张牌',
    desc: '与卡牌本身的抽牌效果叠加。',
  },
  {
    id: 'corner', name: '护角', color: '#9d8fb8',
    scope: 'always',
    card: '精英 / 首领战开局多 4 点格挡',
    desc: '和镇纸、开局那 4 点叠加。',
  },
  {
    id: 'mend', name: '修书胶', color: '#c49a6c',
    scope: 'always',
    // 复习点是固定 45 点，这一张加到 55。是加 10 点，不是乘 1.18。
    card: '复习点多回 10 点生命',
  },

  /* ── 常驻：每张牌、每一击 ── */
  {
    id: 'press', name: '压书石', color: '#a89078',
    scope: 'always',
    card: '每张牌的伤害 +1',
    desc: '多段伤害的每一段都算，基础牌也算。',
  },
  {
    id: 'code', name: '校规', color: '#8fa8c0',
    scope: 'always',
    card: '每张牌的格挡 +1',
    desc: '纯攻击牌不加。',
  },
  {
    id: 'nightlight', name: '夜灯', color: '#c8b46c',
    scope: 'always',
    card: '每次受到攻击，伤害 -1',
    // 原来写着"多段攻击的每一下都减"，代码从来只减一次 —— 一句补出来的解释
    // 编了一条不存在的规则。这里换成它真正装不下的边界：减伤发生在格挡之前。
    desc: '先减伤，再算格挡。',
  },
  {
    id: 'board', name: '板书', color: '#7f9e88',
    scope: 'always',
    card: '每回合多抽 1 张',
  },
  {
    id: 'tab', name: '索引贴', color: '#c8a0b8',
    scope: 'always',
    card: '回合结束时保留 2 点格挡',
    desc: '格挡只在这一处跨回合。',
  },
  {
    id: 'stamp', name: '藏书印', color: '#b08c6c',
    scope: 'always',
    // 一场只有一个敌人，"每击杀一个"是在承诺一件不会发生的事；而 desc 又写
    // "一场最多触发一次"，两句话互相否认。说清一次就够。
    card: '击杀敌人时，回复 3 点生命',
  },
  {
    id: 'tea', name: '茶', color: '#c0a878',
    scope: 'always',
    card: '过幕时最大生命额外 +10',
    // 原来写「和过幕的 +14 叠加」—— 14 是 `BAL.stageMaxHp` 的手抄副本，改数值就骗人。
    // 真正装不下的是：过幕加完上限会回满，这 10 点不是账面数字。
    desc: '加上限的同时回满，这 10 点当场就是血。',
  },
  {
    id: 'shelf', name: '书挡', color: '#8c9ea8',
    scope: 'always',
    // 上限只管知识卡：基础牌本来就有 4 张同名的，那是牌组底座不是收集品。
    card: '同一种知识卡的上限 +1',
  },
  {
    id: 'polish', name: '抛光布', color: '#c8c09a',
    scope: 'instant',
    // card 原来写「精炼一张牌的加成 +2」，desc 写「之后每次精炼都多 +2」——
    // 一句像一次性的，一句像常驻的。代码是 `G.upGrade`，常驻。
    card: '之后每次精炼的加成 +2',
  },

  /* ── 每场一次：答对 / 答错之外的时机 ── */
  {
    id: 'gluepot', name: '胶水壶', color: '#a8b090',
    scope: 'fight',
    card: '每场战斗第一次答错，那张牌留在手里',
    desc: '这一回合还能再打；回合结束进弃牌堆。',
  },
  {
    id: 'seal', name: '封蜡', color: '#b87878',
    scope: 'fight',
    card: '每场战斗第一次受到攻击，伤害 -8',
    desc: '多段攻击按这次的总伤害减 8，不是每段各减一次。',
  },
  {
    id: 'whistle', name: '口哨', color: '#c8b880',
    scope: 'fight',
    card: '每场战斗第一回合，敌人的第一次攻击落空',
    desc: '首动不是攻击则不触发。',
  },
  {
    id: 'felt', name: '毡垫', color: '#a09a88',
    scope: 'fight',
    card: '每场战斗第一次洗牌时，清掉弃牌堆里的 2 张杂念',
    desc: '弃牌堆里没有杂念就不算用过。',
  },
  {
    id: 'brush', name: '毛笔', color: '#b89070',
    scope: 'fight',
    card: '每场战斗第一次答对，这张牌额外结算一次',
  },

  /* ── 每幕一次 ── */
  {
    id: 'ledger', name: '账本', color: '#a89478',
    scope: 'stage',
    card: '每幕第一次战后奖励多一个选项，并让选中的牌直接精炼',
  },
  {
    id: 'atlas', name: '地图册', color: '#8898a8',
    scope: 'stage',
    card: '每幕第一次复习，额外回复 15 点生命',
    // 它和复习本身的回复合成一个总量再一次给出，不是"另给 15 点血"。
    desc: '和复习的回复算在一起，血满了剩下的就没了。',
  },

  /* ── 整局一次 ── */
  {
    id: 'wish', name: '许愿条', color: '#d8b8d0',
    scope: 'run',
    card: '整局一次：致死时以 30 点生命活下来',
  },

  /* ── 拾取即结算：不挂时机，直接改这一局的底盘 ── */
  {
    id: 'spine', name: '书脊', color: '#a08c78',
    scope: 'instant',
    card: '最大生命 +18，并立即回复 18 点',
  },
  {
    id: 'exlibris', name: '藏书票', color: '#c8a888',
    scope: 'instant',
    card: '立即获得 2 张随机知识卡',
    desc: '每种卡有上限，牌池挑不满时给到的会少于 2 张。',
  },
  {
    id: 'slim', name: '裁纸刀', color: '#a8b0b8',
    scope: 'instant',
    card: '立即移除 2 张基础牌',
    desc: '牌组不会删到 5 张以下。',
  },
  {
    id: 'resin', name: '树脂', color: '#b8a070',
    scope: 'instant',
    card: '所有基础牌立即精炼',
  },

  /* ── 局内节奏：结束回合、洗牌、效果放大 ── */
  {
    id: 'feather', name: '羽毛', color: '#d8c8a8',
    scope: 'always',
    card: '回合结束时若没有格挡，获得 2 点格挡',
    // 玩家容易把「回合结束」读成"敌人已经打完了" —— 这 2 点是在敌人出招前补的。
    desc: '在敌人出招之前补上，挡得住这一下。',
  },
  {
    id: 'ink', name: '墨水瓶', color: '#7f8fa8',
    scope: 'always',
    card: `卡牌造成的自伤减少 ${LINK_POWER.selfHpCut} 点`,
  },
  {
    id: 'archive', name: '档案盒', color: '#a89a78',
    scope: 'always',
    card: '每次洗牌，获得 2 点格挡',
  },
  {
    id: 'seed', name: '种纸', color: '#8fb08a',
    scope: 'always',
    card: `卡牌自身提供格挡后，为下一张伤害牌蓄势：每段 +${LINK_POWER.guardAdd} 伤`,
  },
  {
    id: 'ribbon', name: '缎带', color: '#c39d83',
    scope: 'always',
    card: `卡牌蓄势增加打击段数时，额外 +${LINK_POWER.extraHits} 次`,
  },
];

export const POWER_BY_ID = Object.fromEntries(POWERS.map((p) => [p.id, p])) as Record<string, PowerDef>;

export interface ModeDef {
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
    id: 'study', icon: '学', name: '学习', color: '#8fc8b0',
    desc: `固定 ${STAGE_ROWS * STAGES.length} 层，按题库顺序逐章掌握。`,
    powers: ['syllabus', 'paperweight'],
  },
  {
    id: 'review', icon: '复', name: '复习', color: '#e8c86c',
    desc: '自行选择主题，打一轮短关，优先复习错题。',
    powers: ['syllabus'],
  },
  {
    id: 'test', icon: '测', name: '测试', color: '#d98b8b',
    desc: '自选主题和牌组，连续应战，直到主动结束或阵亡。',
    powers: [],
  },
];

export const MODE_BY_ID = Object.fromEntries(
  MODES.map((m) => [m.id, m]),
) as Record<ModeId, ModeDef>;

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
    stock: 4, cardPrice: 55, growthPrice: 70, relicStock: 2, relicPrice: 180,
  },
  /**
   * 敌人血量 / 伤害的整体偏移，只给 `npm run sim -- --hp=6` 这类平衡实验用；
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
  retireAt: 3,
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
  slimRemove: 2,
  /** 战后奖励的底数选项数，便签在这个数上加 `stickyChoice`。 */
  rewardPicks: 3,
  /** 战后奖励给已解锁成长卡预留一个候选位的概率（1–100）。 */
  growthRewardChance: 25,
  /** 跨局 XP：每道题整局只计一次，节点推进给探索分，最终通关给一次额外奖励。 */
  growthXp: { attempted: 1, correct: 2, floor: 2, victory: 60 },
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
  fight: { k: '战斗', color: '#c9744a' },
  elite: { k: '精英', color: '#d9534f' },
  rest: { k: '复习', color: '#4fd6cf' },
  event: { k: '事件', color: '#a78bfa' },
  shop: { k: '商店', color: '#8fca8a' },
  boss: { k: '首领', color: '#e8b64c' },
};
