import { readFileSync } from 'node:fs';
import { FOES, STAGE_ROWS } from '../../src/core/model';
import type { CardId, MapNode } from '../../src/core/model';
import {
  G, answer, askCard, canAsk, startBattle, loadQuestionBank, PACK, startRun, genStage,
  setScheduler, panelOf, mechAmt, defOf, baseAmount,
} from '../../src/core';

// 每个规则组在独立的 Node 进程中初始化，避免存档、题库和调度器串到其他组。
export const words = readFileSync('packs/words.md', 'utf8');
setScheduler((_, fn) => fn());
loadQuestionBank(words);

export function statOf(id: CardId) {
  const { attack, block } = defOf(id).effects;
  return { atk: baseAmount(attack?.damage), blk: baseAmount(block) };
}

export function ok(condition: boolean, message: string) {
  if (!condition) {
    console.error(`✗ ${message}`);
    process.exitCode = 1;
  }
}

export const bossNode: MapNode = { r: STAGE_ROWS - 1, i: 0, key: `${STAGE_ROWS - 1}:0`, col: 1, type: 'boss', next: [] };

export const panelKind = () => G.panel.k;
export function playCorrectAt(idx: number) {
  askCard(idx);
  const q = panelOf('question');
  if (!q) throw new Error('测试牌没有出题');
  answer(q.view.answer);
}

export function battle(stage: number, key: string) {
  startRun();
  G.stage = stage;
  G.map = genStage(stage);
  const nd: MapNode = { r: 3, i: 0, key: '3:0', col: 1, type: 'fight', next: [] };
  G.node = nd;
  startBattle(nd);
  const tpl = FOES.find((f) => f.key === key)!;
  // 机制可能为空，不能让测试怪继承随机原型的吸血等效果。
  Object.assign(G.enemy!, { ...tpl, maxHp: 999, hp: 999, block: 0, mv: 0, mech: tpl.mech, mechV: tpl.mechV });
  // drawCut 要按换过的敌人重算，否则 fog 断言靠抽卡运气。
  const e = G.enemy!;
  G.drawCut = e.mech === 'fog' ? mechAmt(e) : 0;
  // 保证手里至少有一张能答的牌。
  if (!G.hand.some((c) => canAsk(c))) {
    const k = PACK.cards.find((c) => c.kind === 'knowledge')!;
    G.hand[0] = k.id;
  }
  return e;
}

/** 只有测试存档的场景才安装；组与组之间不会继承 localStorage。 */
export function installStorage(reject?: (key: string) => boolean) {
  const store = new Map<string, string>();
  const storage: Storage = {
    getItem: key => store.get(key) ?? null,
    setItem(key, value) {
      if (reject?.(key)) throw new DOMException('Storage full', 'QuotaExceededError');
      store.set(key, String(value));
    },
    removeItem: key => { store.delete(key); },
    clear: () => store.clear(),
    key: index => [...store.keys()][index] ?? null,
    get length() { return store.size; },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  return store;
}
