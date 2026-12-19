export default async function ({
  checkSyncedAnswers, URL_, evalJs, boot, step, continueWrong, clickLabel, pressKey, selectCard, waitReady, waitFor, waitGone,
  readCanvasText, waitCanvasText, verifyAnswerOption, S, waitAnimation
}) {
  await boot(URL_ + '?dev=battle');
  await step('战斗顶栏：重答不重复计覆盖，作答详情分开查看错题和答对记录且不推进战斗', async () => {
    await evalJs(`(() => {
      const G = cog.state;
      const [a, b, c] = G.runQuestions;
      [a, b, c].forEach((q, i) => Object.assign(q, {
        q: ['第一道题', '第二道题', '第三道题'][i], options: ['正确选项', '错误选项'], answer: 0,
        noShuffle: false, explain: '作答解析示例',
      }));
      G.qLeft = [a, c, b, a];
      G.hand = Array(5).fill('base:guard');
    })()`);
    const assertTopbar = async () => {
      if (!await S(`(async () => {
        // 顶栏底色跟着色板走，不写死像素：换色板时这里不会悄悄变红。
        const { ARCHIVE } = await import('/src/gfx/theme.ts');
        const want = [1, 3, 5].map(i => parseInt(ARCHIVE.panel.slice(i, i + 2), 16)).join();
        const { topbar, power } = cog.battleLayout().hud;
        const canvas = document.querySelector('#game');
        const ctx = canvas.getContext('2d');
        const box = canvas.getBoundingClientRect();
        const { viewport } = await import('/src/gfx/canvas.ts');
        const panelAt = (cx, cy) => {
            const p = cog.toScreen(cx, cy);
            const x = Math.floor((p.x - box.left) * canvas.width / box.width);
            const y = Math.floor((p.y - box.top) * canvas.height / box.height);
            return ctx.getImageData(x, y, 1, 1).data.slice(0, 3).join() === want;
        };
        const center = topbar.x + topbar.w / 2;
        const sampleY = topbar.y + 5;
        return topbar.x === viewport.x && topbar.y === viewport.y && topbar.w === viewport.w
          && power.y > topbar.y + topbar.h
          && [topbar.x + 8, center, topbar.x + topbar.w - 8].every(x => panelAt(x, sampleY));
      })()`)) throw new Error('进度栏外边距或底色错误');
    };
    const assertProgress = async (answered) => {
      const { total, progress } = await S('({ total: cog.state.runQuestions.length, progress: cog.battleLayout().hud.progress })');
      if (total < 3 || progress.floor !== 1 || progress.answered !== answered || progress.unanswered !== total - answered) {
        throw new Error('战斗进度统计错误：' + JSON.stringify({ total, progress, expected: answered }));
      }
    };
    await assertProgress(0);
    await assertTopbar();
    if (!await waitGone('本局错题')) throw new Error('无作答时不应有详情热区');
    const views = [];
    for (const idx of [0, 1, 2, 3]) await selectCard(idx);
    await clickLabel('submit-combo');
    for (const [right, before, after] of [[false, 0, 1], [true, 1, 2], [false, 2, 3], [true, 3, 3]]) {
      if (!await waitFor('opt')) throw new Error('没有显示进度测试题');
      await assertTopbar();
      if (!await S(`(() => {
        const { topbar } = cog.battleLayout().hud;
        return cog.quiz().geom.y > topbar.y + topbar.h
          && !cog.hots().some(h => ['本局错题', '本局答对', 'draw-pile', 'discard-pile', 'deck', 'endturn', 'submit-combo'].includes(h.label));
      })()`)) {
        throw new Error('答题面板覆盖顶栏，或答题期间仍可看记录或操作底栏');
      }
      await assertProgress(before);
      const view = await S('cog.state.panel.view');
      views.push(view);
      await clickLabel('opt', right ? view.answer : (view.answer + 1) % view.options.length);
      if (!right) await continueWrong();
      if (!await waitAnimation(`cog.state.runAnswers.length === ${before + 1}`)) throw new Error('作答未提交');
      await assertProgress(after);
    }
    if (!await waitGone('本局错题')) throw new Error('结算演出期间仍可查看作答详情');
    if ((await readCanvasText()).some(row => row.value === '→')) throw new Error('战场上仍有长选项纠错条');
    if (!await waitReady()) throw new Error('进度测试后战斗没有解锁');
    // 确认同步确实移除了待上传事件，详情仍可完整回看。
    await checkSyncedAnswers([await S('cog.state.runId')], async ({ lib }) => {
      const { runId, runBankId, runAnswers } = cog.state;
      const records = (await lib.remoteAnswerRun(runBankId, runId))?.reverse();
      if (records?.length !== 4 || records.some((row, i) => row.optionOrder?.join() !== runAnswers[i].optionOrder.join())) {
        throw Error('服务返回的作答记录数量或选项顺序不符');
      }
    });
    await selectCard(0);
    const battleState = `(() => {
      const { turn, hand, selected, stamina, hp, block, enemy } = cog.state;
      return JSON.stringify({ turn, hand, selected, stamina, hp, block, enemy });
    })()`;
    const before = await S(battleState);
    if (!await waitFor('本局错题')) throw new Error('本局错题未开放点击');
    await clickLabel('本局错题');
    if (!await waitFor('作答详情窗口') || !await waitGone('本局错题') || !await waitGone('submit-combo')) {
      throw new Error('详情窗口未打开，或仍可操作战斗');
    }
    for (const [click, counter, i, title, right] of [
      [null, '1 / 1', 2, '第三道题', false],
      ['查看答对', '第 2 / 2 次作答', 3, '第一道题', true],
      ['上一次作答', '第 1 / 2 次作答', 0, '第一道题', false],
      ['下一次作答', '第 2 / 2 次作答', 3, '第一道题', true],
      ['下一题', '2 / 2', 1, '第二道题', true],
    ]) {
      if (click) await clickLabel(click);
      const painted = await waitCanvasText(counter);
      if (![title, right ? '答对' : '答错', '本局答错 1 次', '解析', '作答解析示例']
        .every(value => painted.some(row => row.value === value))) {
        throw new Error(`作答详情第 ${i + 1} 次的顺序、判定或说明不正确`);
      }
      verifyAnswerOption(painted, right ? '回答正确' : '正确答案', '正确选项');
      if (!right) verifyAnswerOption(painted, '你的选择', '错误选项');
      views[i].options.forEach((value, position) => verifyAnswerOption(painted, value, String.fromCharCode(65 + position)));
    }
    await clickLabel('上一题');
    await waitCanvasText('1 / 2');
    await pressKey('Enter');
    if (await S('cog.state.panel.k') !== 'answer-review') throw new Error('回车键穿透详情窗口');
    await clickLabel('×');
    if (!await waitFor('本局错题') || before !== await S(battleState)) throw new Error('关闭窗口改变了战斗状态');
    await clickLabel('本局答对');
    await waitCanvasText('1 / 2');
    await clickLabel('查看第2题');
    await waitCanvasText('2 / 2');
    await clickLabel('查看错题');
    await waitCanvasText('1 / 1');
    if (!await waitGone('查看第2题')) throw new Error('已改对的题仍在错题列表');
    if (!await waitFor('×')) throw new Error('再次打开后没有关闭按钮');
    await clickLabel('×');
    if (!await waitFor('本局错题') || before !== await S(battleState)) throw new Error('点击关闭没有返回同一战斗');
  });
}
