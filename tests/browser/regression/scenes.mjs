export default async function ({
  URL_, evalJs, boot, step, nextFrames, clickLabel, waitHand, answerCardCorrectly, setDesktopViewport
}) {
  let victoryTransition;
  await boot(URL_ + '?dev=battle');
  await step('击败敌人 → 最后一击与退场播完后才显示奖励', async () => {
    if (!await waitHand()) throw new Error('手牌一直没落位');
    await evalJs(`(() => {
      const G = cog.state;
      G.hand[0] = 'base:strike';
      G.enemy.hp = 1;
      G.enemy.block = 0;
      G.node.type = 'fight';
    })()`);
    const transition = evalJs(`new Promise((resolve, reject) => {
      const frames = [];
      const deadline = performance.now() + 12000;
      const tick = () => {
        const v = cog.victory();
        if (v.exit !== null) {
          frames.push(v.exit);
          if (v.exit < 1 && (cog.state.screen !== 'battle' || cog.state.panel.k !== 'none')) {
            reject(new Error('奖励在敌人退场前覆盖了战场'));
            return;
          }
        }
        const cards = cog.hots().filter((h) => h.label === 'rewardcard').length;
        if (cog.state.panel.k === 'reward' && cards > 0) {
          resolve({ panel: cog.state.panel.k, frames, cards });
        } else if (performance.now() > deadline) {
          reject(new Error('击败敌人后没有进入奖励面板'));
        } else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })`);
    await answerCardCorrectly(0);
    victoryTransition = await transition;
  }, async () => {
    const v = victoryTransition;
    if (v.panel !== 'reward' || !v.cards || v.frames.length < 2 || v.frames.at(-1) <= v.frames[0]) {
      throw new Error(JSON.stringify(v));
    }
    return true;
  });

  await step('五幕战场 → 按幕换景，答题保留幕景，返回首页换成前厅', async () => {
    // 取队列、立绘和面板之外的布景像素；不把手牌随机性算进场景签名。
    const sample = (xs) => evalJs(`(async () => {
      const { VW, VH } = await import('/src/gfx/canvas.ts');
      const captureFrame = cog.capture;
      const canvas = document.createElement('canvas');
      canvas.width = VW;
      canvas.height = VH;
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      captureFrame(ctx);
      return JSON.stringify([132, 318, 468, 583].map(y =>
        ${JSON.stringify(xs)}.map(x => Array.from(ctx.getImageData(x, y, 1, 1).data))));
    })()`);
    const aligned = () => evalJs(`(() => {
      const layers = document.querySelectorAll('.game-backdrop');
      if (layers.length !== 1) return false;
      const box = layers[0].getBoundingClientRect();
      const a = cog.toScreen(0, 0);
      const b = cog.toScreen(1600, 900);
      return box.left === 0 && box.top === 0 && box.right === innerWidth && box.bottom === innerHeight
        && getComputedStyle(layers[0]).objectFit === 'cover'
        && Math.abs((b.x - a.x) / 1600 - (b.y - a.y) / 900) < 0.001
        && document.elementFromPoint(0, 0)?.id === 'game'
        && document.elementFromPoint(innerWidth - 1, innerHeight - 1)?.id === 'game';
    })()`);
    const prints = new Set();
    for (let stage = 1; stage <= 5; stage++) {
      await boot(URL_ + '?dev=battle&stage=' + stage);
      if (!await evalJs(`cog.state.screen === 'battle' && cog.state.stage === ${stage}`)) {
        throw new Error('预览未进入第 ' + stage + ' 幕战斗');
      }
      if (!await aligned()) throw new Error('背景尺寸、层级或点击穿透不正确');
      prints.add(await sample([118, 490, 911, 1460]));
    }
    if (prints.size !== 5) throw new Error('不同幕复用了同一张战场背景');

    const questionPrints = new Set();
    for (const stage of [1, 4]) {
      await boot(URL_ + '?dev=question&stage=' + stage);
      if (!await evalJs(`cog.state.stage === ${stage} && cog.state.panel.k === 'question'`)) {
        throw new Error('未在第 ' + stage + ' 幕进入答题');
      }
      questionPrints.add(await sample([1460, 1540]));
    }
    if (questionPrints.size !== 2) throw new Error('答题时丢失了所在幕的战场背景');

    await setDesktopViewport(1100, 950, 2);
    await nextFrames(3);
    if (!await aligned()) throw new Error('缩放窗口后战斗背景没有覆盖视口');
    if (!await evalJs(`(() => {
      const c = document.querySelector('#game');
      const ctx = c.getContext('2d');
      const left = ctx.getImageData(1, 8, 1, 1).data;
      const right = ctx.getImageData(c.width - 2, 8, 1, 1).data;
      return left[3] === 255 && left.every((value, i) => value === right[i]);
    })()`)) throw new Error('缩放窗口后常驻顶栏没有贴在视口顶部');
    await evalJs(`Object.assign(cog.state, { screen: 'title', panel: { k: 'none' } }); true`);
    if (!await evalJs(`(async () => {
      const { titleBackdrop } = await import('/src/gfx/stage-backdrop.ts');
      const title = titleBackdrop();
      // Vite may load a timestamped copy of the module after an edit. Compare the image it draws.
      const sample = (canvas) => canvas.getContext('2d').getImageData(700, 270, 32, 32).data;
      const expected = sample(title);
      const deadline = performance.now() + 3000;
      while (performance.now() < deadline) {
        const backdrop = document.querySelector('.game-backdrop');
        if (backdrop && sample(backdrop).every((value, i) => value === expected[i])) return true;
        await new Promise(requestAnimationFrame);
      }
      return false;
    })()`)) throw new Error('返回首页后没有切换到前厅背景');
    if (!await aligned()) throw new Error('前厅背景没有覆盖视口');
    await clickLabel('设置');
    if (!await evalJs("cog.state.panel.k === 'settings'")) throw new Error('窄窗口内设置按钮点击错位');
  });
}
