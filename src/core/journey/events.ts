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
  settlePendingCost();
  finishNode();
}

export function forgetCard(i: number): boolean {
  const id = G.deck[i];
  if (!id) return false;
  // 少于 5 张时每回合重复抽同一批牌
  if (G.deck.length <= 4) { finishNode(); return false; }
  G.deck.splice(i, 1);
  settlePendingCost();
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

function cannotRemove() { return cardPickSlots('rm').length ? null : '至少保留四张牌'; }
function cannotRefine() { return cardPickSlots('up').length ? null : '没有可精炼的卡牌'; }

export const EVENTS: EventDef[] = [
  {
    id: 'index-cards', title: '风把归途吹散了',
    text: '东窗被风撞开，一叠索引卡卷出塔楼。小信使抱紧线轴。细线就快放尽了，系在末端的地图正从你的钳口滑脱。',
    opts: [
      {
        t: '探身夹住地图',
        sub: () => `获得一张随机知识卡（已精炼），失去 ${FX.indexCardCost} 点生命`,
        payHp: FX.indexCardCost,
        run: () => {
          // 先确认有卡可给，再扣血
          const c = grantCard(true);
          if (!c) return '每种卡你都收齐了上限：这一次你只是把它们理了一遍。';
          const lost = hurtBy(FX.indexCardCost);
          return `钳口咔哒一合。「${c.name}」的烫金线在钳尖留下一道印记。失去 ${lost} 点生命。`;
        },
      },
      {
        t: '帮它把线收回来',
        sub: () => `回复 ${FX.indexSortHeal} 点生命`,
        run: () => {
          const got = healBy(FX.indexSortHeal);
          return got ? `你按顺序排好了它们，回了 ${got} 点生命。` : '你按顺序排好了它们：你已经满血，不需要再回。';
        },
      },
      { t: '松手，让它飞', sub: () => '', run: () => '你没有碰它。' },
    ],
  },
  {
    id: 'notebook', title: '明天的笔迹',
    text: '你在旧笔记本上写下日期。对页立刻浮出一行歪字：「明天别走西楼梯。」落款是你的编号。笔尖还在等你回信。',
    opts: [
      {
        t: '把绕行的路线画给它',
        blocked: cannotRefine,
        sub: () => `精炼一张自选卡，失去 ${FX.notebookCost} 点生命`,
        payHp: FX.notebookCost,
        run: () => {
          // 有牌可精炼才开面板，血在挑完之后扣
          if (!openCardPick('up')) return null;
          G.pendingCost = FX.notebookCost;
          return `你翻开一页错题；选一张要精炼的牌（选完才付 ${FX.notebookCost} 点生命）。`;
        },
      },
      {
        t: '撕下那页警告',
        blocked: cannotRemove,
        sub: () => `永久移除一张自选卡，回复 ${FX.notebookSweepHeal} 点生命`,
        run: () => {
          if (!openCardPick('rm')) return null;
          // 回血要等真的删掉一张后才结算；先记在 pendingHeal 上，取消时清掉。
          G.pendingHeal = FX.notebookSweepHeal;
          return `你撕掉一页；选一张要移除的牌（选完才回 ${FX.notebookSweepHeal} 点生命）。`;
        },
      },
      { t: '合上本子，记住西楼梯', sub: () => '', run: () => '你把它放了回去。' },
    ],
  },
  {
    id: 'keeper', title: '等在桥头的人',
    text: '小信使停在桥那头，不敢走进暗处。守夜人提起快熄的灯。「借我一页做灯芯吧。要是肯借点蒸汽，我还能替你压一次金印。」',
    opts: [
      {
        t: '折一页给他做灯芯', sub: () => '永久移除一张自选卡',
        blocked: cannotRemove,
        run: () => {
          if (!openCardPick('rm')) return null;
          return '你把一张卡留在了灯下；选一张要留下的牌。';
        },
      },
      {
        t: '接上背后的排汽管', sub: () => '精炼一张自选卡',
        blocked: cannotRefine,
        payHp: FX.keeperCost,
        run: () => {
          if (!openCardPick('up')) return null;
          G.pendingCost = FX.keeperCost;
          return `守夜人把铜印架上火苗，等你递给他一页。`;
        },
      },
      { t: '过桥去接小信使', sub: () => '', run: () => '他没有拦你。' },
    ],
  },
  {
    id: 'lamp-hall', title: '替谁留的灯',
    text: '闭馆钟响了，长廊里的灯依次熄灭。一只衔着信的纸鸟从灯罩里钻出来。你拧亮手边的灯，它便朝你飞了一段。',
    opts: [
      {
        t: '留一盏灯，等它飞来', sub: () => `回复 ${FX.lampRestHeal} 点生命`,
        run: () => {
          const got = healBy(FX.lampRestHeal);
          return got ? `你在灯下坐了一会儿，回了 ${got} 点生命。` : '你在灯下坐了一会儿：你已经满血，不需要再回。';
        },
      },
      {
        t: '跑在前面，替它点灯',
        sub: () => `获得一张随机知识卡，失去 ${FX.lampLightCost} 点生命`,
        payHp: FX.lampLightCost,
        run: () => {
          const c = grantCard(false);
          if (!c) return '灯亮起来，照见的还是同一批卡：没有新的可抄。';
          const lost = hurtBy(FX.lampLightCost);
          return `纸鸟把「${c.name}」塞进你的钳口，折起翅膀睡着了。失去 ${lost} 点生命。`;
        },
      },
      { t: '沿着月光离开', sub: () => '', run: () => '你沿着廊道走过去了。' },
    ],
  },
  {
    id: 'book-lift', title: '别往下看',
    text: '书梯突然滑向断轨。右钳刚扣住横档，头顶就传来一声「接住！」一本书从顶层滑落，红书签在你目镜前一晃。',
    opts: [
      {
        t: '伸出左钳接书',
        sub: () => `获得一张随机知识卡（已精炼），失去 ${FX.liftCost} 点生命`,
        payHp: FX.liftCost,
        run: () => {
          const c = grantCard(true);
          if (!c) return '接住了，但这一种你已经收得够多：这一趟只换来手上的一道木刺。';
          const lost = hurtBy(FX.liftCost);
          return `书签缠住了腕轴。翻开的那页写着「${c.name}」。失去 ${lost} 点生命。`;
        },
      },
      {
        t: '踩住刹车，扣紧横档',
        sub: () => `回复 ${FX.liftRest} 点生命`,
        run: () => {
          const got = healBy(FX.liftRest);
          return got ? `你靠着梯子坐了一会儿，回了 ${got} 点生命。` : '你靠着梯子坐了一会儿：已经不需要再回了。';
        },
      },
      { t: '跳回平台', sub: () => '', run: () => '书掉在地上，你没有捡。' },
    ],
  },
  {
    id: 'copier', title: '另一只手',
    text: '你从玻璃上抬起机械臂，倒影却没动。咔哒，咔哒。玻璃下的钳爪在讨一张牌，出纸口已经吐出了它的拓印。',
    opts: [
      {
        t: '让它抽一张试印',
        sub: () => `随机复制一张你的牌，失去 ${FX.copyCost} 点生命`,
        payHp: FX.copyCost,
        run: () => {
          const c = copyCard();
          if (!c) return '机器吐出一张白纸：你带的每一种都已经够多了。';
          const lost = hurtBy(FX.copyCost);
          return `两张「${c.name}」严丝合缝，只有一张还留着余温。失去 ${lost} 点生命。`;
        },
      },
      {
        t: '把腕轴贴在温热的玻璃上',
        sub: () => `回复 ${FX.copyRest} 点生命`,
        run: () => {
          const got = healBy(FX.copyRest);
          return got ? `出纸口还是温的，你睡了十分钟，回了 ${got} 点生命。` : '出纸口还是温的，你躺了一会儿：已经睡够了。';
        },
      },
      { t: '拔掉插头', sub: () => '', run: () => '绿灯熄了。你听见一个很小的声音跟着停了。' },
    ],
  },
  {
    id: 'wrong-page', title: '门里也在下雨',
    text: '雨水顺着错装的书页淌到桌上。你推开纸门，门后也有一个你，正把钳爪伸向你。水越涨越高，脚下的踏板只站得下一台机器。',
    opts: [
      {
        t: '扣住它的腕轴',
        sub: () => `50% 获得精炼知识卡，50% 失去 ${FX.wrongPageCost} 点生命`,
        // 赌输的那一半是要付血的：付不起就不让赌，否则「一半概率失去 10 点」
        // 在低血时会静默变成「一半概率失去 0 点」。
        payHp: FX.wrongPageCost,
        run: () => {
          if (roll() <= 50) {
            const c = grantCard(true);
            return c
              ? `它把你拉上踏板，自己化成了一张精炼过的「${c.name}」。`
              : '这一页的内容你已经收得够多，抄了也没地方放。';
          }
          const lost = hurtBy(FX.wrongPageCost);
          return `踏板翻了个面。你从书里摔回桌上，失去 ${lost} 点生命。`;
        },
      },
      {
        t: '合上门，擦干书页',
        sub: () => `回复 ${FX.wrongPageRest} 点生命`,
        run: () => {
          const got = healBy(FX.wrongPageRest);
          return got ? `你把它插回了该在的位置，回了 ${got} 点生命。` : '你把它插回了该在的位置：已经满血了。';
        },
      },
      { t: '翻过这一页', sub: () => '', run: () => '你绕开了那一页。' },
    ],
  },
  {
    id: 'drawer', title: '抽屉里的夜班',
    text: '末班钟响过，黄铜抽屉还在进进出出。小工正伸长吊臂往里塞卡，脚下那摞眼看就要倒了。',
    opts: [
      {
        t: '迎着弹簧抢救最上面一张',
        sub: () => `获得一张随机知识卡，失去 ${FX.drawerCost} 点生命`,
        payHp: FX.drawerCost,
        run: () => {
          const c = grantCard(false);
          if (!c) return '抽屉里全是你已经收满的那些：抓起来又放下了。';
          const lost = hurtBy(FX.drawerCost);
          return `小工冲你脱帽致谢，帽子底下还顶着「${c.name}」。失去 ${lost} 点生命。`;
        },
      },
      {
        t: '托住它，帮忙归档',
        sub: () => `回复 ${FX.drawerSort} 点生命`,
        run: () => {
          const got = healBy(FX.drawerSort);
          return got ? `你把一整屉按顺序排好了，回了 ${got} 点生命。` : '你排好了整屉卡片：已经满血了。';
        },
      },
      { t: '把抽屉推稳', sub: () => '', run: () => '抽屉滑回去，发出一声很闷的响。' },
    ],
  },
  {
    id: 'lamp-oil', title: '少了一拍的引擎',
    text: '中间那根活塞又卡住了。修灯匠提着油壶，凑到你背后。「趁热换个大缸套？头几下会很疼。也可以只给你上点油。」',
    opts: [
      {
        t: '换上大缸套',
        sub: () => `生命上限 +${FX.maxHpGain}，失去 ${FX.maxHpCost} 点生命`,
        payHp: FX.maxHpCost,
        run: () => {
          const lost = hurtBy(FX.maxHpCost);
          const grown = raiseMaxHp(FX.maxHpGain);
          return `新缸套稳稳扣住活塞：生命上限 +${grown}（现在 ${G.maxHp}），代价是 ${lost} 点生命。`;
        },
      },
      {
        t: '给三个活塞都上点油',
        sub: () => `回复 ${FX.oilHeal} 点生命`,
        run: () => {
          const got = healBy(FX.oilHeal);
          return got ? `活塞重新动了起来，回了 ${got} 点生命。` : '活塞重新动了起来：已经满血了。';
        },
      },
      { t: '谢过她，继续赶路', sub: () => '', run: () => '你没有动那罐油。' },
    ],
  },
  {
    id: 'book-cart', title: '末班还书车',
    text: '还书车冲下陡坡，车尾的小工拼命摇铃。你看见自己的借阅条还钉在车上。过了这道弯，它要到明年才回来。',
    opts: [
      {
        t: '追上去，把欠的那页还掉',
        blocked: cannotRemove,
        sub: () => `永久移除一张自选卡，回复 ${FX.cartHeal} 点生命`,
        run: () => {
          if (!openCardPick('rm')) return null;
          G.pendingHeal = FX.cartHeal;
          return `你把一张牌插进车上的空隙；选一张要放下的牌（选完才回 ${FX.cartHeal} 点生命）。`;
        },
      },
      {
        t: '攀上车，再借一本',
        sub: () => `获得一张随机知识卡，失去 ${FX.cartCost} 点生命`,
        payHp: FX.cartCost,
        run: () => {
          const c = grantCard(false);
          if (!c) return '车上全是你已经收满的那些：你把手收了回来。';
          const lost = hurtBy(FX.cartCost);
          return `铃声渐远。你攥着「${c.name}」，借阅条上又多了一年。失去 ${lost} 点生命。`;
        },
      },
      { t: '闪到廊柱后面', sub: () => '', run: () => '你侧身从推车旁边挤了过去。' },
    ],
  },
  {
    id: 'bindery', title: '缝进书里的线',
    text: '装订师刚一收针，你的机械臂就跟着抬了起来。红线穿过书脊，另一头竟缠在你的腕轴上。「要缝牢，还是拆掉这一页？」',
    opts: [
      {
        t: '忍着拉扯，再缝一针',
        blocked: cannotRefine,
        sub: () => `精炼一张自选卡，失去 ${FX.bindCost} 点生命`,
        payHp: FX.bindCost,
        run: () => {
          if (!openCardPick('up')) return null;
          G.pendingCost = FX.bindCost;
          return `你挑了一根同色的线；选一张要精炼的牌（选完才付 ${FX.bindCost} 点生命）。`;
        },
      },
      {
        t: '剪断红线，拆去一页',
        blocked: cannotRemove,
        sub: () => `永久移除一张自选卡，回复 ${FX.bindHeal} 点生命`,
        run: () => {
          if (!openCardPick('rm')) return null;
          G.pendingHeal = FX.bindHeal;
          return `你从线里抽出一页；选一张要拆掉的牌（选完才回 ${FX.bindHeal} 点生命）。`;
        },
      },
      { t: '请他先解开腕轴上的线', sub: () => '', run: () => '你把工具摆回原样，走了。' },
    ],
  },
  {
    id: 'shelf-gap', title: '夹缝里的来信',
    text: '两排书架正缓缓合拢。缝里探出一只铜钳，把一封信使劲往外递。灯光一晃，你才看清它的钳尖卡在木刺里。',
    opts: [
      {
        t: '趁书架合拢前抽出信',
        sub: () => `获得一张随机知识卡（已精炼），失去 ${FX.shelfCost} 点生命`,
        payHp: FX.shelfCost,
        run: () => {
          const c = grantCard(true);
          if (!c) return '摸出来的是空的：缝里那点东西早被翻走了。';
          const lost = hurtBy(FX.shelfCost);
          return `信封刚滑出缝隙，书架就合上了。里面是「${c.name}」。失去 ${lost} 点生命。`;
        },
      },
      {
        t: '举灯替它挑掉木刺',
        sub: () => `回复 ${FX.shelfHeal} 点生命`,
        run: () => {
          const got = healBy(FX.shelfHeal);
          return got ? `你照着看清楚了，顺手把毛刺磨平，回了 ${got} 点生命。` : '你照着看清楚了：已经不需要再歇了。';
        },
      },
      { t: '收手避开书架', sub: () => '', run: () => '你把手缩了回来。' },
    ],
  },
  {
    id: 'damp', title: '纸船靠岸',
    text: '漏雨的书库里，一只纸船碰了碰你的钢靴。船上拴着根细线，顺着线摸过去，是一箱泡烂的信。最上面那封还没拆。',
    opts: [
      {
        t: '小心揭开粘住的信',
        sub: () => '50% 获得一张随机知识卡',
        run: () => {
          if (roll() <= 50) {
            const c = grantCard(false);
            return c
              ? `信封里是「${c.name}」。纸船打了个转，又漂走了。`
              : '最底下那张你也已经有了，而且它一碰就散。';
          }
          return '你揭了十几张，没有一张能读的。手上全是水。';
        },
      },
      {
        t: '把它们搬到炉边晾干',
        sub: () => `回复 ${FX.dampHeal} 点生命`,
        run: () => {
          const got = healBy(FX.dampHeal);
          return got ? `你把它挪到了通风口，回了 ${got} 点生命。` : '你把它挪到了通风口：已经不需要再回血了。';
        },
      },
      { t: '把纸船放回水里', sub: () => '', run: () => '你没有碰那个箱子。' },
    ],
  },
  {
    id: 'lost-found', title: '伞下的失主',
    text: '你刚走到失物处，一把绿伞就向你倾过来。伞下的小家伙裹着红围巾。「这叠卡是你掉的吗？得对上编号才能领。」它翻开了登记簿。',
    opts: [
      {
        t: '烙下机身编号认领',
        sub: () => `获得一张随机知识卡，失去 ${FX.lostCost} 点生命`,
        payHp: FX.lostCost,
        run: () => {
          const c = grantCard(false);
          if (!c) return '你翻了翻那摞卡：每一张你都认得出。';
          const lost = hurtBy(FX.lostCost);
          return `小家伙在「${c.name}」上盖好章，又把伞往你这边挪了一点。失去 ${lost} 点生命。`;
        },
      },
      {
        t: '陪它把卡交回柜台',
        sub: () => `回复 ${FX.lostRest} 点生命`,
        run: () => {
          const got = healBy(FX.lostRest);
          return got ? `管理员向你道了谢，回了 ${got} 点生命。` : '管理员向你道了谢：你已经满血了。';
        },
      },
      { t: '摇摇头，走进雨里', sub: () => '', run: () => '它收好卡片，继续等下一位过客。' },
    ],
  },
  {
    id: 'section-index', title: '桥只能落下一座',
    text: '两座吊桥悬在书井上。红卷和蓝卷的锁链绷在同一根轴上，扳下任一边，另一边就会坠入井底。铜柄已经烧红了。',
    opts: [
      sectionOption('扳向红卷，取进攻篇', '攻击类', c => !!c.effects.attack),
      sectionOption('扳向蓝卷，取守御篇', '纯防御类', c => !c.effects.attack &&
        (c.effects.block !== undefined || (c.effects.prepare?.blockMultiplier ?? 1) > 1)),
      { t: '沿井壁绕行', sub: () => '', run: () => '你把两卷并在一起，放回架上。' },
    ],
  },
  {
    id: 'tracing-table', title: '影子先落了笔', minStage: 2,
    text: '描影台亮起来时，你还没动，影子已经替你画完了半张牌。它把笔递给你，自己却把另一页推到了裁刀下。',
    opts: [
      {
        t: '和影子画完同一张牌',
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
        t: '按住纸，让影子裁掉一页',
        sub: () => `永久移除一张自选卡，失去 ${FX.tracingRemoveCost} 点生命`,
        payHp: FX.tracingRemoveCost,
        blocked: () => cardPickSlots('rm').length ? null : '牌组只剩四张，不能再移除',
        run: () => {
          if (!openCardPick('rm')) return null;
          G.pendingCost = FX.tracingRemoveCost;
          return '挑一张要留在裁纸刀下的卡。';
        },
      },
      { t: '关灯，等影子回来', sub: () => '', run: () => '玻璃台慢慢暗了下去。' },
    ],
  },
  {
    id: 'palimpsest', title: '墨里有金子', minStage: 2,
    text: '你刮掉旧稿上的一粒墨斑，一只金鸟从纸里挣出半边翅膀。它每扑一下，开头那几行字就淡一点。',
    opts: [
      {
        t: '再刮一刀，放它出来',
        sub: () => `随机将一张未精炼的初始牌换成一张奖励牌，失去 ${FX.rewriteCost} 点生命`,
        payHp: FX.rewriteCost,
        blocked: () => !unrefinedBasics().length ? '没有未精炼的初始牌'
          : eventCardPool().length ? null : '奖励牌已无法继续收录',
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
          return `金鸟衔走了「${before}」，纸上留下「${next.name}」。失去 ${lost} 点生命。`;
        },
      },
      { t: '按住书页，留住原文', sub: () => '', run: () => '你没有抹去纸上原来的字。' },
    ],
  },
  {
    id: 'proof-sheets', title: '付印前一分钟', minStage: 3,
    text: '钟针差一格就到午夜。排字工用肩膀抵住滚筒，把红笔塞给你。「我随手抽两页，来得及。你要自己找，就只够改一页了。」',
    opts: [
      {
        t: '接住他抽出的两页',
        sub: () => `随机精炼 ${FX.proofCount} 张知识卡，失去 ${FX.proofBatchCost} 点生命`,
        payHp: FX.proofBatchCost,
        blocked: () => unrefinedKnowledge().length < FX.proofCount ? '未精炼的知识卡不够' : null,
        run: () => {
          const slots = unrefinedKnowledge();
          if (slots.length < FX.proofCount) return null;
          const ids = shuffle(slots).slice(0, FX.proofCount).map(i => (G.deck[i] = upgradedId(G.deck[i])));
          const lost = hurtBy(FX.proofBatchCost);
          G.panel = { k: 'cardget', ids, title: '校样精炼完成' };
          return `最后一笔刚干，滚筒便卷走了 ${ids.length} 页校样。失去 ${lost} 点生命。`;
        },
      },
      {
        t: '自己挑出最要紧的一页',
        sub: () => `精炼一张自选卡，失去 ${FX.proofSingleCost} 点生命`,
        payHp: FX.proofSingleCost,
        blocked: () => cardPickSlots('up').length ? null : '没有未精炼的牌',
        run: () => {
          if (!openCardPick('up')) return null;
          G.pendingCost = FX.proofSingleCost;
          return '挑一张要交给排字工的卡。';
        },
      },
      { t: '还笔，让滚筒转起来', sub: () => '', run: () => '排字工点点头，把校样摞整齐。' },
    ],
  },
  {
    id: 'margin-scale', title: '最后一寸空白', minStage: 4,
    text: '药师把最后一包药放上秤盘。你刚推过去一枚金币，他却指向书页的白边。「从那里剪一寸就够了。剪掉的地方，以后可写不了字了。」',
    opts: [
      {
        t: '剪下白边，换药止血',
        sub: () => `本局生命上限 −${FX.marginMaxHpCost}，最多回复 ${FX.marginHeal} 点生命`,
        blocked: () => G.hp >= G.maxHp - FX.marginMaxHpCost ? '降低上限后，现在回不了血' : null,
        run: () => {
          const lost = lowerMaxHp(FX.marginMaxHpCost);
          const got = healBy(FX.marginHeal);
          return `你用药纸止了血：回复 ${got} 点生命，本局生命上限降低 ${lost} 点。`;
        },
      },
      { t: '把剪刀放回柜台', sub: () => '', run: () => '你从秤边走开，秤盘没有晃。' },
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
  // 获卡页展示结果；生命变化由顶栏反馈，其他选项不再发场景飘字。
  if (after.k === 'cardget') after.note = msg;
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
