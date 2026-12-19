export default async function ({
  URL_, send, evalJs, boot, step, nextFrames, clickPoint, clickLogical, labelPoint, clickLabel,
  pressKey, waitHand, waitFor, S, waitAnimation, scrollCanvas
}) {
  await boot(URL_ + '?dev=map&stage=3');

  function hasMapInk(x1, y1, x2, y2) {
    return evalJs(`(() => {
      const a = cog.toScreen(${x1}, ${y1}), b = cog.toScreen(${x2}, ${y2});
      const canvas = document.querySelector('#game');
      const rect = canvas.getBoundingClientRect();
      const rx = canvas.width / rect.width, ry = canvas.height / rect.height;
      const pixels = canvas.getContext('2d').getImageData((a.x - rect.left) * rx, (a.y - rect.top) * ry,
        (b.x - a.x) * rx, (b.y - a.y) * ry).data;
      let ink = 0;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 100) ink++;
      return ink > 12;
    })()`);
  }

  function mapPixel(x, y, paper = false) {
    return evalJs(`(() => {
      const canvas = document.querySelector(${JSON.stringify(paper ? '.game-scene-layer' : '#game')});
      const point = cog.toScreen(${x}, ${y}), rect = canvas.getBoundingClientRect();
      const px = (point.x - rect.left) * canvas.width / rect.width;
      const py = (point.y - rect.top) * canvas.height / rect.height;
      return Array.from(canvas.getContext('2d').getImageData(px, py, 1, 1).data);
    })()`);
  }

  async function hasMapSurfaceEdge(insideY, outsideY) {
    const [inside, outside, side] = await Promise.all([
      mapPixel(800, insideY, true), mapPixel(800, outsideY, true), mapPixel(238, outsideY, true),
    ]);
    // 浅米色草纸的边缘之外显示下层桌面。
    if (!(inside[0] > 175 && inside[0] > inside[1] && inside[1] > inside[2]
      && inside[3] > 240 && outside[3] === 0 && side[3] === 0)) {
      throw new Error('地图纸缘和外围色差不正确：' + JSON.stringify({ insideY, inside, outsideY, outside, side }));
    }
  }

  await step('地图 → 开局显示后续房间和路线，可滚动到顶部首领', async () => {
    if (!await waitFor('node')) throw new Error('地图没有显示起点');
    const visible = await evalJs(`({ ...cog.mapCam(), starts: cog.state.map[0].length,
      targets: cog.hots().filter(h => h.label === 'node').length })`);
    if (visible.cam !== 0 || visible.manual || visible.starts !== visible.targets) {
      throw new Error('地图初始位置或入口不正确：' + JSON.stringify(visible));
    }
    const startY = await S(`Math.min(...cog.hots().filter(h => h.label === 'node').map(h => h.y + h.h / 2))`);
    if (!await hasMapInk(377, startY - 54, 1223, startY - 35)) throw new Error('起点与下一层之间没有连线');
    await hasMapSurfaceEdge(842, 889);
    const legend = (await mapPixel(1320, 345)).join();
    const header = (await mapPixel(300, 12)).join();
    await scrollCanvas(-4000);
    if (!await hasMapInk(758, 350, 842, 434)) throw new Error('地图顶部没有显示首领');
    await hasMapSurfaceEdge(130, 55);
    if (await mapPixel(1320, 345).then(pixel => pixel.join()) !== legend
      || await mapPixel(300, 12).then(pixel => pixel.join()) !== header
      || !await hasMapInk(1281, 356, 1313, 378)) {
      throw new Error('滚动改变了顶栏或图例的位置');
    }
    await clickLogical(800, 390);
  }, async () => {
    return evalJs(`cog.mapCam().manual && cog.mapCam().cam > cog.state.map.length - 8
      && !cog.hots().some(h => h.label === 'node') && cog.state.screen === 'map' && !cog.state.node`);
  });

  await step('地图 → 回到当前位置可从首领跳回起点', async () => {
    await clickLabel('回到当前位置');
  }, async () => evalJs(`cog.mapCam().cam === 0 && !cog.mapCam().manual
    && cog.hots().filter(h => h.label === 'node').length === cog.state.map[0].length`));

  await step('地图 → 拖动起点能翻页，松手不会进入房间', async () => {
    const point = await evalJs(`(() => {
      const h = cog.hots().find(h => h.label === 'node');
      return cog.toScreen(h.x + h.w / 2, h.y + h.h / 2);
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 1,
    });
    for (let i = 1; i <= 3; i++) {
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', x: point.x, y: point.y + i * 6, button: 'left', buttons: 1,
      });
      await nextFrames();
    }
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: point.x, y: point.y + 18, button: 'left', buttons: 0, clickCount: 1,
    });
  }, async () => evalJs("cog.mapCam().cam > 0 && cog.mapCam().manual && cog.state.screen === 'map' && !cog.state.node"));

  await step('地图 → 完成房间后跟随新出口，可回看已走过的路', async () => {
    await scrollCanvas(-4000);
    // 补齐经过的房间，模拟战斗结算返回地图。
    await evalJs(`(() => {
      const s = cog.state;
      let i = 0;
      for (let r = 0; r <= 8; r++) {
        const nd = s.map[r][i];
        s.seen[nd.key] = true;
        s.pos = { r, i };
        i = nd.next[0];
      }
      s.floors = 9;
    })()`);
    if (!await waitAnimation('!cog.mapCam().manual && Math.abs(cog.mapCam().cam - 7) < 0.1')) {
      throw Error('镜头没有跟随新出口：' + JSON.stringify(await S('cog.mapCam()')));
    }
    await scrollCanvas(4000);
    if (!await evalJs("cog.mapCam().cam === 0 && !cog.hots().some(h => h.label === 'node')")) {
      throw new Error('地图无法回看已走过的路');
    }
    await clickLabel('回到当前位置');
  }, async () => evalJs(`cog.mapCam().cam === 7 && !cog.mapCam().manual
    && cog.hots().filter(h => h.label === 'node').length === cog.state.map[cog.state.pos.r][cog.state.pos.i].next.length`));

  await step('地图 → 宝物固定在顶栏下，悬停放大并显示完整效果', async () => {
    const move = async (x, y) => {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await evalJs(`cog.toScreen(${x}, ${y})`) });
      await nextFrames();
    };
    await evalJs(`(() => {
      cog.state.powers = ['bookmark', 'lamp'];
      window.__hoverText = new Set();
      const ctx = document.querySelector('#game').getContext('2d');
      window.__mapFillText = ctx.fillText;
      ctx.fillText = function (value, ...args) {
        window.__hoverText.add(value);
        return window.__mapFillText.call(this, value, ...args);
      };
    })()`);
    try {
      await move(800, 430);
      const normal = await mapPixel(90, 190);
      const badge = (await mapPixel(48, 88)).join();
      await scrollCanvas(-4000);
      if (await mapPixel(48, 88).then(pixel => pixel.join()) !== badge) throw new Error('宝物随地图滚动了');
      const power = await S('cog.battleLayout().hud.power');
      await move(power.x, power.y);
      if (!await waitAnimation(`cog.hots().some(h => h.label === '查看宝物' && h.idx === 0 && h.w === 64
        && h.y + h.h === ${power.y + 64})`)) throw new Error('宝物没有向下移动并放大至两倍');
      await move(power.x, power.y + 56);
      if (!await S(`cog.probe(${power.x}, ${power.y + 56})?.idx === 0`)) throw new Error('图标下沿丢失焦点');
      if ((await mapPixel(90, 190))[3] <= normal[3] || !await evalJs(`['书签', '每场一次']
        .every(line => __hoverText.has(line)) && [...__hoverText].join('').replace(/\\s/g, '').includes('每场战斗第一次答对，获得2点格挡')`)) {
        throw new Error('宝物未放大，或缺少名称、效果和触发条件');
      }
      await move(800, 430);
      if ((await mapPixel(90, 190))[3] !== normal[3]) throw new Error('移开鼠标后宝物预览没有消失');
      await clickLabel('查看宝物', 1);
      if (!await waitFor('全部宝物') || !await S(`cog.state.panel.focus?.id === 'lamp' && !cog.hots().some(h => h.label === 'node')`)) {
        throw new Error('没有选中第二件宝物，或地图节点仍可点击');
      }
      await clickLabel('全部宝物');
      await clickLabel('查看宝物详情', 0);
      if (!await S(`cog.state.panel.focus?.id === 'bookmark'`)) throw new Error('列表未打开书签详情');
      await clickLabel('返回');
      if (!await waitFor('查看宝物详情')) throw new Error('详情没有回到原列表');
      await clickLabel('×');
      await clickLabel('deck');
      if (await mapPixel(48, 88).then(pixel => pixel.join()) !== badge) throw new Error('打开牌组后隐藏了已持有宝物');
      await clickLabel('×');
    } finally {
      await evalJs("document.querySelector('#game').getContext('2d').fillText = window.__mapFillText");
    }
  }, async () => waitFor('deck'));

  // 冒烟用实际画布采样，确认幕布顺序和顶栏的独立层次。
  await step('战斗 → 宝物详情拦截底层操作，点击场外回到原回合', async () => {
    await boot(URL_ + '?dev=battle');
    if (!await waitFor('endturn') || !await waitHand()) throw new Error('战斗未就绪');
    await evalJs("cog.state.powers = ['syllabus', 'bookmark']; cog.state.onceUsed.bookmark = true");
    await nextFrames();
    const snapshot = () => S(`JSON.stringify([cog.state.turn, cog.state.hand, cog.state.hp,
      cog.state.stamina, cog.state.onceUsed, cog.state.combo])`);
    const before = await snapshot();
    const end = await labelPoint('endturn');
    await clickLabel('查看宝物', 1);
    if (!await waitFor('全部宝物') || !await S(`cog.state.panel.focus?.id === 'bookmark'
      && !cog.hots().some(h => ['card', 'endturn', 'deck'].includes(h.label))`)) throw new Error('详情未隔离战斗输入');
    await clickPoint(end);
    if (!await waitFor('endturn') || before !== await snapshot()) throw new Error('关闭宝物时误操作或消耗了宝物');
  }, async () => S("cog.state.screen === 'battle' && cog.state.panel.k === 'none'"));

  async function watchRunWipe() {
    await S(`(() => {
      const canvas = document.querySelector('#game');
      const ctx = canvas.getContext('2d');
      const pixel = (x, y) => {
        const p = cog.toScreen(x, y), r = canvas.getBoundingClientRect();
        return ctx.getImageData((p.x - r.left) * canvas.width / r.width,
          (p.y - r.top) * canvas.height / r.height, 1, 1).data.join();
      };
      const bar = [10, 800, 1590].map(x => pixel(x, 8)).join();
      const { heroX, enemyX, hud } = cog.battleLayout();
      const badge = cog.state.panel.k === 'none' ? pixel(hud.power.x, hud.power.y) : null;
      const from = cog.state.screen;
      const trace = window.__runWipe = { covers: [], blackFrames: 0, stable: true, arrival: false, done: false };
      const fillText = ctx.fillText;
      const offsets = new Map();
      ctx.fillText = function (value, x, y, ...args) {
        if (Math.abs(y - hud.hpY) < 2 && (x === heroX || x === enemyX)) {
          offsets.set(x, this.getTransform().e);
        }
        return fillText.call(this, value, x, y, ...args);
      };
      const until = performance.now() + 5000;
      const record = () => {
        if (cog.state.screen !== from && cog.locked()) {
          trace.stable &&= bar === [10, 800, 1590].map(x => pixel(x, 8)).join()
            && (badge === null || badge === pixel(hud.power.x, hud.power.y));
          const mask = [110, 445, 801].map(y => Number(pixel(758, y) === '8,7,6,255')).join('');
          // 只在整幅都被遮住时计数，不能把仍在移动的渐变边缘算成停顿。
          if (mask === '111' && ctx.getImageData(canvas.width >> 1, canvas.height - 1, 1, 1).data.join() === '8,7,6,255') {
            trace.blackFrames++;
          }
          if (trace.covers.at(-1) !== mask) trace.covers.push(mask);
          const rect = canvas.getBoundingClientRect();
          const middle = (cog.toScreen(0, 0).x - rect.left) * canvas.width / rect.width;
          trace.arrival ||= mask !== '111' && offsets.get(heroX) < middle - 2 && offsets.get(enemyX) > middle + 2;
        }
        if ((cog.state.screen !== from && !cog.locked()) || performance.now() >= until) {
          trace.done = true;
          ctx.fillText = fillText;
        } else requestAnimationFrame(record);
      };
      requestAnimationFrame(record);
    })()`);
  }

  async function assertRunWipe(enteringBattle = false) {
    const trace = await S(`new Promise(resolve => {
      const collect = () => __runWipe.done ? resolve(__runWipe) : requestAnimationFrame(collect);
      collect();
    })`);
    const fullyCovered = trace.covers.indexOf('111');
    if (!trace.stable || fullyCovered < 1 || (enteringBattle && (!trace.arrival || trace.blackFrames > 2))
      || !trace.covers.slice(0, fullyCovered).some(mask => mask === '100' || mask === '110')
      || !trace.covers.slice(fullyCovered + 1).some(mask => mask === '100' || mask === '110')) {
      throw new Error('过幕方向、黑幕停留、角色入场或常驻顶栏不正确：' + JSON.stringify(trace));
    }
  }

  await boot(URL_ + '?dev=map');
  await step('地图和战斗双向过幕，顶栏宝物常驻，战斗中可打开路线图', async () => {
    await S("cog.state.powers = ['bookmark']");
    if (!await waitFor('node')) throw new Error('没有可进入的起点');
    await nextFrames();
    await watchRunWipe();
    await clickLabel('node');
    const turn = await S('cog.state.turn');
    const end = await S('cog.battleLayout().hud.controls.end');
    await clickLogical(end.x + end.w / 2, end.y + end.h / 2);
    await assertRunWipe(true);
    if (await S('cog.state.turn') !== turn || !await waitFor('endturn')) throw new Error('过幕期间能结束回合或战场没解锁');

    await clickLabel('路线图');
    if (!await waitFor('关闭路线图') || await S("cog.hots().some(h => ['node', 'endturn'].includes(h.label))")) {
      throw new Error('战斗中的路线图仍可选择节点或操作战斗');
    }
    await pressKey('Enter');
    await clickLabel('关闭路线图');
    if (!await waitFor('endturn') || await S('cog.state.turn') !== turn) throw new Error('关闭路线图改变了战斗回合');

    await S("import('/src/core/journey/index.ts').then(m => m.openReward(0))");
    if (!await waitFor('rewardcard')) throw new Error('没有打开奖励面板');
    await clickLabel('路线图');
    if (!await waitFor('关闭路线图') || await S("cog.hots().some(h => h.label === 'rewardcard')")) {
      throw new Error('奖励热区穿透了路线图');
    }
    await clickLabel('关闭路线图');
    if (!await waitFor('rewardcard')) throw new Error('退出路线图后奖励没有恢复');
    await watchRunWipe();
    await clickLabel('跳过选牌');
    await assertRunWipe();
  }, async () => waitFor('node'));
}
