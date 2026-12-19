import assert from 'node:assert/strict';

export default async function ({
  URL_, send, evalJs, boot, step, continueWrong, nextFrames, clickLabel, pressKey, waitHand,
  selectCard, answerCardCorrectly, waitReady, waitFor, S, waitAnimation, VERDICT_RIGHT_MS, VERDICT_WRONG_MS,
  watchSounds
}) {
  await boot(URL_ + '?dev=battle');
  await step('连招叠牌：卡牌飞到上方时缩小，双方立绘尺寸固定，点露边撤回', async () => {
    await evalJs("cog.state.hand = ['base:strike', 'base:guard', 'base:strike']");
    const sampleMove = async (idx, picked) => {
      await evalJs(`(() => {
        const frames = window.__queueFrames = [];
        const tick = () => {
          const layout = cog.battleLayout();
          const card = layout.cards[${idx}];
          const selected = cog.state.selected.includes(${idx});
          frames.push({ ...card, creatureScale: layout.creatureScale });
          if (frames.length < 240 && (selected !== ${picked} || card.moving)) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      })()`);
      await selectCard(idx);
      // 移出手牌，排除悬停放大对牌位的影响。
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await S('cog.toScreen(800, 440)') });
      if (!await waitHand()) throw new Error('叠牌动画没有结束');
      return S('window.__queueFrames');
    };
    if (!await waitHand()) throw new Error('手牌没有停稳');
    const frames = await sampleMove(2, true);
    const start = frames.findLast((f) => f.order < 0);
    const end = frames.at(-1);
    if (!start || end.y >= 250 || start.y < 600
        || end.w > start.w * 0.6 || end.h > start.h * 0.6
        || Math.abs(end.w / end.h - start.w / start.h) > 0.001
        || !frames.some((f) => f.moving && f.y < start.y && f.y > end.y && f.w < start.w && f.w > end.w)
        || start.creatureScale !== 0.55 || frames.some((f) => f.creatureScale !== start.creatureScale)) {
      throw new Error('没有边缩小边飞到上方出牌区，或人物立绘在变大变小');
    }
    // 队列飞行结束时，留在手里的牌可能仍在从悬停位向中心收拢。
    // 等待相同的几何条件成立，而不是在某个固定帧抓取布局。
    if (!await waitAnimation(`(() => {
      const { cards, axis } = cog.battleLayout();
      const rest = cards.filter(f => f.order < 0);
      if (rest.length !== 2) return false;
      const [left, right] = rest;
      return Math.abs((left.x + right.x) / 2 - axis) <= 1
        && right.x > left.x && right.x - left.x <= left.w;
    })()`)) throw new Error('点选后剩余手牌没有收拢居中');
    await selectCard(0);
    await selectCard(1);
    if (!await waitHand()) throw new Error('叠牌没有停稳');
    const stack = await S('cog.battleLayout().cards.toSorted((a, b) => a.order - b.order)');
    if (stack.map((f) => f.idx).join() !== '2,0,1' || stack.some((f, i) =>
      i > 0 && !(f.x > stack[i - 1].x && f.x - stack[i - 1].x < f.w))) {
      throw new Error('实体牌没有按点击顺序叠放：' + JSON.stringify(stack));
    }
    const [left, mid, right] = stack;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await S(`cog.toScreen(${mid.x}, ${mid.y})`) });
    await nextFrames(16);
    const preview = await S('cog.battleLayout().cards');
    const expanded = preview[mid.idx];
    if (expanded.focused || expanded.w < mid.w * 1.45 || Math.abs(expanded.y - expanded.h / 2 - (mid.y - mid.h / 2)) > 1
        || preview[left.idx].x >= left.x || preview[right.idx].x <= right.x
        || !await S(`cog.probe(${expanded.x + expanded.w / 2 - 5}, ${expanded.y})?.idx === ${mid.idx}`)) {
      throw new Error('队列预览没有置顶向下展开，或两侧牌未让位');
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await S('cog.toScreen(800, 440)') });
    await nextFrames(32);
    const reset = await S('cog.battleLayout().cards');
    if (stack.some(c => Math.abs(reset[c.idx].x - c.x) > 1 || Math.abs(reset[c.idx].w - c.w) > 1)) {
      throw new Error('移出队列后预览没有复位');
    }
    const back = await sampleMove(2, false);
    if (!back.some((f) => f.moving && f.y > 400 && f.y < 600 && f.w > end.w)
        || back.at(-1).y < 600 || !await S('cog.state.selected.join() === "0,1"')) {
      throw new Error('没有从露边撤回正确的副本，或剩余顺序被打乱');
    }
  });

  await boot(URL_ + '?dev=battle');
  await step('五牌连招：每题即时判定，只保留对牌依次行动', async () => {
    await evalJs(`Object.assign(cog.state, {
      hand: ['base:guard', 'base:strike', 'base:guard', 'base:strike', 'base:strike'],
      powers: [],
    }); Object.assign(cog.state.enemy, { hp: 999, block: 0, mech: undefined })`);
    const slots = [3, 1, 0, 2, 4];
    for (const idx of slots) await selectCard(idx);
    if (!await waitHand()) throw new Error('叠牌没有停稳');
    const layout = await S('cog.battleLayout()');
    const stack = layout.cards.toSorted((a, b) => a.order - b.order);
    if (Math.abs((stack[0].x + stack.at(-1).x) / 2 - layout.axis) > 1
        || (layout.heroX + layout.enemyX) / 2 !== layout.axis
        || stack.some((c) => c.y !== stack[0].y)) {
      throw new Error('队列与双方立绘没有沿中轴对齐：' + JSON.stringify(layout));
    }
    if (await S('cog.state.panel.k') !== 'none') throw new Error('确认前不应出题');
    const snapshot = `({ hp: cog.state.enemy.hp, block: cog.state.block, stamina: cog.state.stamina,
      hand: cog.state.hand, spent: cog.state.spentCards.length, turn: cog.state.turn, move: cog.state.enemy.mv })`;
    const before = await S(snapshot);
    await watchSounds();
    await clickLabel('submit-combo');

    const expected = ['right', 'right', 'wrong', 'right', 'wrong'];
    for (let i = 0; i < expected.length; i++) {
      if (!await waitFor('opt')) throw new Error('没有显示题目 ' + i);
      const q = await S('({ idx: cog.state.panel.idx, phase: cog.state.combo.phase })');
      if (q.phase !== 'answer' || q.idx !== slots[i]) {
        throw new Error('题目顺序不对：' + JSON.stringify(q));
      }
      const previous = expected.slice(0, i);
      const stamina = before.stamina - previous.filter(result => result === 'wrong').length;
      if (JSON.stringify(await S(snapshot)) !== JSON.stringify({ ...before, stamina })
          || await S('cog.fx().discard > 0 || cog.battleLayout().cards.some(c => c.stamp)')) {
        throw new Error('答题期间扣体力异常、提前盖章、执行效果或弃牌');
      }
      if (i === expected.length - 1) await evalJs(`(() => {
        const trace = window.__comboReplay = [];
        const deadline = performance.now() + 14000;
        const tick = () => {
          const line = cog.state.combo;
          if (!line || performance.now() >= deadline) return;
          if (line.phase !== 'answer') {
            const queue = cog.battleLayout().cards.filter(c => c.order >= 0).sort((a, b) => a.order - b.order);
            const play = { ...${snapshot}, phase: line.phase, at: line.at, locked: cog.locked(),
              fx: cog.fx().discard, queue: queue.map(c => c.idx), stamps: queue.map(c => c.stamp ?? '-'),
              focused: queue.filter(c => c.focused).map(c => c.idx),
              enlarged: queue.filter(c => c.w > ${stack[0].w * 1.2}).map(c => c.idx),
              result: line.cards[line.at]?.result };
            trace.push(play);
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      })()`);
      const v = await S('cog.state.panel.view');
      await clickLabel('opt', expected[i] === 'right' ? v.answer : (v.answer + 1) % v.options.length);
      if (expected[i] === 'wrong') await continueWrong();
    }

    if (!await waitReady()) throw new Error('连招没有自动结算完');
    const cues = await S('__verdictSamples');
    if (cues.length !== expected.length || cues.some((cue, i) =>
      cue.phase !== 'stamp' || cue.at !== i || cue.ms !== (expected[i] === 'right' ? VERDICT_RIGHT_MS : VERDICT_WRONG_MS))) {
      throw new Error('判定音效没有跟随对错盖章逐张播放：' + JSON.stringify(cues));
    }
    const frames = await S('window.__comboReplay');
    const verdicts = frames.filter((f, i) => f.phase === 'stamp'
      && (i === 0 || frames[i - 1].at !== f.at || frames[i - 1].phase !== f.phase));
    const actions = frames.filter((f) => f.phase === 'effect' && f.at >= 0);
    const resolved = [0, 1, 3].map((i) => actions.findLast((f) => f.at === i));
    const sweep = frames.filter((f) => f.phase === 'discard');
    if (verdicts.map((f) => f.result).join() !== expected.join()
        || verdicts.some((f, i) => f.stamps.join() !== expected.map((v, j) => j <= i ? v : '-').join())
        || frames.findIndex((f) => f.phase === 'filter') <= frames.lastIndexOf(verdicts.at(-1))
        || frames.findIndex((f) => f.phase === 'effect') <= frames.findLastIndex((f) => f.phase === 'stamp')
        || !frames.some((f) => f.phase === 'filter' && f.fx === 2)
        || [...new Set(actions.map((f) => f.at))].join() !== '0,1,3'
        || resolved.some((f) => !f)
        || actions.some((f) => f.queue.join() !== '3,1,2')
        || frames.some(f => f.phase !== 'stamp' && f.stamps.some(mark => mark !== '-'))
        || frames.some((f) => !f.locked || (f.phase === 'stamp' && f.fx > 0))
        || !sweep.some((f) => f.fx === 3 && f.hand.length === 0 && f.spent === before.spent + 5)) {
      throw new Error('盖章、结算和整组弃牌的次序不符：' + JSON.stringify({ verdicts, resolved, sweep: sweep[0] }));
    }
    if (frames.some((f) => (f.phase === 'stamp' || f.phase === 'filter') && (f.focused.length || f.enlarged.length))
        || resolved.some((f) => f.focused.join() !== String(slots[f.at]) || f.enlarged.join() !== f.focused.join())) {
      throw new Error('只有当前生效的牌应该放大并高亮：' + JSON.stringify({ verdicts, resolved }));
    }
    if (frames.some((f) => (f.phase === 'stamp' || f.phase === 'filter')
          && (f.hp !== before.hp || f.block !== before.block || f.stamina !== before.stamina - 2))
        || resolved[0].hp >= before.hp || resolved[1].hp >= resolved[0].hp
        || resolved[2].hp !== resolved[1].hp || resolved[2].block <= before.block
        || !sweep.every((f) => f.hp === resolved[2].hp && f.block === resolved[2].block && f.stamina === before.stamina - 2)) {
      throw new Error('有错牌发动，或正确的牌没有按顺序生效：' + JSON.stringify(resolved));
    }
    const after = await S(snapshot);
    if (after.hand.length || after.turn !== before.turn || after.move !== before.move) {
      throw new Error('手牌打空后应留在当前回合，敌人不行动：' + JSON.stringify(after));
    }
  });

  await step('手牌打空 → 按键不推进，点击结束回合才让敌人行动', async () => {
    const turn = await S('cog.state.turn');
    const move = await S('cog.state.enemy.mv');
    if (!await waitFor('endturn')) throw new Error('连招收尾后没有恢复结束回合');
    await pressKey('Enter');
    await pressKey('Space');
    await nextFrames(4);
    if (!await S(`cog.state.turn === ${turn} && cog.state.enemy.mv === ${move}`)) {
      throw new Error('按键结束了回合');
    }
    await clickLabel('endturn');
    if (!await waitReady()) throw new Error('敌方回合未结算完');
    if (!await S(`cog.state.turn === ${turn + 1} && cog.state.enemy.mv === ${move + 1}`)) {
      throw new Error('手动结束后应恰好推进一个回合');
    }
  });

  await boot(URL_ + '?dev=battle');
  await step('同名牌：选择第 3 张斩击，只移除这一张', async () => {
    // 交替放置不同卡牌，打完后从剩余顺序就能判定移除的是哪一份。
    const pair = ['base:strike', 'base:guard'];
    const hand = [...pair, ...pair, 'base:strike'];
    await evalJs(`cog.state.hand = ${JSON.stringify(hand)}`);
    await answerCardCorrectly(4);
    if (!await waitReady() || !await waitHand()) throw Error('同名牌未完成结算');
    assert.deepEqual(await S('cog.state.hand'), hand.slice(0, -1), '移除了错误的斩击副本');
  });

  await boot(URL_ + '?dev=battle');
  await step('答错后先补抽再返还，手中同名牌和返还牌都能独立选中', async () => {
    await evalJs(`Object.assign(cog.state, {
      hand: ['base:strike', 'base:guard', 'base:strike'], draw: ['base:guard'],
      powers: ['scratch', 'gluepot'], stamina: 3,
    })`);
    await selectCard(0);
    await clickLabel('submit-combo');
    if (!await waitFor('opt')) throw Error('提交后没有出题');
    await clickLabel('opt', await S('cog.state.panel.view.answer === 0 ? 1 : 0'));
    await continueWrong();
    if (!await waitReady() || !await waitHand()) throw Error('补抽和返还没有落位');
    assert.deepEqual(await S('cog.state.hand'), ['base:guard', 'base:strike', 'base:guard', 'base:strike']);
    await selectCard(3);
    await selectCard(1);
    assert.deepEqual(await S('cog.state.selected'), [3, 1], '返还牌与手里原有的斩击串位');
  });

  await boot(URL_ + '?dev=battle');
  await step('体力耗尽 → 跳过余题，手动结束后才能再次出牌', async () => {
    await evalJs("Object.assign(cog.state, { hand: ['base:guard', 'base:strike'], powers: [], stamina: 1 })");
    await selectCard(0);
    await selectCard(1);
    await clickLabel('submit-combo');
    if (!await waitFor('opt')) throw Error('提交后没有出题');
    await clickLabel('opt', await S('cog.state.panel.view.answer === 0 ? 1 : 0'));
    await continueWrong();
    if (!await waitReady() || !await waitFor('endturn') || await S("cog.hots().some(h => ['opt', 'card'].includes(h.label))")) {
      throw Error('体力耗尽后应停止答题和出牌，等待手动结束');
    }
    await clickLabel('endturn');
    if (!await waitFor('card')) throw Error('新回合未恢复手牌操作');
  });
}
