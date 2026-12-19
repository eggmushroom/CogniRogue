export default async function ({
  URL_, evalJs, boot, step, clickLabel, waitFor, startEndless, S
}) {
  await boot(URL_ + '?dev=map&stage=3');
  const snap = await evalJs(`(() => {
    const s = cog.state;
    const nd = s.map[6][0];
    s.pos = { r: 6, i: nd.i };
    s.floors = 6;
    s.hp = 41;
    cog.save();
    // 不抄版本号：存档 key 带版本后缀，版本一升这里就读成 null。按前缀扫。
    let raw = null;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('cognirogue.run.')) raw = localStorage.getItem(k);
    }
    return { len: raw ? raw.length : 0, deck: s.deck.length, hp: s.hp };
  })()`);
  await boot();
  await step('断点：刷新之后首页能「继续这一局」，回到同一幕同一层', async () => {
    if (!snap.len) throw new Error('cog.save() 什么都没写进去');
    // 首页的两个按钮是"有存档 / 没存档"两套版式，位置不同 —— 按标签找，不猜坐标
    if (!await waitFor('继续这一局')) throw new Error('刷新后首页没有「继续这一局」');
    await clickLabel('继续这一局');
  }, async () => {
    const st = await S(`({
      screen: cog.state.screen, stage: cog.state.stage,
      r: cog.state.pos ? cog.state.pos.r : -1,
      hp: cog.state.hp, deck: cog.state.deck.length,
      panel: cog.state.panel.k, pending: cog.state.pending,
    })`);
    const ok = st.screen === 'map' && st.stage === 3 && st.r === 6
      && st.hp === snap.hp && st.deck === snap.deck
      && st.panel === 'none' && st.pending === null;
    if (!ok) throw new Error('实际状态：' + JSON.stringify(st));
    return true;
  });

  // 无尽测试不续档，与原有地图断点互不覆盖。
  await boot();
  await step('无尽开局不覆盖原有地图断点', async () => {
    if (!await waitFor('开始新的一局')) throw new Error('首页没有「开始新的一局」');
    await clickLabel('开始新的一局');
    await clickLabel('mode:test');
    await startEndless();
    await boot();
  }, async () => {
    return await waitFor('继续这一局') && (await S('cog.state.screen')) === 'title';
  });
}
