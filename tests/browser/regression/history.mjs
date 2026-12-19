export default async function ({
  checkSyncedAnswers, evalJs, boot, step, clickLogical, clickLabel, waitFor, waitGone, waitCanvasText,
  verifyAnswerOption
}) {
  await boot();
  await step('首页答题记录：对局详情、跨页重答和原题库重试', async () => {
    if (!await waitFor('答题记录', 30000)) throw new Error('首页答题记录入口未就绪');
    const created = await evalJs(`(async () => {
      const m = await import('/src/core/library/index.ts');
      const j = await import('/src/core/journey/index.ts');
      const topic = Object.keys(cog.bank.byTopic)[0];
      const [q, q2, q3] = cog.bank.byTopic[topic];
      const qid = q.qid;
      const correct = q.answer + 1;
      const wrong = correct === 1 ? 2 : 1;
      // 通过真实开局路径生成 runId，避免测试绕过游戏状态初始化。
      j.startRun(null, [], [topic], [], 'words');
      const otherRunId = cog.state.runId;
      const events = Array.from({ length: 101 }, (_, i) => ({
        id: otherRunId + '-' + i, type: 'answer', runId: otherRunId, topic,
        qid, right: i > 0, choice: i > 0 ? correct : wrong,
      }));
      j.startRun(null, [], [topic], [], 'words');
      const runId = cog.state.runId;
      m.recordAnswer({ stageTopic: topic, qid: q2.qid, right: true, choice: q2.answer + 1 });
      m.recordAnswer({ stageTopic: topic, qid, right: false, choice: wrong });
      m.recordAnswer({ stageTopic: topic, qid: q3.qid, right: true, choice: q3.answer + 1 });
      j.backToTitle();
      if (!await m.sendAnswers({ v: 2, bankId: 'words', events })) throw new Error('长局作答写入失败');
      return { runId, otherRunId };
    })()`);
    // 浏览器删除临时事件后，应当仍能从服务取回两局记录。
    await checkSyncedAnswers([created.runId, created.otherRunId], async ({ lib, runIds: [runId, otherRunId] }) => {
      const rows = await lib.remoteAnswerRuns();
      if (!rows?.some(r => r.runId === runId && r.total === 3) || !rows.some(r => r.runId === otherRunId && r.total === 101)) {
        throw Error('服务没有返回两局完整的作答记录');
      }
    });

    const row = `答题局:words:${created.runId}`;
    const otherRow = `答题局:words:${created.otherRunId}`;
    await clickLabel('答题记录');
    if (!await waitFor(row) || !await waitFor(otherRow)) throw new Error('左侧记录列表没有显示新记录');
    const box = await evalJs(`cog.hots().find(h => h.label === ${JSON.stringify(row)})`);
    const rightClick = await clickLogical(box.x + box.w - 12, box.y + box.h / 2);
    if (rightClick?.label !== row || !await waitFor('作答详情窗口')) throw new Error('点击对局后没有打开详情窗口');
    const standardFrame = await evalJs(`(async () => {
      const { MENU_X, MENU_Y, MENU_W, MENU_H } = await import('/src/scenes/overlay/common.ts');
      const modal = cog.hots().find(h => h.label === '作答详情窗口');
      return modal?.x === MENU_X && modal.y === MENU_Y && modal.w === MENU_W && modal.h === MENU_H;
    })()`);
    if (!standardFrame || !await waitGone(otherRow) || !await waitGone('题库') || !await waitGone('后台任务')) {
      throw new Error('作答详情没有复用菜单窗口框架，或者底层仍可交互');
    }
    const painted = await waitCanvasText('1 / 1');
    verifyAnswerOption(painted, '正确答案', '放弃');
    verifyAnswerOption(painted, '你的选择', '相信');
    if (!painted.some(row => row.value.includes('abandon 的常见中文释义'))) throw new Error('作答详情缺少本题解析');
    if (!await waitGone('上一题')) throw new Error('第一题不应还能往前翻');
    await clickLabel('查看答对');
    const second = await waitCanvasText('1 / 2');
    verifyAnswerOption(second, '回答正确', '实现');
    if (second.some(row => row.value.includes('abandon 的常见中文释义'))) throw new Error('翻页后不应同时显示上一题');
    await clickLabel('下一题');
    verifyAnswerOption(await waitCanvasText('2 / 2'), '回答正确', '接受');
    if (!await waitGone('下一题')) throw new Error('最后一题不应还能往后翻');
    await clickLabel('上一题');
    verifyAnswerOption(await waitCanvasText('1 / 2'), '回答正确', '实现');
    await clickLabel('返回');
    if (!await waitFor(row) || !await waitGone('作答详情窗口')) throw new Error('点击关闭后没有返回对局列表');
    await clickLabel(otherRow);
    const latest = await waitCanvasText('第 101 / 101 次作答');
    verifyAnswerOption(latest, '回答正确', '放弃');
    if (!latest.some(row => row.value === '本局答错 1 次') || !await waitGone('下一题')) {
      throw new Error('跨页重答未归并为一题，或首答错次丢失');
    }
    await clickLabel('上一次作答');
    await waitCanvasText('第 100 / 101 次作答');
    await clickLabel('返回');
    if (!await waitFor(otherRow)) throw new Error('关闭详情后没有返回对局列表');

    // 同一个题号来自另一题库。仅在当前页面模拟记录和题库，不向本地服务写入测试对局。
    await clickLabel('×');
    if (!await waitGone('答题记录遮罩')) throw new Error('未关闭答题记录抽屉');
    const sourceRow = await evalJs(`(() => {
      const topic = Object.keys(cog.bank.byTopic)[0];
      const qid = cog.bank.byTopic[topic][0].qid;
      const bankId = 'other-bank', runId = 'other-run', at = new Date().toISOString();
      const run = { bankId, runId, at, latest: 1, total: 1, correct: 0 };
      const record = { bankId, runId, at, id: '1', type: 'answer', topic, qid, right: false, choice: 2, archived: false };
      const md = ['# 作答详情测试', '## ' + topic, '### 原题库题干', '^ ' + qid,
        'A) 原题库正确项', 'B) 原题库所选项', '= A', '+ 原题库解析'].join(String.fromCharCode(10));
      const originalFetch = window.fetch;
      window.__reviewSourceAvailable = true;
      window.__restoreReviewFetch = () => { window.fetch = originalFetch; };
      window.fetch = async (url, ...args) => {
        const path = new URL(url, location.href).pathname;
        if (path === '/api/answers/runs') return Response.json([run]);
        if (path === '/api/answers/runs/' + bankId + '/' + runId) return Response.json([record]);
        if (path === '/api/banks/' + bankId) return window.__reviewSourceAvailable ? new Response(md) : new Response('', { status: 404 });
        return originalFetch(url, ...args);
      };
      return '答题局:' + bankId + ':' + runId;
    })()`);
    try {
      await clickLabel('答题记录');
      const openSourceDetail = async () => {
        if (!await waitFor(sourceRow)) throw new Error('原题库作答没有出现在列表');
        await clickLabel(sourceRow);
        if (!await waitFor('作答详情窗口')) throw new Error('没有打开原题库作答明细');
      };
      await openSourceDetail();
      const original = await waitCanvasText('原题库题干');
      verifyAnswerOption(original, '正确答案', '原题库正确项');
      verifyAnswerOption(original, '你的选择', '原题库所选项');
      if (!original.some(row => row.value === '原题库解析')) throw new Error('没有显示原题库解析');
      await clickLabel('返回');
      await clickLabel('×');
      if (!await waitGone('答题记录遮罩')) throw new Error('未关闭答题记录抽屉');
      await evalJs('window.__reviewSourceAvailable = false');
      await clickLabel('答题记录');
      await openSourceDetail();
      if (!await waitFor('重试')) throw new Error('原题库缺失时没有提供重试');
      await waitCanvasText('原题库不可用，无法查看题目和正确答案。');
      await evalJs('window.__reviewSourceAvailable = true');
      await clickLabel('重试');
      await waitCanvasText('原题库题干');
    } finally {
      await evalJs('window.__restoreReviewFetch(); delete window.__restoreReviewFetch; delete window.__reviewSourceAvailable');
    }
  });
  await boot();
  await step('汇总合并未上传作答，已入库但尚未收到回执的事件只算一次', async () => {
    const key = await evalJs(`(async () => {
      const lib = await import('/src/core/library/index.ts');
      const j = await import('/src/core/journey/index.ts');
      const topic = Object.keys(cog.bank.byTopic)[0];
      const [q, q2] = cog.bank.byTopic[topic];
      j.startRun(null, [], [topic], [], 'words');
      const runId = cog.state.runId;
      const send = window.fetch;
      window.fetch = (url, ...args) => new URL(url, location.href).pathname === '/api/answers'
        ? Promise.resolve(new Response('', {status: 503})) : send(url, ...args);
      lib.recordAnswer({stageTopic: topic, qid: q.qid, right: true, choice: q.answer + 1});
      lib.recordAnswer({stageTopic: topic, qid: q2.qid, right: false, choice: q2.answer ? 1 : 2});
      j.backToTitle();
      const first = lib.answerHistory().find(e => e.runId === runId && e.right);
      const event = {id: first.id, runId, type: 'answer', topic, qid: q.qid, right: true, choice: q.answer + 1};
      const response = await send('/api/answers', {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({v: 2, bankId: 'words', events: [event, {...event, id: runId + '-extra'}]})});
      if (!response.ok) throw Error('写入已同步部分失败');
      return '答题局:words:' + runId;
    })()`);
    await clickLabel('答题记录');
    if (!await waitFor(key)) throw Error('没有合并后的对局');
    await waitCanvasText('对 2 次 · 错 1 次');
  });

}
