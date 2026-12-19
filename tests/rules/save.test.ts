import { BAL, POWERS } from '../../src/core/model';
import type { MapNode, PowerId, Question } from '../../src/core/model';
import {
  G, ackCardGet, acknowledgeStageReward, clearRun, defOf, requestSettle, runSaveFailed, runSaveInfo,
  saveRun, openPowerDrop, genStage, allQuestions, recordAnswer, runQuestionProgress, sourceBank,
  resumeRun, rulesOf, panelOf, SNAP_V, SAVE_KEY, endRun, answerHistory, availableNodes, buyShopOffer,
  enterNode, grantGold, leaveShop, openShop, shopOfferBlocker, shopStock, browseShop, spendGold, startReview, curFloor,
} from '../../src/core';
import { ok, panelKind, installStorage, statOf } from './fixture';

// 存档
// 版本或形状对不上就当没有存档。
{
  let rejectSave = false;
  const store = installStorage(key => rejectSave && key === SAVE_KEY);

  const base = {
    v: SNAP_V, stage: 1, mode: null, hp: 50, maxHp: 70,
    deck: ['base:strike'], powers: [],
    map: genStage(1), pos: null, seen: {}, eventsSeen: [], topicWrong: {},
    floors: 0, runOk: 0, runBad: 0, answerDraws: 0,
    qPicked: {}, onceStage: [], onceRun: [], upGrade: 0,
    // 一局的主题与临时题库也要在断点里；缺了它们读档后题目会对不上
    topics: [Object.keys(sourceBank().byTopic)[0] ?? '未分类'],
    runQuestions: [], runBankId: 'words', runId: 'run-stagecheck', runCursor: 0, qSolved: {},
  };
  const put = (snap: unknown) => {
    clearRun();
    store.set(SAVE_KEY, JSON.stringify(snap));
  };

  put(base);
  const startKeys = base.map[0].map(nd => nd.key);
  ok(runSaveInfo()?.stage === 1 && resumeRun() && availableNodes().join() === startKeys.join()
    && enterNode(startKeys[1]) && G.node?.key === startKeys[1], '多起点地图可续档，所有起点可选，可从第二个起点开战');
  const oldMap = base.map.map(row => row.map(node => node.type === 'shop' ? { ...node, type: 'event' } : node));
  oldMap[0] = [{ ...oldMap[0][0], next: oldMap[1].map(nd => nd.i) }];
  put({ ...base, map: oldMap });
  ok(resumeRun() && availableNodes().join() === '0:0' && G.gold === BAL.economy.start
    && !G.map.flat().some(nd => nd.type === 'shop'), '旧断点保留单起点和原路线，缺少钱包时仍可续档');
  const longMap: MapNode[][] = Array.from({ length: 20 }, (_, r) => [{
    r, i: 0, key: `${r}:0`, col: 2, type: r === 19 ? 'boss' : r === 18 ? 'rest' : 'fight', next: r === 19 ? [] : [0],
  }]);
  put({ ...base, map: longMap, stage: 2, pos: { r: 18, i: 0 } });
  ok(runSaveInfo()?.floor === 39 && resumeRun() && curFloor() === 39 && availableNodes().join() === '19:0',
    '20 层旧图保留原出口、位置和全局层号');
  ok(enterNode('19:0') && curFloor() === 40, '旧图首领仍是第 40 层');
  G.enemy!.hp = 0;
  G.pending = 'win';
  requestSettle();
  if (panelOf('powerdrop')) acknowledgeStageReward();
  if (panelOf('cardget')) acknowledgeStageReward();
  ok(G.map.length === 15 && curFloor() === 41 && runSaveInfo()?.floor === 41 && resumeRun() && curFloor() === 41,
    '旧图通关后切换 15 层新图，重新续档仍是第 41 层');
  put({ ...base, map: longMap.slice(0, 18).concat([{ ...longMap[19][0], r: 18, key: '18:0' }]) });
  ok(runSaveInfo() === null, '不接受非标准长度的完整地图');
  const crossingMap = structuredClone(base.map);
  crossingMap[2] = [0, 1].map(i => ({
    ...crossingMap[2][0], i, col: i + 1, key: `2:${i}`, type: 'fight', next: [0],
  }));
  crossingMap[1].forEach((nd, i) => { nd.next = i === 1 ? [0] : [1]; });
  put({ ...base, map: crossingMap, pos: { r: 1, i: 0 }, seen: { '0:0': true, '1:0': true }, floors: 2 });
  ok(resumeRun() && G.pos?.r === 1 && G.pos.i === 0 && G.seen['1:0']
    && G.map[1][0].next.includes(1) && !G.map[1][1].next.includes(0),
    '有交叉的旧断点续档后保留当前位置和原有出口，并修正交叉连线');
  for (const gold of [-1, 2.5, Number.MAX_SAFE_INTEGER + 1, '80', null]) {
    put({ ...base, gold });
    ok(!resumeRun(), `拒绝不合法的断点金币：${gold}`);
  }

  put({ ...base, gold: 0 });
  ok(resumeRun() && G.gold === 0, '零余额不被初始金币覆盖');
  ok(grantGold(-1) === 0 && grantGold(0.5) === 0 && !spendGold(-5) && !spendGold(1) && G.gold === 0,
    '钱包拒绝非正数、小数和超额支出');
  const shop = G.map.flat().find((nd) => nd.type === 'shop')!;
  const parent = G.map[shop.r - 1].find((nd) => nd.next.includes(shop.i))!;
  G.pos = { r: parent.r, i: parent.i };
  saveRun();
  const beforeShop = store.get(SAVE_KEY);
  enterNode(shop.key);
  const offers = panelOf('shop')!.offers.filter(o => o.k === 'card');
  const [offer] = offers;
  ok(offers.length === BAL.economy.stock && new Set(offers.map(o => o.id)).size === offers.length,
    '进店生成四种商品，在店期间不补货');
  ok(shopOfferBlocker(offer) === 'gold' && !buyShopOffer(0) && G.deck.length === 1, '金币不足不扣款、不入牌组');
  const shelf = panelOf('shop')!;
  const poor = shopStock(shelf).cards[0];
  ok(poor.shortfall === offer.price - G.gold && poor.block === 'gold', '货架显示购买差额');
  grantGold(offer.price);
  browseShop(true);
  const available = shopStock(shelf).cards[0];
  browseShop(false);
  ok(!available.buy() && G.gold === offer.price, '退出货架后旧热区不能购买');
  browseShop(true);
  G.deck.push(...Array<string>(rulesOf().maxCopies).fill(offer.id + '+'));
  ok(!available.buy() && shopOfferBlocker(offer) === 'copies' && !buyShopOffer(0) && G.gold === offer.price,
    '精炼副本也计入同一种牌的购买上限');
  G.deck.length = 1;
  ok(buyShopOffer(0) && G.gold === 0 && shopOfferBlocker(offer) === 'sold' && !buyShopOffer(0)
    && G.deck.length === 2 && G.deck[1] === offer.id && store.get(SAVE_KEY) === beforeShop,
    '购买只扣一次，商品保留为已售，离店前不产生半笔交易存档');
  leaveShop();
  ok(resumeRun() && G.pos?.r === shop.r && G.pos?.i === shop.i && G.gold === 0 && G.deck[1] === offer.id,
    '离店后推进路线，余额与购买的牌一起保存');

  const { relicPrice } = BAL.economy;
  const nonOwnedStock = (ids: PowerId[], gold: number) => {
    put({ ...base, gold, powers: POWERS.filter(p => !ids.includes(p.id)).map(p => p.id) });
    resumeRun();
    G.pos = { r: parent.r, i: parent.i };
    enterNode(shop.key);
    return panelOf('shop')!;
  };
  const poorRelicShop = nonOwnedStock(['board'], relicPrice - 1);
  const poorBoard = poorRelicShop.offers.findIndex(o => o.id === 'board');
  ok(!buyShopOffer(poorBoard) && G.gold === relicPrice - 1 && !G.powers.includes('board'),
    '金币不足时不能购买宝物');
  const relicShop = nonOwnedStock(['board', 'spine'], relicPrice * 2);
  const relicOffers = relicShop.offers.filter(o => o.k === 'relic');
  ok(relicOffers.length === 2 && new Set(relicOffers.map(o => o.id)).size === relicOffers.length
    && relicOffers.every(o => !G.powers.includes(o.id) && o.price === relicPrice),
    '商店陈列全部尚未拥有的宝物，不重复摆货');
  const board = relicShop.offers.findIndex(o => o.id === 'board');
  const other = relicShop.offers.findIndex(o => o.id === 'spine');
  const oldDraw = rulesOf().draw, oldHp = G.hp, oldMax = G.maxHp;
  ok(buyShopOffer(board) && G.powers.includes('board') && rulesOf().draw === oldDraw + BAL.boardDraw
    && G.gold === relicPrice && G.deck.length === base.deck.length,
    '常驻宝物买到立刻改变规则，不加入牌组');
  ok(!buyShopOffer(board) && G.gold === relicPrice, '已售宝物不能重复购买');
  const hpBeforeSpine = G.hp, maxHpBeforeSpine = G.maxHp;
  ok(shopOfferBlocker(relicShop.offers[other]) === null && buyShopOffer(other)
    && G.powers.includes('spine') && G.gold === 0,
    '同一家商店可以连续购买多件宝物');
  ok(G.hp === hpBeforeSpine + BAL.spineHp && G.maxHp === maxHpBeforeSpine + BAL.spineHp,
    '第二件拾取型宝物只执行一次效果');
  const spineShop = nonOwnedStock(['spine'], relicPrice);
  const spine = spineShop.offers.findIndex(o => o.id === 'spine');
  ok(buyShopOffer(spine) && G.hp === oldHp + BAL.spineHp && G.maxHp === oldMax + BAL.spineHp && G.gold === 0,
    '拾取型宝物购买时只执行一次效果');
  leaveShop();
  ok(resumeRun() && G.powers.includes('board') && G.powers.includes('spine') && G.gold === 0
    && G.hp === oldHp + BAL.spineHp && G.maxHp === oldMax + BAL.spineHp,
    '续档保留宝物与金币，不会重新结算拾取效果');
  openPowerDrop();
  ok(panelKind() === 'none', '买过的宝物也不会再掉落');
  openShop();
  ok(panelOf('shop')!.offers.every(o => o.k === 'card'), '宝物池空时保留知识卡货架');

  const exShop = nonOwnedStock(['exlibris'], relicPrice * 2);
  const exIndex = exShop.offers.findIndex(o => o.id === 'exlibris');
  ok(buyShopOffer(exIndex) && panelOf('cardget')?.ids.length === BAL.exlibrisCards
    && G.deck.length === base.deck.length + BAL.exlibrisCards && G.gold === relicPrice,
    '购买藏书票后展示已获得的牌');
  ackCardGet();
  ok(panelOf('shop') === exShop && G.node?.key === shop.key && G.pos?.r === parent.r
    && !buyShopOffer(exIndex) && G.gold === relicPrice,
    '确认赠牌回到原商店，而不是结束节点或刷新库存');
  leaveShop();

  const resinShop = nonOwnedStock(['resin'], relicPrice);
  const resinIndex = resinShop.offers.findIndex(o => o.id === 'resin');
  G.deck.push('c04', 'base:guard+');
  ok(buyShopOffer(resinIndex) && G.deck.join() === 'base:strike+,c04+,base:guard+'
    && resinShop.notice === '已精炼 2 张牌', '商店购买树脂时立即精炼现有牌组，并显示实际精炼张数');
  const laterIndex = resinShop.offers.findIndex(o => o.k === 'card' && o.id !== 'c04');
  const later = resinShop.offers[laterIndex];
  grantGold(later.price);
  const boughtLater = buyShopOffer(laterIndex);
  leaveShop();
  ok(boughtLater && resumeRun() && G.deck.join() === `base:strike+,c04+,base:guard+,${later.id}`,
    '树脂：离店续档保留已精炼的牌，后来购入的牌保持普通版本');

  const savedQuestion = allQuestions()[0] as Question;
  const questionState = { ...base, runQueue: [savedQuestion.qid], runQuestions: [savedQuestion], runBankId: 'test-doc' };
  put(questionState);
  resumeRun();
  ok(G.runQuestions[0]?.qid === savedQuestion.qid, '服务端题目快照随断点恢复');
  ok(runQuestionProgress().unanswered === 1, '本局未作答的题随断点恢复');
  recordAnswer({ stageTopic: savedQuestion.topic, qid: savedQuestion.qid, right: false, choice: 2 });
  ok(answerHistory().at(-1)?.bankId === 'test-doc', '续档作答归到原题库，而非当前题库');
  G.qAnswered[savedQuestion.qid] = true;
  G.runAnswers = [
    { type: 'answer', qid: savedQuestion.qid, right: false, choice: 2 },
    { type: 'answer', qid: savedQuestion.qid, right: true, choice: savedQuestion.answer + 1 },
  ];
  const beforeResume = JSON.stringify(G.runAnswers);
  saveRun();
  const compact = JSON.parse(store.get(SAVE_KEY)!);
  ok(!('runQueue' in compact) && !('stageOk' in compact), '新档只保存一份题目顺序，不写重复统计');
  G.qAnswered = {};
  G.runAnswers = [];
  resumeRun();
  ok(runQuestionProgress().answered === 1, '本局已作答集合能保存和恢复');
  ok(JSON.stringify(G.runAnswers) === beforeResume, '续档保留逐次作答的原始选项和提交顺序');
  const lastSaved = store.get(SAVE_KEY);
  rejectSave = true;
  G.hp -= 5;
  ok(!saveRun() && runSaveFailed() && store.get(SAVE_KEY) === lastSaved, '配额不足时显示未保存，并保留上一节点断点');
  rejectSave = false;
  ok(saveRun() && !runSaveFailed() && runSaveInfo()?.hp === G.hp, '下一节点成功写入后清除未保存提示');
  const previousRun = store.get(SAVE_KEY);
  rejectSave = true;
  ok(startReview([savedQuestion.topic]) && runSaveFailed() && store.get(SAVE_KEY) === previousRun,
    '新局首次写入失败不覆盖旧局，且明确提示');
  endRun(false);
  ok(store.get(SAVE_KEY) === previousRun, '未保存的新局结算不删除旧局断点');
  rejectSave = false;
  put({ ...questionState, qPicked: { [savedQuestion.qid]: 2 } });
  resumeRun();
  ok(runQuestionProgress().answered === 1 && !G.runAnswers.length, '无明细的旧断点仍可恢复覆盖进度');
  put({ ...questionState, qAnswered: { [savedQuestion.qid]: false } });
  ok(runSaveInfo() === null, '拒绝作答集合形状错误的存档');
  put({ ...base, runBankId: '' });
  ok(runSaveInfo() === null, '缺少来源题库的存档被拒绝');
  put({ ...base, v: SNAP_V - 1 });
  ok(runSaveInfo() === null, '旧版本号存档被拒绝');
  put({ ...base, qPicked: { q_demo: -1 } });
  ok(runSaveInfo() === null, '题目曝光计数为负的存档被拒绝');

  put({ ...base, mode: 'study' });
  ok(runSaveInfo()?.stage === 1, '带模式的存档可读');
  resumeRun();
  ok(G.mode === 'study', 'mode 随断点存回来');
  ok(Object.keys(G.cardPlays).length === 0 && G.nextBoost === null && G.hand.length === 0,
    '续档把战斗瞬时字段清空（cardPlays / nextBoost / hand）');

  put({ ...base, qPicked: { q_demo: 2 }, runOk: 3, runBad: 1 });
  resumeRun();
  ok(G.qPicked.q_demo === 2, `题目曝光计数随断点存回来（${G.qPicked.q_demo}）`);
  ok(G.runOk === 3 && G.runBad === 1,
    `本局答题计数随断点存回来（${G.runOk} / ${G.runBad}）`);

  const oldId = 'legacy-card-id';
  put({ ...base, deck: [oldId] });
  ok(runSaveInfo() === null, '旧卡 id 存档被当前版本拒绝');

  // 精炼后缀要能原样读回。
  put({ ...base, deck: ['base:strike+', 'base:strike'] });
  ok(runSaveInfo() !== null, '带精炼后缀的牌组可读');
  resumeRun();
  ok(G.deck[0] === 'base:strike+' && G.deck[1] === 'base:strike',
    `精炼状态随 id 存回来（${G.deck.join(' / ')}）`);
  ok(statOf(G.deck[0]).atk === statOf('base:strike+').atk && statOf(G.deck[1]).atk === 4,
    `读档后只有精炼的那一张变强（${statOf(G.deck[0]).atk} / ${statOf(G.deck[1]).atk}）`);

  // 牌组里出现 pow: 是坏档。
  put({ ...base, deck: ['pow:paperweight+'] });
  ok(runSaveInfo() === null, '牌组里的 pow: 被拒绝');

  // 增益随断点存回来。
  put({ ...base, powers: ['paperweight', 'lamp'] });
  ok(runSaveInfo() !== null, '带增益的存档可读');
  resumeRun();
  ok(G.powers.length === 2 && G.powers[0] === 'paperweight' && G.powers[1] === 'lamp',
    `增益随断点存回来（${G.powers.join(' / ')}）`);
  put({ ...base, powers: ['paperweight', 'paperweight'] });
  ok(runSaveInfo() === null, '重复的增益被拒绝（每种只有一个）');
  put({ ...base, powers: ['nope'] });
  ok(runSaveInfo() === null, '未知增益 id 被拒绝');
  put({ ...base, powers: undefined });
  ok(runSaveInfo() === null, '缺 powers 字段的存档被拒绝（v5 形状）');

  // v7 的三个字段缺一即坏档。
  for (const key of ['onceStage', 'onceRun'] as const) {
    const bad: Record<string, unknown> = { ...base };
    delete bad[key];
    put(bad);
    ok(runSaveInfo() === null, `缺 ${key} 字段的存档被拒绝（v6 形状）`);
  }
  put({ ...base, onceRun: ['nope'] });
  ok(runSaveInfo() === null, '未知 id 的 onceRun 账被拒绝');
  put({ ...base, onceRun: ['wish'], upGrade: 2 });
  ok(runSaveInfo() !== null, '带「整局一次」账与精炼加成的存档可读');
  resumeRun();
  ok(G.onceRun.wish === true, '读档后许愿条仍然是"已经用掉"的状态');
  // 断点里那个 upGrade=2 必须真的参与折算，不只是被存回来。
  {
    const raw = defOf('base:strike');
    const expect = statOf(raw.id).atk + (raw.up?.damage ?? 0) + 2;
    ok(statOf('base:strike+').atk === expect,
      `抛光布那一档随断点存回来并参与折算（${statOf(raw.id).atk} → ${statOf('base:strike+').atk}）`);
  }

  // 旧版本整份作废。
  put({ ...base, v: 2, upgraded: {} });
  ok(runSaveInfo() === null, 'v2 格式的存档被拒绝（格式变了就抬版本号）');
  put({ ...base, v: 1, deck: [{ id: 'base:strike', up: 0 }] });
  ok(runSaveInfo() === null, 'v1 格式的存档被拒绝');

  put({ ...base, stage: 2.5 });
  ok(runSaveInfo() === null, '小数 stage 被拒绝');

  put({ ...base, mode: 'foo' });
  ok(runSaveInfo() === null, '非法 mode 被拒绝');

  put({ ...base, map: [[{}]] });
  ok(runSaveInfo() === null, '坏地图被拒绝');

  const badLink = genStage(1);
  badLink[0][0].next = [99];
  put({ ...base, map: badLink });
  ok(runSaveInfo() === null, '越界的 map.next 被拒绝');

  put({ ...base, deck: ['__nope'] });
  ok(runSaveInfo() === null, '未知卡 id 被拒绝');

  // 牌组里出现杂念 id 一定是坏档：`defOf` 会把它解析成打不出去的牌。
  put({ ...base, deck: ['__junk'] });
  ok(runSaveInfo() === null, '牌组里的杂念被拒绝');

  put({ ...base, deck: ['pow:log', 'base:strike'] });
  ok(runSaveInfo() === null, '已删除的卡牌 id 使存档被拒绝');

  const badKey = genStage(1);
  badKey[0][0].key = '9:9';
  put({ ...base, map: badKey });
  ok(runSaveInfo() === null, 'key 与坐标对不上的节点被拒绝');

  const badR = genStage(1);
  badR[0][0].r = 3;
  put({ ...base, map: badR });
  ok(runSaveInfo() === null, 'r 与行号对不上的节点被拒绝');

  const badCol = genStage(1);
  badCol[0][0].col = 9;
  put({ ...base, map: badCol });
  ok(runSaveInfo() === null, '越界的 col 被拒绝');
}
