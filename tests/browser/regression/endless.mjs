export default async function ({
  evalJs, boot, step, waitAnimation, clickLabel, waitHand, clickCard, answerCardCorrectly, waitFor, waitGone,
  openEndlessDeck, startEndless, S
}) {
  await boot();
  await step('无尽测试：选主题、自选牌组、击杀后直接换敌、主动结束', async () => {
    await clickLabel('开始游戏');
    await clickLabel('mode:test');
    await openEndlessDeck();
    await clickLabel('返回');
    if (!await waitFor('下一步：组牌') || !await S('cog.state.panel.picks.length === 2')) {
      throw new Error('从组牌返回丢失测试范围');
    }
    await clickLabel('下一步：组牌');
    await clickLabel('test-remove:base:strike');
    if (!await waitGone('开始无尽测试')) throw new Error('未凑满牌组仍可开局');
    const add = (await S('cog.hots().map(h => h.label)')).find(label => label.startsWith('test-add:c'));
    if (!add) throw new Error('未展示可选知识卡');
    await clickLabel(add);
    await clickLabel('开始无尽测试');
    if (!await waitHand()) throw new Error('无尽没有直接进入战斗');
    const replace = add.slice('test-add:'.length);
    if (!await S(`cog.state.mode === 'test' && cog.state.endless.kills === 0 && !cog.state.map.length
      && cog.state.deck.includes(${JSON.stringify(replace)}) && cog.state.topics.length === 2
      && !cog.state.powers.length && cog.state.runQuestions.every(q => cog.state.topics.includes(q.topic))`)) {
      throw new Error('测试未使用所选主题或牌组');
    }
    const first = await S('cog.state.enemy.key');
    const hp = await S('cog.state.hp - 7');
    await evalJs(`cog.state.hp = ${hp}; cog.state.enemy.hp = 1; cog.state.hand[0] = "base:heavy"; true`);
    await answerCardCorrectly(0);
    if (!await waitAnimation('cog.state.endless.kills === 1', 6000) || !await waitHand()
        || !await S(`cog.state.hp === ${hp}
      && cog.state.enemy.key !== ${JSON.stringify(first)} && cog.state.panel.k === 'none'`)) {
      throw new Error('击杀后没有直接换敌，或生命被刷新');
    }

    await clickCard(0);
    if (!await waitFor('opt')) throw new Error('换敌后没有继续出题');
    const qid = await S('cog.state.panel.qid');
    await clickLabel('结束测试');
    await clickLabel('继续挑战');
    if (!await waitFor('opt') || await S('cog.state.panel.qid') !== qid) throw new Error('取消结束后没有恢复原题');
    await clickLabel('结束测试');
    await clickLabel('结束并结算');
    if (!await waitFor('再来一局') || !await S(`cog.state.panel.data.test.reason === 'quit'
      && cog.state.panel.data.test.kills === 1 && cog.state.panel.data.test.answered === 1
      && cog.state.panel.data.test.firstCorrect === 1`)) {
      throw new Error('主动结束的成绩不正确');
    }
  }, () => waitFor('回到首页'));

  await step('无尽测试：角色阵亡后自动结算', async () => {
    await clickLabel('再来一局');
    await clickLabel('mode:test');
    await startEndless();
    await evalJs(`cog.state.hp = 1; cog.state.turn = 2; cog.state.enemy.moves = [{ k: 'atk' }]; true`);
    if (!await waitHand() || !await waitFor('endturn')) throw new Error('无尽战斗没有进入玩家回合');
    await clickLabel('endturn');
    if (!await waitFor('回到首页') || !await S(`cog.state.panel.data.test.reason === 'dead'
      && cog.state.panel.data.test.kills === 0 && cog.state.panel.data.test.answered === 0`)) {
      throw new Error('阵亡后没有自动结算，或误记了成绩');
    }
    await clickLabel('回到首页');
  }, () => waitFor('开始游戏'));
}
