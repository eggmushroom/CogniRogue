import {
  G, answer, askCard, canAsk, startBattle, loadQuestionBank, PACK, startRun, genStage,
  allQuestions, stageMemOf, resetStageMemory, BASICS, drawBattleQuestions, battleQuestionCount, takeQuestion,
  MAX_PICK_PER_RUN, panelOf,
} from '../../src/core';
import { words, ok } from './fixture';

// 阶段题库：每一幕切自己那一章，卡与题解耦
// 这条是给"每 stage 一个 bank"的契约：点开哪张牌不重要，重要的是当前幕。
{
  resetStageMemory();
  loadQuestionBank(words);
  startRun(null, [], ['基础动词', '生活名词']);
  ok(allQuestions().every((q) => q.qid.startsWith('q_')), '每道题都有稳定题号');

  // 一局只建一次临时题库：按主题连续排，五幕共用，不随换幕重切。
  const order = G.runQuestions.map(q => q.topic);
  const cut = order.findIndex((t) => t !== '基础动词');
  ok(cut > 0 && order.slice(cut).every((t) => t === '生活名词'),
    `临时题库按主题连续：${cut} 道「基础动词」+ ${order.length - cut} 道「生活名词」`);

  G.node = G.map[0][0];
  startBattle(G.node);


  // 卡和题解耦：随便一张知识卡，抽的都是本局主题里的题。
  const other = PACK.cards.find((c) => c.kind === 'knowledge')!;
  G.hand[0] = other.id;
  askCard(0);
  const p1 = panelOf('question')!;
  ok(p1.k === 'question' && G.topics.includes(p1.topic),
    `卡「${other.name}」抽的是本局主题的题（题「${p1.topic}」）`);
  ok(!!p1.qid && G.runQuestions.some(q => q.qid === p1.qid), '题号来自本局临时题库');
  answer(p1.view.answer);
  ok(stageMemOf(p1.topic).ok > 0, '答题记进题目自己的主题（不按幕、不按卡）');

  // 换幕不换题库：第 2 幕仍从同一份临时题库往前走
  const cursor = G.runCursor;
  G.stage = 2;
  G.map = genStage(2);
  G.node = G.map[0][0];
  drawBattleQuestions();
  ok(G.runCursor > cursor, `换幕后继续沿同一份题库走（游标 ${cursor} → ${G.runCursor}）`);
  ok(G.qLeft.every((q) => G.topics.includes(q.topic)), '换幕后抽到的仍是本局主题里的题');
}

// 题库可替换，卡牌和 card id 不动
// 这是给后面 agent 动态更新题库留的边界：BANK 是 let，PACK/CATALOG 是常量。
{
  const custom = `# Agent 题库

## 自定义主题

### 1+1=?
A) 1
B) 2
C) 3
= B
+ 二
`;
  const cards = JSON.stringify(PACK.cards);
  const loaded = loadQuestionBank(custom);
  ok(loaded.ok, `外部题库可载入（${loaded.msg}）`);

  startRun();
  G.node = G.map[0][0];
  startBattle(G.node);

  const before = G.deck.join('|');
  // 固定一张知识卡，让起手测试不依赖洗牌。
  const bCard = PACK.cards[0];
  G.hand[0] = bCard.id;
  const i = G.hand.findIndex((e) => canAsk(e));
  if (i < 0) throw new Error('题库替换测试：没有可问的牌');
  askCard(i);
  const p = panelOf('question')!;
  ok(p.k === 'question' && p.q?.q === '1+1=?', '题目来自新题库');
  ok(G.deck.join('|') === before, '换题库不改变牌组/card id');
  ok(JSON.stringify(PACK.cards) === cards, 'PACK 不受题库内容影响');
}

// 战斗题池
// 验开战题量、题目上限与兜底复用。
{
  loadQuestionBank(words);
  startRun();
  G.node = G.map[0][0];
  startBattle(G.node);


  // (a) 开战预抽题：题量按牌组算，且不超过本局配额
  const want = battleQuestionCount(G.deck);
  ok(G.qLeft.length === want, `开战预抽 ${G.qLeft.length} 道题（应 ${want}）`);
  const picked = G.qLeft.map((q) => q.qid);
  ok(new Set(picked).size === picked.length, '预抽的题不重复');
  const cb = 'c93';

  G.node = G.map[0][0];
  startBattle(G.node);
  ok(G.qLeft.length === battleQuestionCount(G.deck), '新一场战斗重新预抽题目');

  // (e) 一道题本局最多被抽到 3 次
  G.qPicked = {};
  G.qLeft = [];
  const one = allQuestions()[0];
  for (let i = 0; i < 3; i++) { G.qLeft = [one]; takeQuestion(); }
  ok(G.qPicked[one.qid] === MAX_PICK_PER_RUN, `同一道题被抽到 ${G.qPicked[one.qid]} 次（上限 ${MAX_PICK_PER_RUN}）`);
  G.qLeft = [one];
  const over = takeQuestion();
  ok(over === null || over.qid !== one.qid, '第 4 次不再给出这道题');

  // (f) 新题用完之后不锁牌：池空时进入复用路径，知识卡仍然能点
  G.qLeft = [];
  const reuse = takeQuestion();
  ok(reuse !== null, '新题用完仍然能出题（复用本章问得最少的题）');
  ok(canAsk(cb), '新题用完，知识卡仍能从题库复用题目');

  const cDeck = [...Array(10).fill(BASICS[0].id), ...Array(10).fill(cb)];
  ok(battleQuestionCount(cDeck) === battleQuestionCount(Array(20).fill(cb)), '基础牌与知识卡都计入预抽题量');
}
