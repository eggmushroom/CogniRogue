export default async function ({
  URL_, send, evalJs, boot, step, continueWrong, nextFrames, clickLabel, waitHand,
  selectCard, clickCard, waitReady, waitFor, S
}) {
  await boot(URL_ + '?dev=battle');
  await step('万页齐鸣：选入队列保持当前伤害，结算与卡面一致', async () => {
    await evalJs(`cog.state.hand[0] = 'c102';
      cog.state.drawnThisBattle = 5;
      Object.assign(cog.state.enemy, { hp: 999, maxHp: 999, block: 0, mech: undefined });`);
    if (!await waitHand()) throw new Error('手牌没有落位');
    const hits = () => S('cog.battleLayout().cards.find(c => c.idx === 0)?.hits?.join()');
    if (await hits() !== '5,5,5,5') throw new Error('手牌没有显示已累计的抽牌加成');
    await selectCard(0);
    if (!await waitHand() || await hits() !== '5,5,5,5') throw new Error('排队错误地重置了抽牌加成');
    await clickLabel('submit-combo');
    if (!await waitFor('opt')) throw new Error('万页齐鸣没有出题');
    await clickLabel('opt', await S('cog.state.panel.view.answer'));
    if (!await waitReady()) throw new Error('万页齐鸣未完成结算');
  }, () => S('cog.state.enemy.hp === 979'));

  await boot(URL_ + '?dev=battle');
  await step('答题框居中，长代码题可滚动到选项并作答', async () => {
    await clickCard(0);
    if (!await waitFor('opt')) throw new Error('没有出题');
    const checkCentered = async () => {
      const g = await S('cog.quiz().geom');
      if (g.x + g.w / 2 !== 800 || g.y + g.h / 2 !== 450) {
        throw new Error('答题框没有居中：' + JSON.stringify(g));
      }
    };
    await checkCentered();
    await evalJs(`(() => {
      const p = cog.state.panel;
      const fence = String.fromCharCode(96).repeat(3);
      const code = [fence + 'js', ...Array.from({ length: 28 }, (_, i) => '  console.log(' + i + ');'), fence].join('\\n');
      p.q = { ...p.q, q: '**输出是什么？**\\n' + code, explain: code };
    })()`);
    await nextFrames();
    await checkCentered();
    const v = await S('cog.state.panel.view');
    if (await S('cog.hots().some(h => h.label === "opt")')) throw new Error('不可见选项仍可点击');
    const pt = await S(`(() => {
      const thumb = cog.hots().find(h => h.label === 'scroll:quiz-body');
      return thumb && cog.toScreen(thumb.x + thumb.w / 2, thumb.y + thumb.h / 2);
    })()`);
    if (!pt) throw new Error('长代码题没有滚动滑块');
    const bottom = await S('cog.quiz().optionBottom');
    const end = await S(`cog.toScreen(cog.quiz().geom.x, ${bottom - 1})`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: end.y, button: 'left', buttons: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: end.y, button: 'left', clickCount: 1 });
    await nextFrames();
    const options = await S('cog.hots().filter(h => h.label === "opt")');
    if (options.length !== v.options.length || options.some((h) => h.y + h.h > bottom)) {
      throw new Error('长代码题滚动后选项不可达，或热区越过内容区：' + JSON.stringify({ options, expected: v.options.length, pt }));
    }
    await clickLabel('opt', (v.answer + 1) % v.options.length);
    await continueWrong();
    if (!await waitReady()) throw new Error('滚动答题后没有自动回到战斗');
  }, async () => (await S('cog.lastAnswer()?.right')) === false);
}
