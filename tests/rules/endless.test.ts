import { BAL, FOES } from '../../src/core/model';
import {
  G, answer, askCard, clearRun, endTurn, requestSettle, runSaveInfo, loadQuestionBank, resetStageMemory,
  recordAnswer, groupRunAnswers, runQuestionProgress, sourceBank, resumeRun, rulesOf, grantBlock, loseHp,
  panelOf, answerHistory, backToTitle, startReview, startEndlessTest, requestEndTest, confirmEndTest,
  basicDeck, testCardPool, validTestDeck, checkPending,
} from '../../src/core';
import { growthXp } from '../../src/core/infra/progress';
import { ok, playCorrectAt, installStorage } from './fixture';

installStorage();

// 无尽测试
{
  resetStageMemory();
  const screen = () => G.screen;
  const chapter = (name: string, count: number) => `## ${name}\n\n` + Array.from({ length: count }, (_, i) =>
    `### ${name}的第${i + 1}题？\nA) 正解\nB) 误解\n= A\n+ 解析。\n`).join('\n');
  const topic = '测试章';
  loadQuestionBank(`# 无尽测试题库\n\n${chapter(topic, 23)}\n${chapter('其他章', 1)}`);
  const retired = sourceBank().byTopic[topic][0];
  for (let i = 0; i < BAL.retireAt; i++) {
    recordAnswer({ stageTopic: topic, qid: retired.qid, right: true, choice: retired.answer + 1 });
  }
  const firstXp = growthXp();
  const history = answerHistory().length;
  startReview([topic]);
  const save = runSaveInfo();
  const deck = basicDeck();
  deck[0] = testCardPool().find(card => card.id === 'c02')!.id;
  ok(validTestDeck(deck) && !validTestDeck(deck.slice(1)) && !validTestDeck(deck.map(() => 'c02'))
    && !validTestDeck(deck.map((id, i) => i === 0 ? 'c02+' : id)),
    '测试限固定张数与同名上限，只能用已解锁的未精炼卡');
  ok(!startEndlessTest(['不存在'], deck) && !startEndlessTest([topic], []) && runSaveInfo() === save,
    '无效选题或牌组不会开启新局或影响已有存档');
  ok(startEndlessTest(['不存在', topic, topic], deck) && G.topics.length === 1 && G.topics[0] === topic
    && G.endless?.kills === 0 && !!G.enemy && screen() === 'battle'
    && G.map.length === 0 && G.deck.join() === deck.join() && G.powers.length === 0,
    '自选牌组直接开始无尽战斗，不生成地图和宝物');
  ok(G.runQuestions.length === 23 && G.runQuestions.every(q => q.topic === topic)
    && G.runQuestions.some(q => q.qid === retired.qid), '测试题池包含该主题所有题（不限 20 题，含已掌握的题）');

  const firstEnemy = G.enemy;
  const gold = G.gold;
  loseHp(7);
  const hp = G.hp;
  grantBlock(9);
  G.enemy!.hp = 1;
  G.hand[0] = 'base:heavy';
  playCorrectAt(0);
  ok(G.enemy !== firstEnemy && G.enemy!.key !== firstEnemy?.key && G.hp === hp && G.block === BAL.startBlock
    && G.gold === gold && G.deck.join() === deck.join() && G.turn === 1 && G.panel.k === 'none'
    && G.endless?.kills === 1 && G.runCursor === 1 && G.hand.length === rulesOf().draw,
    '真实出牌击杀后自动换敌、清格挡、重抽手牌；不回血、不发金币、不跳题');

  // 高血量的测试桩让 23 道首答与一次回访都在同一场完成。
  G.enemy!.hp = G.enemy!.maxHp = 10000;
  let missed = '';
  for (let i = 1; i <= 24; i++) {
    G.hand[0] = 'base:heavy';
    askCard(0);
    const q = panelOf('question')!;
    if (i === 1) missed = q.qid;
    if (i === 23) ok(q.qid === G.runQuestions[0].qid, '覆盖完全部题后回到池首，战斗仍能出牌');
    if (i === 24) ok(q.qid === missed, '先前答错的题会再次进入战斗');
    answer(i === 1 ? (q.view.answer + 1) % q.view.options.length : q.view.answer);
  }
  const progress = runQuestionProgress();
  ok(progress.answered === 23 && progress.unanswered === 0 && G.endless?.firstCorrect === 22
    && G.qSolved[missed] && answerHistory().slice(history).filter(r => r.type === 'answer' && !r.historyOnly).length === 23,
    '错题重答可以生效，但不会抬高首答成绩或重复写入学习记忆');
  const saved = groupRunAnswers(answerHistory().slice(history));
  ok(saved.right.length === 23 && !saved.wrong.length && saved.right[0].attempts.length === 2
    && saved.right[0].attempts[0].qid === missed && saved.right[0].misses === 1,
    '无尽重答保留逐次历史，末次答对后移到答对列表并保留错次');
  const attempts = G.runAnswers.filter(row => row.qid === missed);
  ok(G.runAnswers.length === 25 && attempts.length === 2 && !attempts[0].right && attempts[1].right
    && attempts[1].choice === G.runQuestions.find(q => q.qid === missed)!.answer + 1,
    '本局详情保留无尽重答及洗牌前的选项，且跨场不丢明细');
  G.hand[0] = 'base:heavy';
  ok(askCard(0), '主动结束前可以有尚未提交的题');
  requestEndTest();
  ok(panelOf('test-end')?.from.k === 'question', '作答途中也可以请求主动结束');
  confirmEndTest();
  const result = panelOf('report')?.data;
  ok(result?.test?.reason === 'quit' && result.test.kills === 1 && result.test.answered === 23
    && result.test.firstCorrect === 22 && result.test.total === 23 && G.runAnswers.length === 25 && !G.pending && !G.combo && !G.enemy,
    '主动结束进入结算，未提交的题不计分，并清理战斗状态');
  ok(growthXp() - firstXp === Math.floor(23 / BAL.growthXp.attemptsPerXp) + Math.floor(22 / BAL.growthXp.correctPerXp)
    && result?.growth.exploration === 0, '无尽只发放首答经验，主动结束会结算最后一场');
  ok(runSaveInfo() === save && resumeRun() && !!G.practice && !G.endless, '测试不覆盖或清除已有复习断点');

  startEndlessTest([topic]);
  for (let i = 0; i < 41; i++) {
    G.enemy!.hp = 0;
    G.pending = G.enemy!.type === 'boss' ? 'win' : 'clear';
    requestSettle();
  }
  ok(screen() === 'battle' && G.endless?.kills === 41 && G.stage === 5 && G.enemy!.hp > 0
    && G.enemy!.baseDmg >= FOES.find(foe => foe.key === G.enemy!.key)!.dmg + BAL.foeDmgAdd + 2,
    '打完五套敌人仍能继续应战，新一轮提升敌人强度');
  G.enemy!.moves = [{ k: 'atk' }];
  G.turn = 2;
  loseHp(G.hp - 1);
  endTurn();
  ok(panelOf('report')?.data.test?.reason === 'dead' && panelOf('report')?.data.test?.kills === 41,
    '敌方真实攻击造成阵亡后自动结算，不误记击杀数');
  startEndlessTest([topic]);
  G.enemy!.hp = 0;
  loseHp(G.hp);
  checkPending();
  requestSettle();
  ok(panelOf('report')?.data.test?.reason === 'dead' && panelOf('report')?.data.test?.kills === 1,
    '双方同时归零也自动结算，仍计入这次击杀');
  backToTitle();
  clearRun();
}
