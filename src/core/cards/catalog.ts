import type { CardAmount, CardAttack, CardDef, CardEffects, CardResource, CardUp, Eff } from '../model/types';

const hit = (damage: CardAmount, count = 1, extra?: Pick<CardAttack, 'pierce' | 'drain'>): CardAttack =>
  ({ damage, count, ...extra });
const scale = (from: CardResource, base = 0, per = 1, every = 1): CardAmount =>
  ({ from, base, per, every });
const card = (id: string, name: string, eff: Eff, effects: CardEffects, up: CardUp): CardDef =>
  ({ id, name, eff, effects, up, kind: 'knowledge' });

/**
 * 同一套牌同时供应几种构筑。每行先回答「我靠什么赢？」，再填写数值。
 * ID 只供旧存档还原；顺序和插画风格不写进规则。
 */
export const CATALOG: CardDef[] = [
  // 直观的牌：可以不凑套件，也能作为任何联动的落点。
  card('c02', '启动脉冲', 'strike', { attack: hit(8) }, { damage: 3 }),
  card('c05', '护臂冲拳', 'strike', { attack: hit(7), block: 4 }, { damage: 2, block: 2 }),
  card('c07', '穿甲探针', 'pierce', { attack: hit(9, 1, { pierce: true }) }, { damage: 2 }),
  card('c08', '三发点射', 'chain', { attack: hit(7, 3) }, { damage: 2 }),
  card('c19', '三缸活塞', 'chain', { attack: hit(5, 3) }, { count: 1 }),
  card('c96', '加厚护甲', 'guard', { block: 16 }, { block: 6 }),
  card('c93', '伺服翻板', 'guard', { block: 8, draw: 1 }, { block: 5 }),
  card('c04', '读取指令', 'focus', { draw: 1 }, { draw: 1 }),
  card('c92', '双路读取', 'focus', { draw: 2 }, { draw: 1 }),
  card('c58', '批量载入', 'focus', { draw: 3 }, { draw: 1 }),
  card('c75', '双束穿甲', 'pierce', { attack: hit(5, 2, { pierce: true }) }, { damage: 2 }),
  card('c59', '重载隔板', 'guard', { block: 22 }, { block: 5 }),
  card('c12', '应急焊补', 'drain', { heal: 5 }, { heal: 3 }),
  card('c60', '双路回收', 'drain', { attack: hit(7, 2, { drain: 3 }) }, { drain: 1, damage: 1 }),
  card('c89', '放电回收', 'drain', { attack: hit(9, 1, { drain: 6 }), selfHp: 2 }, { selfHp: -2, drain: 1 }),
  card('c30', '护壳检修', 'drain', { block: 7, heal: 3 }, { heal: 2, block: 2 }),

  // 单牌蓄势：让任何一张攻击当兑现点，不指定牌名或类别。
  card('c85', '输出倍增', 'focus', { prepare: { damageMultiplier: 2 } }, { prepare: { damageMultiplier: 1 } }),
  card('c97', '追加脉冲', 'focus', { prepare: { extraHits: 1 } }, { prepare: { extraHits: 1 } }),
  card('c94', '五管轮射', 'chain', { attack: hit(3, 5) }, { count: 1 }),
  card('c33', '提升电压', 'focus', { prepare: { addDamage: 3 } }, { prepare: { addDamage: 2 } }),
  card('c00', '护板增幅', 'guard', { prepare: { blockMultiplier: 2 } }, { prepare: { blockMultiplier: 1 } }),
  card('c38', '双路预装', 'focus', { draw: 1, prepare: { extraHits: 1 } }, { draw: 1 }),
  card('c78', '预载电容', 'focus', { draw: 2, prepare: { addDamage: 2 } }, { draw: 1 }),
  card('c51', '联动护板', 'guard', { block: 7, prepare: { extraHits: 1 } }, { block: 4 }),
  card('c100', '护板供电', 'guard', { block: 5, prepare: { addDamage: 5 } }, { prepare: { addDamage: 2 } }),
  card('c16', '回路切换', 'strike', { attack: hit(8), prepare: { blockMultiplier: 2 } }, { damage: 3 }),
  card('c37', '预热冲压', 'strike', { attack: hit(9), prepare: { addDamage: 4 } }, { prepare: { addDamage: 2 } }),
  card('c48', '回路连发', 'chain', { attack: hit(5, 2), prepare: { extraHits: 1 } }, { count: 1 }),
  card('c56', '锁定接缝', 'pierce', { attack: hit(7, 1, { pierce: true }), prepare: { extraHits: 2 } }, { damage: 2 }),
  card('c82', '过热增幅', 'focus', { selfHp: 4, draw: 1, prepare: { damageMultiplier: 2 } }, { selfHp: -2 }),
  card('c40', '短路充能', 'focus', { selfHp: 3, prepare: { addDamage: 7 } }, { prepare: { addDamage: 2 } }),
  card('c22', '攻防分流', 'guard', { prepare: { blockMultiplier: 2, addDamage: 2 } }, { prepare: { addDamage: 2 } }),

  // 锋芒与打击计数：本回合铺垫越早，能放大的牌越多。
  card('c23', '武器校准', 'focus', { edge: 2 }, { edge: 1 }),
  card('c47', '连击回授', 'strike', { attack: hit(scale('strikes', 4, 2)) }, { damage: 5 }),
  card('c10', '步进冲击', 'strike', { attack: hit(6), edge: 1 }, { edge: 1 }),
  card('c13', '双束校准', 'pierce', { attack: hit(4, 2, { pierce: true }), edge: 1 }, { count: 1 }),
  card('c39', '护甲调校', 'guard', { block: 10, edge: 1 }, { block: 5 }),
  card('c41', '四路短脉冲', 'chain', { attack: hit(2, 4), draw: 1 }, { count: 1 }),
  card('c17', '双探针采样', 'chain', { attack: hit(4, 2), draw: 1 }, { damage: 2 }),
  card('c57', '六路脉冲', 'chain', { attack: hit(2, 6) }, { count: 1 }),
  card('c63', '齐射', 'chain', { attack: hit(5, 4) }, { damage: 1 }),
  card('c98', '三联发射', 'chain', { attack: hit(6, 3) }, { count: 1 }),
  card('c06', '双击护架', 'chain', { attack: hit(6, 2), block: 3 }, { block: 4 }),
  card('c54', '反冲护盾', 'guard', { block: scale('strikes', 4, 2) }, { block: 5 }),
  card('c25', '脉冲回授', 'chain', { attack: hit(scale('strikes', 3, 1, 2), 3) }, { damage: 2 }),
  card('c67', '破甲回授', 'pierce', { attack: hit(scale('strikes', 5), 1, { pierce: true }) }, { damage: 5 }),
  card('c81', '增频校准', 'focus', { edge: 1, prepare: { extraHits: 1 } }, { edge: 1 }),
  card('c24', '再生连击', 'drain', { attack: hit(3, 3, { drain: 2 }), edge: 1 }, { count: 1 }),
  card('c03', '载入校准', 'focus', { edge: 1, draw: 2 }, { draw: 1 }),
  card('c73', '强制升压', 'focus', { edge: 3, selfHp: 3 }, { selfHp: -2 }),
  card('c21', '循环连发', 'chain', { attack: hit(scale('strikes', 2, 2, 3), 4) }, { count: 1 }),
  card('c95', '护板自修', 'guard', { block: scale('strikes', 8), heal: 2 }, { heal: 2 }),

  // 叠格挡、转火力或反向利用攻击；格挡也是生存，不是待支付的货币。
  card('c84', '护盾反射', 'strike', { attack: hit(scale('block')) }, { damage: 5 }),
  card('c32', '双路反射', 'chain', { attack: hit(scale('block', 2, 1, 2), 2) }, { damage: 2 }),
  card('c62', '护甲穿击', 'pierce', { attack: hit(scale('block', 5, 1, 2), 1, { pierce: true }) }, { damage: 5 }),
  card('c66', '护盾回充', 'drain', { attack: hit(scale('block', 2, 1, 2), 1, { drain: 6 }) }, { drain: 3 }),
  card('c31', '附加装甲', 'guard', { block: scale('block', 5, 1, 3) }, { block: 4 }),
  card('c09', '分层护板', 'guard', { block: scale('block', 3, 1, 2) }, { block: 5 }),
  card('c79', '装甲增幅', 'guard', { block: 12, prepare: { blockMultiplier: 2 } }, { block: 4 }),
  card('c26', '装甲冲撞', 'strike', { attack: hit(9), block: 8 }, { block: 5 }),
  card('c68', '盾载连发', 'chain', { block: 8, attack: hit(scale('block', 2, 1, 3), 3) }, { block: 4 }),
  card('c64', '自修护甲', 'guard', { block: 15, heal: 2 }, { heal: 3 }),
  card('c15', '掩护重载', 'guard', { block: 12, draw: 1 }, { draw: 1 }),
  card('c36', '盾面冲击', 'strike', { attack: hit(scale('block', 4, 1, 2)), block: 5 }, { block: 4 }),
  card('c69', '盾载探针', 'pierce', { attack: hit(9, 1, { pierce: true }), block: 5 }, { block: 4 }),
  card('c74', '装甲预载', 'guard', { block: 6, draw: 2 }, { block: 4 }),

  // 过牌不是只找下一张：抽到手的每一张也能被转成伤害或格挡。
  card('c83', '缓存放电', 'strike', { attack: hit(scale('drawn', 3)) }, { damage: 5 }),
  card('c65', '缓存屏障', 'guard', { block: scale('drawn', 3) }, { block: 5 }),
  card('c14', '数据护盾', 'guard', { block: scale('drawn', 2, 2) }, { block: 4 }),
  card('c18', '即时采样', 'strike', { attack: hit(scale('drawn', 2)), draw: 1 }, { draw: 1 }),
  card('c46', '采样回充', 'drain', { attack: hit(scale('drawn', 4), 1, { drain: 5 }) }, { drain: 3 }),
  card('c50', '数据穿刺', 'pierce', { attack: hit(scale('drawn', 6), 1, { pierce: true }) }, { damage: 4 }),
  card('c76', '载入连射', 'chain', { attack: hit(scale('drawn', 3, 1, 2), 2), draw: 2 }, { damage: 2 }),
  card('c52', '防护缓存', 'focus', { block: 3, draw: 2 }, { draw: 1 }),
  card('c27', '回收零件', 'focus', { heal: 2, draw: 1 }, { draw: 1 }),
  card('c45', '批量检修', 'focus', { heal: 3, draw: 3 }, { heal: 3 }),
  card('c72', '成组校准', 'focus', { edge: 1, draw: 3 }, { edge: 1 }),
  card('c49', '预载护盾', 'focus', { draw: 2, prepare: { blockMultiplier: 2 } }, { draw: 1 }),
  card('c70', '探针采样', 'pierce', { attack: hit(10, 1, { pierce: true }), draw: 1 }, { draw: 1 }),
  card('c28', '扫频脉冲', 'chain', { attack: hit(6, 2), draw: 1 }, { count: 1 }),
  card('c11', '缓存补强', 'guard', { block: scale('drawn', 4, 1, 2), draw: 2 }, { draw: 1 }),
  card('c71', '高速轮射', 'chain', { attack: hit(scale('drawn', 2, 1, 3), 4) }, { count: 1 }),

  // 以血换收益；可以中途止损、先准备恢复，也能把花掉的血转成爆发。
  card('c87', '过热排气', 'focus', { selfHp: 3, draw: 2, prepare: { extraHits: 1 } }, { selfHp: -2, draw: 1 }),
  card('c88', '过热护壳', 'strike', { attack: hit(5), block: 3, selfHp: 3 }, { block: 8, damage: 4 }),
  card('c90', '过载连发', 'chain', { attack: hit(5, 4), selfHp: 5 }, { selfHp: -2 }),
  card('c91', '紧急重载', 'focus', { draw: 3, selfHp: 2 }, { selfHp: -2, draw: 1 }),
  card('c99', '熔断穿甲', 'pierce', { attack: hit(5, 3, { pierce: true }), selfHp: 4 }, { selfHp: -2, count: 1 }),
  card('c53', '热能回灌', 'strike', { attack: hit(scale('selfPaid', 6, 3)) }, { damage: 5 }),
  card('c61', '耐热护板', 'guard', { block: scale('selfPaid', 7, 2) }, { block: 5 }),
  card('c42', '热束穿甲', 'pierce', { attack: hit(scale('selfPaid', 4, 1), 2, { pierce: true }) }, { damage: 2 }),
  card('c34', '废热回收', 'drain', { attack: hit(scale('selfPaid', 6, 2), 1, { drain: 7 }) }, { drain: 3 }),
  card('c80', '过热连击', 'chain', { attack: hit(scale('selfPaid', 2, 1), 3), selfHp: 2 }, { count: 1 }),

  // 长线成长：跨回合但不跨战斗，适合精简牌组；升级改变成长的兑现方式。
  card('c86', '循环加压', 'strike', { attack: hit(scale('played', 4, 3)) }, { damage: 4 }),
  card('c35', '钻头标定', 'pierce', { attack: hit(scale('played', 4), 2, { pierce: true }) }, { damage: 2 }),
  card('c20', '双驱磨合', 'chain', { attack: hit(scale('played', 3, 2), 2) }, { count: 1 }),
  card('c77', '自检回充', 'drain', { attack: hit(scale('played', 6, 2), 1, { drain: 5 }), heal: 1 }, { drain: 2, heal: 1 }),

  // 跨局解锁：过牌和自伤读整场累计；格挡仍读当前值。ID 保持兼容旧存档。
  // 1 级：容易单拿，给盾、过牌或锋芒，作为后续的铺垫。
  card('c101', '装甲供能', 'guard', { block: scale('block', 9, 1, 2), prepare: { addDamage: 5 } }, { block: 5 }),
  card('c104', '指令缓冲', 'focus', { block: 5, draw: 3 }, { block: 4 }),
  card('c105', '三束穿甲', 'pierce', { attack: hit(4, 3, { pierce: true }), edge: 1 }, { count: 1 }),
  // 2 级：把抽牌转成多段伤害，或者让结算过的攻击继续给下一张蓄势。
  card('c106', '回路布甲', 'guard', { block: scale('block', 11, 2, 3), draw: 1 }, { block: 5 }),
  card('c102', '矩阵连发', 'chain', { attack: hit(scale('battleDrawn', 4, 1, 4), 4) }, { count: 1 }),
  card('c107', '循环供弹', 'chain', { attack: hit(5, 3), prepare: { extraHits: 2 } }, { damage: 2 }),
  // 3 级：既兑现战场资源，也给后续卡牌留选择。
  card('c108', '护甲级联', 'guard', { block: scale('block', 12), prepare: { blockMultiplier: 2 } }, { block: 5 }),
  card('c109', '数据洪流', 'chain', { attack: hit(scale('battleDrawn', 4, 1, 4), 5), draw: 2 }, { damage: 1 }),
  card('c103', '热束切割', 'pierce', { attack: hit(scale('battleSelfPaid', 7, 2, 2), 2, { pierce: true }), selfHp: 3 }, { damage: 2, selfHp: -1 }),
  // 4 级：更高的倍率与爆发，保留护甲底数和生命的取舍。
  card('c110', '重装整流', 'guard', { block: scale('block', 14, 1, 2), prepare: { blockMultiplier: 3, addDamage: 6 } }, { prepare: { addDamage: 2 } }),
  card('c111', '过载矩阵', 'chain', { attack: hit(scale('battleDrawn', 5, 1, 3), 5), selfHp: 2 }, { selfHp: -1, damage: 1 }),
  card('c112', '过热增压', 'focus', { selfHp: 4, block: 10, prepare: { damageMultiplier: 2, addDamage: 5, extraHits: 1 } }, { selfHp: -2, block: 4 }),
  // 5 级：终结牌。只读资源，不绑定任何一张前置牌。
  card('c113', '装甲贯流', 'pierce', { block: scale('block', 14, 1, 2), attack: hit(scale('block', 6, 1, 2), 3, { pierce: true }) }, { block: 4, damage: 1 }),
  card('c114', '全阵列齐射', 'chain', { attack: hit(scale('battleDrawn', 5, 1, 3), 6), draw: 2 }, { count: 1 }),
  card('c115', '热能贯穿', 'pierce', { attack: hit(scale('battleSelfPaid', 6, 3, 2), 3, { pierce: true }), selfHp: 3 }, { damage: 2, selfHp: -1 }),
];
