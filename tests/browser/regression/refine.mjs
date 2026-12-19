import assert from 'node:assert/strict';

export default async function ({
  URL_, evalJs, boot, step, clickLabel, scrollCanvas, waitFor, waitGone, waitCanvasText, S
}) {
  const picks = () => S("cog.hots().filter(h => h.label === 'pick').map(h => h.idx)");
  await boot(URL_ + '?dev=rest');
  await step('营地精炼：每份副本各一格，预览可取消，确认只改选中的一张', async () => {
    await clickLabel('精炼一张卡');
    if (!await waitFor('pick')) throw Error('精炼面板没有可选牌');
    const deck = await S('cog.state.deck');
    const slots = await picks();
    assert.deepEqual(slots.toSorted((a, b) => a - b), deck.map((_, i) => i), '每张牌都应有独立入口');
    if (await S("cog.hots().some(h => h.label === '确认精炼')")) throw Error('列表不应显示确认按钮');

    await clickLabel('pick');
    if (!await waitFor('确认精炼')) throw Error('点牌后没有进入预览');
    assert.deepEqual(await S('cog.state.deck'), deck, '预览不应修改牌组');
    await clickLabel('返回');
    if (!await waitGone('确认精炼') || !await waitFor('pick')) throw Error('取消预览未返回列表');
    assert.deepEqual(await picks(), slots, '取消后应保留所有候选');
    assert.deepEqual(await S('cog.state.deck'), deck, '取消不应修改牌组');

    await clickLabel('pick');
    await clickLabel('确认精炼');
    const idx = slots[0];
    assert.deepEqual(await S('cog.state.deck'), deck.with(idx, deck[idx] + '+'), '只能精炼选中的副本');
    if (!await waitFor('node')) throw Error('精炼后没有返回地图');
  });

  await boot(URL_ + '?dev=rest');
  await step('精炼面板：滚动找到后排的回锋连缀，只精炼未精炼副本', async () => {
    const idx = await evalJs(`(() => {
      const target = cog.pack.cards.find(c => c.id === 'c107');
      const earlier = cog.pack.cards.filter(c => c.name.localeCompare(target.name) < 0).slice(0, 18);
      cog.state.deck = [...earlier.map(c => c.id), target.id, target.id + '+'];
      cog.state.powers = ['press'];
      return earlier.length;
    })()`);
    await clickLabel('精炼一张卡');
    if (!await waitFor('pick')) throw new Error('精炼面板没有打开');
    if ((await picks()).includes(idx)) throw new Error('测试牌应在第一屏之外');
    if (await S("cog.hots().some(h => ['上一屏', '下一屏'].includes(h.label))")) throw new Error('精炼列表仍有分页按钮');
    await scrollCanvas(2400);
    const second = await picks();
    if (!second.includes(idx) || second.includes(idx + 1)) throw new Error('候选没有区分普通和已精炼副本');
    await clickLabel('pick', second.indexOf(idx));
    if ((await S('cog.state.panel.pick')) !== idx) throw new Error('预览没选中回锋连缀');
    await clickLabel('返回');
    if (!await waitFor('pick') || !(await picks()).includes(idx)) throw new Error('退出预览后没有保留画面位置');
    await scrollCanvas(-2400);
    if ((await picks()).includes(idx)) throw new Error('向上滚动没有回到开头');
    await scrollCanvas(2400);
    await clickLabel('pick', (await picks()).indexOf(idx));
    await clickLabel('确认精炼');
    if (!(await evalJs(`cog.state.deck.slice(${idx}).every(id => id === 'c107+')`))) {
      throw new Error('确认精炼后回锋连缀没有升级');
    }
  }, async () => (await S('cog.state.panel.k')) === 'none');

  await boot(URL_ + '?dev=rest');
  await step('遗忘面板：只有精炼副本的牌名带 + 号', async () => {
    await evalJs(`cog.state.deck = ['c107', 'c107+', 'base:strike', 'base:guard', 'base:heavy']`);
    await clickLabel('遗忘');
    if (!await waitFor('pick')) throw new Error('没有打开遗忘列表');
    const name = await S(`cog.pack.cards.find(c => c.id === 'c107').name`);
    const painted = await waitCanvasText(name);
    const slots = await S(`cog.hots().filter(h => h.label === 'pick' && (h.idx === 0 || h.idx === 1))`);
    if (slots.length !== 2) throw new Error('普通和精炼副本应各占一格');
    for (const slot of slots) {
      const title = slot.idx === 1 ? name + '+' : name;
      if (!painted.some(({ value, x, y }) => value === title
        && x > slot.x && x < slot.x + slot.w && y > slot.y && y < slot.y + slot.h)) {
        throw new Error(`遗忘列表第 ${slot.idx + 1} 张未显示 ${title}`);
      }
    }
  }, async () => (await S('cog.state.panel.mode')) === 'rm');
}
