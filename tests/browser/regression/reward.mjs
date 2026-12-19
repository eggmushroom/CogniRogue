export default async function ({
  URL_, evalJs, boot, step, clickLabel, S
}) {
  let hpBefore, deckBefore, rewardBoxes;
  await boot(URL_ + '?dev=rest');
  await step('营地 → 休息回血', async () => {
    // 满血时休息不会回血，先把血扣下去，才测得出"点了真的生效"
    await evalJs('cog.state.hp = 30');
    await clickLabel('休息');
    hpBefore = 30;
  }, async () => {
    const hp = await S('cog.state.hp');
    return (await S('cog.state.panel.k')) === 'none' && hp > hpBefore;
  });

  // 带「便签」的四选一：张数最多的那一屏。曾经四张 280px 卡算出来 1222px，
  // 比 1220px 的面板还宽，卡片左右各压出边框 1px。这里既测点击，也钉住留白。
  await boot(URL_ + '?dev=reward&sticky=1');
  await step('战后选卡（便签四选一不贴边）→ 牌组 +1', async () => {
    deckBefore = await S('cog.state.deck.length');
    rewardBoxes = await S(
      "cog.hots().filter(h => h.label === 'rewardcard').map(h => ({ x: h.x, w: h.w }))",
    );
    await clickLabel('rewardcard', 0);
  }, async () => {
    const bs = rewardBoxes;
    // 奖励面板固定 x=190..1410；四张时左右各至少留 40px，不许再压到框上
    const left = Math.min(...bs.map((b) => b.x));
    const right = Math.max(...bs.map((b) => b.x + b.w));
    const inFrame = bs.length === 4 && left - 190 >= 40 && 1410 - right >= 40;
    return inFrame && (await S('cog.state.deck.length')) === deckBefore + 1;
  });
}
