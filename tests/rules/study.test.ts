import { BAL, STAGES, STAGE_ROWS } from '../../src/core/model';
import type { Question } from '../../src/core/model';
import {
  G, answer, askCard, SAVE_KEY, saveRun, lastFeedback, acknowledgeStageReward, clearRun, endTurn, requestSettle, submitCombo, toggleCard,
  startBattle, startTurn, loadQuestionBank, startRun, allQuestions, resetStageMemory, recordAnswer,
  groupRunAnswers, isRetired, sourceBank, drawBattleQuestions, takeQuestion, resumeRun, panelOf,
  shuffleOptions, baseIdOf, endRun, takeAnswerUpload, finishAnswerUpload, answerHistory, enterNode,
  backToTitle, startReview, startStudy, startEndlessTest, syncStudyQuestions, currentStudyChapter,
  studyTopicLabel, studyTurnBlocked, curFloor, FLOOR_MAX,
} from '../../src/core';
import { bankProgress } from '../../src/core/library/stage';
import { chapterPicker, randomChapters } from '../../src/core/journey/chapters';
import { ok, playCorrectAt, installStorage, statOf } from './fixture';

const store = installStorage();

{
  const [active] = allQuestions();
  const old = { ...active, qid: 'disabled-version', disabled: true };
  const bank = { ...sourceBank(), byTopic: { [active.topic]: [old, active] } };
  ok(bankProgress(bank).total === 1, '停用的旧版本不增加掌握度分母');
}

{
  const rows = ['错错', '错对', '对错', '对对'].flatMap(qid => [...qid].map((result, i) => ({
    qid, type: 'answer' as const, right: result === '对', optionOrder: i ? [1, 0] : [0, 1],
  })));
  const { wrong, right, reset } = groupRunAnswers([...rows, { qid: '错对', type: 'reset' as const }]);
  ok(wrong.length === 2 && right.length === 2 && reset.length === 1
    && [...wrong, ...right].map(row => row.attempts[0].qid + row.misses).join() === '对错1,错错2,对对0,错对1'
    && right[1].attempts[0] === rows[3] && right[1].attempts[1] === rows[2],
    '重答按末次结果归类，累计错次、逐次选项顺序和重置事件独立保留');
}

// 答题记录即时持久化并独立同步
{
  const [same] = allQuestions();
  const duplicateOptions = { ...same, options: ['same', 'same'], answer: 1 };
  for (const noShuffle of [true, false]) {
    const view = shuffleOptions({ ...duplicateOptions, noShuffle });
    ok(view.originalIndices[view.answer] === 1 && new Set(view.originalIndices).size === 2,
      '同文案选项的原始序号不会混淆');
  }
  let oldUpload = takeAnswerUpload();
  while (oldUpload) {
    finishAnswerUpload(oldUpload, true);
    oldUpload = takeAnswerUpload();
  }
  const before = answerHistory().length;
  startRun(null, [], [Object.keys(sourceBank().byTopic)[0]]);
  const topic = G.topics[0];
  const qs = sourceBank().byTopic[topic];
  recordAnswer({ stageTopic: topic, qid: qs[0].qid, right: true, choice: 1 });
  recordAnswer({ stageTopic: topic, qid: qs[1].qid, right: false, choice: 2 });
  recordAnswer({ stageTopic: topic, qid: qs[0].qid, right: true, choice: 1 });
  G.runOk = 2;
  G.runBad = 1;
  const recent = answerHistory().slice(before);
  ok(recent.length === 3 && recent.every((row) => row.type === 'answer'), '每次作答立即进入同一份记录日志');

  endRun(false);
  const up = takeAnswerUpload();
  ok(!!up && up.events.some((event) => event.id === recent[0].id), '同步批次直接从未确认记录派生');
  ok(answerHistory().slice(before).every((row) => !row.archived), '结束游戏不会自动归档记录');
  ok(!!up?.events[0].qid.length, '同步事件保留题号');
  finishAnswerUpload(up!, false);
  const afterFailure = takeAnswerUpload(Date.now() + 6000);
  ok(afterFailure?.events[0].id === up?.events[0].id, '同步失败后保留同一批答题事件');
  finishAnswerUpload(afterFailure!, true);
}

// 五幕学习 / 自选主题复习
{
  resetStageMemory();
  const a = Object.keys(sourceBank().byTopic)[0];
  ok(startReview([a]), '打开单章复习结算回归场景');
  const [q] = G.runQuestions;
  recordAnswer({ stageTopic: q.topic, qid: q.qid, right: true, choice: q.answer + 1 });
  G.runOk = 1;
  endRun(false);
  const first = panelOf('report')!.data;
  ok(first.runOk === 1 && first.mastery === 0 && first.rows[0].mast === 0,
    '首答正确率 100% 不等于掌握度 100%');
  ok(startReview([a]), '再次进入同一章复习');
  recordAnswer({ stageTopic: q.topic, qid: q.qid, right: false, choice: q.answer === 0 ? 2 : 1 });
  for (let i = 0; i < 3; i++) recordAnswer({ stageTopic: q.topic, qid: q.qid, right: true, choice: q.answer + 1 });
  endRun(false);
  const mastered = panelOf('report')!.data;
  ok(mastered.mastery === 1 / G.runQuestions.length && mastered.rows[0].mast === mastered.mastery,
    '复习总结按实际通过题数计算，四对一错计入');
}
{
  resetStageMemory();
  const chapter = (name: string, count: number) => `## ${name}\n\n` + Array.from({ length: count }, (_, i) =>
    `### ${name}的第${i + 1}题？\nA) 正解\nB) 误解\n= A\n+ 解析。\n`).join('\n');
  const bank = (chapters: string) => loadQuestionBank(`# 课程测试\n\n${chapters}`).ok;
  const mark = (q: Question, ...answers: boolean[]) => answers.forEach(right => recordAnswer({
    stageTopic: q.topic, qid: q.qid, right, choice: right ? q.answer + 1 : 2,
  }));
  const drawAndMark = (right: boolean): Question => {
    const q = takeQuestion();
    if (!q) throw new Error('学习抽题测试意外无题');
    mark(q, right);
    if (right) G.runOk += 1;
    else G.runBad += 1;
    return q;
  };
  const finishBoss = () => {
    G.screen = 'battle';
    G.node = G.map.at(-1)![0];
    G.pending = 'win';
    requestSettle();
    if (panelOf('powerdrop') || panelOf('cardget')) acknowledgeStageReward();
    if (panelOf('cardget')) acknowledgeStageReward(); // 藏书票附赠卡牌确认后才进入下一幕。
    return panelOf('report')?.data;
  };

  ok(bank(Array.from({ length: 5 }, (_, i) => chapter(`第${i + 1}章`, 80)).join('\n')) && startStudy()
    && G.runQuestions.length === 400 && G.map.length === STAGE_ROWS, '400 题全量进入固定五幕学习');
  G.deck.push('c02');
  const route: number[] = [curFloor()];
  for (let i = 1; i < STAGES.length; i++) {
    const midway = finishBoss();
    // 首领可能掉落树脂，保留的牌会在过幕前精炼。
    ok(!midway && G.stage === i + 1 && G.map.length === STAGE_ROWS && G.deck.some(id => baseIdOf(id) === 'c02')
      && currentStudyChapter()?.index === 1, `第 ${i} 幕首领过后续塔，不强制切换章节，保留牌组`);
    route.push(curFloor());
  }
  ok(route.join() === '1,16,31,46,61', '学习楼层跨幕连续');
  backToTitle();
  ok(resumeRun() && G.practice?.study === true && curFloor() === 61 && G.runQuestions.length === 400,
    '五幕学习断点保留楼层和整库快照');
  const final = finishBoss();
  ok(!!final?.win && final.floor === FLOOR_MAX && final.study?.remaining === 400, '第 75 层才结算胜利，未掌握题仍保留');

  ok(startStudy(), '从零开始验证 400 题首轮覆盖');
  startBattle(G.map[0][0]);
  const firstPass = Array.from({ length: 400 }, () => drawAndMark(true));
  ok(new Set(firstPass.map(q => q.qid)).size === 400
    && firstPass.every((q, i) => q.topic === G.topics[Math.floor(i / 80)])
    && !currentStudyChapter() && studyTopicLabel() === '全库复练',
    '100% 正确率下，前 400 题严格按章且不重题，首轮完成不等于掌握');
  startBattle(G.map[0][0]);
  const firstReview = takeQuestion();
  ok(firstPass.some(q => q.qid === firstReview?.qid), '全库首轮答完，第 401 题才进入复练');

  ok(bank(chapter('10. 末章', 1) + '\n' + chapter('2. 前章', 3)) && startStudy(), '小题库同样进入完整塔');
  const [mastered, tied, fresh] = sourceBank().byTopic['2. 前章'];
  const [last] = sourceBank().byTopic['10. 末章'];
  mark(mastered, true, false, true, true, true);
  mark(tied, true, false, true, true);
  mark(last, true, true);
  ok(isRetired(mastered) && !isRetired(tied) && !isRetired(last), '4 对 1 错已通过，3 对 1 错和 2 对 0 错仍在常规池');
  drawBattleQuestions();
  ok(takeQuestion()?.qid === fresh.qid && currentStudyChapter()?.index === 1, '先按章节编号、再优先抽本章没答过的题');
  mark(fresh, true);
  ok(!currentStudyChapter() && studyTopicLabel() === '全库复练' && takeQuestion()?.qid === tied.qid,
    '没有新题时切到全库复练，优先较早的错题，掌握题不复用');
  mark(tied, true);
  ok(isRetired(tied) && studyTopicLabel() === '全库复练', '4 对 1 错通过，其他题还需复练');
  ok(takeQuestion()?.qid === last.qid, '复练可跨章轮换未掌握的不同题');
  ok(takeQuestion() === null, '本回合所有未掌握题均已问过时不重复抽题');
  mark(fresh, true, true);

  enterNode('0:0');
  G.enemy!.hp = G.enemy!.maxHp = 999;
  G.hand = ['base:strike', 'base:strike'];
  const before = answerHistory().length;
  const stamina = G.stamina;
  const hp = G.enemy!.hp;
  ok(toggleCard(0) && toggleCard(1) && submitCombo() && panelOf('question')?.qid === last.qid,
    '最后一道未掌握题仍要求作答');
  const line = G.combo!;
  answer(panelOf('question')!.view.answer);
  ok(isRetired(last) && G.stageTopic === '常规题已通过'
    && takeQuestion() === null && !panelOf('question'), '全部掌握后不再抽到任何一道题');
  ok(G.enemy!.hp === hp - statOf('base:strike').atk * 2 && G.runOk === 1 && G.stamina === stamina
    && line.cards[1].result === 'direct' && !line.cards[1].response && !!line.cards[1].applied
    && lastFeedback() === null && G.okThisTurn === 1
    && answerHistory().length === before + 1, '同组剩余牌直接生效，不伪造答题或耗体力');
  ok(startStudy() && G.map.length === STAGE_ROWS && takeQuestion() === null, '新局继续排除全部已掌握的题');

  const review = sourceBank().byTopic['2. 前章'][0];
  resetStageMemory();
  mark(review, false);
  ok(startReview(['2. 前章']) && !G.practice?.study && G.topics.length === 1 && G.map.length < STAGE_ROWS
    && G.runQuestions.every(q => q.topic === '2. 前章') && G.runQuestions[0].qid === review.qid,
    '复习仍可单选主题、优先错题且使用短关');
  ok(finishBoss()?.practice === true, '复习短关首领直接结算');
  ok(startReview(['10. 末章', '不存在', '10. 末章', '2. 前章']) && G.topics.join('|') === '10. 末章|2. 前章',
    '复习过滤无效章节，按选择顺序去重而不改成整本学习顺序');

  const names = Array.from({ length: BAL.topicsMax + 1 }, (_, i) => `第${i + 1}章`);
  const disabled = { ...review, disabled: true };
  const sample = { ...sourceBank(), byTopic: {
    ...Object.fromEntries(names.map(name => [name, [review, disabled]])), 停用: [disabled],
  } };
  const full = chapterPicker(sample, ['停用', names[0], ...names]);
  const extra = names[BAL.topicsMax];
  ok(full.picked.length === BAL.topicsMax && !full.choice(extra, true).available
    && full.toggle(extra).length === BAL.topicsMax && full.choice(names[0], true).total === 1,
    '选择上限和可用题量均排除重复、停用项');
  const removed = chapterPicker(sample, full.toggle(names[0]));
  ok(removed.choice(extra, true).available && removed.toggle(names[0]).join() === [...full.picked.slice(1), names[0]].join()
    && !full.names.includes('停用') && !randomChapters(sample).includes('停用'), '满额仍能取消，重选排在末尾，随机和手选均跳过全停用章节');

  ok(bank(chapter('1. 短章', 1) + '\n' + chapter('2. 新章', 12)) && startStudy(), '建立错题与新题混排场景');
  startBattle(G.map[0][0]);
  const mistake = drawAndMark(false);
  ok(currentStudyChapter()?.index === 2 && !isRetired(mistake), '第一章答错也算首轮已覆盖，下一道新题进入第二章');
  G.turn += 1;
  startTurn();
  const firstBattle = Array.from({ length: 4 }, () => drawAndMark(true));
  ok(firstBattle.every(q => q.topic !== mistake.topic), '第 5 个位置也不会复练本场答错的题');
  startBattle(G.map[0][0]);
  const nextBattle = Array.from({ length: 5 }, () => drawAndMark(true));
  const seenNew = [mistake, ...firstBattle, ...nextBattle.slice(0, 4)];
  ok(new Set(seenNew.map(q => q.qid)).size === 9 && nextBattle[4].qid === mistake.qid
    && currentStudyChapter()?.index === 2, '下一场第 5 个位置复练旧错题，其余位置推进新章');
  const remainder = Array.from({ length: 4 }, () => drawAndMark(true));
  ok(new Set([...seenNew, ...remainder].map(q => q.qid)).size === 13 && !currentStudyChapter() && studyTopicLabel() === '全库复练',
    '错题答对后也不会抢占未覆盖的新题，首轮覆盖后才跨章复练');

  const topicA = 't_' + 'a'.repeat(24), topicB = 't_' + 'b'.repeat(24);
  const withTopicId = (name: string, count: number, id: string) => chapter(name, count).replace('\n', ` <!-- topic: ${id} -->\n`);
  resetStageMemory();
  ok(bank(withTopicId('1. 收尾章', 1, topicA) + '\n' + withTopicId('2. 后续章', 2, topicB)) && startStudy(),
    '建立三道题的文档章节收尾回归场景');
  G.runBankId = 'doc-auto-refresh';
  const [tail, preview1, preview2] = G.runQuestions;
  enterNode('0:0');
  G.enemy!.hp = G.enemy!.maxHp = 999;
  G.hand = Array.from({ length: 5 }, () => 'base:strike');
  const startHp = G.enemy!.hp;
  const startHistory = answerHistory().length;
  const turn = G.turn;
  ok(askCard(0) && panelOf('question')?.qid === tail.qid, '先问当前章节剩余的一道题');
  ok(!answerHistory().length, '只是抽到最后一道题，不标记主题完成');
  answer(1 - panelOf('question')!.view.answer);
  ok(currentStudyChapter()?.index === 2 && G.stageTopic === '2. 后续章'
    && [0, 1, 2, 3].every(toggleCard) && submitCombo() && panelOf('question')?.qid === preview1.qid,
    '本章首轮完成后推进到下一章，不在同回合拆组重问错题');
  answer(panelOf('question')!.view.answer);
  const firstTwo = answerHistory();
  ok(panelOf('question')?.qid === preview2.qid && G.enemy!.hp === startHp, '补题仍按整组先答后出牌');
  ok(firstTwo[0]?.type === 'answer' && !firstTwo[0].right && firstTwo[0].refill === true
    && firstTwo[1]?.type === 'answer' && firstTwo[1].refill === true,
    '文档章节新题见底时，首答无论对错都随作答发出补题信号');
  answer(panelOf('question')!.view.answer);
  ok(!G.combo && !panelOf('question') && studyTurnBlocked() && G.turn === turn
    && G.hand.length === 2 && G.spentCards.length === 3 && G.stamina === BAL.staminaPerTurn - 1
    && G.enemy!.hp === startHp - statOf('base:strike').atk * 2 && answerHistory().length === startHistory + 3,
    '整库没有其他题时，未配题的牌留在手上，不额外扣体力、触发牌效或结束回合');
  ok(!askCard(0) && !currentStudyChapter() && G.stageTopic === '全库复练' && !isRetired(tail),
    '首轮结束不是全部掌握，题池耗尽也不能靠继续拆组免费出牌');
  endTurn();
  ok(G.turn === turn + 1 && !studyTurnBlocked() && askCard(0) && panelOf('question')?.qid === tail.qid,
    '手动结束回合后，未掌握的错题可以再练');
  answer(panelOf('question')!.view.answer);
  const upload = takeAnswerUpload();
  ok(upload?.v === 4 && upload.events.every(e => e.optionOrder?.length), '带选项顺序的作答使用新协议');
  ok(upload?.bankId === 'doc-auto-refresh' && upload.events.length === 4
    && upload.events.filter(e => e.refill).map(e => e.topic).join()
       === `${topicA},${topicB},${topicB}`, '首答信号随作答同步，错题重答不重复通知');
  if (upload) finishAnswerUpload(upload, true);

  for (const mode of ['review', 'test']) {
    resetStageMemory();
    if (mode === 'review') { startReview([topicA]); enterNode('0:0'); }
    else startEndlessTest([topicA]);
    G.hand[0] = 'base:guard';
    playCorrectAt(0);
    ok(answerHistory().every(e => e.type !== 'answer' || !e.refill),
      `${mode} 模式答完文档主题不触发自动补题`);
  }
  backToTitle();
  clearRun();
}

// 学习局在线补题：只追加，不抢题、不打断已提交的连招
{
  resetStageMemory();
  const a = 't_' + 'c'.repeat(24), b = 't_' + 'd'.repeat(24), c = 't_' + 'e'.repeat(24);
  const question = (id: string, stem: string) => `### ${stem}\n^ ${id}\nA) 正解\nB) 误解\n= A\n`;
  const topic = (id: string, title: string) => `## ${title} <!-- topic: ${id} -->\n`;
  const bankA = '# 补题回归\n' + topic(a, '1. 第一章');
  const oldA = question('q_old_a', '第一章旧题');
  const newA = question('q_new_a', '第一章补题');
  const bankB = topic(b, '2. 第二章') + question('q_b1', '第二章第一题') + question('q_b2', '第二章第二题');
  const otherTopic = topic(c, '3. 未在本局选择的主题') + question('q_c1', '第三章新题');
  const wrong = () => answer(1 - panelOf('question')!.view.answer);

  ok(loadQuestionBank(bankA + oldA + bankB).ok && startStudy() && enterNode('0:0'), '建立连招补题场景');
  G.hand = Array.from({ length: 4 }, () => 'base:guard');
  const oldPool = G.runQuestions;
  const originalBankId = G.runBankId;
  ok(toggleCard(0) && toggleCard(1) && submitCombo(), '提交连招后打开原题');
  const open = panelOf('question');
  ok(loadQuestionBank(bankA + question('q_old_a', '修改过的旧题') + newA + bankB + otherTopic).ok
    && syncStudyQuestions() === 0 && panelOf('question') === open && G.runQuestions === oldPool,
    '后台题库更新不换当前题，也不进本组待答题池');
  wrong();
  ok(panelOf('question')?.qid === oldPool[1].qid && syncStudyQuestions() === 0, '连招余下的题继续使用旧队列');
  wrong();
  G.runBankId = 'different-bank';
  ok(syncStudyQuestions() === 0 && G.runQuestions === oldPool, '不同题库的新增题不混入本局');
  G.runBankId = originalBankId;
  ok(syncStudyQuestions() === 1 && G.runQuestions[0] === oldPool[0]
    && G.runQuestions.map(q => q.qid).join() === [...oldPool.map(q => q.qid), 'q_new_a'].join()
    && syncStudyQuestions() === 0, '只追加所属主题的新题，保留旧题快照、顺序与唯一题号');
  const turn = G.turn;
  ok(askCard(0) && panelOf('question')?.qid === oldPool[2].qid, '本局后续章节的未答题不被补题抢占');
  wrong();
  ok(askCard(0) && panelOf('question')?.qid === 'q_new_a' && G.turn === turn, '补题在同一局进入实际抽题');
  wrong();

  resetStageMemory();
  ok(loadQuestionBank(bankA + oldA).ok && startStudy() && enterNode('0:0') && askCard(0), '建立题池用尽的补题场景');
  wrong();
  ok(studyTurnBlocked() && loadQuestionBank(bankA + oldA + newA).ok && syncStudyQuestions() === 1
    && !studyTurnBlocked() && askCard(0) && panelOf('question')?.qid === 'q_new_a',
    '题池刚用尽时，补题成功立即恢复本回合出牌，无需结束回合');
  const runId = G.runId;
  backToTitle();
  ok(resumeRun() && G.runId === runId && syncStudyQuestions() === 1, '恢复补题前的存档会补同步同一局');
  backToTitle();
  ok(loadQuestionBank(bankA + oldA).ok && resumeRun() && G.runQuestions.some(q => q.qid === 'q_new_a') && syncStudyQuestions() === 0,
    '已入本局题池的新题随存档恢复，题库回退也不删除');
  for (const mode of ['review', 'test']) {
    loadQuestionBank(bankA + oldA);
    ok((mode === 'review' ? startReview([a]) : startEndlessTest([a]))
      && loadQuestionBank(bankA + oldA + newA).ok && syncStudyQuestions() === 0 && G.runQuestions.length === 1,
      `${mode} 的题池不随后台补题改变`);
  }
  const edited = bankA + oldA + '! 停用\n' + newA;
  ok(loadQuestionBank(bankA + oldA + bankB).ok && startReview([a, b]), '建立多章复习局');
  const untouched = G.runQuestions.filter(q => q.topic === b);
  G.runCursor = G.runQuestions.length;
  ok(loadQuestionBank(edited + bankB + question('q_b3', '新增') + otherTopic).ok && syncStudyQuestions() === 1
    && G.runQuestions.length === 3 && G.runCursor === 2 && G.runQuestions[2].qid === 'q_new_a'
    && untouched.every((q, i) => G.runQuestions[i] === q), '只替换耗尽的选章，保留其余章节顺序和游标');
  ok(loadQuestionBank(bankA + oldA).ok && startReview([a]) && loadQuestionBank(edited).ok
    && syncStudyQuestions() === 1 && resumeRun() && G.runQuestions[0].qid === 'q_new_a'
    && enterNode('0:0') && askCard(0) && panelOf('question')?.qid === 'q_new_a', '唯一题编辑后，续玩可出牌并答新题');
  backToTitle();
  ok(startReview([a]), '建立仅有新题的复习断点');
  const checkpoint = G.runId;
  ok(loadQuestionBank(edited + '! 停用\n' + otherTopic).ok && !syncStudyQuestions() && !!panelOf('boon')?.msg
    && resumeRun() && G.runId === checkpoint && G.runQuestions.length === 1, '全停用提示重选而非跨章取题或覆盖断点');
  const legacy = JSON.parse(store.get(SAVE_KEY)!);
  store.set(SAVE_KEY, JSON.stringify({ ...legacy, runQuestions: [] }));
  ok(resumeRun() && !saveRun() && !enterNode('0:0') && loadQuestionBank(edited).ok && syncStudyQuestions() === 1
    && enterNode('0:0') && askCard(0), '已有空复习断点等到原库可用后恢复，不能提前进入空战斗');
  backToTitle();
  clearRun();
}
