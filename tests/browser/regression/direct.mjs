import assert from 'node:assert/strict';

export default async function ({ URL_, boot, step, evalJs, selectCard, clickLabel, waitFor, waitAnimation, readCanvasText, S }) {
  const labels = async () => (await readCanvasText(0, 1600)).map(row => row.value);
  await boot(URL_ + '?dev=battle');
  await step('纯游戏局按选牌顺序直接结算，收牌后可继续操作', async () => {
    await evalJs(`(async () => {
      const { startGameOnlyRun, enterNode } = await import('/src/core/journey/run.ts');
      startGameOnlyRun();
      if (!enterNode('0:0')) throw Error('未进入第一场战斗');
      cog.state.hand = ['base:strike', 'base:guard', 'base:strike'];
      cog.state.stamina = 0;
      Object.assign(cog.state.enemy, { hp: 100, maxHp: 100, block: 0, mech: undefined });
    })()`);
    assert.ok(await waitFor('endturn'));
    assert.deepEqual(await S('cog.battleLayout().hud.progress'), { floor: 1 });
    assert.ok(!(await labels()).includes('未答'));
    await selectCard(1);
    await selectCard(0);
    assert.ok(await waitFor('submit-combo'));
    assert.ok((await labels()).includes('确认出牌'));
    await clickLabel('submit-combo');
    assert.ok(await waitAnimation('!cog.state.combo && cog.state.spentCards.length === 2'));
    assert.ok(await waitFor('endturn'));
    assert.deepEqual(await S('cog.state.spentCards'), ['base:guard', 'base:strike']);
    assert.equal(await S('cog.state.enemy.hp'), 96);
    assert.equal(await S('cog.state.runAnswers.length'), 0);
    assert.equal(await S('cog.state.panel.k'), 'none');
  });
  await step('纯游戏结算隐藏学习数据，再来一局保持免答', async () => {
    await evalJs(`import('/src/core/journey/report.ts').then(m => {
      cog.state.powers = ['lamp'];
      m.endRun(false);
    })`);
    assert.ok(await waitFor('再来一局'));
    const text = await labels();
    assert.ok(text.includes('牌组张数') && text.includes('宝物数量'));
    assert.ok(!text.some(t => /正确率|作答|错题|经验|成长档案/.test(t)));
    assert.ok(await S('!cog.hots().some(h => ["导出错题", "查看成长档案"].includes(h.label))'));
    await clickLabel('宝物');
    assert.ok(await waitFor('查看宝物详情'));
    await clickLabel('返回');
    assert.ok(await waitFor('再来一局'));
    assert.equal(await S('cog.state.panel.k'), 'report');
    await clickLabel('再来一局');
    assert.ok(await waitAnimation('cog.state.screen === "map" && cog.state.cardPlay === "direct"'));
  });
}
