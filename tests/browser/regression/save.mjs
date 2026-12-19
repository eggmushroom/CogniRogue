export default async function ({
  URL_, evalJs, boot, step, clickLabel, waitFor, startEndless, readCanvasText, waitHand, waitReady, selectCard, pressKey, S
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

  await step('复习断点：唯一题被编辑后，从首页继续仍能进入战斗并抽到替代题', async () => {
    await evalJs(`(async () => {
      const bank = await import('/src/core/library/index.ts');
      const j = await import('/src/core/journey/index.ts');
      const old = '# 原库\\n## 选中章\\n### 旧题\\nA) 甲\\nB) 乙\\n= A\\n';
      const replacement = '### 新题\\nA) 甲\\nB) 乙\\n= A\\n';
      if (!bank.loadQuestionBank(old).ok || !j.startReview(['选中章'])) throw new Error('无法创建复习局');
      j.backToTitle();
      if (!bank.loadQuestionBank(old + '! 停用\\n' + replacement).ok) throw new Error('无法更新题库');
    })()`);
    await clickLabel('继续这一局');
    if (!await waitFor('node')) throw new Error('题目替换后地图无可进入节点');
    await clickLabel('node');
    if (!await waitReady(15000) || !await waitHand()) throw new Error('复习手牌未落位');
    await selectCard(0);
    await pressKey('Enter');
    if (!await waitFor('opt')) throw new Error('提交手牌后没有可答的题目');
  }, async () => S(`cog.state.runQuestions.length === 1 && cog.state.runQuestions[0].q === '新题'
    && cog.state.panel.k === 'question' && cog.state.panel.qid === cog.state.runQuestions[0].qid`));

  await step('大题库：连续存档只写一份题池，刷新后按原顺序续玩', async () => {
    await boot(URL_ + '?dev=map&stage=3');
    await evalJs(`(async () => {
      const j = await import('/src/core/journey/index.ts');
      const s = cog.state;
      const q = { topic: s.topics[0], q: '旧版原题', options: ['甲', '乙'], answer: 0, explain: '文'.repeat(320) };
      s.runQuestions = Array.from({length: 13000}, (_, i) => ({ ...q, qid: 'large_' + i }));
      s.runCursor = 4321;
      s.hp = 40;
      cog.save();
      s.hp = 39;
      cog.save();
      s.hp = 38;
      while (j.runSavePending()) await new Promise(requestAnimationFrame);
      const raw = localStorage.getItem(j.SAVE_KEY);
      if (j.runSaveFailed() || !raw || raw.length > 50000) throw new Error('大题库没有写成轻量断点');
      const snap = JSON.parse(raw);
      if (!snap.poolKey || snap.runQuestions || snap.hp !== 39) throw new Error('连续保存没有提交最新断点');
      cog.save();
      const latest = JSON.parse(localStorage.getItem(j.SAVE_KEY));
      if (j.runSavePending() || latest.poolKey !== snap.poolKey || latest.hp !== 38) throw new Error('未复用已存题池');
    })()`);
    await boot();
    if (!await waitFor('继续这一局')) throw new Error('未找到大题库断点');
    await clickLabel('继续这一局');
  }, async () => S(`cog.state.screen === 'map' && cog.state.hp === 38 && cog.state.runCursor === 4321
    && cog.state.runQuestions.length === 13000 && cog.state.runQuestions[4321].qid === 'large_4321'
    && cog.state.runQuestions[12999].explain === '文'.repeat(320)`));

  await step('题池暂不可读：取消覆盖后原断点仍可恢复', async () => {
    const original = await evalJs(`(async () => {
      const { SAVE_KEY } = await import('/src/core/journey/index.ts');
      const raw = localStorage.getItem(SAVE_KEY);
      localStorage.setItem(SAVE_KEY, JSON.stringify({ ...JSON.parse(raw), poolKey: 'missing-pool' }));
      return raw;
    })()`);
    await boot();
    if (!await waitFor('重新读取存档')) throw new Error('没有提供重试入口');
    await clickLabel('开始新的一局');
    await clickLabel('mode:study');
    await clickLabel('保留原存档');
    const kept = await evalJs(`(async () => {
      const { SAVE_KEY } = await import('/src/core/journey/index.ts');
      const kept = JSON.parse(localStorage.getItem(SAVE_KEY)).poolKey === 'missing-pool';
      localStorage.setItem(SAVE_KEY, ${JSON.stringify(original)});
      return kept;
    })()`);
    if (!kept) throw new Error('取消仍覆盖了原存档');
    await boot();
    await clickLabel('继续这一局');
  }, async () => S(`cog.state.screen === 'map' && cog.state.runQuestions.length === 13000 && cog.state.hp === 38`));

  await step('题池写入中断时显示失败，原断点仍可续玩；结算不复活在途断点', async () => {
    await evalJs(`(async () => {
      const j = await import('/src/core/journey/index.ts');
      const s = cog.state;
      const previous = localStorage.getItem(j.SAVE_KEY);
      const add = IDBObjectStore.prototype.add;
      try {
        IDBObjectStore.prototype.add = function(...args) {
          const request = add.apply(this, args);
          this.transaction.abort();
          return request;
        };
        s.runQuestions = s.runQuestions.slice(0, 500);
        cog.save();
        while (j.runSavePending()) await new Promise(requestAnimationFrame);
        if (!j.runSaveFailed() || localStorage.getItem(j.SAVE_KEY) !== previous) throw new Error('事务失败覆盖旧档');
      } finally { IDBObjectStore.prototype.add = add; }
    })()`);
    if (!(await readCanvasText(0, 1600)).some(row => row.value.includes('本次进度未保存'))) throw new Error('缺少写入失败提示');
    await boot();
    await clickLabel('继续这一局');
    await evalJs(`(async () => {
      const j = await import('/src/core/journey/index.ts');
      const s = cog.state;
      if (s.runQuestions.length !== 13000) throw new Error('失败后旧题池丢失');
      s.runQuestions = s.runQuestions.slice(0, 500);
      s.runCursor = 0;
      cog.save();
      j.clearRun(s.runId);
    })()`);
    await boot();
  }, async () => await waitFor('开始游戏') && !await S('cog.hots().some(h => h.label === "继续这一局")'));
}
