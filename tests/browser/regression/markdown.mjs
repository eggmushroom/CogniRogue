export default async function ({
  evalJs, boot, step, nextFrames, clickLabel, waitFor, S, page
}) {
  await boot();
  await step('上传 Markdown：自动分章失败后可改用模型分章并确认主题', async () => {
    await evalJs(`(() => {
      const fetch = window.fetch;
      // 切换面板时可能先绘制到过渡画布，不只监听主画布。
      const context = CanvasRenderingContext2D.prototype;
      const fillText = context.fillText;
      const shown = new Set();
      window.__importCaptionShown = (text) => shown.has(text);
      context.fillText = function (text, ...args) {
        shown.add(text);
        fillText.call(this, text, ...args);
      };
      window.__restoreImportMocks = () => {
        window.fetch = fetch;
        context.fillText = fillText;
        delete window.__importCaptionShown;
      };
      const doc = { docId: 'new-doc-test', name: '无目录.md', kind: 'md', chars: 100, planId: '' };
      const requests = window.__importRequests = [];
      let savedPlan;
      let failedPlanReads = 0;
      const planJobs = [];
      const plans = {
        auto: { tier: 'fixed', topics: [{ title: '段落预览', chars: 100, summary: '原文首句', summarized: 'none' }] },
        agentic: { tier: 'agentic', agenticWindow: 9000, agenticOverlapChars: 1375, topics: [{ title: '模型主题', chars: 100,
          summary: '分章摘要', summarized: 'model', subtopics: [{ title: '子主题标题', summary: '子主题摘要', pageFrom: 2, pageTo: 3 }] }] },
      };
      window.fetch = (input, init) => {
        const path = new URL(String(input), location.href).pathname;
        const json = (data) => Promise.resolve(new Response(JSON.stringify(data)));
        if (path === '/api/health') return json({ ok: true, apiVersion: 1, canGenerate: true });
        if (path === '/api/docs' && init?.method === 'POST') {
          if (new Headers(init.headers).has('x-pdf-import')) throw new Error('文本上传不应指定 PDF 转换方式');
          requests.push({ path });
          return json({ ok: true, ...doc });
        }
        if (path === '/api/docs') return json([doc]);
        if (path === '/api/banks') return json([]);
        if (path === '/api/docs/new-doc-test') {
          if (doc.planId === 'auto-plan' && failedPlanReads === 0) {
            failedPlanReads++;
            return Promise.resolve(new Response(null, { status: 503 }));
          }
          return json({ ...doc, plan: savedPlan });
        }
        if (path === '/api/docs/new-doc-test/reset') {
          requests.push({ path });
          doc.planId = '';
          delete doc.importedPlanId;
          savedPlan = null;
          return json({ ok: true });
        }
        if (path === '/api/docs/new-doc-test/topics') {
          const body = JSON.parse(init.body);
          requests.push({ path, body });
          doc.importedPlanId = body.plan;
          return json({ ok: true });
        }
        if (path === '/api/plan') {
          const body = JSON.parse(init.body);
          requests.push({ path, body });
          savedPlan = { ...plans[body.mode], chars: 100, notes: [] };
          doc.planId = body.mode + '-plan';
          const job = { id: 'split-' + body.mode, taskType: 'plan', state: 'done', canRetry: false, canReview: false, title: '目录解析', ms: 0, tail: '' };
          planJobs.push(job);
          return json({ ok: true, job: job.id });
        }
        if (path === '/api/jobs') return json(planJobs);
        if (path === '/api/generate') {
          requests.push({ path, body: JSON.parse(init.body) });
          return json({ ok: false, error: '模拟生成请求' });
        }
        return fetch(input, init);
      };
      return true;
    })()`);
    async function upload() {
      const chooser = page.waitForEvent('filechooser');
      await clickLabel('从文档建题库');
      await (await chooser).setFiles({ name: '无目录.md', mimeType: 'text/markdown', buffer: Buffer.from('无目录的正文') });
    }
    try {
      await clickLabel('题库');
      await upload();
      if (!await waitFor('确认主题划分', 8000)) throw new Error('文档接口临时失败后没有自动读取划分结果');
      const fallback = await S('cog.state.panel.data');
      if (fallback.pdfWarning || fallback.tier !== 'fixed' || !fallback.msg.includes('未识别到目录主题')) {
        throw new Error('没有标明目录解析回落');
      }
      if (await waitFor('select-topic:0', 200)) throw new Error('预览期间可以选择出题主题');
      if (fallback.agenticOverlapChars !== 800) throw new Error('默认重叠量应为 800 字符');
      await clickLabel('+');
      const overlap = page.getByLabel('重叠字符数');
      await overlap.fill('9001');
      await clickLabel('模型分章');
      await nextFrames(3);
      if (!await S('window.__importCaptionShown("重叠字符数请输入 0–" + (9000).toLocaleString() + " 之间的整数")')
          || await S('window.__importRequests.some(r => r.body?.mode === "agentic")')) {
        throw new Error('重叠量超过窗口时应提示修正，且不能启动模型任务');
      }
      await overlap.fill('1375');
      await clickLabel('模型分章');
      if (!await waitFor('确认主题划分', 8000)) throw new Error('模型分章后没有恢复划分确认');
      const prepared = await S('cog.state.panel.data');
      const requests = await S('window.__importRequests');
      if (prepared.tier !== 'agentic' || prepared.topics[0].title !== '模型主题'
          || prepared.agenticOverlapChars !== 1375 || requests.at(-1)?.body?.agenticOverlapChars !== 1375
          || requests.at(-1)?.body?.agenticWindow !== 9000
          || requests.map((r) => r.body?.mode ?? r.path).join() !== '/api/docs,auto,agentic') {
        throw new Error('预览阶段请求错误：' + JSON.stringify(requests));
      }
      await nextFrames(3);
      if (!await S('window.__importCaptionShown("· 子主题标题  ·  第 2–3 页") && window.__importCaptionShown("子主题摘要")')) {
        throw new Error('分章预览未显示子主题及页码');
      }
      await clickLabel('确认主题划分');
      if (!await waitFor('select-topic:0', 5000)) throw new Error('确认后未直接进入主题勾选');
      const imported = await S('window.__importRequests.at(-1)');
      if (imported.path !== '/api/docs/new-doc-test/topics' || imported.body.plan !== 'agentic-plan'
          || await S('window.__importRequests.some((r) => r.path === "/api/generate")')) {
        throw new Error('导入没有保存主题，或意外启动了出题');
      }
      await clickLabel('返回');
      if (!await waitFor('bank:new-doc-test', 5000)) throw new Error('确认主题后无法返回题库列表');
      await upload();
      if (!await waitFor('select-topic:0', 5000) || await S('window.__importRequests.filter(r => r.path === "/api/plan").length') !== 2) {
        throw new Error('再次上传已有计划的文档时，应直接恢复主题，不应重复分章');
      }
      await clickLabel('重置');
      await clickLabel('确认重置');
      if (!await waitFor('划分主题', 5000) || await S('window.__importRequests.at(-1).path') !== '/api/docs/new-doc-test/reset') {
        throw new Error('重置后应等待用户重新划分，不应自动启动任务');
      }
      await clickLabel('返回');
      await clickLabel('×');
    } finally {
      await evalJs('window.__restoreImportMocks(); delete window.__restoreImportMocks; delete window.__importRequests; true');
    }
  }, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));
}
