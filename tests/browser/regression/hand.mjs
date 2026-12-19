export default async function ({
  URL_, send, evalJs, boot, step, nextFrames, clickLogical, clickLabel, waitHand, selectCard, waitReady,
  waitFor, waitGone, S, waitAnimation
}) {
  await boot(URL_ + '?dev=links');
  await step('战斗说明只在悬停时显示，待出牌不挡点击，排队后可直接撤回或答题', async () => {
    const move = async (x, y) => {
      const point = await S(`cog.toScreen(${x}, ${y})`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      await nextFrames(2);
      return S('cog.battleLayout().hud.tooltip');
    };
    if (!await waitHand() || !await waitReady()) throw new Error('战斗未就绪');
    const { controls, queue } = (await S('cog.battleLayout()')).hud;
    if (await move(queue.x, 440)) throw new Error('没有悬停仍显示说明');
    const endHint = await move(controls.end.x + 20, controls.end.y + 20);
    if (endHint?.title || !endHint?.detail.includes('敌人行动')) throw new Error('结束回合只应提示操作后果');
    if (await move(queue.x, queue.y) || await S(`cog.probe(${queue.x}, ${queue.y})`)) {
      throw new Error('空出牌区出现悬停提示或点击热区');
    }
    const pile = await move(controls.draw.x + 20, controls.draw.y + 20);
    const stamina = await move(controls.stamina.x, controls.stamina.y);
    if (pile?.title !== '抽牌堆' || stamina?.title !== '体力' || await move(queue.x, 440)) {
      throw new Error('牌堆、体力说明没有按悬停出现和消失');
    }
    const first = await S('cog.battleLayout().cards[0]');
    const handHint = await move(first.x - first.w / 2 + 24, first.y - first.h / 2 + 42);
    if (handHint) throw new Error('手牌上不应出现重复牌面说明：' + JSON.stringify(handHint));
    await selectCard(0);
    if (!await waitHand() || !await waitFor('submit-combo')) throw new Error('选牌后缺少答题入口');
    const queued = await S('cog.battleLayout().cards[0]');
    if (await move(queue.x, queue.y)) throw new Error('排队牌悬停不应弹出额外说明');
    const preview = await S('cog.battleLayout().cards[0]');
    const foot = preview.y + preview.h / 2 - 6;
    if (foot <= queued.y + queued.h / 2) throw new Error('队列牌没有向下展开');
    if (await move(queue.x, foot)) throw new Error('展开部分不应弹出额外说明');
    if (!await S(`cog.probe(${queue.x}, ${foot})?.idx === 0`)) throw new Error('展开部分没有维持撤回热区');
    await clickLogical(queue.x, foot);
    if (!await waitGone('submit-combo') || !await S('cog.state.selected.length === 0')) throw new Error('点击队列卡没有撤回');
    await selectCard(0);
    await clickLabel('submit-combo');
    if (!await waitFor('opt') || !await S('cog.state.panel.k === "question" && !cog.battleLayout().hud.tooltip')) {
      throw new Error('无法进入答题，或答题时仍残留战斗提示');
    }
  });

  await boot(URL_ + '?dev=battle');
  await step('八张手牌：底部扇形、逐张上浮到同一高度，外侧牌仍能点击', async () => {
    await evalJs(`cog.state.hand = Array(8).fill('base:guard'); cog.state.block = cog.state.enemy.block = 6`);
    const move = async (x, y) => {
      const p = await S(`cog.toScreen(${x}, ${y})`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p });
      await nextFrames(2);
    };
    await move(800, 400);
    if (!await waitReady() || !await waitHand()) throw new Error('八张手牌尚未就绪');
    // 可点击不等于绘制已经静止；用连续两帧相同的布局作为移出后的归位基准。
    const { cards, heroX, hud: { hpTop, hpY, status } } = await evalJs(async () => {
      const deadline = performance.now() + 3000;
      let previous;
      do {
        await new Promise(requestAnimationFrame);
        const layout = cog.battleLayout();
        const current = JSON.stringify(layout.cards);
        if (current === previous) return layout;
        previous = current;
      } while (performance.now() < deadline);
      throw new Error('手牌布局没有停止变化');
    });
    const left = cards[0], middle = cards[3], right = cards.at(-1);
    if (cards.length !== 8 || !(left.rotation < -0.1 && right.rotation > 0.1)
        || Math.abs(left.y - right.y) > 1 || left.y - middle.y < 25) {
      throw new Error('手牌没有在底部对称扇开：' + JSON.stringify(cards));
    }
    if (!await S('cog.hots().filter(h => h.label === "card").every(h => h.y + h.h <= 900.01)')) {
      throw new Error('手牌热区溢出了底部画幅');
    }
    const topOf = ({ y, w, h, rotation }) => y - (w * Math.abs(Math.sin(rotation)) + h * Math.cos(rotation)) / 2;
    if (cards.some(card => topOf(card) < 2 * hpY - hpTop + 8)) throw new Error('静止手牌遮住血条');
    if (left.y + left.h / 2 <= 900 || right.y + right.h / 2 <= 900) throw new Error('扇形两端未收进画幅底部');
    // 横扫所有槽位。两侧起点低，需要比中间牌多抬一些才能到同一高度。
    let focusY;
    for (const [i, home] of cards.entries()) {
      await move(home.x, home.y);
      if (!await waitAnimation(`cog.battleLayout().cards[${i}].rotation === 0`)) throw new Error(`第 ${i + 1} 张牌没有转正`);
      const shown = await S('cog.battleLayout().cards');
      const pose = shown[i];
      focusY ??= pose.y;
      if (pose.x !== home.x || topOf(home) - topOf(pose) < 60 || Math.abs(pose.y - focusY) > 0.5 || Math.abs(pose.w / home.w - 1.3) > 0.005) {
        throw new Error(`第 ${i + 1} 张悬停牌的高度或缩放不一致：${JSON.stringify(pose)}`);
      }
      if ((i === 0 && shown[1].x <= cards[1].x) || (i === 7 && shown[6].x >= cards[6].x)) {
        throw new Error('相邻手牌没有给放大的牌让位');
      }
      if (topOf(pose) < status.y + status.size / 2 + 8 || pose.y + pose.h / 2 > 900) {
        throw new Error('悬停牌遮住了状态或牌底被裁切：' + JSON.stringify(pose));
      }
      if (i === 0) {
        const x = heroX + status.dx;
        await move(x, status.y);
        if (!await S('cog.battleLayout().hud.tooltip')) {
          throw new Error('从左侧手牌移至护盾图标时没有显示状态提示');
        }
      }
      if (home === middle) {
        const blankY = 897;
        await move(middle.x, blankY);
        if (await S(`cog.probe(${middle.x}, ${blankY})?.label === 'card'`)) throw new Error('手牌下方空白处仍然可以选牌');
      }
    }
    await move(800, 400);
    if (!await waitAnimation(`(() => {
      const now = cog.battleLayout().cards, home = ${JSON.stringify(cards)};
      return now.length === home.length && now.every((c, i) => c.idx === home[i].idx
        && c.x === home[i].x && c.y === home[i].y && c.w === home[i].w && c.h === home[i].h
        && c.rotation === home[i].rotation);
    })()`)) throw new Error('移开鼠标后，手牌没有恢复原来的扇形');
    await selectCard(0);
    await selectCard(7);
    if (!await S('cog.state.selected.join() === "0,7"')) throw new Error('两侧手牌的实际选中顺序错误');
  });

  await boot(URL_ + '?dev=battle');
  await step('战斗 HUD：左上增益、护盾蓝边、状态层数随值更新，悬停才显示说明', async () => {
    if (!await waitReady()) throw new Error('战斗画面没有解锁');
    const layout = await S('cog.battleLayout()');
    const { power, status, hpY, hpTop, topbar } = layout.hud;
    const move = async (x, y) => {
      const point = await S(`cog.toScreen(${x}, ${y})`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      await nextFrames(2);
      return S('cog.battleLayout().hud.tooltip');
    };
    if (!await S("cog.state.mode === 'study' && cog.state.powers.join() === 'syllabus,paperweight'")
        || (await move(power.x, power.y))?.title !== '课表') {
      throw new Error('默认战斗预览未展示学习模式的初始增益');
    }
    await evalJs(`Object.assign(cog.state, { block: 10, powers: ['lamp'] });
      Object.assign(cog.state.enemy, { block: 7, mech: 'thorns', dmg: cog.state.enemy.baseDmg + 4 })`);
    await nextFrames(2);
    const blueFrame = (cx) => S(`(async () => {
      // 半透明护盾光的 RGB 不能当作屏幕上的颜色；取合成后的像素。
      const { VW, VH } = await import('/src/gfx/canvas.ts');
      const captureFrame = cog.capture;
      const canvas = document.createElement('canvas');
      canvas.width = VW;
      canvas.height = VH;
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      captureFrame(ctx);
      const x = Math.floor(${cx});
      const y = Math.floor(${hpTop - 2});
      const pixels = ctx.getImageData(x, y - 2, 1, 5).data;
      return [0, 4, 8, 12, 16].some(i => pixels[i + 2] > 170 && pixels[i + 2] > pixels[i] + 32);
    })()`);
    if (power.x >= 100 || power.y <= topbar.y + topbar.h || power.y >= topbar.y + topbar.h + 60
        || (await move(power.x, power.y))?.title !== '长明灯') {
      throw new Error('增益没有在左上角正常悬停');
    }
    if (status.y <= hpY || !await blueFrame(layout.heroX) || !await blueFrame(layout.enemyX)) {
      throw new Error('有格挡时双方血量条没有蓝色外圈，或图标不在血条下方');
    }
    const player = await move(layout.heroX + status.dx, status.y);
    const enemy = await move(layout.enemyX + status.dx, status.y);
    const thorns = await move(layout.enemyX + status.dx + status.step, status.y);
    const buff = await move(layout.enemyX + status.dx + status.step * 2, status.y);
    if (player?.title !== '护盾' || player.layers !== 10 || enemy?.title !== '护盾' || enemy.layers !== 7
        || thorns?.title !== '反伤' || buff?.title !== '强化' || buff.layers !== 4) {
      throw new Error('状态图标或层数错误：' + JSON.stringify({ player, enemy, thorns, buff }));
    }
    await evalJs('cog.state.block = 0; cog.state.enemy.block = 0');
    await nextFrames(2);
    if (await blueFrame(layout.heroX) || await blueFrame(layout.enemyX)
        || await move(layout.heroX + status.dx, status.y)
        || (await move(layout.enemyX + status.dx, status.y))?.title !== '反伤'
        || await move(layout.axis, hpY)) {
      throw new Error('护盾耗尽后边框或图标未消失，或说明不是仅悬停显示');
    }
  });
}
