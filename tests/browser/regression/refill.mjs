export default async function ({
  URL_, evalJs, boot, step, waitAnimation, clickLogical, clickLabel, waitHand, selectCard, waitReady, waitFor,
  waitGone, S
}) {
  await step('战斗补题：失败时能在出牌区重试，结束回合始终可用', async () => {
    await boot(URL_ + '?dev=battle');
    await evalJs(`(async () => {
      const { registerJobs } = await import('/src/core/library/jobs.ts');
      const bankId = 'ui-refill-bank', topicId = 't_' + 'a'.repeat(24);
      const failed = { id:'ui-failed',state:'fail',bankId,topicId,taskType:'generate',title:'第一章',
        trigger:'study-refill',tail:'服务不可用',ms:0,canRetry:true,canReview:true };
      const next = { ...failed, id:'ui-retry', state:'queued', canRetry:false, canReview:false };
      const original = window.fetch;
      window.refillRetries = 0;
      window.fetch = (url, ...args) => {
        const path = new URL(url,location.href).pathname;
        if (path === '/api/health') return Promise.resolve(Response.json({ apiVersion: 1 }));
        if (path === '/api/jobs/ui-failed/retry') {
          window.refillRetries++;
          return Promise.resolve(Response.json({ok:true,job:next}));
        }
        if (path === '/api/jobs') return Promise.resolve(Response.json([window.refillRetries ? next : failed]));
        return original(url, ...args);
      };
      Object.assign(cog.state, { runBankId:bankId, topics:[topicId],
        runQuestions:[{topic:topicId,qid:'already-asked'}], studyAskedThisTurn:new Set(['already-asked']),
        practice:{study:true,battle:1,lastAsked:{}} });
      registerJobs([failed]);
      return true;
    })()`);
    if (!await waitFor('retry-study-refill') || !await waitFor('endturn')) throw Error('未显示重试或结束回合按钮');
    await clickLabel('retry-study-refill');
    if (!await waitAnimation('window.refillRetries === 1')) throw Error('没有触发当前章节重试');
    if (!await waitFor('endturn')) throw Error('重试影响结束回合');
  });

  await step('选牌后题库停用最后一道可用题，仍可撤回或结束回合', async () => {
    await boot(URL_ + '?dev=battle');
    await evalJs(`(async () => {
      const { useBank } = cog.study;
      const bankId = 'smoke-queued-card', topic = '测试章';
      const first = { qid: 'already-asked', q: '第一题', options: ['甲', '乙'], answer: 0 };
      const last = { ...first, qid: 'last-question', q: '第二题' };
      const original = window.fetch;
      window.disableLastQuestion = false;
      window.fetch = (url, ...args) => new URL(url, location.href).pathname === '/api/banks/' + bankId
        ? Promise.resolve(Response.json({
          text: JSON.stringify({ byTopic: { [topic]: [first, { ...last, disabled: window.disableLastQuestion }] } }),
        })) : original(url, ...args);
      const result = await useBank(bankId);
      if (!result.ok) throw Error(result.msg);
      const pool = result.bank.byTopic[topic];
      Object.assign(cog.state, { runBankId: bankId, topics: [topic], runQuestions: pool.slice(),
        practice: { study: true, battle: 1, lastAsked: {} }, studyAskedThisTurn: new Set([pool[0].qid]),
        runOk: 0, runBad: 1 });
    })()`);
    await selectCard(0);
    if (!await waitFor('submit-combo') || !await waitHand()) throw Error('刷新前选牌不可提交');
    const { x, y } = await S('cog.battleLayout().hud.queue');
    if (await evalJs(`(async () => {
      window.disableLastQuestion = true;
      return cog.study.refreshBank('smoke-queued-card');
    })()`) !== 'ready') throw Error('未刷新测试题库');
    if (!await waitFor('endturn', 3000) || !await waitGone('submit-combo')
        || !await S('cog.state.selected.length === 1 && cog.state.runQuestions.length === 1')) {
      throw Error('停用最后一道可用题后未切换到结束回合');
    }
    await clickLogical(x, y);
    if (!await S('cog.state.selected.length === 0')) throw Error('题池受限后无法撤回');
    const turn = await S('cog.state.turn');
    await clickLabel('endturn');
    if (!await waitReady() || !await S(`cog.state.turn === ${turn + 1}`)) throw Error('题池受限后无法结束回合');
  });
}
