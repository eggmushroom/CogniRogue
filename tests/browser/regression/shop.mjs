export default async function ({
  URL_, boot, step, nextFrames, clickLogical, clickLabel, waitFor, S, PURCHASE_MS, watchSounds,
  expectOnlyBattleSounds
}) {
  await boot(URL_ + '?dev=shop');
  await step('商店：点击卡面直接购买，已售商品不能从标价重买', async () => {
    if (!await waitFor('离开商店') || await S('cog.state.panel.browsing')) throw new Error('进店没有先显示商人');
    if (await S("cog.hots().some(h => h.label === '购买')")) throw new Error('进店时出现了独立购买按钮');
    await clickLabel('查看商品');
    if (!await waitFor('购买')) throw new Error('商店没有可购买商品');
    if (await S("cog.hots().some(h => h.label === '查看商品')")) throw new Error('货架展开时仍可点击商人');
    await watchSounds();
    const buy = await S("cog.hots().find(h => h.label === '购买')");
    const card = await S(`cog.probe(${buy.x + buy.w / 2}, ${buy.y - 80})`);
    if (card?.label !== '商店卡牌' || card.idx !== buy.idx) throw new Error('卡面和标价没有对应同一商品');
    const before = await S(`(() => {
      const { panel, gold, deck, node } = cog.state;
      const offer = panel.offers.find(o => o.k === 'card' && o.price <= gold);
      return { gold, length: deck.length, offer, r: node.r, i: node.i };
    })()`);
    await clickLogical(buy.x + buy.w / 2, buy.y - 80);
    await expectOnlyBattleSounds(PURCHASE_MS);
    if (!await S(`cog.state.gold === ${before.gold - before.offer.price}
      && cog.state.deck.length === ${before.length + 1}
      && cog.state.deck.at(-1) === ${JSON.stringify(before.offer.id)}
      && cog.state.panel.offers.some(o => o.id === ${JSON.stringify(before.offer.id)} && o.sold)
      && cog.state.panel.notice.endsWith('已加入牌组')`)) {
      throw new Error('购买没有正确扣款、入牌组或标记售出');
    }
    await clickLogical(buy.x + buy.w / 2, buy.y + buy.h / 2);
    if (await S('cog.state.deck.length') !== before.length + 1) throw new Error('售出的牌可以重复购买');
    await expectOnlyBattleSounds(PURCHASE_MS);
    await clickLabel('返回商人');
    if (!await waitFor('离开商店') || await S('cog.state.panel.browsing')) throw new Error('没有返回商人');
    await clickLabel('查看商品');
    if (!await waitFor('返回商人') || !await S(`cog.state.panel.offers.some(o => o.id === ${JSON.stringify(before.offer.id)} && o.sold)`)) {
      throw new Error('重新打开货架后库存发生刷新');
    }
    await clickLabel('返回商人');
    if (!await waitFor('离开商店')) throw new Error('商人按钮未在货架收起后恢复');
    await clickLabel('离开商店');
    if (!await S(`cog.state.panel.k === 'none' && cog.state.screen === 'map'
      && cog.state.pos.r === ${before.r} && cog.state.pos.i === ${before.i}`)) {
      throw new Error('点击离开商店后没有完成节点');
    }
    const snap = await S(`JSON.parse(localStorage.getItem(
      Object.keys(localStorage).find(k => /^cognirogue\\.run\\.v\\d+$/.test(k))
    ))`);
    if (snap?.gold !== before.gold - before.offer.price || snap?.deck.at(-1) !== before.offer.id) {
      throw new Error('金币与新卡没有一起保存');
    }
  });

  await boot(URL_ + '?dev=shop');
  await step('宝物：购买藏书票、返回原库存、离店后在宝物列表查看', async () => {
    await clickLabel('查看商品');
    if (!await waitFor('购买宝物')) throw new Error('商店没有可购买宝物');
    await watchSounds();
    const before = await S(`(() => {
      const { panel, deck, powers, node } = cog.state;
      const relics = panel.offers.filter(o => o.k === 'relic');
      const price = relics[0].price;
      const first = panel.offers.findIndex(o => o.k === 'relic');
      const ex = panel.offers.findIndex(o => o.id === 'exlibris');
      if (ex >= 0) [panel.offers[first], panel.offers[ex]] = [panel.offers[ex], panel.offers[first]];
      else panel.offers[first] = { k: 'relic', id: 'exlibris', price };
      cog.state.gold = price * 2;
      return { gold: cog.state.gold, price, deck: deck.length, powers: powers.length, key: node.key,
        ids: panel.offers.map(o => o.id).join(',') };
    })()`);
    await nextFrames(2);
    const relic = await S("cog.hots().find(h => h.label === '购买宝物')");
    for (const dy of [59, 17]) {
      const item = await S(`cog.probe(${relic.x + relic.w / 2}, ${relic.y - dy})`);
      if (item?.label !== '商店宝物' || item.idx !== relic.idx) throw new Error('宝物图标、名称和标价没有对应同一商品');
    }
    await clickLogical(relic.x + relic.w / 2, relic.y - 59);
    await expectOnlyBattleSounds(PURCHASE_MS); // 商店宝物只响交易声，不叠加掉落提示。
    if (!await S(`cog.state.panel.k === 'cardget' && cog.state.panel.returnShop.k === 'shop'
      && cog.state.gold === ${before.gold - before.price}
      && cog.state.powers.length === ${before.powers + 1} && cog.state.powers.includes('exlibris')
      && cog.state.deck.length === ${before.deck} + cog.state.panel.ids.length`)) {
      throw new Error('藏书票交易或即时赠牌没有结算');
    }
    if (!await waitFor('返回商店')) throw new Error('赠牌页面没有返回商店按钮');
    await clickLabel('返回商店');
    if (!await S(`cog.state.panel.k === 'shop' && cog.state.panel.browsing && cog.state.node.key === ${JSON.stringify(before.key)}
      && cog.state.panel.offers.map(o => o.id).join(',') === ${JSON.stringify(before.ids)}
      && cog.state.panel.offers.some(o => o.id === 'exlibris' && o.sold)`)) {
      throw new Error('展示赠牌后没有回到原商店，或库存发生刷新');
    }
    await clickLabel('返回商人');
    if (!await waitFor('离开商店')) throw new Error('商人按钮未在货架收起后恢复');
    await clickLabel('离开商店');
    await clickLabel('查看宝物', await S("cog.state.powers.indexOf('exlibris')"));
    if (!await S("cog.state.panel.focus?.id === 'exlibris'")) throw new Error('没有打开藏书票详情');
    await clickLabel('全部宝物');
    if (!await S("cog.state.panel.k === 'relics' && !cog.state.panel.focus")) throw new Error('没有打开持有宝物列表');
    await clickLabel('×');
    const snap = await S(`JSON.parse(localStorage.getItem(
      Object.keys(localStorage).find(k => /^cognirogue\\.run\\.v\\d+$/.test(k))
    ))`);
    if (await S('cog.state.panel.k') !== 'none' || snap?.gold !== before.gold - before.price || !snap?.powers.includes('exlibris')) {
      throw new Error('关闭宝物列表未返回地图，或交易没有保存');
    }
  });
}
