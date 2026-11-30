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
  card('c02', '启程斩', 'strike', { attack: hit(10) }, { damage: 5 }),
  card('c05', '持刀防身', 'strike', { attack: hit(7), block: 4 }, { damage: 2, block: 2 }),
  card('c07', '细针', 'pierce', { attack: hit(13, 1, { pierce: true }) }, { damage: 4 }),
  card('c08', '三连刺', 'chain', { attack: hit(7, 3) }, { damage: 2 }),
  card('c19', '落锤', 'strike', { attack: hit(21) }, { damage: 6 }),
  card('c96', '硬封皮', 'guard', { block: 16 }, { block: 6 }),
  card('c93', '合页', 'guard', { block: 8, draw: 1 }, { block: 5 }),
  card('c04', '抽签', 'focus', { draw: 1 }, { draw: 1 }),
  card('c92', '翻页', 'focus', { draw: 2 }, { draw: 1 }),
  card('c58', '翻箱', 'focus', { draw: 3 }, { draw: 1 }),
  card('c75', '穿云', 'pierce', { attack: hit(19, 1, { pierce: true }) }, { damage: 6 }),
  card('c59', '落闸', 'guard', { block: 22 }, { block: 5 }),
  card('c12', '止血绷带', 'drain', { heal: 5 }, { heal: 3 }),
  card('c60', '吸血双刺', 'drain', { attack: hit(7, 2, { drain: 3 }) }, { drain: 1, damage: 1 }),
  card('c89', '血墨', 'drain', { attack: hit(9, 1, { drain: 6 }), selfHp: 2 }, { selfHp: -2, drain: 1 }),
  card('c30', '补好再战', 'drain', { block: 7, heal: 3 }, { heal: 2, block: 2 }),

  // 单牌蓄势：让任何一张攻击当兑现点，不指定牌名或类别。
  card('c85', '续火', 'focus', { prepare: { damageMultiplier: 2 } }, { prepare: { damageMultiplier: 1 } }),
  card('c97', '添锋', 'focus', { prepare: { extraHits: 1 } }, { prepare: { extraHits: 1 } }),
  card('c94', '五页飞刃', 'chain', { attack: hit(3, 5) }, { count: 1 }),
  card('c33', '磨石', 'focus', { prepare: { addDamage: 3 } }, { prepare: { addDamage: 2 } }),
  card('c00', '架盾', 'guard', { prepare: { blockMultiplier: 2 } }, { prepare: { blockMultiplier: 1 } }),
  card('c38', '备好两手', 'focus', { draw: 1, prepare: { extraHits: 1 } }, { draw: 1 }),
  card('c78', '卷藏利刃', 'focus', { draw: 2, prepare: { addDamage: 2 } }, { draw: 1 }),
  card('c51', '反手护身', 'guard', { block: 7, prepare: { extraHits: 1 } }, { block: 4 }),
  card('c100', '递火盾', 'guard', { block: 5, prepare: { addDamage: 5 } }, { prepare: { addDamage: 2 } }),
  card('c16', '留一手', 'strike', { attack: hit(8), prepare: { blockMultiplier: 2 } }, { damage: 4 }),
  card('c37', '淬刃', 'strike', { attack: hit(11), prepare: { addDamage: 4 } }, { prepare: { addDamage: 2 } }),
  card('c48', '燕回', 'chain', { attack: hit(5, 2), prepare: { extraHits: 1 } }, { count: 1 }),
  card('c56', '对准缝隙', 'pierce', { attack: hit(8, 1, { pierce: true }), prepare: { extraHits: 2 } }, { damage: 4 }),
  card('c82', '熔炉', 'focus', { selfHp: 4, draw: 1, prepare: { damageMultiplier: 2 } }, { selfHp: -2 }),
  card('c40', '破釜', 'focus', { selfHp: 3, prepare: { addDamage: 7 } }, { prepare: { addDamage: 2 } }),
  card('c22', '进退有据', 'guard', { prepare: { blockMultiplier: 2, addDamage: 2 } }, { prepare: { addDamage: 2 } }),

  // 锋芒与打击计数：本回合铺垫越早，能放大的牌越多。
  card('c23', '开刃', 'focus', { edge: 2 }, { edge: 1 }),
  card('c47', '收刀式', 'strike', { attack: hit(scale('strikes', 4, 2)) }, { damage: 5 }),
  card('c10', '踏步斩', 'strike', { attack: hit(6), edge: 1 }, { edge: 1 }),
  card('c13', '锋线', 'pierce', { attack: hit(4, 2, { pierce: true }), edge: 1 }, { count: 1 }),
  card('c39', '护手磨刃', 'guard', { block: 10, edge: 1 }, { block: 5 }),
  card('c41', '响指', 'chain', { attack: hit(2, 4), draw: 1 }, { count: 1 }),
  card('c17', '双刺探路', 'chain', { attack: hit(4, 2), draw: 1 }, { damage: 2 }),
  card('c57', '星火', 'chain', { attack: hit(2, 6) }, { count: 1 }),
  card('c63', '齐射', 'chain', { attack: hit(5, 4) }, { damage: 1 }),
  card('c98', '三联弩', 'chain', { attack: hit(6, 3) }, { count: 1 }),
  card('c06', '双刀架', 'chain', { attack: hit(6, 2), block: 3 }, { block: 4 }),
  card('c54', '回旋盾', 'guard', { block: scale('strikes', 4, 2) }, { block: 5 }),
  card('c25', '接刃', 'chain', { attack: hit(scale('strikes', 3, 1, 2), 3) }, { damage: 2 }),
  card('c67', '钉入末端', 'pierce', { attack: hit(scale('strikes', 5), 1, { pierce: true }) }, { damage: 5 }),
  card('c81', '越磨越快', 'focus', { edge: 1, prepare: { extraHits: 1 } }, { edge: 1 }),
  card('c24', '刃上回春', 'drain', { attack: hit(3, 3, { drain: 2 }), edge: 1 }, { count: 1 }),
  card('c03', '亮刃', 'focus', { edge: 1, draw: 2 }, { draw: 1 }),
  card('c73', '锋芒毕露', 'focus', { edge: 3, selfHp: 3 }, { selfHp: -2 }),
  card('c21', '末弦', 'chain', { attack: hit(scale('strikes', 2, 2, 3), 4) }, { count: 1 }),
  card('c95', '刀背回护', 'guard', { block: scale('strikes', 8), heal: 2 }, { heal: 2 }),

  // 叠格挡、转火力或反向利用攻击；格挡也是生存，不是待支付的货币。
  card('c84', '铸甲为刃', 'strike', { attack: hit(scale('block')) }, { damage: 5 }),
  card('c32', '盾缘双击', 'chain', { attack: hit(scale('block', 2, 1, 2), 2) }, { damage: 2 }),
  card('c62', '盾尖突进', 'pierce', { attack: hit(scale('block', 5, 1, 2), 1, { pierce: true }) }, { damage: 5 }),
  card('c66', '盾上回春', 'drain', { attack: hit(scale('block', 2, 1, 2), 1, { drain: 6 }) }, { drain: 3 }),
  card('c31', '砌第二层', 'guard', { block: scale('block', 5, 1, 3) }, { block: 4 }),
  card('c09', '叠瓦', 'guard', { block: scale('block', 3, 1, 2) }, { block: 5 }),
  card('c79', '抱紧盾牌', 'guard', { block: 12, prepare: { blockMultiplier: 2 } }, { block: 4 }),
  card('c26', '沉肩', 'strike', { attack: hit(12), block: 8 }, { block: 5 }),
  card('c68', '藏刃在盾', 'chain', { block: 8, attack: hit(scale('block', 2, 1, 3), 3) }, { block: 4 }),
  card('c64', '铁皮外套', 'guard', { block: 15, heal: 2 }, { heal: 3 }),
  card('c15', '退至掩体', 'guard', { block: 12, draw: 1 }, { draw: 1 }),
  card('c36', '推墙', 'strike', { attack: hit(scale('block', 4, 1, 2)), block: 5 }, { block: 4 }),
  card('c69', '盾后藏针', 'pierce', { attack: hit(9, 1, { pierce: true }), block: 5 }, { block: 4 }),
  card('c74', '铁门缝', 'guard', { block: 6, draw: 2 }, { block: 4 }),

  // 过牌不是只找下一张：抽到手的每一张也能被转成伤害或格挡。
  card('c83', '博览强记', 'strike', { attack: hit(scale('drawn', 3)) }, { damage: 5 }),
  card('c65', '纸墙', 'guard', { block: scale('drawn', 3) }, { block: 5 }),
  card('c14', '合卷成盾', 'guard', { block: scale('drawn', 2, 2) }, { block: 4 }),
  card('c18', '边翻边刺', 'strike', { attack: hit(scale('drawn', 2)), draw: 1 }, { draw: 1 }),
  card('c46', '疗愈批注', 'drain', { attack: hit(scale('drawn', 4), 1, { drain: 5 }) }, { drain: 3 }),
  card('c50', '挑出破绽', 'pierce', { attack: hit(scale('drawn', 6), 1, { pierce: true }) }, { damage: 4 }),
  card('c76', '连翻带打', 'chain', { attack: hit(scale('drawn', 3, 1, 2), 2), draw: 2 }, { damage: 2 }),
  card('c52', '抽出夹层', 'focus', { block: 3, draw: 2 }, { draw: 1 }),
  card('c27', '捡漏', 'focus', { heal: 2, draw: 1 }, { draw: 1 }),
  card('c45', '换一卷', 'focus', { heal: 3, draw: 3 }, { heal: 3 }),
  card('c72', '磨墨翻卷', 'focus', { edge: 1, draw: 3 }, { edge: 1 }),
  card('c49', '拆开封套', 'focus', { draw: 2, prepare: { blockMultiplier: 2 } }, { draw: 1 }),
  card('c70', '针落纸响', 'pierce', { attack: hit(10, 1, { pierce: true }), draw: 1 }, { draw: 1 }),
  card('c28', '翻卷横扫', 'strike', { attack: hit(14), draw: 1 }, { damage: 4 }),
  card('c11', '留页填缝', 'guard', { block: scale('drawn', 4, 1, 2), draw: 2 }, { draw: 1 }),
  card('c71', '快写', 'chain', { attack: hit(scale('drawn', 2, 1, 3), 4) }, { count: 1 }),

  // 以血换收益；可以中途止损、先准备恢复，也能把花掉的血转成爆发。
  card('c87', '焚稿', 'strike', { attack: hit(22), selfHp: 3 }, { selfHp: -2, damage: 3 }),
  card('c88', '透支斩', 'strike', { attack: hit(5), block: 3, selfHp: 3 }, { block: 8, damage: 4 }),
  card('c90', '断章', 'chain', { attack: hit(8, 4), selfHp: 5 }, { selfHp: -2 }),
  card('c91', '以伤换页', 'focus', { draw: 3, selfHp: 2 }, { selfHp: -2, draw: 1 }),
  card('c99', '以血封笔', 'pierce', { attack: hit(26, 1, { pierce: true }), selfHp: 4 }, { selfHp: -2, damage: 4 }),
  card('c53', '血账清算', 'strike', { attack: hit(scale('selfPaid', 6, 3)) }, { damage: 5 }),
  card('c61', '缝合旧伤', 'guard', { block: scale('selfPaid', 7, 2) }, { block: 5 }),
  card('c42', '红线穿针', 'pierce', { attack: hit(scale('selfPaid', 4, 1), 2, { pierce: true }) }, { damage: 2 }),
  card('c34', '补偿汲取', 'drain', { attack: hit(scale('selfPaid', 6, 2), 1, { drain: 7 }) }, { drain: 3 }),
  card('c80', '血转双刃', 'chain', { attack: hit(scale('selfPaid', 2, 1), 3), selfHp: 2 }, { count: 1 }),

  // 长线成长：跨回合但不跨战斗，适合精简牌组；升级改变成长的兑现方式。
  card('c86', '叠章', 'strike', { attack: hit(scale('played', 4, 3)) }, { damage: 4 }),
  card('c35', '反复刻深', 'pierce', { attack: hit(scale('played', 10, 4), 1, { pierce: true }) }, { damage: 4 }),
  card('c20', '百磨双刀', 'chain', { attack: hit(scale('played', 3, 2), 2) }, { count: 1 }),
  card('c77', '经年归息', 'drain', { attack: hit(scale('played', 6, 2), 1, { drain: 5 }), heal: 1 }, { drain: 2, heal: 1 }),

  // 跨局解锁：过牌和自伤读整场累计；格挡仍读当前值。ID 保持兼容旧存档。
  // 1 级：容易单拿，给盾、过牌或锋芒，作为后续的铺垫。
  card('c101', '铆甲契印', 'guard', { block: scale('block', 9, 1, 2), prepare: { addDamage: 5 } }, { block: 5 }),
  card('c104', '夹页备忘', 'focus', { block: 5, draw: 3 }, { block: 4 }),
  card('c105', '朱笔点锋', 'pierce', { attack: hit(4, 3, { pierce: true }), edge: 1 }, { count: 1 }),
  // 2 级：把抽牌转成多段伤害，或者让结算过的攻击继续给下一张蓄势。
  card('c106', '回纹叠甲', 'guard', { block: scale('block', 11, 2, 3), draw: 1 }, { block: 5 }),
  card('c102', '万页齐鸣', 'chain', { attack: hit(scale('battleDrawn', 4, 1, 4), 4) }, { count: 1 }),
  card('c107', '回锋连缀', 'chain', { attack: hit(5, 3), prepare: { extraHits: 2 } }, { damage: 2 }),
  // 3 级：既兑现战场资源，也给后续卡牌留选择。
  card('c108', '金页合铸', 'guard', { block: scale('block', 12), prepare: { blockMultiplier: 2 } }, { block: 5 }),
  card('c109', '翻卷洪流', 'chain', { attack: hit(scale('battleDrawn', 4, 1, 4), 5), draw: 2 }, { damage: 1 }),
  card('c103', '赤墨裁决', 'pierce', { attack: hit(scale('battleSelfPaid', 7, 2, 2), 2, { pierce: true }), selfHp: 3 }, { damage: 2, selfHp: -1 }),
  // 4 级：更高的倍率与爆发，保留护甲底数和生命的取舍。
  card('c110', '铁卷攻城', 'guard', { block: scale('block', 14, 1, 2), prepare: { blockMultiplier: 3, addDamage: 6 } }, { prepare: { addDamage: 2 } }),
  card('c111', '整架倾落', 'chain', { attack: hit(scale('battleDrawn', 5, 1, 3), 5), selfHp: 2 }, { selfHp: -1, damage: 1 }),
  card('c112', '焚页点火', 'focus', { selfHp: 4, block: 10, prepare: { damageMultiplier: 2, addDamage: 5, extraHits: 1 } }, { selfHp: -2, block: 4 }),
  // 5 级：终结牌。只读资源，不绑定任何一张前置牌。
  card('c113', '永固封典', 'pierce', { block: scale('block', 14, 1, 2), attack: hit(scale('block', 6, 1, 2), 3, { pierce: true }) }, { block: 4, damage: 1 }),
  card('c114', '万卷归一', 'chain', { attack: hit(scale('battleDrawn', 5, 1, 3), 6), draw: 2 }, { count: 1 }),
  card('c115', '血墨终律', 'pierce', { attack: hit(scale('battleSelfPaid', 6, 3, 2), 3, { pierce: true }), selfHp: 3 }, { damage: 2, selfHp: -1 }),
];
