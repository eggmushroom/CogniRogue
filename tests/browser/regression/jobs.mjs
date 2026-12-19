export default async function ({
  evalJs, boot, step, clickLabel, waitFor, waitGone, S
}) {
  await boot();
  await step('后台任务：区分余额失败并且只重试这个主题', async () => {
    await evalJs(`(async () => {
      const { registerJobs } = await import('/src/core/library/jobs.ts');
      const originalFetch = window.fetch;
      const old = { id: 'retry-old', bankId: 'demo', planId: 'demo-plan', topic: 1, topicId: 'borrow', title: '引用与借用',
        taskType: 'generate', state: 'fail', canRetry: true, canReview: true, ms: 1, tail: '', traceId: '1'.repeat(32),
        failure: { stage: 'generate', code: 'balance' } };
      const job = { ...old, id: 'retry-new', traceId: '2'.repeat(32), retryOfJobId: old.id, state: 'running',
        canRetry: false, canReview: false, failure: undefined };
      const rows = [old];
      const ctx = document.querySelector('canvas').getContext('2d');
      const fillText = ctx.fillText;
      window.__retryEvidence = { paths: [], shown: new Set() };
      ctx.fillText = function (text, ...args) {
        window.__retryEvidence.shown.add(text);
        return fillText.call(this, text, ...args);
      };
      window.__restoreRetry = () => { window.fetch = originalFetch; ctx.fillText = fillText; };
      window.fetch = (input, init) => {
        const path = new URL(String(input), location.href).pathname;
        if (path === '/api/jobs') return Promise.resolve(Response.json(rows));
        if (path === '/api/jobs/retry-old/retry' && init?.method === 'POST') {
          window.__retryEvidence.paths.push(path);
          return new Promise(resolve => {
            window.__acceptRetry = () => { old.canRetry = false; rows.push(job); resolve(Response.json({ ok: true, job })); };
          });
        }
        return originalFetch(input, init);
      };
      registerJobs(rows);
    })()`);
    try {
      await clickLabel('后台任务');
      if (!await waitFor('任务:retry-old')) throw new Error('任务列表没有显示失败主题');
      await clickLabel('任务:retry-old');
      if (!await waitFor('重试这个主题')) throw new Error('失败详情没有重试入口');
      if (!await S("[...window.__retryEvidence.shown].some(text => text.includes('余额不足'))")) {
        throw new Error('没有显示出题接口余额不足');
      }
      await clickLabel('重试这个主题');
      if (!await waitGone('重试这个主题')) throw new Error('请求在途仍然可以重试');
      await evalJs('window.__acceptRetry(); true');
      if (!await waitFor('查看上次任务')) throw new Error('重试后没有打开新任务及原任务入口');
      await clickLabel('查看上次任务');
      if (!await waitFor('查看重试任务') || (await S('window.__retryEvidence.paths.length')) !== 1) {
        throw new Error('没有复用原任务的重试入口，或重复提交了请求');
      }
      await clickLabel('返回');
      await clickLabel('×');
    } finally {
      await evalJs('window.__restoreRetry(); delete window.__retryEvidence;');
    }
  }, async () => await waitGone('任务抽屉遮罩'));
}
