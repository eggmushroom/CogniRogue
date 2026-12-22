import { BAL, FOES, MODES, STAGES, STAGE_ROWS } from '../../src/core/model';
import {
  EVENTS, G, answer, askCard, chooseEventOption, defOf, forgetCard, startBattle, upgradeCard, PACK, startRun,
  floorOf, BASICS, openCardPick, isUpgraded, makeFoe, effFace, planStrike, panelOf,
  cardPickSlots,
} from '../../src/core';
import { ok, panelKind, playCorrectAt, battle, statOf } from './fixture';

// 基础牌
// 基础牌同样可以精炼与遗忘。
{
  startRun();
  const bi = G.deck.indexOf('base:strike');
  ok(bi >= 0, '牌组里有基础斩击');
  const atkBefore = statOf(G.deck[bi]).atk;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'notebook')! };
  chooseEventOption(0);
  const p = panelOf('cardpick')!;
  ok(p.k === 'cardpick' && p.mode === 'up', `基础牌可精炼：打开选牌（${p.k}/${p.mode}）`);
  upgradeCard(bi);
  // 精炼量由这张牌自己的 `up` 决定，不在断言里写死 +3 ——
  // 写死过一次，改精炼方向时这条断言就变成了"证明旧数值还对"。
  const expectStrike = planStrike('base:strike+', { noBoost: true });
  const expectAtk = expectStrike.hits.reduce((n, v) => n + v, 0);
  ok(isUpgraded(G.deck[bi]) && statOf(G.deck[bi]).atk === statOf('base:strike+').atk,
    `基础斩击精炼后 ${atkBefore} → ${statOf(G.deck[bi]).atk} 伤（预期 ${expectAtk}）`);

  startRun();
  const gi = G.deck.indexOf('base:guard');
  const deckBefore = G.deck.length;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'keeper')! };
  chooseEventOption(0);
  forgetCard(gi);
  ok(G.deck.length === deckBefore - 1, `基础格挡可以被遗忘（${deckBefore} → ${G.deck.length}）`);

  // 牌组删到 4 张为止。
  const deep = G.deck.length;
  G.deck = G.deck.slice(0, 4);
  ok(!openCardPick('rm'), `牌组 4 张时拒绝删牌（现在 ${G.deck.length}，删前 ${deep}）`);
}

{
  // 没牌可交时留在事件面板。
  startRun();
  G.deck = G.deck.slice(0, 4);
  G.hp = 50;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'keeper')! };
  chooseEventOption(0);
  ok(panelKind() === 'event' && G.hp === 50,
    `守夜人：没牌可交时留在事件面板（${panelKind()} / ${G.hp}）`);
}

{
  // 有牌可交时交给玩家选。
  startRun();
  const extra = PACK.cards.filter((c) => c.kind === 'knowledge').slice(0, 4);
  extra.forEach((c) => G.deck.push(c.id));
  G.hp = 50;
  const before = G.deck.length;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'keeper')! };
  chooseEventOption(0);
  const p = panelOf('cardpick')!;
  ok(p.k === 'cardpick' && p.mode === 'rm', `守夜人：打开移除选牌（${p.k}/${p.mode}）`);
  if (p.k === 'cardpick') {
    const i = G.deck.findIndex((e) => defOf(e).kind !== 'basic');
    forgetCard(i);
  }
  ok(G.deck.length === before - 1, `守夜人：玩家选的那张被移除（${before} → ${G.deck.length}）`);
  ok(G.hp === 50, '守夜人：不再随机抽卡，也不额外回血');
}

// 新事件的机制各不相同，每一条都要真的落到状态上。
// "写了选项但 run() 没接线"是这一块最容易出的错：面板照常关掉、日志照常有字，
// 只有状态没变，而测试里没有任何断言读 UI。
{
  // 复印机：复制手里的一张牌（同一份再来一张），付 6 点生命
  startRun();
  G.hp = 50;
  const before = G.deck.length;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'copier')! };
  chooseEventOption(0);
  ok(G.deck.length === before + 1, `复印机：牌组 +1（${before} → ${G.deck.length}）`);
  ok(G.hp === 44, `复印机：付 6 点生命（${G.hp}）`);
  const copies = new Map<string, number>();
  G.deck.forEach((id) => copies.set(id, (copies.get(id) ?? 0) + 1));
  ok([...copies.values()].some((n) => n >= 2), '复印机：真的有同一张牌的第二份');
}

{
  // 灯油：生命上限 +4，当前生命不动（不是"回满"）
  startRun();
  G.hp = 50;
  const maxBefore = G.maxHp;
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'lamp-oil')! };
  chooseEventOption(0);
  ok(G.maxHp === maxBefore + 4, `灯油：生命上限 +4（${maxBefore} → ${G.maxHp}）`);
  ok(G.hp === 38, `灯油：失去 12 点生命、不会被回满（${G.hp}）`);
}

{
  // 错页：一半概率拿卡、一半概率掉血。把随机钉死，两边都要验 ——
  // 只验好的一边，"坏运分支写错了"会一直藏着。
  const real = Math.random;
  try {
    startRun();
    G.hp = 50;
    const n0 = G.deck.length;
    Math.random = () => 0.1;
    G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'wrong-page')! };
    chooseEventOption(0);
    ok(G.deck.length === n0 + 1 && G.hp === 50,
      `错页（好运）：拿卡不掉血（${n0} → ${G.deck.length} / ${G.hp}）`);

    startRun();
    G.hp = 50;
    const n1 = G.deck.length;
    Math.random = () => 0.9;
    G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'wrong-page')! };
    chooseEventOption(0);
    ok(G.deck.length === n1 && G.hp === 40,
      `错页（坏运）：掉 10 点血、不给卡（${G.hp} / ${G.deck.length}）`);
  } finally {
    Math.random = real;
  }
}

// 开局牌组
{
  startRun();
  startRun();
  ok(Object.keys(G.cardPlays).length === 0 && G.nextBoost === null
    && G.qLeft.length === 0 && G.enemy === null,
    '开局把战斗瞬时字段清空（cardPlays / nextBoost / qLeft）');
  for (const mode of MODES) {
    startRun(mode.id);
    ok(G.deck.length === 10 && G.deck.filter(id => id === 'base:strike').length === 4
      && G.deck.filter(id => id === 'base:guard').length === 4 && G.deck.filter(id => id === 'base:heavy').length === 2,
    `${mode.name}：开局 4 张活塞冲拳、4 张展开护板、2 张双联脉冲`);
    startBattle(G.map[0][0]);
    ok(G.hand.length === BAL.drawPerTurn && G.hand.every(id => defOf(id).kind === 'basic'), `${mode.name}：首战不发固定联动牌，正常抽牌`);
  }
  // 基础牌不在 PACK，奖励与事件不会产出。
  ok(!PACK.cards.some(c => BASICS.some(b => b.id === c.id)), '基础牌不进随机知识卡池');

  const enemy = battle(1, 'shard');
  G.hand = ['base:heavy', 'base:heavy'];
  const before = enemy.hp;
  const stamina = G.stamina;
  ok(planStrike('base:heavy').hits.join() === '4,4', '旧重击 ID 读取双联脉冲，两段各 4 点伤害');
  playCorrectAt(0);
  ok(enemy.hp === before - 8 && G.stamina === stamina, '双联脉冲答对造成 8 点伤害，不消耗体力');
  askCard(0);
  const q = panelOf('question')!;
  answer((q.view.answer + 1) % q.view.options.length);
  ok(enemy.hp === before - 8 && G.stamina === stamina - 1, '双联脉冲答错不造成伤害，扣 1 点体力');
}

// 精炼
// 牌组是一串 id，精炼只换挑中的那个 id。
{
  startRun();
  const strikes = G.deck.filter((id) => id === 'base:strike');
  ok(strikes.length === 4, `牌组里有 4 张活塞冲拳（${strikes.length}）`);
  // 同名副本是同一个 id。
  ok(new Set(strikes).size === 1, '四张活塞冲拳共用同一个卡牌 ID');

  // 精炼只改挑中的一张。
  G.panel = { k: 'event', ev: EVENTS.find((e) => e.id === 'notebook')! };
  chooseEventOption(0);
  const idx = G.deck.indexOf('base:strike');
  upgradeCard(idx);
  ok(G.deck[idx] === 'base:strike+', `挑中的那一张换成精炼 id（${G.deck[idx]}）`);
  ok(statOf('base:strike+').atk === 9,
    `精炼后 ${statOf('base:strike+').atk} 伤（按这张牌的 up 算）`);
  ok(statOf('base:strike').atk === 4, `同名的另一张仍是 4 伤（${statOf('base:strike').atk}）`);
  const plain = G.deck.filter((id) => id === 'base:strike').length;
  ok(plain === 3, `另外三张基础斩击没被强化（${plain}/3 仍是白板）`);
  ok(defOf('base:strike+').name === '活塞冲拳', '精炼版仍能还原出同一张卡面');

  // 两张精炼版可以共存，不会叠成 ++。
  upgradeCard(G.deck.indexOf('base:strike'));
  ok(G.deck.filter((id) => id === 'base:strike+').length === 2, '第二张也能单独精炼');
  ok(!G.deck.some((id) => id.endsWith('++')), '精炼不会叠成 ++');

  G.deck.push('base:strike');
  ok(statOf('base:strike').atk === 4, '新增的同名卡是白板（精炼不按牌名传染）');

  G.deck = ['c107', 'c107+'];
  G.powers = ['press'];
  ok(cardPickSlots('up').join() === '0'
    && planStrike('c107', { noBoost: true }).hits.join() === '6,6,6'
    && planStrike('c107+', { noBoost: true }).hits.join() === '8,8,8'
    && defOf('c107+').effects.prepare?.extraHits === 2,
    '回锋连缀可精炼；压书石加成下，已经精炼的 8×3 副本不会再次入选');
}

// 敌人成长：幕内每 5 层上一个台阶
// 血量成长是"每档 +hpStep 点"，不是比例。台阶写死成查表，玩家能算出
// "再走两层它会变厚"，也能自己核对厚了多少。
{
  const shard = FOES.find((f) => f.key === 'shard')!;
  const hpAt = (r: number) => {
    G.stage = 1;
    G.node = { r, i: 0, key: `${r}:0`, col: 1, type: 'fight', next: [] };
    return makeFoe(shard, floorOf(1, r)).maxHp;
  };
  let mono = true;
  for (let r = 1; r < STAGE_ROWS; r++) if (hpAt(r) < hpAt(r - 1)) mono = false;
  ok(mono, `幕内血量只增不减（第 1 层 ${hpAt(0)} → 第 ${STAGE_ROWS} 层 ${hpAt(STAGE_ROWS - 1)}）`);
  ok(hpAt(STAGE_ROWS - 1) > hpAt(0),
    `幕末比幕初厚 ${hpAt(STAGE_ROWS - 1) - hpAt(0)} 点（每档 +${shard.hpStep}）`);
  ok(hpAt(5) - hpAt(4) === shard.hpStep, `第 6 层跳一档（+${hpAt(5) - hpAt(4)} 点）`);
  ok(hpAt(4) === hpAt(0) && hpAt(9) === hpAt(5), '同一个台阶内血量不变');

  // 伤害不随层数变：轻击 / 重击的差值是固定的几点，不是"后期连轻击都变重"。
  const d0 = makeFoe(shard, floorOf(1, 0)).dmg;
  const lastDmg = makeFoe(shard, floorOf(1, STAGE_ROWS - 1)).dmg;
  ok(d0 === lastDmg && d0 === shard.dmg, `伤害就是招式表上的数（${d0} 点，不随层数变）`);

  // 幕与幕之间：越靠后的幕，怪越厚。
  const thickest = (stage: number) => Math.max(
    ...FOES.filter((f) => f.stage === stage && f.type === 'fight').map((f) => f.hp),
  );
  ok(thickest(5) > thickest(1) * 2,
    `第五幕杂兵 ${thickest(5)} 血，是第一幕 ${thickest(1)} 的两倍以上`);

  const bossHp = (stage: number) => makeFoe(
    FOES.find((f) => f.stage === stage && f.type === 'boss')!,
    floorOf(stage, STAGE_ROWS - 1),
  ).maxHp;
  ok(bossHp(5) > bossHp(1) * 3, `第 5 幕 Boss ${bossHp(5)} 血，第一幕 ${bossHp(1)} 的三倍以上`);
}

// 精英 / Boss 比同幕杂兵厚
// 厚度直接写在 `FOES.hp` 上（不再乘倍率），所以这里验的是数据：
// 每一幕里最厚的杂兵，都比最薄的精英薄。
{
  for (const s of STAGES) {
    const mine = FOES.filter((f) => f.stage === s.i);
    const maxFight = Math.max(...mine.filter((f) => f.type === 'fight').map((f) => f.hp));
    const minHard = Math.min(...mine.filter((f) => f.type !== 'fight').map((f) => f.hp));
    ok(minHard > maxFight, `第 ${s.i} 幕：精英最低 ${minHard} 血 > 杂兵最高 ${maxFight} 血`);
  }
}

// 打出来的数全是整数
//
// 源码层的守卫（`numeric/integer-only`）拦的是**字面量**里的小数，这里拦
// **算出来的**小数：某个 `Math.round` 被顺手删掉、某个系数被改回 0.5，
// 卡面就会出现「4.5 伤害」这种打不出去也读不懂的数。
// 覆盖面是玩家真正看得见的三个地方：全部卡面的每段伤害 / 格挡 / 回血、
// 每一只怪的血量与伤害、数值表里每一个标量。
{
  const frac: string[] = [];
  const int = (where: string, v: number) => {
    if (!Number.isInteger(v)) frac.push(`${where}=${v}`);
  };

  for (const c of [...PACK.cards, ...BASICS]) {
    const f = effFace(planStrike(c.id, { noBoost: true }));
    int(`${c.name}.每段`, f.per);
    int(`${c.name}.段数`, f.hits);
    int(`${c.name}.格挡`, f.blk);
    int(`${c.name}.回血`, f.healMax);
    int(`${c.name}.抽牌`, f.drawMax);
    int(`${c.name}.自伤`, f.selfHp);
    planStrike(c.id, { noBoost: true, repeat: 3 }).hits.forEach((h, i) =>
      int(`${c.name}.重复结算第${i + 1}段`, h));
  }
  for (const t of FOES) {
    int(`${t.key}.血`, t.hp);
    int(`${t.key}.每档`, t.hpStep);
    int(`${t.key}.伤害`, t.dmg);
  }
  for (const [k, v] of Object.entries(BAL)) {
    if (typeof v === 'number') int(`BAL.${k}`, v);
  }
  ok(!frac.length, `打出来的数全是整数（${frac.length ? `有小数：${frac.slice(0, 6).join('、')}` : `${PACK.cards.length + BASICS.length} 张牌 / ${FOES.length} 只怪`}）`);
}

// 卡 id
// 记忆表（稳固度 / 到期）已经删掉：它只写不读，`npm run tool -- sim` 连跑都不受影响。
// 留下的是 id 本身 —— 存档和牌组都按它认牌，所以它必须是稳定短键。
{
  const ids = PACK.cards.map((c) => c.id);
  ok(ids.every((id) => /^c\d{2,3}$/.test(id)), 'card id 是稳定短键，不含题干');
  ok(new Set(ids).size === ids.length, 'card id 不重复');
}
