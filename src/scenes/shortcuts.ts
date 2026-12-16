import { G } from '../core/infra';
import { readStore, writeStore } from '../core/infra/storage';
import { activateControl, pointer } from '../input';

const storeKey = 'cognirogue.shortcuts.v1';
const controls = [
  ...Array.from({ length: 10 }, (_, i) => ({
    id: 'hand' + i, name: '第 ' + (i + 1) + ' 张手牌', code: 'Digit' + ((i + 1) % 10),
    run: () => {
      const slot = G.hand.map((_, j) => j).filter(j => !G.selected.includes(j))[i];
      if (slot !== undefined) activateControl('card', slot);
    },
  })),
  { id: 'undo', name: '撤回最后一张', code: 'KeyZ', run: () => {
    if (G.selected.length) activateControl('card', G.selected[G.selected.length - 1]);
  } },
  { id: 'submit', name: '答题出牌', code: 'Enter', run: () => activateControl('submit-combo') },
  { id: 'end', name: '结束回合', code: 'KeyE', run: () => activateControl('endturn') },
  ...Array.from('ABCD', (letter, i) => ({
    id: 'opt' + i, name: '选项 ' + letter, code: 'Key' + letter, run: () => activateControl('opt', i),
  })),
  { id: 'continue', name: '错题继续', code: 'Space', run: () => activateControl('quiz-continue') },
  { id: 'draw', name: '抽牌堆', code: 'KeyQ', run: () => activateControl('draw-pile') },
  { id: 'discard', name: '弃牌堆', code: 'KeyW', run: () => activateControl('discard-pile') },
  { id: 'deck', name: '牌组', code: 'KeyV', run: () => activateControl('deck') },
  { id: 'map', name: '路线图', code: 'KeyM', run: () => activateControl('路线图') || activateControl('收起地图') },
  { id: 'settings', name: '首页设置', code: 'KeyS', run: () => activateControl('设置') },
];
const valid = (code: string) => /^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|Enter|Space|Arrow(Left|Right|Up|Down)|Minus|Equal|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight)$/.test(code);
const defaults = () => Object.fromEntries(controls.map(c => [c.id, c.code]));
function loadBindings(): Record<string, string> {
  try {
    const data = JSON.parse(readStore(storeKey) ?? 'null');
    const codes = controls.map(c => data?.[c.id]);
    const used = codes.filter(Boolean);
    if (codes.every(code => typeof code === 'string' && (!code || valid(code))) && new Set(used).size === used.length) {
      return Object.fromEntries(controls.map(c => [c.id, data[c.id]]));
    }
  } catch { /* 旧配置损坏时使用默认值。 */ }
  return defaults();
}

let bindings = loadBindings();
const names: Record<string, string> = {
  Space: '空格', Enter: '回车', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
  Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
};
export const shortcuts = controls;
export function bindingName(id: string) {
  const code = bindings[id];
  return code ? names[code] ?? code.replace(/^(Key|Digit)/, '').replace('Numpad', '小键盘 ') : '未绑定';
}

const editor = () => G.panel.k === 'settings' ? G.panel.shortcuts : undefined;
function save() {
  const state = editor();
  if (!state) return;
  state.editing = undefined;
  state.note = writeStore(storeKey, JSON.stringify(bindings)) ? '已保存' : '当前浏览器无法保存，仅本次生效';
}
export function resetBindings() {
  bindings = defaults();
  save();
}

export function handleShortcut(event: KeyboardEvent): boolean {
  const state = editor();
  const code = event.code;
  if (state?.editing) {
    if (code === 'Escape') {
      state.editing = undefined;
      state.note = '';
    } else if (code === 'Delete' || code === 'Backspace' || valid(code)) {
      const conflict = controls.find(c => c.id !== state.editing && bindings[c.id] === code);
      if (conflict) state.note = '已绑定「' + conflict.name + '」';
      else {
        bindings[state.editing] = valid(code) ? code : '';
        save();
      }
    } else state.note = '此键不可用，请换一个';
    return true;
  }
  if (state || pointer.down || !code) return false;
  const action = controls.find(c => bindings[c.id] === code);
  if (!action) return false;
  action.run();
  return true;
}
