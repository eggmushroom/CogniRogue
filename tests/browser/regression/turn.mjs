export default async function ({
  URL_, evalJs, boot, step, waitAnimation, waitHand, S
}) {
  await boot(URL_ + '?dev=battle');
  await step('结束回合 → 旧牌缩进弃牌堆，新牌正面朝上、错峰落位且不交叉', async () => {
    await evalJs(`(() => {
      const G = cog.state;
      G.hand = ['base:strike', 'base:guard', 'c08'];
      G.powers = [];
      G.drawCut = 0;
      Object.assign(G.enemy, { dmg: 0, moves: [{ k: 'atk' }], mv: 0 });
      // 从尾部抽 5 张，留下另一张斩击，防止仅凭牌名误判旧手牌的去向。
      G.draw = ['base:strike', 'base:guard', 'base:guard', 'base:guard', 'base:guard', 'base:guard'];
    })()`);
    if (!await waitHand()) throw new Error('手牌没有落位');
    // 测试搭手牌会让原有的牌离场，也要等它们收完再观察本次结束回合。
    if (!await waitAnimation('!cog.fx().discard', 5000)) throw Error('上一次弃牌还没收完');
    const flight = await evalJs(`new Promise((resolve) => {
      const { discard, draw } = cog.battleLayout().hud.controls;
      const distance = (p, pile) => Math.hypot(p.x - pile.x - pile.w / 2, p.y - pile.y - pile.h / 2);
      const deadline = performance.now() + 5000;
      let first = null, last = null;
      const drawn = new Map();
      let peakDraw = 0, peakDiscard = 0, settledWithHots = false, tooEarly = false, crossed = false;
      const tick = (now) => {
        const { discardCards, drawCards } = cog.fx();
        peakDiscard = Math.max(peakDiscard, discardCards.length);
        // 第一张飞完后数组会前移，不能把下一张的坐标当成它的终点。
        if (discardCards.length === 3) {
          first ??= discardCards[0];
          last = discardCards[0];
        }
        const hots = cog.hots().filter(h => h.label === 'card');
        for (const card of drawCards) {
          if (!drawn.has(card.idx)) drawn.set(card.idx, { origin: distance(card, draw), start: now, startScale: card.scale });
          drawn.get(card.idx).endScale = card.scale;
          tooEarly ||= hots.some(h => h.idx === card.idx);
        }
        // drawCards 按最终手牌下标排列；飞行时右侧牌不能落到左侧牌后面。
        crossed ||= drawCards.some((card, i) => i > 0 && card.x < drawCards[i - 1].x);
        peakDraw = Math.max(peakDraw, drawCards.length);
        settledWithHots = cog.handReady() && hots.length === cog.state.hand.length;
        if ((drawn.size && settledWithHots) || performance.now() >= deadline) {
          resolve(last && { start: distance(first, discard), end: distance(last, discard), draw: distance(last, draw),
            startScale: first.scale, endScale: last.scale, drawn: [...drawn.values()],
            peakDraw, peakDiscard, hand: cog.state.hand.length, settledWithHots, tooEarly, crossed });
        } else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      // 走玩家快捷键而非直接调用核心；同帧的第二次操作仍指向上一帧的热区。
      const press = code => window.dispatchEvent(new KeyboardEvent('keydown', { code, cancelable: true }));
      press('KeyE');
      if (!cog.locked() || !cog.state.busy) throw Error('结束回合未立即锁定输入');
      press('KeyV');
      if (cog.state.panel.k !== 'none') throw Error('同一帧仍能打开牌组');
    })`);
    if (!flight || flight.end >= flight.start * 0.25 || flight.end >= flight.draw || flight.endScale >= flight.startScale * 0.55) {
      throw new Error('结束回合后，牌没有向弃牌堆落下：' + JSON.stringify(flight));
    }
    if (flight.crossed) throw new Error('同批手牌在飞入扇面时交叉');
    if (flight.drawn.length !== flight.hand || flight.drawn.some(f => f.origin > 175 || f.endScale <= f.startScale)
        || new Set(flight.drawn.map(f => f.start)).size < 2
        || flight.peakDraw < 2 || !flight.settledWithHots || flight.tooEarly) {
      throw new Error('发牌没有从牌堆放大飞入、错峰落位并在落位后才可点击：' + JSON.stringify(flight));
    }
    if (flight.peakDiscard !== 3) throw Error(`3 张旧手牌只飞出去 ${flight.peakDiscard} 张`);
    const { draw, discard } = await S('({ draw: cog.state.draw, discard: cog.state.discard })');
    if (!draw.includes('base:strike') || !['base:strike', 'base:guard', 'c08'].every(id => discard.includes(id))) {
      throw Error('同名牌的副本没有分别留在抽牌堆和弃牌堆');
    }
  });
}
