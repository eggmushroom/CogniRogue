export default async function ({
  evalJs, boot, step, clickLabel, waitFor, S
}) {
  await boot();
  await step('划分计划：主题操作与退回', async () => {
    await evalJs(`(() => {
      cog.state.panel = { k: 'plan', data: {
        docId: 'words', name: '文档.md', tier: 'toc', chars: 100,
        topics: Array.from({ length: 12 }, (_, i) => ({ title: '主题 ' + (i + 1), chars: 100, summary: '内容摘要', summarized: 'model' })),
        notes: [], canAgentic: true, imported: true, selected: new Set(), busy: '', msg: '', ok: true, planId: 'existing-plan',
      } };
      return 1;
    })()`);
    for (const w of ['全选', 'select-topic:0']) {
      if (!await waitFor(w, 3000)) {
        const labels = await evalJs('cog.hots().map((h) => h.label)');
        throw new Error(`计划面板缺「${w}」：${labels.join(' / ')}`);
      }
    }
    const labels = await evalJs('cog.hots().map((h) => h.label)');
    if (labels.includes('按固定大小切')) throw new Error('技术切分选项仍暴露在界面上');
    const hits = await S('cog.hots()');
    const back = hits.find((h) => h.label === '返回');
    if (!back || hits.some((h) => h.label === '×')) throw new Error('划分面板没有唯一的返回入口');
    // 热区跟着浮层一起位移，按返回按钮推回面板原点。
    const listTop = back.y - 24 + 184;
    const buttons = hits.filter((h) => h.label.startsWith('select-topic:'));
    if (!buttons.length || buttons.some((h) => h.y < listTop - 0.01 || h.y + h.h > listTop + 404.01)) {
      throw new Error('屏幕外主题仍注册了选择热区：' + JSON.stringify({ listTop, buttons }));
    }
    await clickLabel('返回');
    if (!await waitFor('bank:words')) throw Error('点击返回后未回到题库列表');
    await clickLabel('×');
  }, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));
}
