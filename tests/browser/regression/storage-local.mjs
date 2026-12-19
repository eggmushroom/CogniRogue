export default async function ({
  URL_, page, evalJs, boot, step
}) {
  await step('答题存档：旧版与离线回退可迁移，增量事件和归档重载不丢', async () => {
    await page.addInitScript(() => {
      const mode = new URLSearchParams(location.search).get('study-smoke');
      if (!mode) return;
      const fetchLive = window.fetch;
      window.fetch = (url, ...args) => new URL(url, location.href).pathname === '/api/answers'
        ? Promise.reject(new Error('离线测试')) : fetchLive(url, ...args);
      if (mode !== 'legacy') return;
      Object.defineProperty(window, 'indexedDB', { value: undefined });
      localStorage.setItem('cognirogue.answers.pending.v2', JSON.stringify([{
        type: 'answer', id: 'old-answer', bankId: 'words', runId: 'legacy-run', topic: '测试章', qid: 'old',
        right: true, choice: 1, archived: true,
      }, {
        type: 'archive', id: 'old-archive', bankId: 'words', runId: 'legacy-run', topic: '', qid: '', archived: true,
      }]));
      localStorage.setItem('cognirogue.stage-memory.v2', JSON.stringify({
        测试章: { ok: 1, bad: 0, q: { old: { ok: 1, bad: 0, attempts: [1] } } },
      }));
    });
    const topic = '测试章';
    const check = (source) => evalJs(`(async () => {
      const mem = window.cog.study;
      const topic = ${JSON.stringify(topic)};
      const want = (ok, why) => { if (!ok) throw new Error(why); };
      ${source}
    })()`);
    await boot(URL_ + '?study-smoke=legacy');
    await check(`
      want(mem.rightCount(topic, 'old') === 1, '旧掌握数据没有加载');
      mem.recordAnswer({ stageTopic: topic, qid: 'new', right: false, choice: 2 });
      want(!!localStorage.getItem('cognirogue.study-recovery.v3'), '禁用数据库后没有写回退档');
    `);
    await boot(URL_ + '?study-smoke=reload');
    await check(`
      want(mem.pendingAnswerEvents().map(r => r.qid).join() === 'old,,new', '迁移后事件顺序错误');
      want(mem.rightCount(topic, 'old') === 1 && mem.wrongCount(topic, 'new') === 1, '迁移后掌握数据不全');
      want(!localStorage.getItem('cognirogue.study-recovery.v3'), '成功迁移后未清理回退档');
      mem.markAnswersUploaded([{ id: 'old-answer', archived: false }]);
      want(mem.pendingAnswerEvents().some(r => r.id === 'old-answer' && r.archived), '过期确认删掉了归档中的事件');
      const sent = mem.pendingAnswerEvents().find(r => r.qid === 'new');
      // 先占住真实数据库的写锁，刷新时再中断排队的事务，稳定复现尚未落盘的情况。
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('cognirogue-study');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const gate = db.transaction('pending', 'readwrite');
      const store = gate.objectStore('pending');
      const hold = () => { store.get(sent.id).onsuccess = hold; };
      hold();
      const writes = [];
      const transaction = IDBDatabase.prototype.transaction;
      const release = () => {
        clearTimeout(timer);
        for (const tx of [...writes, gate]) {
          try { tx.abort(); } catch { /* 事务已经结束 */ }
        }
        db.close();
      };
      const timer = setTimeout(release, 5000);
      window.addEventListener('pagehide', release, { once: true });
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = transaction.apply(this, args);
        if (this.name === db.name && tx.mode === 'readwrite') writes.push(tx);
        return tx;
      };
      try {
        mem.markAnswersUploaded([{ id: sent.id, archived: false }]);
        mem.clearQuestionMemory('words', topic, 'old');
        mem.recordAnswer({ stageTopic: topic, qid: 'new', right: true, choice: 3 });
      } finally {
        IDBDatabase.prototype.transaction = transaction;
      }
    `);
    await boot(URL_ + '?study-smoke=reload');
    await check(`
      const events = mem.pendingAnswerEvents();
      want(events.map(r => r.type).join() === 'answer,archive,reset,answer' && events[0].archived, '重载后事件缺失、未删或乱序');
      want(!localStorage.getItem('cognirogue.study-recovery.v3'), '恢复后没有清理退出备份');
      want(mem.rightCount(topic, 'old') === 0, '重置后的旧记录复活');
      const entry = mem.stageMemOf(topic);
      want(entry.ok === 2 && entry.bad === 1 && entry.q.new.attempts.join() === '2,3', '重载后增量掌握数据不正确');
      mem.resetStageMemory();
    `);
    await boot(URL_ + '?study-smoke=reload');
    await check(`
      want(mem.pendingAnswerEvents().length === 0 && mem.rightCount(topic, 'old') === 0, '清空后旧版档案再度迁移');
    `);
  });
}
