export default async function ({
  URL_, evalJs, boot, step, waitAnimation, clickLabel, pressKey, waitHand, answerCardCorrectly, waitReady,
  waitFor, S
}) {
  await boot(URL_ + '?dev=battle');
  await step('基础格挡与敌人防御 → 抬盾、合甲后恢复操作', async () => {
    await evalJs(`cog.state.hand[0] = 'base:guard'`);
    const block = await S('cog.state.block');
    const motion = waitAnimation(`cog.state.block > ${block} && cog.guardPose().hero > 0.5`, 12000);
    await answerCardCorrectly(0);
    if (!await motion) throw new Error('Hero did not raise the book after gaining block');
    await evalJs('cog.enemyAct("def")');
    if (!await waitAnimation('cog.guardPose().enemy > 0.5', 3500)) throw Error('敌人未合甲');
    if (!await waitReady()) throw new Error('Defense animation did not release input');
  }, async () => await S('cog.guardPose().hero < 0.5 && cog.guardPose().enemy < 0.5'));

  await boot(URL_ + '?dev=battle');
  await step('双方护盾：等命中后逐帧淡出，回合清除也不瞬间跳变', async () => {
    await evalJs(`Object.assign(cog.state.enemy, { block: 1, dmg: 12, mech: undefined, moves: [{ k: 'atk' }], mv: 0 });
      cog.state.turn = 2; cog.state.block = 1; cog.state.hand[0] = 'base:strike';`);
    if (!await waitHand()) throw new Error('手牌未就绪');
    async function verifyRelease(side, action, waitsForHit = true) {
      if (!await waitAnimation(`cog.wards().${side} >= 1`, 10000)) throw Error(side + ' 护盾没出现');
      const sample = evalJs(`new Promise(resolve => {
        const deadline = performance.now() + 12000;
        const check = [];
        const tick = () => {
          const power = cog.wards().${side};
          const block = ${side === 'hero' ? 'cog.state.block' : 'cog.state.enemy.block'};
          if (!block) check.push(power);
          if ((check.length && power === 0) || performance.now() > deadline) resolve(check);
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      })`);
      await action();
      const values = await sample;
      if ((waitsForHit && values[0] !== 1) || new Set(values.filter((n) => n > 0 && n < 1)).size < 2 || values.at(-1) !== 0) {
        throw new Error(side + ' 护盾没有保留到命中并逐帧淡出：' + JSON.stringify(values));
      }
    }
    await verifyRelease('enemy', () => answerCardCorrectly(0));
    if (!await waitReady()) throw new Error('打击演出没有结束');
    if (!await waitFor('endturn')) throw new Error('玩家命中后结束回合按钮没有恢复');
    await verifyRelease('hero', () => clickLabel('endturn'));
    if (!await waitReady()) throw new Error('敌人演出没有结束');
    if (!await waitFor('endturn')) throw new Error('新回合发牌后结束回合按钮没有恢复');
    await evalJs(`cog.state.block = 5; cog.state.enemy.moves = [{ k: 'def', v: 0 }];`);
    await verifyRelease('hero', () => clickLabel('endturn'), false);
  }, async () => await S('cog.wards().hero === 0 && cog.wards().enemy === 0'));

  await boot(URL_ + '?dev=powerdrop');
  await step('增益掉落 → 立即生效，点击「知道了」后只关闭面板', async () => {
    if (!await waitFor('知道了')) throw new Error('没有显示增益确认按钮');
    const powers = await S('cog.state.powers');
    if (!powers.includes('lamp') || !await S(`cog.state.panel.k === 'powerdrop' && cog.state.panel.id === 'lamp'`)) {
      throw new Error('展示长明灯时增益未生效');
    }
    await pressKey('Enter');
    await pressKey('Space');
    if (await S('cog.state.panel.k') !== 'powerdrop') throw new Error('战斗快捷键误关了掉落面板');
    await clickLabel('知道了');
    if (await S('cog.state.panel.k') !== 'none') throw new Error('没有关闭掉落面板');
    if (await S('JSON.stringify(cog.state.powers)') !== JSON.stringify(powers)) throw new Error('确认改变了增益');
  });

  await boot(URL_ + '?dev=powerdrop&id=exlibris');
  await step('藏书 → 关掉增益后摆出拿到的牌', async () => {
    await clickLabel('知道了');
    const st = await S(`({
      k: cog.state.panel.k, ids: cog.state.panel.ids, deck: cog.state.deck,
    })`);
    if (st.k !== 'cardget') throw new Error('没有转到牌面，面板是 ' + st.k);
    // 张数由 stage 的 6y 按 BAL.exlibrisCards 钉住；这里只管"摆出来的都真的在牌组里"。
    if (!st.ids.length) throw new Error('面板上一张卡都没有');
    if (!st.ids.every((id) => st.deck.includes(id))) {
      throw new Error('摆出来的卡不在牌组里：' + JSON.stringify(st));
    }
    await clickLabel('知道了');
  }, async () => {
    const st = await S('({ k: cog.state.panel.k })');
    if (st.k !== 'none') throw new Error('看过之后面板没收起：' + st.k);
    return true;
  });
}
