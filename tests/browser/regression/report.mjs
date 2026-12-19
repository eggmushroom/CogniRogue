export default async function ({
  URL_, evalJs, boot, step, clickLabel, waitFor, readCanvasText, startEndless, S
}) {
  await boot(URL_ + '?dev=report');
  await step('结算 → 查看成长档案 → 切换五档预览 → 返回结算', async () => {
    await clickLabel('查看成长档案');
    if (!await waitFor('返回') || await S('cog.state.panel.k') !== 'growth') throw new Error('未打开成长档案');
    if (await S('cog.hots().filter(h => h.label?.startsWith("Lv. ")).length') !== 5) throw new Error('成长档案没有五个等级');
    for (const level of [5, 1, 3]) {
      await clickLabel(`Lv. ${level}`);
      if (await S('cog.state.panel.level') !== level) throw new Error(`没有切换到 Lv. ${level}`);
    }
    await clickLabel('返回');
  }, async () => await waitFor('再来一局'));
  await step('结算 → 再来一局 → 重新选模式', async () => {
    await clickLabel('再来一局');
    await clickLabel('mode:test');
    await startEndless();
  }, async () => {
    const st = await evalJs(`({ p: cog.state.panel.k, floor: cog.state.floors, mode: cog.state.mode })`);
    return st.p === 'none' && st.floor === 0 && st.mode === 'test';
  });

  await step('答题记录和任务只在首页出现', async () => {
    for (const scene of ['boon', 'map', 'battle', 'question', 'report']) {
      await boot(URL_ + '?dev=' + scene);
      const leaked = await evalJs(`cog.hots().some((h) => ['答题记录', '后台任务', '答题记录遮罩', '任务抽屉遮罩'].includes(h.label))`);
      if (leaked) throw new Error(`${scene} 仍有首页工具热区`);
    }
    await boot();
    if (!await waitFor('答题记录') || !await waitFor('后台任务')) throw new Error('首页工具没有恢复');
  });

  await step('结算按钮用原题库，存档失败在地图可见', async () => {
    await boot();
    const bankId = await evalJs(`(async () => {
      const bank = await import('/src/core/library/index.ts');
      const journey = await import('/src/core/journey/index.ts');
      const id = 'smoke-study-' + Date.now();
      const pack = '# A 库 ' + Date.now() + '\\n\\n## A 章\\n\\n### A 题\\nA) 正解\\nB) 错解\\n= A\\n';
      const originalFetch = window.fetch;
      window.fetch = (url, ...args) => {
        const path = new URL(url, location.href).pathname;
        if (path === '/api/banks/' + id) return Promise.resolve(new Response(pack));
        if (path === '/api/banks') return Promise.resolve(Response.json([{ id, name: 'A 库', kind: 'generated' }]));
        return originalFetch(url, ...args);
      };
      window.__restoreStudyFetch = () => { window.fetch = originalFetch; };
      await bank.refreshLibrary();
      if (!(await bank.useBank(id)).ok || !journey.startStudy()) throw new Error('无法建立 A 库学习档');
      journey.backToTitle();
      await bank.useBank('words');
      if (!journey.resumeRun()) throw new Error('无法恢复 A 库学习档');
      bank.recordAnswer({ stageTopic: 'A 章', qid: cog.state.runQuestions[0].qid, right: false, choice: 2 });
      journey.endRun(false);
      const original = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function() {
        window.__studyExport = JSON.parse(decodeURIComponent(this.href.split(',')[1]));
        HTMLAnchorElement.prototype.click = original;
      };
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === journey.SAVE_KEY) throw new DOMException('Storage full', 'QuotaExceededError');
        return setItem.call(this, key, value);
      };
      window.__restoreRunStorage = () => { Storage.prototype.setItem = setItem; };
      return id;
    })()`);
    try {
      if (!await waitFor('导出错题')) throw new Error('结算按钮未就绪');
      await clickLabel('导出错题');
      if (!await S('window.__studyExport?.topics["A 章"]?.bad === 1')) throw new Error('结算导出了首页题库');
      if (!await waitFor('继续学习')) throw new Error('原题库可用但不能继续学习');
      await clickLabel('继续学习');
      if (!await S(`cog.state.screen === "map" && cog.state.runBankId === ${JSON.stringify(bankId)}`)) {
        throw new Error('继续学习开了首页题库');
      }
      const warning = '本次进度未保存 · 已有存档不受影响';
      if (!(await readCanvasText(0, 1600)).some(row => row.value === warning)) throw new Error('丢档没有提示');
      await evalJs(`(async () => {
        window.__restoreRunStorage();
        const journey = await import('/src/core/journey/index.ts');
        if (!journey.saveRun()) throw new Error('存储恢复后仍无法保存');
        journey.clearRun();
      })()`);
      if ((await readCanvasText(0, 1600)).some(row => row.value === warning)) throw new Error('成功保存后仍有失败提示');
    } finally {
      await evalJs('window.__restoreRunStorage?.(); window.__restoreStudyFetch?.();');
      await boot();
    }
  });
}
