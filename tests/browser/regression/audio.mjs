export default async function ({
  URL_, send, evalJs, boot, step, waitAnimation, continueWrong, nextFrames, clickLogical, clickLabel, pressKey, waitHand,
  selectCard, clickCard, answerCardCorrectly, waitReady, waitFor, S, VERDICT_RIGHT_MS,
  VERDICT_WRONG_MS, RETURN_CARD_MS, ROUTE_MS, RELIC_MS, watchBattleSounds, watchSounds,
  expectOnlyBattleSounds, selectAudioQuizCard, playAudioQuizCard, waitBattleSamples
}) {
  await boot(URL_ + '?dev=battle');
  await step('增益：预览静音，输出倍增生效一次并带动抬臂', async () => {
    await watchBattleSounds('c85');
    await evalJs(`import('/src/gfx/fx.ts').then(fx => {
      window.__gainPeak = 0;
      const start = performance.now();
      function check() {
        __gainPeak = Math.max(__gainPeak, fx.heroMotion().gain);
        if (performance.now() - start < 8000 && __gainPeak < .7) requestAnimationFrame(check);
      }
      check();
    })`);
    await selectAudioQuizCard();
    if (await S('__gainPeak || cog.state.nextBoost')) throw new Error('预览触发了增益');
    await clickLabel('opt', await S('cog.state.panel.view.answer'));
    if (!await waitReady() || !await waitHand()) throw new Error('增益未结算');
    await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 362, 168);
  }, async () => await S('cog.state.nextBoost?.mul === 2 && (__gainPeak > 0 || matchMedia("(prefers-reduced-motion: reduce)").matches)'));

  await boot(URL_ + '?dev=battle');
  await step('战斗音效：玩家出手后，敌方完全挡下时只响一次碰盾声', async () => {
    await watchBattleSounds();
    await evalJs('cog.state.enemy.block = 99');
    await playAudioQuizCard();
    await waitBattleSamples(96); // thrust.wav
    if (!await waitAnimation('!cog.victory().striking', 12000)) throw Error('玩家攻击未结束');
    await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 96, 181, 168);
  });

  await step('战斗音效：怪物破风声先于受伤或碰盾声，每段各一次', async () => {
    await evalJs('__battleSamples.length = 0');
    await evalJs('cog.enemyAct("atk", 6)');
    await waitBattleSamples(141); // hurt.wav
    await evalJs('cog.enemyAct("atk", 0)');
    await waitBattleSamples(181); // block.wav
  }, async () => await S('__battleSamples.join() === "137,141,137,181"'));

  await step('战斗音效：怪物架盾、塞牌、强化、回血依次各响一次', async () => {
    await evalJs('__battleSamples.length = 0; cog.enemyAct("def"); cog.enemyAct("jam"); cog.enemyAct("buff")');
    await evalJs(`import('/src/core/infra/events.ts').then(({ emit }) => emit({ t: 'foeHeal', n: 3 }))`);
    await nextFrames();
  }, async () => await S('__battleSamples.join() === "520,277,406,457"'));

  await boot(URL_ + '?dev=battle');
  await step('卡牌音效：悬停静音，选中和撤回各响一次且可以区分', async () => {
    await watchBattleSounds('c02');
    const point = await S(`(() => {
      const h = cog.hots().find((v) => v.label === 'card' && v.idx === 0);
      return cog.toScreen(h.x + 14, h.y + h.h / 2);
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
    await nextFrames(3);
    await expectOnlyBattleSounds();
    await selectCard(0);
    await selectCard(0);
    await expectOnlyBattleSounds(84, RETURN_CARD_MS);
    await evalJs('__battleSamples.length = 0');
    await selectAudioQuizCard();
    await pressKey('Escape');
    await expectOnlyBattleSounds();
  });

  await boot(URL_ + '?dev=battle');
  await step('战斗音效：盾牌生成时播放光晕，不抢播也不播碰盾声', async () => {
    await watchBattleSounds('base:guard');
    const block = await S('cog.state.block');
    await playAudioQuizCard();
    await waitBattleSamples(520); // guard.wav
    if (await S('__blockWhenSoundStarted[__battleSamples.indexOf(520)]') <= block) throw new Error('格挡生成音在盾牌亮起前抢播');
    await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 520, 168);
  });

  await step('战斗音效：攻击附加格挡时按实际命中、破盾、全挡选择单一接触声', async () => {
    for (const enemyBlock of [0, 1, 99]) {
      await boot(URL_ + '?dev=battle');
      await watchBattleSounds('c05');
      await evalJs(`cog.state.enemy.block = ${enemyBlock}`);
      const before = await S('({ block: cog.state.block, hp: cog.state.enemy.hp, enemyBlock: cog.state.enemy.block })');
      await playAudioQuizCard();
      await waitBattleSamples(96); // thrust.wav
      const after = await S('({ block: cog.state.block, hp: cog.state.enemy.hp, enemyBlock: cog.state.enemy.block })');
      if (after.block <= before.block) throw new Error('未实际生成格挡');
      if (enemyBlock < 99 ? after.hp >= before.hp || after.enemyBlock !== 0 : (after.hp !== before.hp || after.enemyBlock >= before.enemyBlock)) {
        throw new Error('攻击未按预期命中或被挡');
      }
      await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 96, enemyBlock === 0 ? 141 : enemyBlock === 1 ? 234 : 181, 168);
    }
  });

  await boot(URL_ + '?dev=battle');
  await step('战斗音效：攻击叠加回血、自伤、抽牌，只播出手和命中', async () => {
    await watchBattleSounds('c89');
    await evalJs(`cog.state.powers = ['mirrorcard']; cog.state.hp = cog.state.maxHp - 15;
      cog.state.draw.push('base:guard')`);
    const before = await S('({ hp: cog.state.hp, drawn: cog.state.drawnThisTurn })');
    await playAudioQuizCard();
    const after = await S('({ hp: cog.state.hp, drawn: cog.state.drawnThisTurn })');
    if (after.hp !== before.hp + 6 - 2 || after.drawn !== before.drawn + 1) {
      throw new Error('回血、自伤或抽牌没有实际结算');
    }
    await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 149, 141, 168);
  });

  await boot(URL_ + '?dev=battle');
  await step('战斗音效：双探针每段各响一次发射和命中，附带抽牌静音', async () => {
    await watchBattleSounds('c17');
    await evalJs(`cog.state.powers = ['mirrorcard']; cog.state.draw.push('base:guard')`);
    await playAudioQuizCard();
    await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 89, 141, 89, 141, 168);
  });

  await boot(URL_ + '?dev=battle');
  await step('卡牌音效：格挡压过同一手抽牌，回合末先弃牌落堆、再抽牌', async () => {
    await watchBattleSounds('c93');
    await evalJs(`cog.state.powers = ['mirrorcard']; cog.state.draw.push('base:guard')`);
    await playAudioQuizCard();
    await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 520, 168);
    await evalJs(`__battleSamples.length = 0;
      cog.state.enemy.moves = [{ k: 'def', v: 4 }]; cog.state.enemy.mv = 0`);
    if (!await waitFor('endturn')) throw new Error('卡牌结算后未恢复结束回合按钮');
    await clickLabel('endturn');
    await waitBattleSamples(168, 152); // discard.wav, draw.wav
    if (!await waitHand()) throw new Error('新回合发牌未结束');
    await expectOnlyBattleSounds(168, 520, 152);

    // 0 伤敌招没有动作占位，也不能让新回合抽牌抢在弃牌触底之前。
    await evalJs(`__battleSamples.length = 0;
      Object.assign(cog.state.enemy, { dmg: 0, moves: [{ k: 'atk' }], mv: 0 })`);
    if (!await waitFor('endturn')) throw new Error('新回合未恢复结束回合按钮');
    await clickLabel('endturn');
    await waitBattleSamples(168, 152);
    if (!await waitHand()) throw new Error('无敌方演出时发牌未结束');
    await expectOnlyBattleSounds(168, 152);
  });

  await boot(URL_ + '?dev=battle');
  await step('战斗音效：错叉只响一声，不叠加焰灭、补救格挡和抽牌声', async () => {
    await watchBattleSounds('c02');
    await evalJs(`cog.state.powers = ['eraser', 'scratch']; cog.state.draw.push('base:guard')`);
    const before = await S('({ block: cog.state.block, drawn: cog.state.drawnThisTurn })');
    await selectAudioQuizCard();
    await clickLabel('opt', await S('(cog.state.panel.view.answer + 1) % cog.state.panel.view.options.length'));
    await continueWrong();
    if (!await waitReady() || !await waitHand()) throw new Error('答错补抽的手牌没有停稳');
    const after = await S('({ block: cog.state.block, drawn: cog.state.drawnThisTurn })');
    if (after.block <= before.block || after.drawn !== before.drawn + 1) throw new Error('答错补救未结算');
    await expectOnlyBattleSounds(VERDICT_WRONG_MS, 168);
  });

  await boot(URL_ + '?dev=reward');
  await step('卡牌音效：拿走奖励牌时播放一次选牌声', async () => {
    if (!await waitFor('rewardcard')) throw new Error('奖励面板未打开');
    if (await S("cog.hots().some(h => h.label === '×')")) throw new Error('奖励页不能通过关闭按钮放弃选牌');
    await pressKey('Escape');
    await nextFrames(2);
    if (!await S("cog.state.panel.k === 'reward'")) throw new Error('Esc 不应放弃选牌');
    await watchSounds();
    const before = await S('cog.state.deck.length');
    await clickLabel('rewardcard');
    await expectOnlyBattleSounds(84);
    if (await S('cog.state.deck.length') !== before + 1) throw new Error('奖励牌未入牌组');
  });

  await boot(URL_ + '?dev=map');
  await step('地图音效：空白处无声，只在进入节点后播一次落印', async () => {
    if (!await waitFor('node')) throw new Error('地图没有可前往的节点');
    await watchSounds();
    await clickLogical(1480, 808);
    await expectOnlyBattleSounds();
    await clickLabel('node');
    if (!await waitHand() || await S('cog.state.screen') !== 'battle') throw new Error('没有进入战斗');
    if (await S(`__battleSamples.filter(ms => ms === ${ROUTE_MS}).length`) !== 1) {
      throw new Error('进入节点没有播放唯一的一次落印声');
    }
  });

  await step('宝物音效：精英奖励不叠放选牌声，过幕掉落等胜利尾音结束', async () => {
    for (const type of ['elite', 'boss']) {
      await boot(URL_ + '?dev=battle&stage=1');
      await watchBattleSounds();
      await evalJs(`cog.state.node.type = '${type}'; cog.state.enemy.hp = 1`);
      await answerCardCorrectly(0);
      if (type === 'elite') {
        if (!await waitFor('rewardcard')) throw new Error('精英战未进入奖励');
        await evalJs('__battleSamples.length = 0');
        await clickLabel('rewardcard');
        await expectOnlyBattleSounds(RELIC_MS);
      }
      if (!await waitFor('知道了') || await S('cog.state.panel.k') !== 'powerdrop') throw new Error('没有打开宝物掉落面板');
      if (type === 'boss' && !await S(`(() => {
        const win = __audioStarts.find(s => s.ms === 391);
        const relics = __audioStarts.filter(s => s.ms === ${RELIC_MS});
        return win && relics.length === 1 && relics[0].at >= win.at + 0.39;
      })()`)) throw new Error('宝物提示没有避让胜利声');
    }
  });

  await step('营地音效：只在实际回复生命时播放', async () => {
    for (const injured of [false, true]) {
      await boot(URL_ + '?dev=rest');
      await watchSounds();
      if (injured) await evalJs('cog.state.hp = 30');
      await clickLabel('休息');
      await expectOnlyBattleSounds(...(injured ? [457] : []));
    }
  });

  await boot(URL_ + '?dev=refine');
  await step('卡牌音效：选中精炼预览与拿奖励使用同一选牌声', async () => {
    if (!await waitFor('pick')) throw new Error('精炼列表未打开');
    await watchSounds();
    await clickLabel('pick');
    await expectOnlyBattleSounds(84);
    if (!await S("cog.state.panel.k === 'cardpick' && cog.state.panel.pick !== undefined")) {
      throw new Error('精炼预览未打开');
    }
  });

  await boot();
  await step('配乐：翻页响一次，关闭音乐不静音游戏音效，重新加载保留偏好', async () => {
    await watchSounds();
    await clickLabel('设置');
    await clickLabel('背景音乐');
    await expectOnlyBattleSounds(158);
    await boot();
    const saved = await evalJs(`import('/src/gfx/battle-audio.ts').then(a => !a.musicEnabled() && a.battleSoundEnabled())`);
    await clickLabel('设置');
    await clickLabel('背景音乐');
    if (!saved) throw new Error('音乐偏好丢失或误关音效');
  }, async () => await S('localStorage.getItem("cognirogue.music") === "on"'));

  await boot();
  await step('游戏音效：从设置关闭后，战斗和地图都保持静音', async () => {
    await clickLabel('设置');
    await clickLabel('游戏音效');
    try {
      if (await S('localStorage.getItem("cognirogue.impactSound")') !== 'off') {
        throw new Error('静音偏好没有保存');
      }
      await boot(URL_ + '?dev=battle');
      await watchBattleSounds('c02');
      await clickCard(0);
      if (!await waitFor('opt')) throw new Error('静音时卡牌没有出题');
      await clickLabel('opt', await S('cog.state.panel.view.answer'));
      if (!await waitReady() || await S('cog.victory().striking || __battleSamples.length !== 0')) {
        throw new Error('打击未结束，或关闭后仍播放音效');
      }
      await boot(URL_ + '?dev=map');
      await watchSounds();
      await clickLabel('node');
      if (!await waitHand()) throw new Error('地图没有进入战斗');
      await expectOnlyBattleSounds();
    } finally {
      await evalJs('localStorage.removeItem("cognirogue.impactSound")');
    }
  }, async () => await S('__battleSamples.length === 0'));
}
