export default async function ({
  URL_, boot, step, clickLabel, S
}) {
  let deckBefore, hpBefore;
  await boot(URL_ + '?dev=event');
  await step('事件 → 选一个选项', () => clickLabel('eventopt', 0), async () =>
    (await S('cog.state.panel.k')) !== 'event');

  // 事件白送的卡：选项上只能写「获得一张随机知识卡」，卡名要到选完才知道；
  // 而只报一个名字，玩家仍然不知道它打出来是几点。这一屏必须把牌面本身摆出来。
  await boot(URL_ + '?dev=event&ev=index-cards');
  await step('事件拿卡 → 摆出牌面，看过才回地图', async () => {
    deckBefore = await S('cog.state.deck.length');
    await clickLabel('eventopt', 0);
    const st = await S(`({
      k: cog.state.panel.k, ids: cog.state.panel.ids, deck: cog.state.deck,
    })`);
    if (st.k !== 'cardget') throw new Error('没有摆出卡面，面板是 ' + st.k);
    if (st.deck.length !== deckBefore + 1) {
      throw new Error('卡没进牌组：' + st.deck.length);
    }
    // 摆出来的必须就是刚进牌组的那一张 —— 不是"某一张长得差不多的"。
    if (st.ids.length !== 1 || st.ids[0] !== st.deck[st.deck.length - 1]) {
      throw new Error('摆出来的不是刚进牌组的那一张：' + JSON.stringify(st));
    }
    await clickLabel('知道了');
  }, async () => {
    const st = await S(`({ k: cog.state.panel.k, deck: cog.state.deck.length })`);
    if (st.k !== 'none') throw new Error('看过之后面板没收起：' + st.k);
    if (st.deck !== deckBefore + 1) throw new Error('牌组不对：' + st.deck);
    return true;
  });

  // 选牌类事件（旧笔记本：精炼一张，失去 10 点生命）打开面板后取消，
  // 必须回到事件本身、一分血不扣、也不白拿收益 —— 这条路径以前会把节点空丢在半路。
  await boot(URL_ + '?dev=event&ev=notebook');
  await step('事件选牌 → 取消回到事件，代价一起清掉', async () => {
    const before = await S('cog.state.hp');
    hpBefore = before;
    await clickLabel('eventopt', 0);
    if ((await S('cog.state.panel.k')) !== 'cardpick') throw new Error('没有打开选牌面板');
    if ((await S('cog.state.pendingCost')) !== 10) throw new Error('待付代价没挂上');
    await clickLabel('返回');
  }, async () => {
    const st = await S(`({
      panel: cog.state.panel.k, cost: cog.state.pendingCost,
      heal: cog.state.pendingHeal, hp: cog.state.hp,
    })`);
    const ok = st.panel === 'event' && st.cost === 0 && st.heal === 0 && st.hp === hpBefore;
    if (!ok) throw new Error('实际状态：' + JSON.stringify(st));
    return true;
  });
}
