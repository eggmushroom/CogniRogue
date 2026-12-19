import { BAL, POWERS } from '../../src/core/model';
import {
  G, answer, askCard, cancelPanel, defOf, endTurn, PACK, startRun, allQuestions, BASICS,
  openCardPick, isUpgraded, usePower, rulesOf, applyInstant, clearStageOnce,
  lastFeedback, onFx, effFace, planStrike, panelOf, buildSettlement, settle, parseQuestionBank,
  questionId, shuffleOptions,
} from '../../src/core';
import { ok, panelKind, battle } from './fixture';

// 增益通道
// 每条增益都必须被结算层真的消费。
{
  const before = G.powers.slice();
  const turnBefore = G.turn;
  const deckBefore = G.deck.slice();
  const maxHpBefore = G.maxHp;
  const hpBefore = G.hp;
  G.turn = 1;

  // always：rulesOf() 至少一项与没有它时不同。
  G.powers = [];
  const base = JSON.stringify(rulesOf({ handLeft: 0, hard: true }));
  const silent: string[] = [];
  POWERS.filter((p) => p.scope === 'always').forEach((p) => {
    G.powers = [p.id];
    if (JSON.stringify(rulesOf({ handLeft: 0, hard: true })) === base) silent.push(p.name);
  });
  ok(!silent.length, `每张常驻牌都改了规则表的一项（${silent.length ? `没生效：${silent.join('、')}` : `${POWERS.filter((p) => p.scope === 'always').length} 张全部命中`}）`);

  // 每个宝物自己决定时长，调用方不能选错账本。
  for (const p of POWERS) {
    G.powers = [p.id];
    G.onceUsed = {}; G.onceStage = {}; G.onceRun = {};
    if (p.scope === 'always' || p.scope === 'instant') {
      ok(!usePower(p.id), `${p.name} 没有限次额度`);
      continue;
    }
    const table = { fight: G.onceUsed, stage: G.onceStage, run: G.onceRun }[p.scope];
    ok(usePower(p.id) && !!table[p.id] && !usePower(p.id), `${p.name} 只消耗对应时长的一次额度`);
  }

  // instant：拿到那一刻必须改底盘。
  const instantBad: string[] = [];
  POWERS.filter((p) => p.scope === 'instant').forEach((p) => {
    G.deck = BASICS.map((c) => c.id);
    G.maxHp = BAL.baseHp;
    G.hp = BAL.baseHp;
    G.upGrade = 0;
    G.powers = [p.id];
    const fp = () => JSON.stringify([G.maxHp, G.deck.length, G.deck.filter((id) => isUpgraded(id)).length, G.upGrade]);
    const a = fp();
    applyInstant(p.id);
    if (fp() === a) instantBad.push(p.name);
  });
  ok(!instantBad.length, `每张「拾取即结算」的牌都改了底盘（${instantBad.length ? `没生效：${instantBad.join('、')}` : '5 张全部命中'}）`);

  G.powers = before;
  G.turn = turnBefore;
  G.deck = deckBefore;
  G.maxHp = maxHpBefore;
  G.hp = hpBefore;
  G.upGrade = 0;
  G.onceUsed = {};
  clearStageOnce();
  G.onceRun = {};
}

{
  // 复习点的选牌取消后回到复习面板，不能把节点空丢在半路。
  startRun();
  G.node = { r: 1, i: 0, key: '1:0', col: 0, type: 'rest', next: [] };
  G.panel = { k: 'rest' };
  openCardPick('up', { k: 'rest' });
  ok(panelKind() === 'cardpick', `复习点：打开选牌（${panelKind()}）`);
  cancelPanel();
  ok(panelKind() === 'rest', `复习点：取消回到复习面板（${panelKind()}）`);
}

{
  // 0 伤害的知识卡（纯防御）答对不发光刃，也不该演成答错。
  const e = battle(1, 'examiner');
  const zero = PACK.cards.find((c) => c.id === 'c96')!;
  G.powers = [];

  G.hand[0] = zero.id;
  e.hp = 999;
  e.block = 0;
  const seen: string[] = [];
  const off = onFx((ev) => {
    if (ev.t === 'dmg') seen.push(ev.t);
    if (ev.t === 'cardCommit' && ev.wrong) seen.push('wrong');
  });
  askCard(0);
  if (panelKind() !== 'question') throw new Error('0 伤害测试：没弹题');
  answer((panelOf('question')!).view.answer);
  off();
  ok(!seen.length,
    `纯防御知识卡：0 伤害不发光刃、不焰灭（${seen.join('/') || '无事件'}）`);
}

{
  const c = PACK.cards.find((x) => x.kind === 'knowledge' && x.eff === 'strike' && typeof x.effects.attack?.damage === 'number' && !x.effects.selfHp)!;
  G.powers = [];
  const plainOut = planStrike(c.id, { noBoost: true });
  G.powers = ['press'];
  const out = planStrike(c.id, { noBoost: true });
  ok(effFace(out).per === effFace(plainOut).per + BAL.pressAtk,
    `压书石：每段伤害 +${BAL.pressAtk}（${effFace(plainOut).per} → ${effFace(out).per}）`);
  G.powers = [];
}

{
  // 「续火 ×2」必须作用在这一手已经算好的每段伤害上。以前它乘在攻击底数里，
  // 串联原型再乘 0.52 并取整，atk 7 的串联牌只能从 4 变 7，翻倍名不副实。
  const c = PACK.cards.find((x) => x.eff === 'chain' && x.effects.attack?.damage === 7)!;
  const plain = effFace(planStrike(c.id, { noBoost: true })).per;
  G.nextBoost = { mul: 2, add: 0, hits: 0 };
  const doubled = effFace(planStrike(c.id)).per;
  ok(doubled === plain * 2,
    `续火 ×2 落在结果层：串联 ${plain} → ${doubled}（应 ${plain * 2}）`);
  G.nextBoost = null;
}

{
  // 「续火」留的 ×2 只被**打得出伤害**的牌兑现。0 伤害的牌（合页 / 归零点 /
  // 没甲的铸甲为刃）以前会把加成悄悄吃掉，说明里还写着"已兑现"。
  battle(1, 'examiner');
  G.powers = [];
  G.nextBoost = null;
  G.cardPlays = {};
  G.cardsThisTurn = 0;
  G.enemy!.hp = 999;
  G.enemy!.block = 0;
  const plainPer = effFace(planStrike('c05', { noBoost: true })).per;

  settle(buildSettlement('c85', G));
  ok(defOf('c85+').effects.prepare?.damageMultiplier === 3, '精炼续火专注加强倍率，变为 ×3');
  const zero = buildSettlement('c93', G); // 合页：0 伤害
  settle(zero);
  ok(!!G.nextBoost && zero.hits.every((h) => h.raw === 0),
    '续火：0 伤害的牌不消耗 ×2，加成留给下一张');

  const hit = buildSettlement('c05', G);
  settle(hit);
  ok(!G.nextBoost && hit.hits[0].raw === plainPer * 2,
    `续火：下一张有伤害的牌才兑现（${plainPer} → ${hit.hits[0].raw}）`);
}

{
  // 段级执行：三段牌要发三次 dmg 事件，每次只写自己那一段，预演与落地一致。
  // 同步调度器下三段会连续落地，掉血总量仍必须等于 parts 之和。
  battle(1, 'examiner');
  G.powers = [];
  G.nextBoost = null;
  G.hand[0] = 'c08';

  G.enemy!.hp = 999;
  G.enemy!.block = 0;
  const seen: number[] = [];
  const off = onFx((ev) => { if (ev.t === 'dmg') seen.push(ev.n); });
  askCard(0);
  // 和文件里其它答题断言一样走 panelKind()：直接读 G.panel.k 会被 tsc 按
  // 上一个块的赋值窄化成一个不可能的分支。
  if (panelKind() === 'question') {
    answer((panelOf('question')!).view.answer);
  }
  off();
  const fb = lastFeedback();
  const dropped = 999 - G.enemy!.hp;
  ok(!!fb && fb.hits.length === 3 && seen.length === 3
      && seen.join('+') === fb.parts.map((p) => p.d).join('+')
      && dropped === fb.dmg,
    `多段逐段落地：${fb?.hits.join('+')} / 事件 ${seen.join('+')} / 掉血 ${dropped}`);
}

{
  // 位置依赖是数据属性：题库显式写 ! 固定顺序 才不打乱；没声明的题在
  // 解析期就被拦下，而不是等出题时用正则猜「以上都对」。
  const body = '### 位置测试\nA) 甲\nB) 以上都对\n= B\n';
  const flagged = parseQuestionBank(body + '! 固定顺序\n');
  const missing = parseQuestionBank(body);
  const q = flagged.byTopic['未分类']?.[0];
  const normal = parseQuestionBank('### 普通题\nA) 甲\nB) 乙\n= B\n').byTopic['未分类']?.[0];
  ok(flagged.issues.length === 0 && missing.issues.length === 1
      && q?.noShuffle === true && shuffleOptions(q!).answer === 1
      && !normal?.noShuffle,
    `题库自描述：声明 ${flagged.issues.length} 条问题 / 未声明 ${missing.issues.length} 条 / 固定顺序答案 ${q ? shuffleOptions(q).answer : '-'}`);
}

{
  // 逐题题号与知识点 ID 分离：变式题题号不同，知识点相同。
  const a = parseQuestionBank('### 二分最坏情况：问法一\n~ algo/binary-worst\nA) 甲\nB) 乙\n= B\n').byTopic['未分类']?.[0];
  const b = parseQuestionBank('### 完全不同的一种问法\n~ algo/binary-worst\nA) 甲\nB) 乙\n= B\n').byTopic['未分类']?.[0];
  ok(!!a && !!b && a.qid !== b.qid && a.knowledgeId === b.knowledgeId,
    `题号独立、知识点共用（${a?.qid}/${b?.qid}；${a?.knowledgeId}）`);

  const plain = parseQuestionBank('### 普通题\nA) 甲\nB) 乙\n= B\n').byTopic['未分类']?.[0];
  ok(plain?.qid === questionId('未分类', '普通题'), '没写题号时按主题和题干生成独立 qid');

  const loaded = allQuestions();
  ok(loaded.length > 0 && loaded.every((x) => x.qid.startsWith('q_')),
    `当前题库 ${loaded.length} 道题都具有独立题号`);

  const dup = parseQuestionBank('## 池\n### 问法一\n~ k1\nA) 甲\nB) 乙\n= B\n### 问法二\n~ k1\nA) 甲\nB) 乙\n= B\n');
  ok(dup.byTopic['池']?.length === 2 && dup.byTopic['池']?.[0]?.knowledgeId === dup.byTopic['池']?.[1]?.knowledgeId
    && dup.byTopic['池']?.[0]?.qid !== dup.byTopic['池']?.[1]?.qid,
    `同一 knowledgeId 可以挂不同题目（剩 ${dup.byTopic['池']?.length ?? 0} 道）`);
}

{
  // 敌人侧与玩家侧共用同一个执行器：三段攻击发三次 enemyHit，每次事件发出时
  // 只掉了那一段血；回合推进排在所有段之后，不会在动画中途就抽好下一手牌。
  battle(1, 'examiner');
  G.powers = [];
  G.panel = { k: 'none' };
  G.pending = null;
  G.busy = false;
  G.turn = 2;
  G.block = 0;
  G.hp = 100;
  G.maxHp = 100;
  const e = G.enemy!;
  delete e.mech;
  delete e.mechV;
  e.dmg = 20;
  e.mv = 0;
  e.moves = [{ k: 'atk', times: 3 }];
  const seen: { n: number; hp: number }[] = [];
  const off = onFx((ev) => { if (ev.t === 'enemyHit') seen.push({ n: ev.n, hp: G.hp }); });
  endTurn();
  off();
  const per = seen[0]?.n ?? 0;
  ok(seen.length === 3 && per > 0
      && seen.every((x, i) => x.n === per && x.hp === 100 - per * (i + 1))
      && G.hp === 100 - per * 3 && G.turn === 3,
    `敌人三段逐段落地：${seen.map((x) => `${x.n}@${x.hp}`).join(' / ')} / 剩余 ${G.hp} / 回合 ${G.turn}`);
}

{
  // 本章统计只由答题累加。
  battle(1, 'examiner');
  G.powers = [];

  G.hand[0] = 'c05';
  askCard(0);
  if (panelKind() !== 'question') throw new Error('本章统计测试：没弹题');
  answer((panelOf('question')!).view.answer);
  ok(G.runOk === 1, `本局答对计数 +1（${G.runOk}）`);

  G.hand[0] = 'c06';
  askCard(0);
  if (panelKind() !== 'question') throw new Error('本章统计测试：第二次没弹题');
  const v2 = (panelOf('question')!).view;
  answer((v2.answer + 1) % v2.options.length);
  ok(G.runBad === 1, `本局答错计数 +1（${G.runBad}）`);
}

// 一场一次
// 八张牌共用 G.onceUsed，重点是只响一次且换场重来。
{
  const card = PACK.cards.find((c) => c.kind === 'knowledge')!;
  const missAndReadBlock = () => {

    G.hand[0] = card.id;
    G.block = 0;
    askCard(0);
    if (panelKind() !== 'question') throw new Error('一次性的账：没弹题');
    const p = panelOf('question')!;
    answer((p.view.answer + 1) % p.view.options.length);
    const got = G.block;
    return got;
  };

  battle(1, 'examiner');
  G.powers = ['eraser'];
  G.enemy!.hp = 999;
  ok(missAndReadBlock() === BAL.eraserBlock,
    `橡皮：第一次答错补 ${BAL.eraserBlock} 点格挡`);
  ok(missAndReadBlock() === 0,
    '橡皮：同一场第二次答错不再补 —— 一场一次真的只算一次');

  // 换一场后 startBattle 清账，必须重新可用。
  battle(1, 'examiner');
  G.powers = ['eraser'];
  G.enemy!.hp = 999;
  ok(missAndReadBlock() === BAL.eraserBlock,
    '橡皮：换一场之后重新可用（onceUsed 已在 startBattle 清空）');

  // 没这张牌时 usePower 恒 false，且不写账。
  G.powers = [];
  G.onceUsed = {};
  ok(usePower('eraser') === false, '没有橡皮时 usePower 返回 false');
  ok(!G.onceUsed.eraser, '没这张牌时不会写账（以后拿到它仍然有效）');
}

// 书套 / 批注挂在活机制上
// 这两条增益原来挂在「稳固度 / 到期日」上，而那张表只写不读：卡面写着一条规则，
// 验证错题记录与答对抽牌这两条结算路径，
// 所以它们也必须有断言，否则下次重构又只剩文案。
{
  const askMiss = (id: string) => {

    G.hand[0] = id;
    askCard(0);
    if (panelKind() !== 'question') throw new Error('书套测试：没弹题');
    const p = panelOf('question')!;
    answer((p.view.answer + 1) % p.view.options.length);
  };
  const wrongTotal = () => Object.values(G.topicWrong).reduce((n, v) => n + v, 0);
  const oneCost = PACK.cards.find((c) => c.kind === 'knowledge')!;

  battle(1, 'examiner');
  G.powers = ['slipcase'];
  G.topicWrong = {};
  askMiss(oneCost.id);
  ok(wrongTotal() === 0, `书套：这一场第一次答错不进错题簿（记了 ${wrongTotal()} 条）`);
  askMiss(oneCost.id);
  ok(wrongTotal() === 1, `书套：同一场第二次答错照记（记了 ${wrongTotal()} 条）`);

  battle(1, 'examiner');
  G.powers = [];
  G.topicWrong = {};
  askMiss(oneCost.id);
  ok(wrongTotal() === 1, `没有书套时第一次答错就记（记了 ${wrongTotal()} 条）`);

  const askRight = (id: string) => {

    G.hand[0] = id;
    askCard(0);
    if (panelKind() !== 'question') throw new Error('批注测试：没弹题');
    answer(panelOf('question')!.view.answer);
  };
  battle(1, 'examiner');
  G.powers = ['margin'];
  G.hand = [oneCost.id, oneCost.id];
  G.draw = [BASICS[0].id, BASICS[0].id];
  askRight(oneCost.id);
  ok(G.hand.length === 1 + BAL.marginDraw, '批注：第一道答对额外抽牌');
  askRight(oneCost.id);
  ok(G.hand.length === BAL.marginDraw, '批注：一场只额外抽一次');
}

// 机制结算
// 规则表有改动不等于结算生效，每条通道跑一次真实结算。
{
  const plain = PACK.cards.find((c) => c.kind === 'knowledge' && c.eff === 'strike')!;
  const panelAns = () => (panelOf('question')!).view;

  const hit = (powers: string[]) => {
    battle(1, 'examiner');
    G.powers = powers as never;
    const e = G.enemy!;
    e.hp = 999;
    e.block = 0;

    G.hand[0] = plain.id;
    const before = e.hp;
    askCard(0);
    if (panelKind() !== 'question') throw new Error('压书石测试：没弹题');
    answer(panelAns().answer);
    const dealt = before - e.hp;
    return dealt;
  };
  const plainHit = hit([]);
  ok(hit(['press']) === plainHit + BAL.pressAtk,
    `压书石：同一张牌多打 ${BAL.pressAtk} 点（${plainHit} → ${plainHit + BAL.pressAtk}）`);

  const strikeBy = (powers: string[], dmg: number, turns = 1) => {
    battle(1, 'examiner');
    G.powers = powers as never;
    G.maxHp = 200;
    G.hp = 200;
    const e = G.enemy!;
    e.moves = [{ k: 'atk' }];
    e.mv = 0;
    e.dmg = dmg;
    e.mechV = 0;
    for (let i = 0; i < turns; i++) {
      G.block = 0;
      endTurn();
    }
    return 200 - G.hp;
  };
  ok(strikeBy(['nightlight'], 5) === strikeBy([], 5) - BAL.nightCut,
    `夜灯：5 点攻击少受 ${BAL.nightCut} 点`);

  {
    // 夜灯减的是**这一次攻击**，不是每一段：卡面写「每次受到攻击，伤害 -1」。
    // 原来那条 desc 写着"多段攻击的每一下都减"，代码和卡面都没这条规则 ——
    // 句子里编出来的规则比代码宽松，玩家会照着它算血。
    const multi = (powers: string[]) => {
      battle(1, 'examiner');
      G.powers = powers as never;
      G.maxHp = 200;
      G.hp = 200;
      const e = G.enemy!;
      e.moves = [{ k: 'atk', add: -6, times: 3 }];
      e.mv = 0;
      e.dmg = 12; // 每段 6，三段 18
      e.mechV = 0;
      G.block = 0;
      endTurn();
      return 200 - G.hp;
    };
    const plain = multi([]);
    const cut = multi(['nightlight']);
    ok(plain === 18 && cut === plain - BAL.nightCut,
      `夜灯：一次攻击只减 ${BAL.nightCut} 点，多段不叠加（${plain} → ${cut}）`);
  }

  // 封蜡只减第一次。
  const sealTwice = strikeBy(['seal'], 10, 2);
  ok(sealTwice === Math.max(0, 10 - BAL.sealCut) + 10,
    `封蜡：第一次 ${Math.max(0, 10 - BAL.sealCut)} 点，第二次 10 点（合计 ${sealTwice}）`);

  // 胶水壶：答错之后那张牌留在手里。
  const missAndCount = (powers: string[]) => {
    battle(1, 'examiner');
    G.powers = powers as never;
    G.enemy!.hp = 999;

    G.hand[0] = plain.id;
    const before = G.hand.length;
    askCard(0);
    if (panelKind() !== 'question') throw new Error('胶水壶测试：没弹题');
    answer((panelAns().answer + 1) % panelAns().options.length);
    const after = G.hand.length;
    return { before, after };
  };
  const glued = missAndCount(['gluepot']);
  ok(glued.after === glued.before, `胶水壶：答错后还是 ${glued.after} 张（牌没有离开）`);
  const unglued = missAndCount([]);
  ok(unglued.after === unglued.before - 1, `没有胶水壶时会少一张（${unglued.before} → ${unglued.after}）`);

  // 许愿条：整局一次，第二次真的会死。
  battle(1, 'examiner');
  G.powers = ['wish'] as never;
  G.onceRun = {};
  G.maxHp = 100;
  G.hp = 1;
  const e = G.enemy!;
  e.moves = [{ k: 'atk' }];
  e.mv = 0;
  e.dmg = 99;
  e.mechV = 0;
  endTurn();
  ok(G.hp > 0 && G.pending === null, `许愿条：致死的那一下活下来了（${G.hp}/${G.maxHp}）`);
  G.block = 0;
  endTurn();
  const second: string | null = G.pending;
  ok(second === 'dead', '许愿条：整局只有一次 —— 第二次真的死了');
  G.pending = null;
  G.screen = 'title';
  G.powers = [];
  G.onceRun = {};
}
