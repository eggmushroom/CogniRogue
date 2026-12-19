export default async function ({
  send, evalJs, boot, step, nextFrames, clickLogical, clickLabel, clickNextFrame, waitFor, waitGone, S,
  waitAnimation
}) {
  await boot();

  await step('任务抽屉可交互，栏外点击关闭', async () => {
    await clickLabel('后台任务');
    if (!await waitFor('×')) throw new Error('任务侧栏没有打开');
    const inside = await clickLogical(1570, 800);
    if (inside?.label !== '任务抽屉面板') throw new Error('任务栏空白处未被抽屉拦截：' + JSON.stringify(inside));
    if (!await waitFor('×')) throw new Error('点击任务栏内部后抽屉意外关闭');
    const outside = await clickLogical(800, 80);
    if (outside?.label !== '任务抽屉遮罩') throw new Error('栏外点击没有触发任务抽屉关闭：' + JSON.stringify(outside));
    if (!await waitGone('任务抽屉遮罩')) throw new Error('栏外点击后任务抽屉没有关闭');
    await clickLabel('后台任务');
    if (!await waitFor('×')) throw new Error('任务侧栏无法重新打开');
    await clickLabel('×');
  }, async () => !!(await waitFor('后台任务')) && !(await waitFor('×', 500)));

  await step('抽屉过渡：热区随动、退出停止响应、快速反向与减少动态效果', async () => {
    // 从静止后的实际按钮位置取基准，抽屉宽度改变时仍验证热区随动。
    const close = `cog.hots().find(h => h.label === '×')?.x`;
    await evalJs(`(() => {
      window.__drawerXs = [];
      let frames = 0;
      const tick = () => {
        const close = cog.hots().find((h) => h.label === '×');
        if (close) __drawerXs.push(close.x);
        if (++frames < 60) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })()`);
    await clickLabel('答题记录');
    if (!await waitAnimation('__drawerXs.length >= 3 && __drawerXs.at(-1) === __drawerXs.at(-3)')) throw new Error('抽屉未落位');
    const closeX = await S(close);
    const settle = () => waitAnimation(`${close} === ${closeX}`);
    const xs = await evalJs('__drawerXs');
    if (!xs.some((x) => x < closeX) || xs.some((x, i) => i > 0 && x < xs[i - 1])) {
      throw new Error('抽屉热区没有沿入场方向平滑落位：' + JSON.stringify(xs));
    }
    const exiting = await clickNextFrame('×', `({
      button: cog.hots().some((h) => h.label === '×'),
      mask: cog.hots().some((h) => h.label === '答题记录遮罩'),
    })`);
    if (!exiting || exiting.button || exiting.mask) throw new Error('退场仍有抽屉点击区域：' + JSON.stringify(exiting));
    await clickLabel('答题记录');
    if (!await settle()) throw new Error('退出过程中反向打开未落位');
    await clickLabel('×');
    for (let n = 0; n < 20 && await evalJs('cog.hots().some((h) => h.label === "答题记录遮罩")'); n++) await nextFrames(2);
    if (await evalJs('cog.hots().some((h) => h.label === "答题记录遮罩")')) throw new Error('关闭后残留遮罩');
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    try {
      await clickLabel('答题记录');
      if (await evalJs('cog.hots().find((h) => h.label === "×")?.x') !== closeX) throw new Error('减少动态效果未立即打开抽屉');
      const hasShield = await clickNextFrame('×', "cog.hots().some((h) => h.label === '答题记录遮罩')");
      if (hasShield !== false) throw new Error('减少动态效果未立即关闭抽屉');
    } finally {
      await send('Emulation.setEmulatedMedia', { features: [] });
    }
    await clickLabel('答题记录');
    if (!await settle()) throw new Error('答题记录抽屉未落位');
    const drawer = await S(`cog.hots().find(h => h.label === '答题记录面板')`);
    const inside = await clickLogical(drawer.x + 10, drawer.y + drawer.h - 10);
    if (inside?.label !== '答题记录面板') throw new Error('答题记录栏空白处未被抽屉拦截：' + JSON.stringify(inside));
    if (await evalJs('document.body.style.cursor') !== 'default') throw new Error('答题记录抽屉空白处仍显示可选择光标');
    if (!await waitFor('×')) throw new Error('点击答题记录栏内部后抽屉意外关闭');
    const outside = await clickLogical(800, 80);
    if (outside?.label !== '答题记录遮罩') throw new Error('栏外点击没有触发答题记录抽屉关闭：' + JSON.stringify(outside));
    if (!await waitGone('答题记录遮罩')) throw new Error('栏外点击后答题记录抽屉没有关闭');
  });

  await boot();
  await step('菜单过渡：旧热区退场、落位后可操作，减少动态效果立即切换', async () => {
    const firstFrame = (kind, staleLabel) => evalJs(`new Promise((resolve) => {
      const deadline = performance.now() + 5000;
      const frame = () => {
        const labels = cog.hots().map((h) => h.label);
        if (cog.state.panel.k === ${JSON.stringify(kind)} && !labels.includes(${JSON.stringify(staleLabel)})) {
          resolve({ locked: cog.locked(), labels });
        } else if (performance.now() < deadline) requestAnimationFrame(frame);
        else resolve(null);
      };
      requestAnimationFrame(frame);
    })`).catch(() => null);
    const early = firstFrame('settings', '设置');
    await clickLabel('设置');
    const entry = await early;
    if (!entry?.locked || entry.labels.length) throw new Error('旧画面尚在时仍有可点击热区');
    if (!await waitFor('全局模型')) throw new Error('设置面板未交还输入');
    const settingsClose = await S('cog.hots().find((h) => h.label === "×")');

    const exit = await clickNextFrame('×', `({
      kind: cog.state.panel.k, locked: cog.locked(), labels: cog.hots().map((h) => h.label),
    })`);
    if (exit?.kind !== 'none' || !exit.locked || exit.labels.length) throw new Error('关闭设置后的首帧不该注册首页热区');
    if (!await waitFor('设置')) throw new Error('关闭后首页未交还输入');

    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    try {
      const immediate = firstFrame('pack', '题库');
      await clickLabel('题库');
      const pack = await immediate;
      if (!pack || pack.locked || !pack.labels.includes('×')) throw new Error('减少动态效果时仍等待转场');
      await nextFrames(2);
      const packClose = await S('cog.hots().find((h) => h.label === "×")');
      if (!settingsClose || !packClose
        || settingsClose.w !== packClose.w || settingsClose.h !== packClose.h) {
        throw new Error('题库与设置的关闭按钮尺寸不一致');
      }
    } finally {
      if (await S('cog.state.panel.k === "pack"')) await clickLabel('×');
      await send('Emulation.setEmulatedMedia', { features: [] });
    }
    if (!await waitFor('题库')) throw new Error('关闭后未返回首页');
  });
}
