import { BAL, LINK_POWER, POWERS } from '../../src/core/model';
import { ok } from './fixture';

// 增益文案
// 说明不能写成一张牌，也不能有恒真描述。
{
  const cards = POWERS.map((p) => p.card);
  ok(new Set(cards).size === cards.length, `${POWERS.length} 个增益的规则两两不同（${cards.length} 条）`);
  ok(!POWERS.some((p) => /锁卡/.test(p.card + p.desc)),
    '没有增益还在提"锁卡"（那条规则已删）');
  // 增益不进牌组，说明里不指向自身。
  ok(!POWERS.some((p) => /打出这张|打出本张|牌位|牌组里/.test(p.card)),
    '增益的说明不再把它写成一张要打出的牌');
  // desc 只说 card 装不下的边界。逐字复述 card 的第二遍没有内容可装，
  // 最后一定长成"替设计解释理由"。
  const echo = POWERS.filter((p) => {
    if (!p.desc) return false;
    const norm = (s: string) => s.replace(/[。，、；：\s]/g, '');
    return norm(p.card).startsWith(norm(p.desc)) || norm(p.desc).startsWith(norm(p.card));
  });
  ok(!echo.length, `增益的 desc 不复述 card（${echo.length ? `复述：${echo.map((p) => p.name).join('、')}` : '全部是边界' }）`);
}

// 文案与规则共读配置；测试仍独立检查哪些数值应出现在哪一句中。
{
  const count = (n: number) => '零一二三四五六七八九'[n] ?? String(n);
  const face: [string, string][] = [
    ['index', `多抽 ${BAL.indexDraw} 张`],
    ['mirrorcard', `抽 ${BAL.answerDraw} 张`],
    ['lamp', `获得 ${BAL.lampBlock} 点格挡`],
    ['paperweight', `多 ${BAL.paperweightBlock} 点格挡`],
    ['dogear', `多抽 ${BAL.dogearDraw} 张`],
    ['bookmark', `获得 ${BAL.bookmarkBlock} 点格挡`],
    ['eraser', `补 ${BAL.eraserBlock} 点格挡`],
    ['syllabus', `获得 ${LINK_POWER.drawBlock} 点格挡`],
    ['scratch', `补抽 ${BAL.scratchDraw} 张`],
    ['margin', `额外抽 ${BAL.marginDraw} 张牌`],
    ['corner', `多 ${BAL.cornerBlock} 点格挡`],
    ['mend', `${BAL.mendRest} 点生命`],
    ['press', `伤害 +${BAL.pressAtk}`],
    ['code', `格挡 +${BAL.codeBlk}`],
    ['nightlight', `伤害 -${BAL.nightCut}`],
    ['board', `多抽 ${BAL.boardDraw} 张`],
    ['tab', `保留 ${BAL.tabCarry} 点剩余格挡`],
    ['stamp', `回复 ${BAL.stampHeal} 点生命`],
    ['tea', `额外 +${BAL.teaMaxHp}`],
    ['shelf', `上限 +${BAL.shelfCopies}`],
    ['polish', `+${BAL.polishUp}`],
    ['felt', `${BAL.feltJunk} 张杂念`],
    ['atlas', `额外回复 ${BAL.atlasHeal} 点生命`],
    ['wish', `${BAL.wishHp} 点生命`],
    ['spine', `最大生命 +${BAL.spineHp}`],
    ['exlibris', `获得 ${BAL.exlibrisCards} 张`],
    ['slim', `移除至多 ${BAL.slimRemove} 张`],
    ['feather', `获得 ${BAL.featherBlock} 点格挡`],
    ['ink', `自伤减少 ${LINK_POWER.selfHpCut} 点`],
    ['archive', `获得 ${BAL.archiveBlock} 点格挡`],
    ['seed', `每段 +${LINK_POWER.guardAdd} 伤`],
    ['ribbon', `额外 +${LINK_POWER.extraHits} 次`],
    ['gluepot', '留在手里'],
    ['sticky', `${count(BAL.rewardPicks)}张变${count(BAL.rewardPicks + BAL.stickyChoice)}张`],
  ];
  const miss = face.filter(([id, phrase]) => {
    const p = POWERS.find((x) => x.id === id);
    if (!p) return true;
    return !`${p.card}${p.desc ?? ''}`.includes(phrase);
  });
  ok(!miss.length,
    `增益卡面的数字跟数值表一致（${miss.length ? `对不上：${miss.map(([id]) => id).join('、')}` : `${face.length} 条`}）`);

  // 封蜡的数值也走模板派生：卡面写 -8，代码里就得减 8。
  const seal = POWERS.find((p) => p.id === 'seal')!;
  ok(seal.card.includes(`-${BAL.sealCut}`),
    `封蜡是减 ${BAL.sealCut} 点，卡面与代码一致`);

}
