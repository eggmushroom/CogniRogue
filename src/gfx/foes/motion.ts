import { FOE_RECOVERY_MS, foeStrikeTiming } from '../../core/combat/foe-timing';
import type { ArtKey } from '../../core/model/types';

export type EnemyAttackStyle = 'slash' | 'thrust' | 'slam' | 'pulse' | 'spray';

// 不同攻击各自分配预备定势、挥出和飞行的时间（毫秒）。
export const ENEMY_ATTACK = {
  slash:  { hold: 65, stroke: 112, flight: 122, arc: 40, color: '#d38762' },
  thrust: { hold: 55, stroke:  85, flight: 138, arc: 16, color: '#dbac6d' },
  slam:   { hold: 88, stroke: 126, flight:  86, arc: 24, color: '#c96b52' },
  pulse:  { hold: 82, stroke:  92, flight: 118, arc: 18, color: '#b7a1ca' },
  spray:  { hold: 64, stroke: 100, flight: 128, arc: 42, color: '#9ab3ab' },
} satisfies Record<EnemyAttackStyle, { hold: number; stroke: number; flight: number; arc: number; color: string }>;

export function enemyAttackTiming(style: EnemyAttackStyle, seq: number) {
  const { impact } = foeStrikeTiming(seq);
  const { hold, stroke, flight } = ENEMY_ATTACK[style];
  const release = impact - flight;
  const swing = release - stroke;
  const windup = swing - (seq ? Math.round(hold * .55) : hold);
  return { windup: windup / 1000, swing: swing / 1000, release: release / 1000,
    fly: impact / 1000, recovery: (impact + FOE_RECOVERY_MS) / 1000 };
}

type Movement = readonly [
  style: EnemyAttackStyle, advance: number, lift: number, lean: number, bob: number, cadence: number,
];

// 位移用立绘局部坐标，前倾用弧度。着地的怪物 bob 为 0，由足、关节或机构带动待机。
export const ENEMY_MOVEMENT: Record<ArtKey, Movement> = {
  shard:       ['slash',  38,  5,  0.16, 2.0, 2.20], // 碎片悬浮，斜掠
  examiner:    ['pulse',   7,  0,  0.03, 0,   1.65], // 提灯探照
  grub:        ['thrust', 27,  8,  0.06, 0,   4.20], // 抬颚扑咬
  drift:       ['slash',  12,  5,  0.06, 2.5, 1.80], // 梦团起伏，书签甩出
  indexkite:   ['thrust', 48, -7,  0.25, 4.5, 2.85], // 翼面收拢，俯冲
  puncher:     ['slam',    5,  0,  0,    0,   2.55], // 底座着地，冲头压下
  inquisitor:  ['slam',    6,  0,  0.035,0,   2.00], // 举章，盖章
  rereader:    ['slash',   8,  3,  0.03, 1.7, 2.70], // 纸卷放出长页
  bellwarden:  ['pulse',   0,  0,  0,    0,   2.10], // 吊钟后摆，再撞响
  cataloguer:  ['slam',    4,  0,  0.02, 0,   1.40], // 依次弹开抽屉

  bookmoth:    ['spray',  17, 13,  0.10, 4.5, 5.00], // 振翅撒粉
  damp:        ['spray',   4,  0,  0.03, 0,   2.00], // 湿纸垂落，拍出水滴
  grubqueen:   ['slam',   11,  2,  0.07, 0,   1.95], // 腹部收紧，抬首砸咬
  stitchworm:  ['thrust', 20,  0,  0.04, 0,   2.75], // 卷身再挺头
  shelfspider: ['thrust', 27,  3,  0.05, 0,   3.75], // 八足撑开，前钳夹击
  moldcap:     ['spray',   2,  0,  0,    0,   1.32], // 菌盖涨缩，喷孢子
  wormking:    ['thrust', 22,  3,  0.09, 0,   1.70], // 戴冠的头节后仰再啃
  copyist:     ['thrust',  5,  0,  0.025,0,   1.55], // 蜗牛伸出蘸墨笔
  shelfmantis: ['slash',  27,  5,  0.10, 0,   2.90], // 抬前镰，交错斩
  devourer:    ['slam',   27,  2,  0.05, 0,   2.80], // 体节推着巨颌前压

  ghostprint:  ['slash',  10,  7, -0.06, 3,   2.80], // 两张影印件错位扫出
  typeblock:   ['slam',   22,  7,  0.13, 0,   2.60], // 字块掀起，落地拓印
  compositor:  ['thrust',  9,  0,  0.045,0,   2.80], // 挑字钳伸出
  carbon:      ['slash',   8,  4,  0.04, 2.7, 2.20], // 揭起薄纸甩出
  inkroller:   ['spray',  32,  1,  0,    0,   1.85], // 滚筒滚压并甩墨
  typeswarm:   ['thrust', 10,  3,  0.02, 3.0, 2.20], // 游字收拢后逐块投射
  duplex:      ['slash',   2,  0,  0,    0,   2.25], // 机箱着地，两面纸交替吐出
  stereotype:  ['slam',   12,  0,  0.07, 0,   1.70], // 重拳下砸
  rotary:      ['thrust',  3,  0,  0,    0,   2.40], // 齿轮带动压辊推纸
  imprinter:   ['slam',    0,  0,  0,    0,   1.68], // 导轨固定，压印头下击

  gluebeast:   ['spray',   8,  2,  0.06, 0,   2.38], // 腹囊鼓动，弹舌吐胶
  stitchdoll:  ['slash',  21,  1,  0.10, 0,   2.10], // 拉线摆臂，纽扣爪划过
  leathercover:['slam',    7,  2,  0.07, 0,   1.60], // 封面掀起再拍合
  gluepot:     ['spray',   2,  0,  0.025,0,   2.30], // 炉门呼吸，壶嘴倾出熔胶
  waxcrab:     ['slash',  14,  0,  0.025,0,   3.15], // 横移，前钳夹合
  needlejack:  ['thrust', 13,  4,  0.07, 1.2, 2.60], // 吊线抽紧，直针刺出
  binder:      ['thrust', 11,  0,  0.07, 0,   1.90], // 提锥，向下穿孔
  press:       ['slam',    0,  0,  0,    0,   1.30], // 压书板上下循环
  seamcutter:  ['slash',  16,  1,  0.04, 0,   3.10], // 剪刀先张开，后夹断
  bound:       ['slam',   20,  2,  0.07, 0,   1.60], // 四足支撑，厚书颌咬合

  whisperer:   ['pulse',   5,  7,  0.05, 3.0, 2.32], // 侧脸探出，低语扩散
  blankleaf:   ['slash',  26,  7,  0.17, 4.0, 1.80], // 空纸卷起再展开
  ashencopy:   ['spray',   5,  5,  0.06, 2.6, 2.70], // 翻起焦边，落下灰屑
  fgotten:     ['pulse',   4,  3,  0.03, 1.8, 1.80], // 捧书翻向对手
  lockbox:     ['slam',    2,  0,  0,    0,   2.20], // 铁链绷紧，匣盖落锁
  redactor:    ['slash',   8,  6,  0.09, 2.7, 2.75], // 涂黑的一叶掀出
  silencer:    ['pulse',   7,  5,  0.03, 1.6, 1.60], // 食指从唇边推开
  lethe:       ['spray',  37,  3,  0.04, 2.3, 1.48], // 水面回卷成浪
  sandkeeper:  ['spray',   7,  2,  0.045,0,   1.50], // 翻漏刻，撒下流沙
  oblivion:    ['slam',   13,  4,  0.07, 1.7, 1.20], // 抬橡皮划擦书页
};
