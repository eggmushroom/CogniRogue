import { sounds } from './sounds.mjs';

/** 仅供专项回归使用，用户流程不使用这些调试探针。 */
export function regression({ page, url: URL_, send }) {
  const evalJs = expression => page.evaluate(expression);
  async function boot(url = URL_) {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.cog && !!document.querySelector('#game'));
    await page.waitForFunction(() => window.cog.hots().length > 0 && !window.cog.locked());
    await nextFrames(3);
  }
  async function step(name, run, check) {
    try {
      await run();
      if (check && !await check()) throw Error('操作结果不符合预期');
    } catch (cause) {
      throw Error(`${name}：${cause.message}`, { cause });
    }
  }

  async function continueWrong() {
    if (!await waitFor('quiz-continue') || await S('cog.hots().some(h => h.label === "opt")')) {
      throw new Error('错答必须停留在题面，不能重新选择');
    }
    await clickLabel('quiz-continue');
  }

  const nextFrames = (n = 2) => page.evaluate(n => new Promise(resolve => {
    const tick = () => --n ? requestAnimationFrame(tick) : resolve();
    requestAnimationFrame(tick);
  }), n);

  // 按下和松开跨过重绘，覆盖手牌悬停时热区重建的情况。pointerup 同步记录命中结果。
  async function clickPoint({ x, y }) {
    await page.mouse.move(x, y);
    await nextFrames();
    const before = await evalJs('cog.lastClick()?.n');
    await page.mouse.down();
    await nextFrames(1);
    await page.mouse.up();
    await nextFrames();
    const hit = await evalJs('cog.lastClick()');
    return hit && hit.n !== before ? hit : null;
  }

  async function clickLogical(x, y) {
    return clickPoint(await evalJs(`cog.toScreen(${x}, ${y})`));
  }

  async function labelPoint(label, nth = 0) {
    // 按钮可能随浮层或展开的题目移动。连续两帧命中同一个位置后再点。
    const prev = await page.evaluateHandle(() => ({}));
    try {
      const point = await waitValue(({ label, nth, prev }) => {
        const h = cog.hots().filter(h => h.label === label)[nth];
        if (!h || cog.locked()) return;
        const x = h.x + h.w / 2, y = h.y + h.h / 2;
        const stable = Math.hypot(x - prev.x, y - prev.y) < 0.5;
        Object.assign(prev, { x, y });
        if (stable && cog.probe(x, y)?.label === label) return cog.toScreen(x, y);
      }, { label, nth, prev }, 15000);
      if (!point) throw Error(`画面上找不到可用的「${label}」#${nth}`);
      return point;
    } finally { await prev.dispose(); }
  }

  async function clickLabel(label, nth = 0) {
    const hit = await clickPoint(await labelPoint(label, nth));
    if (hit?.label !== label) throw Error(`点击「${label}」却命中「${hit?.label ?? '无'}」`);
  }

  async function pressKey(key) {
    await page.keyboard.press(key);
    await nextFrames();
  }

  async function clickNextFrame(label, expression) {
    const point = await labelPoint(label);
    await evalJs(`window.__clickFrame = new Promise((resolve) => {
      const signal = AbortSignal.timeout(3000);
      signal.addEventListener('abort', () => resolve(null), { once: true });
      document.querySelector('#game').addEventListener('pointerup', () => {
        requestAnimationFrame(() => resolve(${expression}));
      }, { once: true, signal });
    }); true`);
    await clickPoint(point);
    return evalJs('window.__clickFrame');
  }

  const waitHand = (ms = 15000) => waitAnimation('cog.handReady()', ms);

  async function selectCard(idx) {
    if (!await waitReady()) throw new Error('战斗指令还没法落地（输入锁 / 忙碌 / 面板挡着）');
    if (!await waitHand()) throw new Error('手牌没有停稳');

    // 选取不被邻牌遮挡的内点；悬停抬高后再确认一次归属。
    const findPoint = idx => {
      const h = cog.hots().find(h => h.label === 'card' && h.idx === idx);
      if (!h) return null;
      for (const fy of [0.5, 0.34, 0.66, 0.18, 0.82]) {
        for (let k = 0; k <= 24; k++) {
          const x = h.x + 4 + (h.w - 8) * (k / 24);
          const y = h.y + h.h * fy;
          if ([[0, 0], [-2, 0], [2, 0], [0, -2], [0, 2]].every(([dx, dy]) => {
            const t = cog.probe(x + dx, y + dy);
            return t?.label === 'card' && t.idx === idx;
          })) {
            return { ...cog.toScreen(x, y), lx: x, ly: y };
          }
        }
      }
    };
    for (let attempt = 0; attempt < 3; attempt++) {
      const p = await waitValue(findPoint, idx);
      if (!p) throw Error(`手牌里第 ${idx} 张找不到能点到的位置`);
      await page.mouse.move(p.x, p.y);
      await nextFrames();
      const now = await evalJs(`cog.probe(${p.lx}, ${p.ly})`);
      if (now?.label !== 'card' || now.idx !== idx) continue;
      const hit = await clickPoint(p);
      if (hit?.label !== 'card' || hit.idx !== idx) throw Error(`手牌 #${idx} 点击异常：${JSON.stringify(hit)}`);
      return;
    }
    throw Error(`手牌 #${idx} 悬停后位置归属变了`);
  }

  async function clickCard(idx) {
    await selectCard(idx);
    if (!await waitFor('submit-combo')) throw new Error('选牌之后不能提交');
    await clickLabel('submit-combo');
  }

  async function answerCardCorrectly(idx) {
    await clickCard(idx);
    if (!await waitFor('opt')) throw new Error('提交后没有出题');
    await clickLabel('opt', await S('cog.state.panel.view.answer'));
  }

  const waitReady = (ms = 15000) => waitAnimation('!cog.state.busy && !cog.locked() && cog.state.panel.k === "none"', ms);

  const hasButton = label => `cog.hots().some(h => h.label === ${JSON.stringify(label)})`;
  const waitFor = (label, ms = 20000) => waitAnimation(hasButton(label), ms);
  const waitGone = (label, ms = 3000) => waitAnimation('!' + hasButton(label), ms);

  /** Canvas 没有 DOM 文本节点，采集主画布实际绘制的文字和位置。 */
  const readCanvasText = (left = 280, right = 1320) => evalJs(`new Promise(resolve => {
    const ctx = document.querySelector('#game').getContext('2d');
    const original = ctx.fillText;
    const rows = [];
    ctx.fillText = function(value, x, y, ...rest) {
      if (x >= ${left} && x <= ${right}) rows.push({ value: String(value), x, y });
      return original.call(this, value, x, y, ...rest);
    };
    requestAnimationFrame(() => requestAnimationFrame(() => {
      ctx.fillText = original;
      resolve(rows);
    }));
  })`);

  async function waitCanvasText(label) {
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      const painted = await readCanvasText();
      if (painted.some(row => row.value === label)) return painted;
    }
    throw new Error('画面没有显示「' + label + '」');
  }

  async function checkSyncedAnswers(runIds, check) {
    const lib = await page.evaluateHandle(() => import('/src/core/library/index.ts'));
    const data = { lib, runIds };
    try {
      await page.waitForFunction(({ lib, runIds }) =>
        !lib.pendingAnswerEvents().some(row => runIds.includes(row.runId)), data, { polling: 100, timeout: 10000 });
      await page.evaluate(check, data);
    } finally { await lib.dispose(); }
  }

  function verifyAnswerOption(painted, label, value) {
    const mark = painted.find(row => row.value === label);
    if (!mark || !painted.some(row => row.value === value && row.y === mark.y && row.x < mark.x)) {
      throw new Error('「' + label + '」没有标在对应选项上：' + value);
    }
  }

  async function openEndlessDeck() {
    await clickLabel('topic:0');
    await clickLabel('topic:1');
    await clickLabel('下一步：组牌');
    if (!await waitFor('开始无尽测试')) throw new Error('没有打开默认牌组');
  }

  async function startEndless() {
    await openEndlessDeck();
    await clickLabel('开始无尽测试');
    if (!await waitFor('结束测试')) throw new Error('没有进入无尽测试');
  }

  const S = (path) => evalJs(`(${path})`);

  const waitAnimation = (condition, ms) => waitValue(`Boolean(${condition})`, undefined, ms);
  async function waitValue(predicate, arg, ms = 3000) {
    try {
      const handle = await page.waitForFunction(predicate, arg, { timeout: ms });
      try { return await handle.jsonValue(); }
      finally { await handle.dispose(); }
    } catch (error) {
      if (error.name === 'TimeoutError') return false;
      throw error;
    }
  }

  const setDesktopViewport = (width, height, deviceScaleFactor = 1) =>
    send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  async function scrollCanvas(deltaY) {
    const { x, y } = await evalJs('cog.toScreen(800, 400)');
    await send('Input.dispatchMouseEvent', {
      type: 'mouseWheel', x, y, deltaX: 0, deltaY, button: 'none', clickCount: 0,
    });
    await nextFrames();
  }

  return {
    URL_, send, evalJs, boot, step, continueWrong, nextFrames, clickPoint, clickLogical,
    labelPoint, clickLabel, pressKey, clickNextFrame, waitHand,
    selectCard, clickCard, answerCardCorrectly, waitReady, waitFor, waitGone, readCanvasText,
    waitCanvasText, verifyAnswerOption, checkSyncedAnswers, openEndlessDeck, startEndless, S, waitAnimation,
    setDesktopViewport, page, ...sounds({ evalJs, S, waitHand, waitFor, waitReady, clickCard, clickLabel, waitAnimation }), scrollCanvas
  };
}
