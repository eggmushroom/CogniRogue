export default async function ({
  send, evalJs, boot, step, nextFrames, clickLabel, waitFor, S
}) {
  await boot();
  await step('题库原文：按需查询、无出处、失败重试、迟到响应和滚动阅读全文', async () => {
    const topic = 't_' + '1'.repeat(24);
    const bankId = 'source-doc-test';
    const path = '/api/banks/' + bankId + '/topics/' + topic + '/questions/';
    const pack = ['# 原文测试题库', '## 测试主题 <!-- topic: ' + topic + ' -->',
      '### 有出处的题？', '^ q_evidence', 'A) 正确', 'B) 错误', '= A', '+ 解析示例。',
      '### 旧题？', '^ q_old', 'A) 正确', 'B) 错误', '= A',
    ].join('\n');
    await evalJs(`(() => {
      const fetch = window.fetch;
      const context = CanvasRenderingContext2D.prototype;
      const fillText = context.fillText;
      const shown = new Set();
      context.fillText = function (text, ...args) {
        shown.add(text);
        fillText.call(this, text, ...args);
      };
      const doc = { docId: ${JSON.stringify(bankId)}, name: '引用测试.pdf', kind: 'pdf', chars: 100,
        createdAt: '2026-11-20', planId: '' };
      const id = 'sec_' + '1'.repeat(16);
      const source = { documentName: '引用测试.pdf',
        sections: [{ id, title: '原文小节', excerpt: '这是节选。', pages: [2, 6] }] };
      const perQuestion = [];
      window.__sourceSmoke = { shown, perQuestion, restore() {
        window.fetch = fetch;
        context.fillText = fillText;
        delete window.__sourceSmoke;
      } };
      const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
      window.fetch = async (input, init) => {
        const url = new URL(String(input), location.href);
        const route = url.pathname;
        if (route === '/api/health') return json({ ok: true, apiVersion: 1 });
        if (route === '/api/docs') return json([doc]);
        if (route === '/api/banks') return json([{ id: doc.docId, kind: 'generated', name: doc.name }]);
        if (route === '/api/banks/' + doc.docId) return new Response(${JSON.stringify(pack)});
        if (route.startsWith(${JSON.stringify(path)})) {
          const qid = route.split('/').at(-2);
          if (url.searchParams.has('section')) {
            if (qid !== 'q_evidence' || url.searchParams.get('section') !== id) return json({ section: null });
            const text = ['全文开头正文', ...Array.from({ length: 80 }, (_, i) => '本节正文第 ' + i + ' 行'), '全文结尾正文'].join(String.fromCharCode(10));
            return json({ section: { id, title: '原文小节', text, pages: [2, 6, 7] } });
          }
          perQuestion.push(qid);
          if (qid === 'q_old') return json({ source: null });
          const count = perQuestion.filter(id => id === qid).length;
          if (count === 1) return json({}, 503);
          if (count === 2) return new Promise(resolve => {
            window.__sourceSmoke.finishLate = () => resolve(json({ source }));
          });
          return json({ source });
        }
        return fetch(input, init);
      };
    })()`);
    try {
      await evalJs("(async () => (await import('/src/core/library/index.ts')).refreshLibrary())()");
      await clickLabel('题库');
      await clickLabel('bank:' + bankId);
      await clickLabel('topic:' + topic);
      await clickLabel('q:q_evidence');
      if ((await S('window.__sourceSmoke.perQuestion')).length) throw new Error('展开题目时提前查询了出处');
      if (!await waitFor('查看原文')) throw new Error('展开题目后没有原文入口');
      await clickLabel('查看原文');
      await clickLabel('重试');
      await nextFrames(12);
      if (!await S("window.__sourceSmoke.shown.has('正在查询原文…')")) throw new Error('没有加载状态');
      await clickLabel('q:q_old');
      if (!await waitFor('查看原文')) throw new Error('旧题没有原文入口');
      await clickLabel('查看原文');
      await nextFrames(12);
      await evalJs('window.__sourceSmoke.finishLate(); true');
      await nextFrames(12);
      if (!await S("window.__sourceSmoke.shown.has('暂无原文出处')")) throw new Error('旧题没有无出处提示');
      if (await S("window.__sourceSmoke.shown.has('原文小节')")) throw new Error('迟到响应写入了另一道题');
      await clickLabel('q:q_evidence');
      if (!await waitFor('查看原文')) throw new Error('切回题目后没有原文入口');
      await clickLabel('查看原文');
      await nextFrames(24);
      if (!await S("['章节原文节选', '原文小节', 'PDF 第 2、6 页', '这是节选。'].every(text => window.__sourceSmoke.shown.has(text))")) {
        throw new Error('原文小节、页码或节选没有画出来');
      }
      await clickLabel('阅读本节全文');
      if (!await waitFor('scroll:pack:source-reader', 4000)) throw new Error('长原文没有滚动条');
      if (!await S("window.__sourceSmoke.shown.has('全文开头正文')") || await S("window.__sourceSmoke.shown.has('全文结尾正文')")) {
        throw new Error('全文阅读器没有从小节开头开始');
      }
      const thumb = await S(`(() => {
        const h = cog.hots().find(h => h.label === 'scroll:pack:source-reader');
        return cog.toScreen(h.x + h.w / 2, h.y + h.h / 2);
      })()`);
      const end = await S('cog.toScreen(800, 773)');
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: thumb.x, y: thumb.y, button: 'left', buttons: 1, clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: thumb.x, y: end.y, button: 'left', buttons: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: thumb.x, y: end.y, button: 'left', clickCount: 1 });
      await nextFrames(12);
      if (!await S("window.__sourceSmoke.shown.has('全文结尾正文')")) throw new Error('拖到底仍读不到原文结尾');
      await clickLabel('返回');
      if (!await waitFor('阅读本节全文', 4000)) throw new Error('退出全文未回到原题的出处节选');
      await clickLabel('收起原文');
      if (!await waitFor('查看原文')) throw new Error('无法收起原文');
      await clickLabel('返回');
      await clickLabel('返回');
      await clickLabel('×');
    } finally {
      await evalJs('window.__sourceSmoke.restore(); true');
    }
  }, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));
}
