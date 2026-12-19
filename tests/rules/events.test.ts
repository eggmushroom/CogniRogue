import { BAL, POWERS } from '../../src/core/model';
import {
  EVENTS, G, canPayHp, cancelPanel, ackCardGet, chooseEventOption, defOf, forgetCard, upgradeCard,
  openPowerDrop, PACK, startRun, ackPower, isUpgraded, panelOf,
} from '../../src/core';
import { ok, panelKind } from './fixture';

// 事件
{
  // 长明灯廊：没有新卡可给时不扣血。
  startRun();
  PACK.cards.forEach((c) => { for (let i = 0; i < BAL.maxCopies; i++) G.deck.push(c.id); });
  const deckBefore = G.deck.length;
  G.hp = 50;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'lamp-hall')! };
  chooseEventOption(1);
  ok(G.hp === 50, `长明灯廊：没有新卡可给时不扣血（${G.hp}）`);
  ok(G.deck.length === deckBefore, `长明灯廊：也没多出牌（${G.deck.length} 张）`);
}

{
  // 索引卡：拿卡先付 8 点生命
  startRun();
  G.hp = 50;
  const before = G.deck.length;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'index-cards')! };
  chooseEventOption(0);
  ok(G.hp === 42, `索引卡：拿卡付 8 点生命（${G.hp}）`);
  ok(G.deck.length === before + 1 && isUpgraded(G.deck[G.deck.length - 1]),
    '索引卡：多一张已精炼的知识卡');
}

{
  // 6y. 事件白送的卡要看得见：只报一个名字，玩家仍然不知道它打出来是几点。
  // 断言按消费者写 —— 验面板里摆的**就是刚进牌组的那一张**，不是验某个字段被赋过值。
  startRun();
  G.hp = 50;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'index-cards')! };
  chooseEventOption(0);
  const got = G.deck[G.deck.length - 1];
  // 走 `panelOf()` 读：直接比 `G.panel.k` 会被上面那次赋值的 narrowing 判成"还是 event"。
  const cp = panelOf('cardget');
  ok(cp !== null, `拿卡后先把牌面摆出来（面板 ${G.panel.k}）`);
  ok(cp !== null && cp.ids.length === 1 && cp.ids[0] === got,
    `摆出来的正是刚进牌组的那一张（${got}）`);
  ok(cp !== null && !!cp.note && cp.note.includes(defOf(got).name),
    '结算话术挂在面板里，不飘在卡上面');
  // 卡在这一步已经进牌组了：这一屏只是让人看清，不是"要不要"。
  ackCardGet();
  ok(panelOf('none') !== null, `看过之后面板收起（${G.panel.k}）`);

  // 复印机挑的是牌组里已有的某一张，玩家同样不知道挑中了谁。
  startRun();
  G.hp = 50;
  const deckBefore = G.deck.length;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'copier')! };
  chooseEventOption(0);
  ok(G.deck.length === deckBefore + 1 && panelOf('cardget') !== null,
    `复印机：多一张并把牌面摆出来（牌组 ${G.deck.length} 张）`);
  ackCardGet();
  ok(panelOf('none') !== null, '复印机：看过之后面板收起');

  // 藏书：一次塞几张，玩家同样只被告知「藏书 生效」。
  // 走真实的幕间掉落入口（它会自己把面板摆上）。
  startRun();
  G.hp = 50;
  G.powers = POWERS.filter((p) => p.id !== 'exlibris').map((p) => p.id);
  const deck0 = G.deck.length;
  openPowerDrop();
  const dp = panelOf('powerdrop');
  ok(dp?.id === 'exlibris', `掉落只剩藏书时抽到的就是它（${dp?.id}）`);
  ok((dp?.cards?.length ?? 0) === BAL.exlibrisCards,
    `藏书：掉面板上带着 ${BAL.exlibrisCards} 张卡的账（${dp?.cards?.length ?? 0} 张）`);
  ok(G.deck.length === deck0 + BAL.exlibrisCards,
    `藏书：牌真的进了牌组（${deck0} → ${G.deck.length}）`);
  // 关掉增益面板之后才轮到牌面：玩家得先看见"掉了什么"，再看"拿到什么"。
  ackPower();
  const cg = panelOf('cardget');
  ok(cg !== null && cg.ids.length === BAL.exlibrisCards,
    `藏书：关掉增益后摆出这 ${BAL.exlibrisCards} 张卡（${cg?.ids.length ?? 0} 张）`);
  ok(cg !== null && cg.ids.every((id) => G.deck.includes(id)),
    '藏书：摆出来的每一张都真的在牌组里');
  ackCardGet();
  ok(panelOf('none') !== null, '藏书：看过之后面板收起');
}

// 付不起的代价不许变成免费
//
// 事件扣血有下限 1（随机事件不该终结一局）。于是「失去 8 点生命」在 1 血时
// 只扣 0 点，而卡照给 —— 承诺的代价消失了，选项却仍然兑现。
// 判据不是「血扣得对不对」，而是**付不起的时候那张卡到底有没有进牌组**：
// 早先它是进了的。
{
  const payFoes = EVENTS.filter((e) => e.opts.some((o) => o.payHp));

  // 每一处 hurtBy 都必须有对应的 payHp 声明，否则拦截就漏掉那一条。
  const undeclared = EVENTS.filter((e) => e.opts.some(
    (o) => !o.payHp && /\d+ 点生命/.test(o.sub()) && /失去|掉|付出/.test(o.sub()),
  ));
  ok(undeclared.length === 0,
    `写了「失去 N 点生命」的选项都声明了 payHp（漏：${undeclared.map((e) => e.id).join('、') || '无'}）`);

  // 1 血：每一个付血选项都必须点不动，牌组与血量都不许变。
  for (const ev of payFoes) {
    ev.opts.forEach((o, i) => {
      if (!o.payHp) return;
      startRun();
      G.hp = 1;
      const deck0 = G.deck.length;
      const maxHp0 = G.maxHp;
      G.panel = { k: 'event', ev };
      chooseEventOption(i);
      ok(G.hp === 1 && G.deck.length === deck0 && G.maxHp === maxHp0,
        `${ev.id} 选项 ${i}：1 血时付不起 ${o.payHp} 点 → 卡没给、血没掉（${G.hp} 血 / ${G.deck.length} 张）`);
      ok(G.panel.k === 'event',
        `${ev.id} 选项 ${i}：付不起时面板留在原地，不是静默关闭（${G.panel.k}）`);
    });
  }

  // 刚好够：血比代价多 1 时能付，且付完还剩 1 点（和 hurtBy 的下限对齐）。
  {
    const ev = EVENTS.find((e) => e.id === 'index-cards')!;
    const cost = ev.opts[0].payHp!;
    startRun();
    G.hp = cost + 1;
    const deck0 = G.deck.length;
    G.panel = { k: 'event', ev };
    chooseEventOption(0);
    ok(G.hp === 1, `刚好付得起：${cost + 1} 血付 ${cost} 点后剩 ${G.hp}（应 1）`);
    ok(G.deck.length === deck0 + 1, `刚好付得起：卡照给（${deck0} → ${G.deck.length}）`);

    // 少 1 点就付不起：边界必须紧贴，不能"差不多"。
    startRun();
    G.hp = cost;
    G.panel = { k: 'event', ev };
    chooseEventOption(0);
    ok(G.hp === cost && G.deck.length === deck0, `差 1 点：付不起就不给卡（${G.hp} 血 / ${G.deck.length} 张）`);
  }

  // canPayHp 是唯一判断点：面板和 chooseEventOption 读它，别处不许自己比 G.hp。
  startRun();
  G.hp = 5;
  ok(canPayHp(0) && canPayHp(4) && !canPayHp(5) && !canPayHp(6),
    `canPayHp：5 血下 0/4 付得起，5/6 付不起（扣完要剩 >= 1）`);
}

{
  // 旧笔记本：选牌时才扣血，取消不付。
  startRun();
  G.hp = 50;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'notebook')! };
  chooseEventOption(0);
  const p = panelOf('cardpick')!;
  ok(p.k === 'cardpick' && p.mode === 'up', `旧笔记本：打开精炼选牌（${p.k}/${p.mode}）`);
  ok(G.hp === 50, `旧笔记本：打开面板时还没扣血（${G.hp}）`);
  ok(G.pendingCost === 10, `旧笔记本：待付 10 点生命挂在面板上（${G.pendingCost}）`);
  if (p.k === 'cardpick') {
    const i = G.deck.findIndex((id) => !isUpgraded(id));
    if (i < 0) throw new Error('旧笔记本：没有可精炼的牌');
    upgradeCard(i);
    ok(isUpgraded(G.deck[i]), `旧笔记本：选中的那一张被精炼（${G.deck[i]}）`);
    ok(G.hp === 40, `旧笔记本：选完才付 10 点生命（${G.hp}）`);
    ok(G.pendingCost === 0, '旧笔记本：付完清账，不会重复扣');
  }
}

{
  // 取消 = 不付钱，并且回到事件本身；不能把节点空丢在半路。
  startRun();
  G.hp = 50;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'notebook')! };
  chooseEventOption(0);
  ok(G.pendingCost === 10, '取消测试：打开面板时挂着 10 点待付');
  cancelPanel();
  ok(panelKind() === 'event' && G.pendingCost === 0,
    `取消测试：回到事件、账也清了（${panelKind()} / ${G.pendingCost}）`);
  ok(G.hp === 50, `取消测试：一分血没扣（${G.hp}）`);
}

{
  // 旧笔记本的回血要等真的删掉一张才结算；取消不能白拿 10 点生命。
  startRun();
  G.hp = 50;
  G.node = { r: 1, i: 0, key: '1:0', col: 0, type: 'event', next: [] };
  G.pos = { r: 0, i: 0 };
  const floors0 = G.floors;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'notebook')! };
  chooseEventOption(1);
  ok(G.pendingHeal === 10, `旧笔记本取消测试：待回 10 点生命挂在面板上（${G.pendingHeal}）`);
  cancelPanel();
  ok(panelKind() === 'event' && G.pendingHeal === 0,
    `旧笔记本取消测试：回到事件、收益也清了（${panelKind()} / ${G.pendingHeal}）`);
  ok(G.hp === 50 && G.floors === floors0,
    `旧笔记本取消测试：没有白回血、没有推进层数（${G.hp} / ${G.floors}）`);

  chooseEventOption(1);
  const before = G.deck.length;
  forgetCard(0);
  ok(G.deck.length === before - 1, `旧笔记本：真的删掉一张（${before} → ${G.deck.length}）`);
  ok(G.hp === 60, `旧笔记本：删完才回 10 点生命（${G.hp}）`);
  ok(G.floors === floors0 + 1, `旧笔记本：节点收尾推进一层（${G.floors}）`);
}
