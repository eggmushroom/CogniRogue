export default async function ({
  URL_, evalJs, boot, step, nextFrames, clickLabel, pressKey, waitHand,
  selectCard, waitReady, waitFor, S, waitAnimation
}) {
  await boot();
  await clickLabel('开始游戏');
  await clickLabel('mode:study');
  await step('地图 → 进节点', async () => {
    if (!await waitFor('node')) throw new Error('开局地图上的第一个节点没有落位');
    await clickLabel('node');
  }, async () => (await S('cog.state.screen')) === 'battle');
  // 提交后第一张牌翻成题面。
  await step('选择一张知识卡并提交 → 翻成题面，落位后可作答', async () => {
    // 开局的手牌是从牌堆飞进来的，飞行途中没有热区（点它等于点空气），必须等它落地
    if (!await waitHand()) throw new Error('手牌一直没落位');
    // 固定一张会触发冲刺的 知识卡，避免随机起手绕过答对后的攻击演出。
    await evalJs('cog.state.hand[0] = "c02"');
    const entryFrames = evalJs(`new Promise((resolve) => {
      const values = [];
      const deadline = performance.now() + 12000;
      const frame = () => {
        if (cog.state.panel.k === 'question') {
          const quiz = cog.quiz();
          if (quiz) {
            const opts = cog.hots().some((h) => h.label === 'opt');
            values.push({ entry: quiz.entry, opts, locked: cog.locked() });
            if (quiz.entry === 'ready' && opts) { resolve(values); return; }
          }
          if (performance.now() >= deadline) { resolve(values); return; }
        } else if (performance.now() >= deadline) { resolve(values); return; }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    })`);
    await selectCard(0);
    await pressKey('Space');
    if (!await S('cog.state.selected.length === 1 && cog.state.panel.k === "none"')) {
      throw new Error('错题继续不应提交手牌');
    }
    await pressKey('Enter');
    const frames = await entryFrames;
    const p = await S('cog.state.panel');
    const phases = [...new Set(frames.map((frame) => frame.entry))];
    if (phases.join() !== 'travel,ready'
        || frames.some((frame) => frame.entry !== 'ready' && (frame.opts || !frame.locked))) {
      throw new Error('题框入场顺序或输入锁异常：' + JSON.stringify(frames));
    }
    if (p.k !== 'question' || !p.qid || !Array.isArray(p.view.options) || !frames.at(-1)?.opts) {
      throw new Error('题面或选项未就绪');
    }
  });

  await step('选牌按键不串入答题：Esc 和数字键不改变当前题', async () => {
    const before = await S('cog.state.panel.qid');
    await pressKey('Escape');
    await pressKey('Digit1');
    await pressKey('Digit2');
    await nextFrames();
    if (await S('cog.state.panel.qid') !== before) throw new Error('按键改变了当前题');
  }, async () => await S('cog.state.panel.k === "question" && !cog.hots().some(h => h.label === "×")'));

  await step('快捷键答对后自动收起题面，不扣体力并恢复出牌', async () => {
    const right = await S('cog.state.panel.view.answer');
    const stamina = await S('cog.state.stamina');
    await pressKey('Key' + 'ABCD'[right]);
    if (!await waitReady(15000)) throw new Error('答对之后一直没回到可出牌的状态');
    if (await S('cog.state.stamina') !== stamina) throw new Error('答对后体力变化');
  });

  await step('结束回合 → 敌人演出时锁定输入，下一回合解锁并发牌', async () => {
    if (!await waitReady()) throw new Error('上一步一直没结算完');
    await evalJs("cog.state.enemy.moves = [{ k: 'def', v: 4 }]; cog.state.enemy.mv = 0");
    const turn = await S('cog.state.turn');
    await clickLabel('endturn');
    if (!await waitAnimation('cog.fx().enemy > 0 && cog.locked()')) throw new Error('敌人行动时未锁定输入');
    // 敌方动画结束与发牌并非同一帧，空手牌也可能处于静止状态。
    if (!await waitAnimation(`cog.state.turn === ${turn + 1} && cog.fx().enemy === 0 && !cog.locked()
      && cog.handReady() && cog.hots().some(h => h.label === 'card')`, 30000)) {
      throw new Error('敌人行动后没有进入下一回合并发出可操作的手牌');
    }
  });

  await step('五种敌人意图各演一次 → 每种都产生演出单元', async () => {
    for (const k of ['atk', 'def', 'jam', 'buff', 'calm']) {
      await evalJs(`cog.enemyAct(${JSON.stringify(k)}, 0)`);
      if (!await waitAnimation('cog.fx().enemy > 0')) throw new Error('未播放敌人意图：' + k);
      if (!await waitAnimation('cog.fx().enemy === 0')) throw new Error('敌人演出未结束：' + k);
    }
  });

  await boot(URL_ + '?dev=battle');
  await step('战斗飘字：双方受击数字由大变小，全挡只显示蓝色数字', async () => {
    await evalJs(`(() => {
      const ctx = document.querySelector('#game').getContext('2d');
      const stroke = ctx.strokeText;
      window.__combatLabels = {};
      ctx.strokeText = function (value, ...args) {
        if (['9', '-7', '12', '全挡下 · 12', '吸收 12'].includes(value)) {
          const m = this.getTransform();
          const px = Number(/([0-9]+)px/.exec(this.font)?.[1]) * Math.hypot(m.a, m.b);
          (__combatLabels[value] ??= []).push(px);
        }
        return stroke.call(this, value, ...args);
      };
      cog.strike();
      cog.enemyAct('atk', 7);
    })()`);
    const until = async label => {
      if (!await waitAnimation(`__combatLabels[${JSON.stringify(label)}]?.length`, 5000)) {
        throw Error('没有绘制战斗飘字：' + label);
      }
    };
    await until('9');
    await until('-7');
    await evalJs("cog.enemyAct('atk', 0)");
    await until('12');
    const labels = await S('__combatLabels');
    const shrinks = values => values.length > 2 && values[0] > values.at(-1) * 1.5
      && values.every((n, i) => !i || n <= values[i - 1] + 0.01);
    if (!(shrinks(labels['9']) && shrinks(labels['-7'])
      && labels['12'][0] < labels['9'][0]
      && !('全挡下 · 12' in labels) && !('吸收 12' in labels))) {
      throw new Error('飘字字号或全挡提示不正确：' + JSON.stringify(labels));
    }
  });
}
