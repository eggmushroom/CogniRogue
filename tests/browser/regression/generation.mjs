export default async function ({
  boot, evalJs, step, waitAnimation, nextFrames, clickLogical, clickLabel, pressKey, waitFor, waitGone, S
}) {
  await boot();
  await step('出题 Agent：首次出题、混合更新、显式选用与删除', async () => {
    await evalJs(`(() => {
      const fetch = window.fetch;
      window.__restoreTopicMocks = () => { window.fetch = fetch; canvas.fillText = fillText; };
      window.__topicRequests = [];
      window.__deleteRequests = [];
      let generated = false;
      let bankRead = false;
      let jobs = [];
      const doc = { docId: 'saved-doc-test', name: '已保存文档.md', kind: 'md', chars: 100,
        createdAt: '2026-11-20', planId: 'saved-plan', importedPlanId: 'saved-plan' };
      const topics = ['基础', '进阶', '附录'].map((title, index) => ({ id: 'chapter-' + index, title, chars: 100,
        summary: '已保存的正文', summarized: 'none' }));
      const canvas = document.querySelector('canvas').getContext('2d');
      const fillText = canvas.fillText;
      const shown = new Set();
      canvas.fillText = function (text, ...args) {
        shown.add(text);
        fillText.call(this, text, ...args);
      };
      window.__topicShown = (text) => shown.has(text);
      window.__setTopicDraft = () => {
        const job = jobs.find(item => item.id === 'topic-job-0');
        job.activity = [{ kind: 'index', active: true, ms: 0 }, { kind: 'source', title: '基础定义', active: false, ms: 1000 }, { kind: 'draft', active: true, ms: 1001 }];
      };
      window.__setTopicReview = () => {
        const job = jobs.find(item => item.id === 'topic-job-0');
        job.progress = { phase: 'review', completed: 2, total: 3 };
        job.activity.push({ kind: 'review', total: 3, active: true, ms: 2000 });
      };
      window.__finishTopicJobs = () => {
        jobs = jobs.map(job => ({ ...job, state: 'done', canReview: true, progress: { phase: 'complete', completed: 1, total: 1, written: 3 },
          activity: job.activity && [...job.activity, { kind: 'reviewed', passed: 3, rejected: 0, pending: 0, active: false, ms: 3000 }] }));
        generated = true;
      };
      window.__topicBankRead = () => bankRead;
      window.fetch = (input, init) => {
        const path = new URL(String(input), location.href).pathname;
        const json = (data) => Promise.resolve(new Response(JSON.stringify(data)));
        if (path === '/api/health') return json({ ok: true, apiVersion: 1, canGenerate: true });
        if (path === '/api/docs') return json([doc]);
        if (path === '/api/docs/saved-doc-test') return json({ ...doc, plan: { topics, tier: 'toc', notes: [] } });
        if (path === '/api/banks') return json(generated ? [{ id: doc.docId, name: doc.name }] : []);
        if (path === '/api/banks/delete') {
          window.__deleteRequests.push(JSON.parse(init.body));
          return new Promise(resolve => {
            window.__finishDelete = () => { generated = false; resolve(json({ ok: true })); };
          });
        }
        if (path === '/api/banks/saved-doc-test') {
          bankRead = true;
          return Promise.resolve(new Response(
            '# 已保存文档\\n## 基础\\n### 示例题？\\nA) 正确\\nB) 错误\\n= A\\n'));
        }
        if (path === '/api/jobs') return json(jobs);
        if (path === '/api/generate') {
          const body = JSON.parse(init.body);
          window.__topicRequests.push(body);
          const prefix = window.__topicRequests.length === 1 ? 'topic-job-' : 'topic-update-';
          jobs = body.topics.map((topicId, i) => {
            const topic = topics.findIndex(row => row.id === topicId);
            return { id: prefix + topic, topic, topicId, planId: doc.planId, title: topics[topic].title,
            bankId: doc.docId, state: i ? 'queued' : 'running', ms: 0, taskType: 'generate',
            canRetry: false, canReview: false, traceId: String(topic + 1).repeat(32),
            tail: '', progress: { phase: 'topics', completed: 0, total: 1 } };
          });
          return json({ ok: true, jobs });
        }
        return fetch(input, init);
      };
      return true;
    })()`);
    try {
      await clickLabel('题库');
      const label = 'bank:saved-doc-test';
      await clickLabel(label);
      if (!await waitFor('select-topic:0', 5000)) throw new Error('已导入主题不可勾选');
      if (await waitFor('生成所选主题', 200)) throw new Error('未选择时可以提交');
      await clickLabel('全选');
      await clickLabel('取消全选');
      await clickLabel('select-topic:0');
      await clickLabel('select-topic:2');
      await clickLabel('生成所选主题');
      const [body] = await S('window.__topicRequests');
      if (!body || body.docId !== 'saved-doc-test' || body.plan !== 'saved-plan' || body.topics.join() !== 'chapter-0,chapter-2') {
        throw new Error('批量提交未使用勾选的主题');
      }
      await nextFrames();
      const hits = await S('cog.hots().map((h) => h.label)');
      if (hits.includes('select-topic:0') || hits.includes('select-topic:2') || !hits.includes('select-topic:1')) {
        throw new Error('运行中和排队中的主题仍可重复勾选');
      }
      await clickLabel('出题中 ›');
      if (!await waitFor('返回') || !await S("window.__topicShown('出题') && window.__topicShown('审核') && window.__topicShown('入库')")) {
        throw new Error('文档主题页的任务侧栏未显示三个阶段');
      }
      await evalJs('window.__setTopicDraft(); true');
      const draftShown = "window.__topicShown('已请求模型出题') && window.__topicShown('已读《基础定义》')";
      if (!await waitAnimation(draftShown, 4000)) throw new Error('任务详情没有显示本轮读过的章节与出题动作');
      await evalJs('window.__setTopicReview(); true');
      const reviewShown = "window.__topicShown('审核中 · 2/3') && window.__topicShown('提交 3 道候选题审核')";
      if (!await waitAnimation(reviewShown, 4000)) throw new Error('任务详情没有更新审核进度与工作记录');
      await clickLogical(610, 130);
      if (!await waitGone('任务抽屉遮罩') || !await waitFor('审核中 · 2/3 ›')) throw new Error('关闭侧栏后未返回文档主题');
      await clickLabel('返回');
      await clickLabel('×');
      await clickLabel('后台任务');
      if (!await waitFor('任务:topic-job-0', 5000) || !await waitFor('任务:topic-job-2', 5000)) {
        throw new Error('后台任务缺少各主题的独立记录');
      }
      await clickLabel('任务:topic-job-0');
      await clickLabel('返回');
      if (!await waitFor('任务:topic-job-0')) throw new Error('点击返回后没有回到后台任务列表');
      await clickLabel('任务:topic-job-0');
      await evalJs('window.__finishTopicJobs(); true');
      if (!await waitAnimation("window.__topicBankRead() && window.__topicShown('已入库 3 道')", 6000)) {
        throw Error('任务完成后未显示入库数量或刷新题库');
      }
      if (!await S("window.__topicShown('3 道通过 · 0 道拒绝')")) throw new Error('任务完成后没有保留审核结果');
      if (await S("cog.hots().some(h => h.label === '复制 Trace ID')")) throw new Error('默认应收起技术详情');
      await clickLabel('技术详情');
      if (!await waitFor('复制 Trace ID') || !await waitFor('下载 Trace')) throw new Error('任务详情没有 Trace 入口');
      await evalJs(`(() => {
        const click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function() {
          window.__downloadedTrace = { url: new URL(this.href).pathname, filename: this.download };
          HTMLAnchorElement.prototype.click = click;
        };
        return true;
      })()`);
      await clickLabel('下载 Trace');
      const trace = await S('window.__downloadedTrace');
      if (trace?.url !== '/api/traces/' + '1'.repeat(32) || trace?.filename !== 'trace-' + '1'.repeat(32) + '.jsonl') {
        throw new Error('下载链接没有指向当前任务的 Trace');
      }
      await clickLabel('返回');
      if (!await waitFor('任务:topic-job-0')) throw new Error('返回按钮跳过了后台任务列表');
      await clickLabel('×');
      await clickLabel('题库');
      await clickLabel(label);
      if (!await waitFor('文档主题', 5000)) throw new Error('生成结束后无法打开题库与文档主题');
      const active = () => evalJs(`import('/src/core/library/index.ts').then(m => ({
        id: m.activeBankId(), name: m.sourceBank().name, saved: localStorage.getItem('cognirogue.bank.active.v1')
      }))`);
      if (!await waitFor('选择此题库', 5000) || (await active()).id !== 'words') {
        throw new Error('打开生成题库时未显示选择按钮，或已经自动切换');
      }
      await clickLabel('topic:基础');
      if (!await waitFor('返回') || !await S('cog.hots().some(h => h.label.startsWith("q:"))')) {
        throw new Error('未选中的题库无法预览题目');
      }
      await clickLabel('返回');
      await clickLabel('返回');
      if ((await active()).id !== 'words' || (await active()).saved === 'saved-doc-test') {
        throw new Error('仅浏览题库就改变了当前使用或已保存的题库');
      }
      await clickLabel(label);
      if (!await waitFor('选择此题库', 5000)) throw new Error('重新打开题库后无法选择');
      const detailHits = await S('cog.hots()');
      const select = detailHits.find(h => h.label === '选择此题库');
      const detailBack = detailHits.find(h => h.label === '返回');
      // 转场期间两个热区共用同一个纵向偏移。
      if (!select || !detailBack || select.x + select.w !== 1312 || Math.abs(select.y - detailBack.y - 616) > 0.01) {
        throw new Error('题库选择按钮不在右下角');
      }
      await clickLabel('选择此题库');
      const selected = await active();
      if (selected.id !== 'saved-doc-test' || selected.name !== '已保存文档' || selected.saved !== selected.id
        || await waitFor('选择此题库', 200)) {
        throw new Error('确认后没有切换题源、保存选择或隐藏选择按钮');
      }
      await clickLabel('返回');
      await clickLabel('bank:words');
      if (!await waitFor('选择此题库', 5000) || (await active()).id !== selected.id) {
        throw new Error('内置题库不能预览并重新选用');
      }
      await clickLabel('选择此题库');
      if ((await active()).id !== 'words') throw new Error('确认后未切回内置题库');
      await clickLabel('返回');
      await clickLabel(label);
      if (!await waitFor('文档主题', 5000)) throw new Error('切回内置题库后不能再次打开生成题库');
      await clickLabel('文档主题');
      if (!await waitFor('select-topic:0', 5000)) throw new Error('生成结束后不能重新选择主题');
      await clickLabel('select-topic:0');
      await clickLabel('select-topic:1');
      await clickLabel('生成所选主题');
      const [, update] = await S('window.__topicRequests');
      if (update?.topics.join() !== 'chapter-0,chapter-1') throw new Error('混合提交未使用勾选的主题');
      await evalJs('window.__finishTopicJobs(); true');
      await clickLabel('返回');
      await clickLabel('删除生成题目');
      if (!await waitFor('确认删除', 5000)) throw new Error('删除入口没有打开确认页');
      if (await S('cog.hots().some(h => h.label.startsWith("bank:") || h.label === "文档主题")')) {
        throw new Error('确认页背后仍可切换题库或打开文档');
      }
      await pressKey('Enter');
      await clickLabel('取消');
      if (!await waitFor('删除生成题目', 5000)) throw new Error('取消后没有回到原题库');
      await clickLabel('删除生成题目');
      await clickLabel('返回');
      if (!await waitFor('删除生成题目', 5000)) throw new Error('点击返回后没有回到原题库');
      if ((await S('window.__deleteRequests')).length) throw new Error('确认前提交了删除请求');
      await clickLabel('删除生成题目');
      await clickLabel('确认删除');
      if (await waitFor('确认删除', 300)) throw new Error('提交中仍可重复确认');
      const deletes = await S('window.__deleteRequests');
      if (deletes.length !== 1 || deletes[0].id !== 'saved-doc-test') throw new Error('删除请求次数或题库编号不正确');
      await evalJs('window.__finishDelete(); true');
      if (!await waitFor(label, 5000)) throw new Error('删除后没有返回题库列表，或文档条目消失');
      if (await S('cog.hots().some(h => h.label === "删除题库" || h.label === "删除生成题目")')) {
        throw new Error('删除后没有回到内置题库');
      }
      await clickLabel(label);
      if (!await waitFor('select-topic:0', 5000)) throw new Error('删除题目后无法使用文档主题');
      await clickLabel('select-topic:0');
      if (!await waitFor('生成所选主题')) throw new Error('删除题目后不能重新出题');
      await clickLabel('返回');
      await clickLabel('×');
    } finally {
      await evalJs('window.__restoreTopicMocks(); delete window.__restoreTopicMocks; delete window.__topicRequests; delete window.__finishTopicJobs; delete window.__setTopicReview; delete window.__setTopicDraft; delete window.__topicShown; delete window.__topicBankRead; delete window.__deleteRequests; delete window.__finishDelete; true');
    }
  }, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));
}
