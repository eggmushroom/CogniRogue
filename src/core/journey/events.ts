import { BAL } from '../model/data';
import type { CardDef, CardPickFrom, CardPickMode, EventDef, EventOpt, Panel } from '../model/types';
import { G } from '../infra/state';
import { healHp, loseHp, lowerMaxHp, raiseMaxHp } from '../infra/write';
import { emit } from '../infra/events';
import { pick, roll, shuffle } from '../infra/util';
import { availableRewardCards } from '../cards/pack';
import { baseIdOf, deckCopies, defOf, isUpgraded, upgradedId } from '../cards/registry';
import { canOnceStage, onceThisStage, rulesStatic } from '../cards/powers';
import { curFloor } from '../map/gen';
import { finishNode } from './nodes';

/** 随机事件与复习点。选项的 run() 改 G，返回 null 表示没被消费。 */
/** 事件奖励与宝物掉落、商店库存独立。 */
/** 付费事件的血挂在 `G.pendingCost` 上，选完牌才结算（见 `GameState.pendingCost`）。 */

/**
 * 事件的固定生命代价与收益。**唯一来源**：副标题文案和 `run()` 里的
 * `hurtBy` / `healBy` / `G.pendingCost` 都从这里取，不许各写一个字面量。
 *
 * 为什么值得单独列一张表：这些数是事件手感的核心，调平衡时会被反复改。
 * 以前文案写「失去 8 点生命」、代码写 `hurtBy(8)`，改一处忘另一处，玩家看到
 * 的和实际扣的对不上 —— 而这类错在测试里完全看不出来（没有哪个断言在读 UI）。
 */
const FX = {
  indexCardCost: 8,
  indexSortHeal: 16,
  notebookCost: 10,
  notebookSweepHeal: 10,
  keeperCost: 12,
  lampRestHeal: 22,
  lampLightCost: 10,
  liftCost: 14,
  liftRest: 8,
  copyCost: 6,
  copyRest: 12,
  wrongPageCost: 10,
  wrongPageRest: 6,
  drawerCost: 8,
  drawerSort: 10,
  maxHpGain: 4,
  maxHpCost: 12,
  oilHeal: 14,
  cartCost: 6,
  cartHeal: 8,
  bindCost: 7,
  bindHeal: 7,
  shelfCost: 9,
  shelfHeal: 5,
  dampHeal: 6,
  lostCost: 5,
  lostRest: 12,
  sectionCost: 8,
  tracingCost: 13,
  tracingRemoveCost: 5,
  rewriteCost: 10,
  proofCount: 2,
  proofBatchCost: 15,
  proofSingleCost: 8,
  marginMaxHpCost: 6,
  marginHeal: 26,
} as const;

/** 事件和战后奖励使用同一个解锁范围与副本上限。 */
function eventCardPool(match?: (card: CardDef) => boolean) {
  const copies = deckCopies();
  const cap = rulesStatic().maxCopies;
  return availableRewardCards().filter(c => (copies[c.id] ?? 0) < cap && (!match || match(c)));
}

function grantCard(up: boolean, match?: (card: CardDef) => boolean): CardDef | null {
  const pool = eventCardPool(match);
  if (!pool.length) return null;
  const c = pick(pool);
  const id = up ? upgradedId(c.id) : c.id;
  G.deck.push(id);
  // 卡已经进牌组了，但玩家还不知道它长什么样：把牌面摆出来再走。
  G.panel = { k: 'cardget', ids: [id] };
  return c;
}

/**
 * 复印一张**已有**的牌：随机挑一张，原样再放一份（精炼状态跟着走）。
 *
 * 和 `grantCard` 分开是因为它改变的是"这份笔记有几份"，不是"多认识一种卡"。
 * 上限照样算：复印机不是绕过 `maxCopies` 的后门，否则"每张牌最多几份"
 * 会在事件里被悄悄破掉，牌组的成长曲线也就跟着失控。
 */
function copyCard(): CardDef | null {
  if (!G.deck.length) return null;
  const id = pick(G.deck);
  const d = defOf(id);
  const base = baseIdOf(id);
  const same = G.deck.filter((x) => baseIdOf(x) === base).length;
  // `maxCopies` 管的是**知识卡**：基础牌本来就有 4 张同名的（打击），
  // 拿这一条去卡它，复印机会永远只印出白纸。
  if (d.kind !== 'basic' && same >= rulesStatic().maxCopies) return null;
  G.deck.push(id);
  // 复印出来的是牌组里已有的某一张，玩家同样不知道随机挑中了谁。
  G.panel = { k: 'cardget', ids: [id] };
  return d;
}

function healBy(n: number) {
  const got = healHp(n);
  if (got > 0) emit({ t: 'heal', n: got });
  return got;
}

/**
 * 扣血，下限 1：随机事件不该成为一局的终点。
 *
 * 下限 1 的代价是「付 8 点」在 1 血时只扣 0 点 —— 这件事由
 * `chooseEventOption()` 在**选择之前**拦掉（见 `EventOpt.payHp`），
 * 而不是靠这里少扣一点来假装发生了。
 */
function hurtBy(n: number) {
  const lost = loseHp(n, 1);
  if (lost > 0) emit({ t: 'hurt', n: lost });
  return lost;
}

/**
 * 这一手付不付得起。**唯一判断点**：`chooseEventOption()` 和事件面板的可用态
 * 都读它，别处不许自己比 `G.hp`。
 *
 * 判据是「扣完之后还剩 >= 1」：和 `hurtBy` 的下限同一个数。分开写的话，
 * 面板说能点、真点下去扣 0 点，又回到文案骗人的老路。
 */
export function canPayHp(n: number): boolean {
  return n <= 0 || G.hp - n >= 1;
}

/** 面板和提交共用：付不起或没有合格目标时，显示原因且不结算节点。 */
export function eventOptionBlocker(opt: EventOpt): string | null {
  const cost = opt.payHp ?? 0;
  if (!canPayHp(cost)) return `付不起：还差 ${cost - (G.hp - 1)} 点生命`;
  return opt.blocked?.() ?? null;
}

/**
 * 这一刻复习能回多少 —— **纯查询，不消费「每幕一次」的账**。
 *
 * 面板显示和 `restHeal()` 必须走同一个算法：分开算就是两套真值，界面上写着
 * 「最多回复 56」而实际回了 78，玩家没有任何办法察觉。
 */
export function restWanted(): number {
  const floorBonus = Math.floor((curFloor() - 1) / BAL.restFloorStep);
  return Math.max(1, Math.round(rulesStatic().restHp)) + floorBonus
    + (canOnceStage('atlas') ? BAL.atlasHeal : 0);
}

export function restHeal() {
  const wanted = restWanted();
  onceThisStage('atlas');
  healBy(wanted);
  finishNode();
}

/** 选牌面板读同一份候选：尤其是复制，精炼前后都计算入同一个副本上限。 */
export function cardPickSlots(mode: CardPickMode): number[] {
  if (mode === 'rm' && G.deck.length <= 4) return [];
  const copies = mode === 'copy' ? deckCopies() : {};
  const cap = mode === 'copy' ? rulesStatic().maxCopies : 0;
  return G.deck.flatMap((id, i) => {
    if (mode === 'up' && isUpgraded(id)) return [];
    if (mode === 'copy' && (defOf(id).kind !== 'knowledge' || (copies[baseIdOf(id)] ?? 0) >= cap)) return [];
    return [i];
  });
}

export function openCardPick(mode: CardPickMode, from?: CardPickFrom): boolean {
  if (!cardPickSlots(mode).length) return false;
  G.panel = { k: 'cardpick', mode, from };
  return true;
}

export function copyPickedCard(i: number): boolean {
  if (G.panel.k !== 'cardpick' || G.panel.mode !== 'copy'
      || !canPayHp(G.pendingCost) || !cardPickSlots('copy').includes(i)) return false;
  const id = G.deck[i];
  G.deck.push(id);
  const cost = settlePendingCost();
  G.panel = { k: 'cardget', ids: [id], title: '复制完成', note: `你描下了「${defOf(id).name}」的副本。${cost}` };
  return true;
}

/**
 * 精炼面板先选牌、再看结果、最后确认，所以中间多一个 `pick` 态。
 *
 * 这一步只换面板状态，不碰牌组 —— 玩家看到的是「选了会变成什么样」，
 * 还没决定。取消就退回列表，牌组一位没动。
 */
export function previewUpgrade(i: number): boolean {
  const id = G.deck[i];
  const p = G.panel;
  if (!id || isUpgraded(id) || p.k !== 'cardpick' || p.mode !== 'up') return false;
  G.panel = { ...p, pick: i };
  return true;
}

/** 从预览退回列表。和取消整个面板不同：代价还没收，牌组也没动。 */
export function cancelPreview() {
  const p = G.panel;
  if (p.k !== 'cardpick' || p.pick === undefined) return;
  G.panel = { k: 'cardpick', mode: p.mode, from: p.from };
}

export function upgradeCard(i: number) {
  const id = G.deck[i];
  if (!id) return;
  if (isUpgraded(id)) return;
  // 换 id 就是精炼：base:strike → base:strike+
  G.deck[i] = upgradedId(id);
  // 代价在选完牌时才收；收完那一句提示要发给玩家，不能算了就扔。
  notePending(settlePendingCost());
  finishNode();
}

export function forgetCard(i: number): boolean {
  const id = G.deck[i];
  if (!id) return false;
  // 少于 5 张时每回合重复抽同一批牌
  if (G.deck.length <= 4) { finishNode(); return false; }
  G.deck.splice(i, 1);
  notePending(settlePendingCost());
  finishNode();
  return true;
}

function sectionOption(t: string, label: string, match: (card: CardDef) => boolean): EventOpt {
  return {
    t,
    sub: () => `获得一张随机${label}知识卡，失去 ${FX.sectionCost} 点生命`,
    payHp: FX.sectionCost,
    blocked: () => eventCardPool(match).length ? null : '这个索引里没有还能收录的牌',
    run: () => {
      const c = grantCard(false, match);
      if (!c) return null;
      const lost = hurtBy(FX.sectionCost);
      return `索引翻到「${c.name}」。你抄了下来，付出 ${lost} 点生命。`;
    },
  };
}

const unrefinedBasics = () => cardPickSlots('up').filter(i => defOf(G.deck[i]).kind === 'basic');
const unrefinedKnowledge = () => cardPickSlots('up').filter(i => defOf(G.deck[i]).kind === 'knowledge');

export const EVENTS: EventDef[] = [
  {
    id: 'index-cards', title: '散落的索引卡',
    text: '地上一摊被别人拆散的知识卡。墨迹还新，边缘被人反复捏过：这个人大概也在这里卡住过。',
    opts: [
      {
        t: '拾起来，收进自己的牌组',
        sub: () => `获得一张随机知识卡（已精炼），失去 ${FX.indexCardCost} 点生命`,
        payHp: FX.indexCardCost,
        run: () => {
          // 先确认有卡可给，再扣血
          const c = grantCard(true);
          if (!c) return '每种卡你都收齐了上限：这一次你只是把它们理了一遍。';
          const lost = hurtBy(FX.indexCardCost);
          return `你把「${c.name}」那张卡收进了牌组（已精炼），代价是 ${lost} 点生命。`;
        },
      },
      {
        t: '按顺序重新排好',
        sub: () => `回复 ${FX.indexSortHeal} 点生命`,
        run: () => {
          const got = healBy(FX.indexSortHeal);
          return got ? `你按顺序排好了它们，回了 ${got} 点生命。` : '你按顺序排好了它们：你已经满血，不需要再回。';
        },
      },
      { t: '绕过去', sub: () => '什么也不发生', run: () => '你没有碰它。' },
    ],
  },
  {
    id: 'notebook', title: '旧笔记本',
    text: '一本写着你名字的笔记本，翻开全是错的题。每一道旁边都标了当时的想法：大部分标错了。',
    opts: [
      {
        t: '把错题重抄一遍',
        sub: () => `精炼一张你选择的牌，失去 ${FX.notebookCost} 点生命`,
        payHp: FX.notebookCost,
        run: () => {
          // 有牌可精炼才开面板，血在挑完之后扣
          if (!openCardPick('up')) return null;
          G.pendingCost = FX.notebookCost;
          return `你翻开一页错题；选一张要精炼的牌（选完才付 ${FX.notebookCost} 点生命）。`;
        },
      },
      {
        t: '把错得最多的那几页撕掉',
        sub: () => `永久移除一张你选择的牌，回复 ${FX.notebookSweepHeal} 点生命`,
        run: () => {
          if (!openCardPick('rm')) return null;
          // 回血要等真的删掉一张后才结算；先记在 pendingHeal 上，取消时清掉。
          G.pendingHeal = FX.notebookSweepHeal;
          return `你撕掉一页；选一张要移除的牌（选完才回 ${FX.notebookSweepHeal} 点生命）。`;
        },
      },
      { t: '合上，放回原处', sub: () => '什么也不发生', run: () => '你把它放了回去。' },
    ],
  },
  {
    id: 'keeper', title: '守夜人',
    text: '一个坐在灯下的人抬起头："想过去，留一样东西。"他没有说是什么东西。',
    opts: [
      {
        t: '把一张卡留下来', sub: () => '永久移除一张你选择的牌',
        run: () => {
          if (!openCardPick('rm')) return null;
          return '你把一张卡留在了灯下；选一张要留下的牌。';
        },
      },
      {
        t: `给他 ${FX.keeperCost} 点生命`, sub: () => '他替你精炼一张你选择的牌',
        payHp: FX.keeperCost,
        run: () => {
          if (!openCardPick('up')) return null;
          G.pendingCost = FX.keeperCost;
          return `你把手按在钱袋上；选一张要精炼的牌（选完才付 ${FX.keeperCost} 点生命）。`;
        },
      },
      { t: '什么也不留，转身离开', sub: () => '什么也不发生', run: () => '他没有拦你。' },
    ],
  },
  {
    id: 'lamp-hall', title: '长明灯廊',
    text: '一整条廊道的灯都亮着，只有尽头那盏是灭的。你可以在这里坐一会儿，也可以去把那盏灯点上。',
    opts: [
      {
        t: '坐一会儿', sub: () => `回复 ${FX.lampRestHeal} 点生命`,
        run: () => {
          const got = healBy(FX.lampRestHeal);
          return got ? `你在灯下坐了一会儿，回了 ${got} 点生命。` : '你在灯下坐了一会儿：你已经满血，不需要再回。';
        },
      },
      {
        t: '去点那盏灭的灯',
        sub: () => `获得一张随机知识卡，但会掉 ${FX.lampLightCost} 点生命`,
        payHp: FX.lampLightCost,
        run: () => {
          const c = grantCard(false);
          if (!c) return '灯亮起来，照见的还是同一批卡：没有新的可抄。';
          const lost = hurtBy(FX.lampLightCost);
          return `灯亮了，你借着光抄下「${c.name}」那张卡，代价是 ${lost} 点生命。`;
        },
      },
      { t: '转身离开', sub: () => '什么也不发生', run: () => '你沿着廊道走过去了。' },
    ],
  },
  {
    id: 'book-lift', title: '书梯',
    text: '一把带轮子的书梯停在最顶层，上面那本书正一点一点往外滑。你够不到，除非爬上去。',
    opts: [
      {
        t: '爬上去接住它',
        sub: () => `获得一张随机知识卡（已精炼），失去 ${FX.liftCost} 点生命`,
        payHp: FX.liftCost,
        run: () => {
          const c = grantCard(true);
          if (!c) return '接住了，但这一种你已经收得够多：这一趟只换来手上的一道木刺。';
          const lost = hurtBy(FX.liftCost);
          return `你接住了「${c.name}」那张卡（已精炼），代价是 ${lost} 点生命。`;
        },
      },
      {
        t: '把梯子扶稳，靠着歇一会儿',
        sub: () => `回复 ${FX.liftRest} 点生命`,
        run: () => {
          const got = healBy(FX.liftRest);
          return got ? `你靠着梯子坐了一会儿，回了 ${got} 点生命。` : '你靠着梯子坐了一会儿：已经不需要再回了。';
        },
      },
      { t: '让它滑下去', sub: () => '什么也不发生', run: () => '书掉在地上，你没有捡。' },
    ],
  },
  {
    id: 'copier', title: '复印机',
    text: '角落里有一台还在通电的复印机，绿灯一闪一闪。玻璃板上没有落灰，像是一直有人在用。',
    opts: [
      {
        t: '把手里的一张放上玻璃板',
        sub: () => `随机复制一张你的牌，失去 ${FX.copyCost} 点生命`,
        payHp: FX.copyCost,
        run: () => {
          const c = copyCard();
          if (!c) return '机器吐出一张白纸：你带的每一种都已经够多了。';
          const lost = hurtBy(FX.copyCost);
          return `机器完整地印出了「${c.name}」，代价是 ${lost} 点生命。`;
        },
      },
      {
        t: '躺在出纸口上睡一会儿',
        sub: () => `回复 ${FX.copyRest} 点生命`,
        run: () => {
          const got = healBy(FX.copyRest);
          return got ? `出纸口还是温的，你睡了十分钟，回了 ${got} 点生命。` : '出纸口还是温的，你躺了一会儿：已经睡够了。';
        },
      },
      { t: '拔掉电源', sub: () => '什么也不发生', run: () => '绿灯熄了。你听见一个很小的声音跟着停了。' },
    ],
  },
  {
    id: 'wrong-page', title: '错页',
    text: '一页纸夹在完全不该出现的地方。字是对的，但讲的不是这本书的事。',
    opts: [
      {
        t: '顺着读下去',
        sub: () => `一半概率得到一张（已精炼）知识卡，一半概率失去 ${FX.wrongPageCost} 点生命`,
        // 赌输的那一半是要付血的：付不起就不让赌，否则「一半概率失去 10 点」
        // 在低血时会静默变成「一半概率失去 0 点」。
        payHp: FX.wrongPageCost,
        run: () => {
          if (roll() <= 50) {
            const c = grantCard(true);
            return c
              ? `这一页正好接得上：你抄下了「${c.name}」（已精炼）。`
              : '这一页的内容你已经收得够多，抄了也没地方放。';
          }
          const lost = hurtBy(FX.wrongPageCost);
          return `读下去才发现是另一本书，而且写得比你记得的更清楚：你头疼得厉害，失去 ${lost} 点生命。`;
        },
      },
      {
        t: '把它还回原处',
        sub: () => `回复 ${FX.wrongPageRest} 点生命`,
        run: () => {
          const got = healBy(FX.wrongPageRest);
          return got ? `你把它插回了该在的位置，回了 ${got} 点生命。` : '你把它插回了该在的位置：已经满血了。';
        },
      },
      { t: '不去管它', sub: () => '什么也不发生', run: () => '你绕开了那一页。' },
    ],
  },
  {
    id: 'drawer', title: '卡片抽屉',
    text: '一整屉的知识卡，只按年份排过，没有别的顺序。每张边角都被人翻得起了毛。',
    opts: [
      {
        t: '抓一把塞进牌组',
        sub: () => `获得一张随机知识卡，失去 ${FX.drawerCost} 点生命`,
        payHp: FX.drawerCost,
        run: () => {
          const c = grantCard(false);
          if (!c) return '抽屉里全是你已经收满的那些：抓起来又放下了。';
          const lost = hurtBy(FX.drawerCost);
          return `你抓到了「${c.name}」那张卡，代价是 ${lost} 点生命。`;
        },
      },
      {
        t: '按顺序重新排一遍',
        sub: () => `回复 ${FX.drawerSort} 点生命`,
        run: () => {
          const got = healBy(FX.drawerSort);
          return got ? `你把一整屉按顺序排好了，回了 ${got} 点生命。` : '你排好了整屉卡片：已经满血了。';
        },
      },
      { t: '关上抽屉', sub: () => '什么也不发生', run: () => '抽屉滑回去，发出一声很闷的响。' },
    ],
  },
  {
    id: 'lamp-oil', title: '灯油',
    text: '一小罐灯油挂在墙上，旁边贴着字条："只给还在这里的人"。你自己的灯芯已经烧得很短了。',
    opts: [
      {
        t: '添满自己的灯芯',
        sub: () => `生命上限 +${FX.maxHpGain}（当前生命不变），失去 ${FX.maxHpCost} 点生命`,
        payHp: FX.maxHpCost,
        run: () => {
          const lost = hurtBy(FX.maxHpCost);
          const grown = raiseMaxHp(FX.maxHpGain);
          return `灯芯续长了一截：生命上限 +${grown}（现在 ${G.maxHp}），代价是 ${lost} 点生命。`;
        },
      },
      {
        t: '借这盏灯读一会儿',
        sub: () => `回复 ${FX.oilHeal} 点生命`,
        run: () => {
          const got = healBy(FX.oilHeal);
          return got ? `你借着这盏灯读了一会儿，回了 ${got} 点生命。` : '你借着这盏灯读了一会儿：已经满血了。';
        },
      },
      { t: '把油罐放回原处', sub: () => '什么也不发生', run: () => '你没有动那罐油。' },
    ],
  },
  {
    id: 'book-cart', title: '还书车',
    text: '一辆装满书的推车横在过道里，最上面那本还夹着借阅条。没有人在管它。',
    opts: [
      {
        t: '把自己的一张牌放上去',
        sub: () => `永久移除一张你选择的牌，回复 ${FX.cartHeal} 点生命`,
        run: () => {
          if (!openCardPick('rm')) return null;
          G.pendingHeal = FX.cartHeal;
          return `你把一张牌插进车上的空隙；选一张要放下的牌（选完才回 ${FX.cartHeal} 点生命）。`;
        },
      },
      {
        t: '从车上拿一本',
        sub: () => `获得一张随机知识卡，失去 ${FX.cartCost} 点生命`,
        payHp: FX.cartCost,
        run: () => {
          const c = grantCard(false);
          if (!c) return '车上全是你已经收满的那些：你把手收了回来。';
          const lost = hurtBy(FX.cartCost);
          return `你从车上抽走了「${c.name}」那张卡，代价是 ${lost} 点生命。`;
        },
      },
      { t: '绕过去', sub: () => '什么也不发生', run: () => '你侧身从推车旁边挤了过去。' },
    ],
  },
  {
    id: 'bindery', title: '装订台',
    text: '胶锅还温着，线轴整整齐齐。上一个用这里的人把工具收拾得比自己的笔记仔细。',
    opts: [
      {
        t: '把自己的笔记重新装订一遍',
        sub: () => `精炼一张你选择的牌，失去 ${FX.bindCost} 点生命`,
        payHp: FX.bindCost,
        run: () => {
          if (!openCardPick('up')) return null;
          G.pendingCost = FX.bindCost;
          return `你挑了一根同色的线；选一张要精炼的牌（选完才付 ${FX.bindCost} 点生命）。`;
        },
      },
      {
        t: '拆掉一页',
        sub: () => `永久移除一张你选择的牌，回复 ${FX.bindHeal} 点生命`,
        run: () => {
          if (!openCardPick('rm')) return null;
          G.pendingHeal = FX.bindHeal;
          return `你从线里抽出一页；选一张要拆掉的牌（选完才回 ${FX.bindHeal} 点生命）。`;
        },
      },
      { t: '不碰别人的工具', sub: () => '什么也不发生', run: () => '你把工具摆回原样，走了。' },
    ],
  },
  {
    id: 'shelf-gap', title: '书架缝',
    text: '两排书架之间有一道缝，里面卡着东西。你伸手够得到，只是木板边缘全是毛刺。',
    opts: [
      {
        t: '伸手去摸',
        sub: () => `获得一张随机知识卡（已精炼），失去 ${FX.shelfCost} 点生命`,
        payHp: FX.shelfCost,
        run: () => {
          const c = grantCard(true);
          if (!c) return '摸出来的是空的：缝里那点东西早被翻走了。';
          const lost = hurtBy(FX.shelfCost);
          return `你从缝里抽出「${c.name}」那张卡（已精炼），代价是 ${lost} 点生命。`;
        },
      },
      {
        t: '用手电照一照',
        sub: () => `回复 ${FX.shelfHeal} 点生命`,
        run: () => {
          const got = healBy(FX.shelfHeal);
          return got ? `你照着看清楚了，顺手把毛刺磨平，回了 ${got} 点生命。` : '你照着看清楚了：已经不需要再歇了。';
        },
      },
      { t: '算了', sub: () => '什么也不发生', run: () => '你把手缩了回来。' },
    ],
  },
  {
    id: 'damp', title: '受潮的纸箱',
    text: '一箱泡过水的资料，纸板已经软了。有些页还粘在一起，有些已经烂成浆。',
    opts: [
      {
        t: '一张张揭开',
        sub: () => '一半概率得到一张随机知识卡，一半概率什么也没有',
        run: () => {
          if (roll() <= 50) {
            const c = grantCard(false);
            return c
              ? `最底下那张还是干的：你收下了「${c.name}」。`
              : '最底下那张你也已经有了，而且它一碰就散。';
          }
          return '你揭了十几张，没有一张能读的。手上全是水。';
        },
      },
      {
        t: '把箱子搬到干燥的地方',
        sub: () => `回复 ${FX.dampHeal} 点生命`,
        run: () => {
          const got = healBy(FX.dampHeal);
          return got ? `你把它挪到了通风口，回了 ${got} 点生命。` : '你把它挪到了通风口：已经不需要再回血了。';
        },
      },
      { t: '不去碰它', sub: () => '什么也不发生', run: () => '你没有碰那个箱子。' },
    ],
  },
  {
    id: 'lost-found', title: '失物招领',
    text: '一个木架，上面摆着别人丢下的东西：雨伞、围巾、一摞没有名字的卡。',
    opts: [
      {
        t: '认领那摞没有名字的卡',
        sub: () => `获得一张随机知识卡，失去 ${FX.lostCost} 点生命`,
        payHp: FX.lostCost,
        run: () => {
          const c = grantCard(false);
          if (!c) return '你翻了翻那摞卡：每一张你都认得出。';
          const lost = hurtBy(FX.lostCost);
          return `你认领了「${c.name}」那张卡，代价是 ${lost} 点生命。`;
        },
      },
      {
        t: '把它们交给管理员',
        sub: () => `回复 ${FX.lostRest} 点生命`,
        run: () => {
          const got = healBy(FX.lostRest);
          return got ? `管理员向你道了谢，回了 ${got} 点生命。` : '管理员向你道了谢：你已经满血了。';
        },
      },
      { t: '什么也不拿', sub: () => '什么也不发生', run: () => '你看了一眼，把手插回了口袋。' },
    ],
  },
  {
    id: 'section-index', title: '分卷索引',
    text: '一册索引被分成红、蓝两卷。红卷的页边划着刀痕，蓝卷的每一页都压了一片薄铜。',
    opts: [
      sectionOption('翻红卷', '攻击类', c => !!c.effects.attack),
      sectionOption('翻蓝卷', '纯防御类', c => !c.effects.attack &&
        (c.effects.block !== undefined || (c.effects.prepare?.blockMultiplier ?? 1) > 1)),
      { t: '把索引合上', sub: () => '什么也不发生', run: () => '你把两卷并在一起，放回架上。' },
    ],
  },
  {
    id: 'tracing-table', title: '描影台', minStage: 2,
    text: '灯从磨砂玻璃下面透上来。台角还剩一片描图纸，只够复刻一张卡。旁边的裁纸刀也还锋利。',
    opts: [
      {
        t: '描下一张',
        sub: () => `复制一张自选知识卡，保留精炼状态；失去 ${FX.tracingCost} 点生命`,
        payHp: FX.tracingCost,
        blocked: () => cardPickSlots('copy').length ? null : '没有未达副本上限的知识卡',
        run: () => {
          if (!openCardPick('copy')) return null;
          G.pendingCost = FX.tracingCost;
          return '挑一张要描的卡。';
        },
      },
      {
        t: '裁去一张',
        sub: () => `永久移除一张自选卡，失去 ${FX.tracingRemoveCost} 点生命`,
        payHp: FX.tracingRemoveCost,
        blocked: () => cardPickSlots('rm').length ? null : '牌组只剩四张，不能再移除',
        run: () => {
          if (!openCardPick('rm')) return null;
          G.pendingCost = FX.tracingRemoveCost;
          return '挑一张要留在裁纸刀下的卡。';
        },
      },
      { t: '熄灯离开', sub: () => '什么也不发生', run: () => '玻璃台慢慢暗了下去。' },
    ],
  },
  {
    id: 'palimpsest', title: '重写的旧稿', minStage: 2,
    text: '旧稿刮去表层后，底下浮出半行陌生字迹。再刮一层，就能把那行字完整地抄下来。',
    opts: [
      {
        t: '刮掉底稿，抄下新页',
        sub: () => `随机将一张未精炼的基础牌换成一张知识卡，失去 ${FX.rewriteCost} 点生命`,
        payHp: FX.rewriteCost,
        blocked: () => !unrefinedBasics().length ? '没有未精炼的基础牌'
          : eventCardPool().length ? null : '没有还能收录的知识卡',
        run: () => {
          const slots = unrefinedBasics();
          const pool = eventCardPool();
          if (!slots.length || !pool.length) return null;
          const i = pick(slots);
          const before = defOf(G.deck[i]).name;
          const next = pick(pool);
          G.deck[i] = next.id;
          const lost = hurtBy(FX.rewriteCost);
          G.panel = { k: 'cardget', ids: [next.id], title: '旧稿换成新页' };
          return `「${before}」换成了「${next.name}」，付出 ${lost} 点生命。`;
        },
      },
      { t: '留下底稿', sub: () => '什么也不发生', run: () => '你没有抹去纸上原来的字。' },
    ],
  },
  {
    id: 'proof-sheets', title: '夜班校样', minStage: 3,
    text: '排字工把红笔推过来。「可以校两页，我从稿堆里抽。只校一页的话，你自己挑。」',
    opts: [
      {
        t: '整批校对',
        sub: () => `随机精炼 ${FX.proofCount} 张知识卡，失去 ${FX.proofBatchCost} 点生命`,
        payHp: FX.proofBatchCost,
        blocked: () => unrefinedKnowledge().length < FX.proofCount ? '未精炼的知识卡不够' : null,
        run: () => {
          const slots = unrefinedKnowledge();
          if (slots.length < FX.proofCount) return null;
          const ids = shuffle(slots).slice(0, FX.proofCount).map(i => (G.deck[i] = upgradedId(G.deck[i])));
          const lost = hurtBy(FX.proofBatchCost);
          G.panel = { k: 'cardget', ids, title: '校样精炼完成' };
          return `排字工校完了 ${ids.length} 页。你付出 ${lost} 点生命。`;
        },
      },
      {
        t: '只校最重要的一页',
        sub: () => `精炼一张自选卡，失去 ${FX.proofSingleCost} 点生命`,
        payHp: FX.proofSingleCost,
        blocked: () => cardPickSlots('up').length ? null : '没有未精炼的牌',
        run: () => {
          if (!openCardPick('up')) return null;
          G.pendingCost = FX.proofSingleCost;
          return '挑一张要交给排字工的卡。';
        },
      },
      { t: '把红笔推回去', sub: () => '什么也不发生', run: () => '排字工点点头，把校样摞整齐。' },
    ],
  },
  {
    id: 'margin-scale', title: '页边秤', minStage: 4,
    text: '旧秤一端放着浸药的纸，另一端空着。底座刻着字：想拿纸，留下几页自己的余量。',
    opts: [
      {
        t: '割下一截装订边',
        sub: () => `本局生命上限 −${FX.marginMaxHpCost}，最多回复 ${FX.marginHeal} 点生命`,
        blocked: () => G.hp >= G.maxHp - FX.marginMaxHpCost ? '降低上限后，现在回不了血' : null,
        run: () => {
          const lost = lowerMaxHp(FX.marginMaxHpCost);
          const got = healBy(FX.marginHeal);
          return `你用药纸止了血：回复 ${got} 点生命，本局生命上限降低 ${lost} 点。`;
        },
      },
      { t: '不动这杆秤', sub: () => '什么也不发生', run: () => '你从秤边走开，秤盘没有晃。' },
    ],
  },
];

/**
 * 抽一个事件。
 *
 * 先去没出现过的里面抽；池子抽空之后才允许重复。早先是 `pick(EVENTS)`，
 * 一局十几个事件节点、四个模板轮着来，"长明灯廊"能出现四五次 ——
 * 事件就退化成了补给站，玩家不再期待"这次会遇到什么"。
 */
export function drawEvent(): EventDef {
  const eligible = EVENTS.filter(e => (e.minStage ?? 1) <= G.stage);
  const fresh = eligible.filter(e => !G.eventsSeen.includes(e.id));
  const ev = pick(fresh.length ? fresh : eligible);
  if (!G.eventsSeen.includes(ev.id)) G.eventsSeen.push(ev.id);
  return ev;
}

/**
 * 重新读一次面板。
 *
 * 选项的 `run()` 会直接换掉 `G.panel`（交给 cardpick / cardget），
 * 但 TS 的 narrowing 还停在调用之前 —— 直接再读 `G.panel` 会被当成"还是 event"，
 * 于是 `after.k === 'cardget'` 这类分支会被判成永远不成立。
 * 走一次函数调用，narrowing 就断在边界上，也不必写 `as Panel`。
 */
const panelNow = (): Panel => G.panel;

export function chooseEventOption(i: number) {
  if (G.panel.k !== 'event') return;
  const ev = G.panel.ev;
  const opt = ev.opts[i];
  if (!opt) return;
  if (eventOptionBlocker(opt)) return;
  const msg = opt.run();
  // 选项可能把面板交给 cardpick / cardget；记住来源，取消时才能回到事件本身而不是直接关掉。
  const after = panelNow();
  if (after.k === 'cardpick') after.from = { k: 'event', ev };
  // null 表示选项没被消费，面板留在原地
  if (msg === null) return;
  // 选完就把这一句送到玩家眼前。早先 `run()` 的返回值只被拿去判 `null`，
  // 42 个选项写的「你付出了 8 点生命」「你抄下了某某」全部没人读 ——
  // 界面只剩血条自己在动，玩家不知道刚才发生了什么。
  // 拿到卡的那一屏自己会摆出牌面，这句话挂在面板里，别飘在卡上面盖住它。
  if (after.k === 'cardget') after.note = msg;
  else if (msg) emit({ t: 'note', text: msg });
  // 选项可能把面板交给 cardpick / cardget，收尾由那个面板自己做
  if (panelNow().k === 'event') finishNode();
}

/**
 * 看过到手的那张卡，继续走节点。
 *
 * 卡在 `grantCard()` 里就已经进牌组了，这一屏只是让玩家看见它 ——
 * 所以这里没有"要不要"，按哪里都是同一个结果。
 */
export function ackCardGet() {
  if (G.panel.k !== 'cardget') return;
  if (G.panel.returnShop) { G.panel = G.panel.returnShop; return; }
  finishNode();
}

/** 选牌收尾时结算待付的代价与收益。取消走 `cancelPanel`，那里直接清零。 */
export function settlePendingCost(): string {
  const cost = G.pendingCost;
  const heal = G.pendingHeal;
  G.pendingCost = 0;
  G.pendingHeal = 0;
  let note = '';
  if (cost > 0) {
    const lost = hurtBy(cost);
    note += `这一页抄完，你付出 ${lost} 点生命。`;
  }
  if (heal > 0) {
    const got = healBy(heal);
    note += `你撕掉一页，回了 ${got} 点生命。`;
  }
  return note;
}

/**
 * 把一句结算提示送到玩家眼前。
 *
 * `chooseEventOption()` 里发的是选项自己那句；这里发的是**选完牌才收的代价**——
 * 它发生在 `upgradeCard()` / `forgetCard()` 里，走的不是同一条路径。
 * 两条都从 `note` 事件出去，表现层只有一处要维护。
 */
function notePending(note: string) {
  if (!note) return;
  emit({ t: 'note', text: note });
}
