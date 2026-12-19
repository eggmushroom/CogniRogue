export default async function ({
  URL_, send, evalJs, boot, step, nextFrames, clickLabel, waitHand, selectCard, waitFor, S, waitAnimation,
  setDesktopViewport, scrollCanvas
}) {
  await boot();
  await clickLabel('设置');
  await step('桌面显示设置：档位随比例换算、记住选项、进入和退出全屏', async () => {
    await clickLabel('显示');
    const renderWidth = (h) => evalJs(`Math.round(innerWidth * ${h} / innerHeight)`);
    const checkSize = (h) => evalJs(`(() => {
      const canvas = document.querySelector('#game');
      const rect = canvas.getBoundingClientRect();
      return canvas.width === Math.round(innerWidth * ${h} / innerHeight) && canvas.height === ${h}
        && rect.width === innerWidth && rect.height === innerHeight;
    })()`);
    for (const h of [720, 1440, 900, 1080]) {
      const w = await renderWidth(h);
      await clickLabel(`${w} × ${h}`);
      if (!await checkSize(h)) throw new Error(`没有应用 ${w} × ${h}`);
    }
    for (const [w, h, label] of [[1600, 900, '1920 × 1080'], [1440, 900, '1728 × 1080'],
      [1200, 900, '1440 × 1080'], [2100, 900, '2520 × 1080']]) {
      await setDesktopViewport(w, h);
      await nextFrames(3);
      if (!await checkSize(1080) || !await waitFor(label, 1500)) throw new Error('窗口变化后没有更新分辨率和标签');
    }
    await send('Emulation.clearDeviceMetricsOverride');
    await boot();
    if (!await checkSize(1080)) throw new Error('刷新后未保留选中的分辨率');
    await send('Page.bringToFront');
    await clickLabel('设置');
    await clickLabel('显示');
    await clickLabel('进入全屏');
    if (!await waitFor('退出全屏') || !await evalJs('document.fullscreenElement === document.documentElement')
      || !await checkSize(1080)) throw new Error('桌面全屏没有生效');
    await clickLabel('退出全屏');
    if (!await waitFor('进入全屏') || !await evalJs('document.fullscreenElement === null')) {
      throw new Error('无法退出全屏');
    }
  });

  await step('非 16∶9 桌面：顶栏、地图纸、节点与战斗控件随窗口重新排版', async () => {
    const distance = [];
    for (const [width, height] of [[1200, 900], [1440, 900], [2100, 900]]) {
      await setDesktopViewport(width, height);
      await boot(URL_ + '?dev=map');
      if (!await waitFor('node')) throw new Error('缺少地图起点');
      const onPaper = await evalJs(`(() => {
        const paper = document.querySelector('.game-scene-layer')?.getBoundingClientRect();
        const { topbar } = cog.battleLayout().hud;
        const barEnd = cog.toScreen(0, topbar.y + topbar.h).y;
        const nodes = cog.hots().filter(h => h.label === 'node');
        return paper && Math.abs(paper.top - barEnd) < 1 && Math.abs(paper.bottom - innerHeight) < 1
          && paper.left > 0 && paper.right < innerWidth && nodes.length === cog.state.map[0].length
          && nodes.every(h => {
            const p = cog.toScreen(h.x + h.w / 2, h.y + h.h / 2);
            return p.x > paper.left && p.x < paper.right && p.y > paper.top && p.y < paper.bottom;
          });
      })()`);
      if (!onPaper) throw new Error('地图纸和起点位置不一致');
      await scrollCanvas(-4000);
      if (!await waitFor('回到当前位置') || !await evalJs('cog.mapCam().manual && cog.mapCam().cam > 0')) {
        throw new Error('无法滚到地图顶端');
      }
      await clickLabel('回到当前位置');
      if (!await waitFor('node')) throw new Error('返回后没有显示起点');
      await clickLabel('node');
      if (!await waitFor('endturn') || !await waitHand()) throw new Error('从自适应地图进入战斗失败');
      // 进地图节点时的指针可能恰好落在手牌上，移出扇面后再检查静止高度。
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await S('cog.toScreen(800, 440)') });
      if (!await waitAnimation('cog.battleLayout().cards.every(c => c.w === 178)')) throw new Error('悬停结束后手牌没有复位');
      const layout = await evalJs(`(() => {
        const { cards, heroX, enemyX, hud: { topbar, controls } } = cog.battleLayout();
        const screen = (x, y) => cog.toScreen(x, y);
        const { draw, discard, deck, end } = controls;
        const matches = (label, box) => cog.hots().some(h => h.label === label
          && h.x === box.x && h.y === box.y && h.w === box.w && h.h === box.h);
        const top = screen(topbar.x, topbar.y);
        const topRight = screen(topbar.x + topbar.w, topbar.y);
        const dock = screen(draw.x, draw.y);
        const right = screen(discard.x + discard.w, discard.y);
        const scale = (screen(0, topbar.y + topbar.h).y - top.y) / topbar.h;
        return { side: enemyX - heroX, aligned: Math.abs(top.x) < 1 && Math.abs(top.y) < 1
          && Math.abs(top.x - (innerWidth - topRight.x)) < 1
          && dock.x > 0 && Math.abs(dock.x - (innerWidth - right.x)) < 1
          && Math.abs(dock.y - right.y) < 1 && Math.abs(innerHeight - dock.y - draw.h * scale - dock.x) < 1
          && matches('deck', deck) && matches('endturn', end) && matches('discard-pile', discard)
          && cards.every(card => screen(card.x, card.y).y > innerHeight * 0.8) };
      })()`);
      if (!layout.aligned) throw new Error('战斗顶栏、操作区或手牌位置错误');
      distance.push(layout.side);
      await selectCard(0);
      if (!await waitFor('submit-combo')) throw new Error('没有选中手牌');
      await clickLabel('draw-pile');
      if (!await evalJs("cog.state.panel.k === 'pile' && cog.state.panel.kind === 'draw'")) {
        throw new Error('抽牌堆命中错位');
      }
    }
    if (!(distance[0] === distance[1] && distance[1] < distance[2])) {
      throw new Error('立绘未随可用宽度重新排布');
    }
  });
}
