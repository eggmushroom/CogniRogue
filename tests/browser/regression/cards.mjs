export default async function ({
  URL_, send, evalJs, boot, step, continueWrong, nextFrames, clickLabel, waitHand,
  selectCard, waitReady, waitFor, S
}) {
  await boot(URL_ + '?dev=battle');
  await step('战斗操作区：顶栏牌组、左右牌堆和右侧回合按钮可用', async () => {
    if (!await waitReady() || !await waitHand()) throw new Error('战斗未就绪');
    const checkControls = (queued) => S(`(() => {
      const { topbar, controls } = cog.battleLayout().hud;
      const find = label => cog.hots().find(h => h.label === label);
      const matches = (label, box) => {
        const h = find(label);
        return h && ['x', 'y', 'w', 'h'].every(k => h[k] === box[k]);
      };
      const { draw, discard, deck, stamina, end, submit } = controls;
      return matches('draw-pile', draw) && matches('discard-pile', discard)
        && matches('deck', deck) && deck.y - topbar.y === 12 && topbar.y + topbar.h - deck.y - deck.h === 12
        && deck.x > topbar.x + topbar.w / 2 && deck.x + deck.w < topbar.x + topbar.w
        && draw.x < topbar.w / 4 && discard.x > 3 * topbar.w / 4 && draw.y === discard.y
        && draw.y - (stamina.y + stamina.r) === 12 && discard.y - (end.y + end.h) === 12
        // 出牌和结束回合共用右下角这一个按钮，同一时刻只该有一个热区。
        && (${queued} ? matches('submit-combo', submit) && !find('endturn')
          : matches('endturn', end) && !find('submit-combo'));
    })()`);
    if (!await checkControls(false)) throw new Error('战斗进场时四角操作区未按新布局呈现');
    await selectCard(0);
    if (!await waitFor('submit-combo') || !await checkControls(true)) throw new Error('选牌后提交连招热区错误');
    await clickLabel('draw-pile');
    if (!await S('cog.state.panel.k === "pile" && cog.state.panel.kind === "draw"')) throw new Error('抽牌堆按钮没有打开牌堆');
    await clickLabel('×');
    if (!await waitFor('discard-pile')) throw new Error('关闭抽牌堆后未回到战斗');
    await clickLabel('discard-pile');
    if (!await S('cog.state.panel.k === "pile" && cog.state.panel.kind === "discard"')) throw new Error('右侧弃牌堆未打开');
    await clickLabel('×');
    if (!await waitFor('deck')) throw new Error('关闭弃牌堆后顶栏牌组未恢复');
    await clickLabel('deck');
    if (!await S('cog.state.panel.k === "deck"')) throw new Error('顶栏牌组按钮未打开');
  });

  await boot(URL_ + '?dev=synergy');
  await step('卡面数字：压书石加成逐段显示，倍率和追加次数独立高亮', async () => {
    await evalJs("cog.state.powers.push('press'); cog.state.hand = ['c94', 'c85', 'c97', 'c93', 'c89', 'c22']");
    if (!await waitHand()) throw new Error('手牌未落位');
    const observed = await evalJs(`(async () => {
      const { C } = await import('/src/gfx/theme.ts');
      const ctx = document.querySelector('#game').getContext('2d');
      const fillText = ctx.fillText;
      const text = [];
      ctx.fillText = function (value, ...args) {
        text.push([value, this.fillStyle, this.font]);
        return fillText.call(this, value, ...args);
      };
      try {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      } finally {
        ctx.fillText = fillText;
      }
      const want = [
        ['4×5', C.numDmg], ['×2', C.numRule], ['+1', C.numRule], ['+2', C.numRule],
        ['8', C.numBlk], ['1', C.numDraw], ['6', C.numHeal], ['2', C.numCost],
      ];
      return want.filter(([value, color]) => !text.some(([v, c, f]) =>
        v === value && c === color && (f.startsWith('bold ') || f.startsWith('700 '))))
        .map(([v]) => v);
    })()`);
    if (observed.length) throw new Error('数值缺少高亮：' + observed.join('、'));
  });

  // 换序、伤害和格挡结算由 rules/synergy 检查；这里只验排队和发动时实际画出的数值。
  for (const { ids, miss, value, stale } of [
    { ids: ['c85', 'c97', 'c93', 'c94'], value: '6×6', stale: ['3×5'] },
    { ids: ['c85', 'c97', 'c94'], miss: 0, value: '3×6', stale: ['6×6', '3×5'] },
    { ids: ['c00', 'c85', 'c02', 'c96'], value: '32', stale: [] },
  ]) {
    await boot(URL_ + '?dev=synergy');
    const target = ids.at(-1);
    await step(`联动：排队不提示预估，${target} 发动时显示 ${value}`, async () => {
      await evalJs(`cog.state.hand = ${JSON.stringify(ids)}`);
      for (const i of ids.keys()) await selectCard(i);
      if (!await waitHand()) throw Error('队列未落位');
      const card = await S(`cog.battleLayout().cards.find(c => c.order === ${ids.length - 1})`);
      const point = await S(`cog.toScreen(${card.x}, ${card.y})`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      await nextFrames();
      if (await S('cog.battleLayout().hud.tooltip')) throw Error('队列悬停不应显示联动预估');

      // 只记录目标牌发动期间的绘制，不能拿结算后的内部数值代替卡面。
      await evalJs(`(() => {
        const ctx = document.querySelector('#game').getContext('2d');
        const original = ctx.fillText;
        const seen = new Set();
        window.__finishComboFace = () => { ctx.fillText = original; return [...seen]; };
        ctx.fillText = function (text, ...args) {
          const line = cog.state.combo;
          if (line?.phase === 'effect' && line.cards[line.at]?.id === '${target}') seen.add(text);
          return original.call(this, text, ...args);
        };
      })()`);
      await clickLabel('submit-combo');
      for (const i of ids.keys()) {
        if (!await waitFor('opt')) throw Error('连招缺少第 ' + (i + 1) + ' 题');
        const answer = await S('cog.state.panel.view.answer');
        await clickLabel('opt', i === miss ? (answer === 0 ? 1 : 0) : answer);
        if (i === miss) await continueWrong();
      }
      if (!await waitReady()) throw Error('联动没有结算完');
      const face = await S('window.__finishComboFace()');
      if (!face.includes(value) || stale.some(text => face.includes(text))) {
        throw Error('发动时卡面数值不符：' + face.join('、'));
      }
    });
  }
}
