export default async function ({
  URL_, page, evalJs, boot, step
}) {
  await step('答题存档：IndexedDB v1 迁移按题库分开，重载后仍隔离', async () => {
    // 测试使用全新的浏览器目录。在启动游戏之前先写入旧版数据库。
    await page.goto(new URL('/api/health', URL_).href);
    const seed = `(async () => {
      const result = request => new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const request = indexedDB.open('cognirogue-study', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('pending');
        request.result.createObjectStore('memory');
      };
      const db = await result(request);
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['pending','memory'], 'readwrite');
        tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
        const m = tx.objectStore('memory');
        m.put(true, 'ready');
        m.put({ topic:'同章', ok:8, bad:0 }, ['同章']);
        m.put({ topic:'同章', qid:'same', stat:{ok:8,bad:0,attempts:[1]} }, ['同章','same']);
        tx.objectStore('pending').put({seq:1,event:{id:'offline-a',bankId:'bank-a',topic:'同章',qid:'same',
          type:'answer',right:true,choice:1,archived:false}}, 'offline-a');
      });
      db.close();
      return true;
    })()`;
    await evalJs(seed);
    await page.addInitScript(() => {
      const fetchLive = window.fetch;
      window.fetch = (url, ...args) => {
        const path = new URL(url, location.href).pathname;
        if (path === '/api/answers') return Promise.reject(new Error('离线测试'));
        if (path === '/api/answers/progress-events') return Promise.resolve(Response.json(
          ['bank-a','bank-b'].map((bankId,i) => ({id:'same-client-id',bankId,topic:'同章',qid:'same',
            type:'answer',right:i===0,choice:i+1}))
        ));
        return fetchLive(url, ...args);
      };
    });
    const check = (source) => evalJs(`(async () => {
      const mem = window.cog.study;
      ${source}
      return true;
    })()`);
    await boot();
    await check(`
      if(mem.rightCount('同章','same','bank-a') !== 2 || mem.wrongCount('同章','same','bank-b') !== 1)
        throw Error('旧 IDB 流水未按题库恢复');
      mem.clearQuestionMemory('bank-b','同章','same');
    `);
    await boot();
    await check(`
      if(mem.rightCount('同章','same','bank-a') !== 2 || mem.wrongCount('同章','same','bank-b') !== 0)
        throw Error('重载后串进度，或重放覆盖了重置');
    `);
  });
}
