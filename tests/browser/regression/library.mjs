export default async function ({
  evalJs, boot, step, nextFrames, clickLabel, waitFor, readCanvasText, S, waitAnimation
}) {
  await boot();
  const libraryHits = () => S('cog.hots().map((h) => h.label)');

  await step('题库逐级打开：题库列表 → 主题 → 题目，逐级返回', async () => {
    await clickLabel('题库');
    if (!await waitFor('bank:words')) throw new Error('入口没有显示题库列表');
    let hits = await libraryHits();
    if (hits.some((label) => label.startsWith('topic:') || label.startsWith('q:'))) {
      throw new Error('题库列表提前显示了主题或题目');
    }
    await clickLabel('bank:words');
    if (!await waitFor('返回') || await waitFor('×', 150)) throw new Error('主题列表没有唯一的返回入口');
    const hitsAtHeader = await S('cog.hots()');
    const back = hitsAtHeader.find(h => h.label === '返回');
    const firstTopic = hitsAtHeader.find(h => h.label.startsWith('topic:'));
    if (!back || !firstTopic || back.x >= firstTopic.x || back.y + back.h >= firstTopic.y) {
      throw new Error('主题列表的返回按钮不在左上角');
    }
    hits = await libraryHits();
    const topics = hits.filter((label) => label.startsWith('topic:'));
    if (topics.length < 2 || hits.some((label) => label.startsWith('bank:') || label.startsWith('q:'))) {
      throw new Error('主题页的内容层级不正确');
    }
    await clickLabel(topics[1]);
    if (!await waitFor('返回')) throw new Error('题目列表没有返回入口');
    hits = await libraryHits();
    const first = hits.find((label) => label.startsWith('q:'));
    if (!first || hits.some((label) => label.startsWith('bank:') || label.startsWith('topic:'))) {
      throw new Error('题目页的内容层级不正确');
    }
    const height = (label) => S(`cog.hots().find((h) => h.label === ${JSON.stringify(label)})?.h ?? 0`);
    const initialHeight = await height(first);
    const trackHeight = () => evalJs(`(() => {
      const heights = window.__questionHeights = [];
      const sample = () => {
        if (heights !== window.__questionHeights) return;
        const h = cog.hots().find(h => h.label === ${JSON.stringify(first)})?.h;
        if (h !== undefined) heights.push(h);
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    })()`);
    await trackHeight();
    await clickLabel(first);
    await nextFrames(24);
    const fullHeight = await height(first);
    const opening = await S('window.__questionHeights');
    if (!opening.some(h => h > initialHeight && h < fullHeight)) throw new Error('题目展开没有经过中间高度');
    await trackHeight();
    await clickLabel(first);
    await nextFrames(24);
    const closing = await S('window.__questionHeights');
    await evalJs('delete window.__questionHeights');
    if ((await height(first)) !== initialHeight || !closing.some(h => h > initialHeight && h < fullHeight)) {
      throw new Error('题目没有平滑收起');
    }

    await clickLabel('返回');
    if (!await waitFor(topics[0])) throw new Error('点击返回后没有回到主题列表');
    await clickLabel(topics[0]);
    if (!await waitFor('返回')) throw new Error('另一个主题没有返回入口');
    if ((await libraryHits()).includes(first)) throw new Error('换主题后仍显示原题目');
    const t0 = topics[0].slice('topic:'.length);
    const hist = JSON.parse(await evalJs(`(async () => {
      const m = await import('/src/core/library/index.ts');
      const t = ${JSON.stringify(t0)};
      const qs = m.sourceBank().byTopic[t];
      for (let i = 0; i < 3; i++) m.recordAnswer({ stageTopic: t, qid: qs[0].qid, right: true, choice: qs[0].answer + 1 });
      m.recordAnswer({ stageTopic: t, qid: qs[1].qid, right: false, choice: qs[1].answer === 0 ? 2 : 1 });
      return JSON.stringify({ t, done: qs[0].qid, bad: qs[1].qid });
    })()`));
    if (!await waitAnimation(`cog.hots().find(h => h.label.startsWith('q:'))?.label === ${JSON.stringify('q:' + hist.bad)}`)) {
      throw Error('答错的题没有排到最前');
    }
    const order = await evalJs('cog.hots().filter((h) => h.label.startsWith("q:")).map((h) => h.label)');
    if (order.includes(`q:${hist.done}`)) throw new Error('已掌握的那道还留在前面');

    await clickLabel(`q:${hist.bad}`);
    if (!await waitFor(`reset:${hist.bad}`)) throw new Error('答过的题展开之后没有「重置」');
    await clickLabel(`reset:${hist.bad}`);
    const left = await evalJs(`(async () => {
      const m = await import('/src/core/library/index.ts');
      return m.rightCount(${JSON.stringify(hist.t)}, ${JSON.stringify(hist.bad)})
        + m.wrongCount(${JSON.stringify(hist.t)}, ${JSON.stringify(hist.bad)});
    })()`);
    if (left !== 0) throw new Error(`重置之后还留着 ${left} 次记录`);

    await clickLabel('返回');
    if (!await waitFor(topics[0])) throw new Error('返回按钮跳过了主题列表');
    await clickLabel('返回');
    if (!await waitFor('bank:words')) throw new Error('返回按钮没有回到题库列表');
    await clickLabel('×');
  }, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));

  await step('题库：超过一屏的长题目仍可展开和收起', async () => {
    await clickLabel('题库');
    await clickLabel('bank:words');
    if (!await waitAnimation(`cog.hots().some(h => h.label.startsWith('topic:'))`)) throw new Error('题库未加载出主题');
    const topic = (await libraryHits()).find(label => label.startsWith('topic:'));
    await clickLabel(topic);
    if (!await waitAnimation(`cog.hots().some(h => h.label.startsWith('q:'))`)) throw new Error('没有显示题目');
    await nextFrames(12);
    const first = await S(`cog.hots().find(h => h.label.startsWith('q:'))`);
    const bottom = await S(`Math.max(...cog.hots().filter(h => h.label.startsWith('q:')).map(h => h.y + h.h))`);
    const label = first.label;
    // 收起时允许有单行代码摘要，但不应再逐行绘制展开后的代码。
    const codeVisible = async () => (await readCanvasText(0, 1600)).some(row => row.value.trim() === 'console.log(3);');
    await evalJs(`(async () => {
      const m = await import('/src/core/library/index.ts');
      const q = Object.values(m.sourceBank().byTopic).flat().find((q) => 'q:' + q.qid === ${JSON.stringify(label)});
      globalThis.__menuLong = { q, old: { q: q.q, options: q.options, explain: q.explain } };
      q.q = ['请判断这段代码：', String.fromCharCode(96).repeat(3) + 'js',
        ...Array.from({ length: 32 }, (_, i) => '  console.log(' + i + ');'), String.fromCharCode(96).repeat(3)].join('\\n');
      q.options = q.options.map(() => '这个选项描述所有权转移后原变量能否继续使用。'.repeat(8));
      q.explain = '变量离开作用域后会释放其拥有的资源。'.repeat(16);
    })()`);
    try {
      await clickLabel(label);
      await nextFrames(24);
      const expanded = await evalJs(`cog.hots().find((h) => h.label === ${JSON.stringify(label)})`);
      if (!expanded || expanded.h <= first.h) throw new Error('长题目展开后失去点击区域');
      if (expanded.y < first.y || expanded.y + expanded.h > bottom) throw new Error('长题目热区越过列表边界');
      if (!await codeVisible()) throw new Error('展开后没有逐行显示代码');
      await clickLabel(label);
      await nextFrames(24);
      const collapsed = await evalJs(`cog.hots().find((h) => h.label === ${JSON.stringify(label)})`);
      if (!collapsed || collapsed.h !== first.h) throw new Error('长题目无法收起');
      if (await codeVisible()) throw new Error('收起后仍在逐行显示代码');
    } finally {
      await evalJs('Object.assign(__menuLong.q, __menuLong.old); delete globalThis.__menuLong;');
      await clickLabel('返回');
      await clickLabel('返回');
      await clickLabel('×');
    }
  }, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));
}
