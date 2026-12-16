import { g, toScreen } from '../gfx/canvas';
import { cutPolygon, paperFace } from '../gfx/foreground';
import { ARCHIVE, C, CONTROL_FOCUS, FONT_NUM, font, UI_EDGE } from '../gfx/theme';

interface FieldOptions {
  label: string;
  placeholder?: string;
  masked?: boolean;
  rightGap?: number;
  maxLength: number;
  numeric?: boolean;
  update?: (value: string) => void;
}

const fields = new Map<string, HTMLInputElement>();
const drawn = new Set<string>();
let editable = false;

export function beginTextFields(enabled: boolean) {
  editable = enabled;
  drawn.clear();
}

export function endTextFields() {
  for (const [label, input] of fields) {
    if (drawn.has(label)) continue;
    input.remove();
    fields.delete(label);
  }
}

function placeInput(x: number, y: number, w: number, h: number, value: string, opts: FieldOptions,
  frame: { x: number; y: number; w: number; h: number }) {
  const { label, placeholder = '', numeric, masked, maxLength, update } = opts;
  let input = fields.get(label);
  if (!input) {
    input = document.createElement('input');
    input.className = 'game-text-field';
    input.setAttribute('aria-label', label);
    input.tabIndex = -1;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.style.backgroundColor = ARCHIVE.inset;
    input.style.color = C.ink;
    input.style.fontFamily = FONT_NUM;
    input.style.setProperty('--game-field-placeholder', C.faint);
    input.style.setProperty('--game-field-focus', CONTROL_FOCUS);
    fields.set(label, input);
    document.body.append(input);
  }
  drawn.add(label);
  const type = masked ? 'password' : 'text';
  if (input.type !== type) input.type = type;
  if (input.value !== value) input.value = value;
  if (input.placeholder !== placeholder) input.placeholder = placeholder;
  if (input.maxLength !== maxLength) input.maxLength = maxLength;
  input.inputMode = numeric ? 'numeric' : 'text';
  input.oninput = () => {
    const typed = input.value;
    const cleaned = numeric ? typed.replace(/\D/g, '') : typed;
    if (typed !== cleaned) input.value = cleaned;
    update?.(cleaned);
  };
  const start = toScreen(x, y);
  const end = toScreen(x + w, y + h);
  const scale = (end.y - start.y) / h;
  input.style.left = `${start.x}px`;
  input.style.top = `${start.y}px`;
  input.style.width = `${w}px`;
  input.style.height = `${h}px`;
  input.style.transform = `scale(${scale})`;
  // 输入框自带不透明背景，自身的圆角会把画布的斜切角盖掉；按外框同一组顶点裁成一样的形状。
  const shape = cutPolygon(frame.x - x, frame.y - y, frame.w, frame.h)
    .map(([px, py]) => `${px}px ${py}px`).join(', ');
  input.style.clipPath = `polygon(${shape})`;
}

export function drawField(x: number, y: number, w: number, h: number, value: string, opts: FieldOptions) {
  const gap = opts.rightGap ?? 0;
  // 画布保留字段外观，供菜单过渡和抽屉遮罩使用。
  paperFace(x, y, w, h, ARCHIVE.inset, UI_EDGE.control);

  g.save();
  g.beginPath();
  g.rect(x + 13, y + 1, w - 26 - gap, h - 2);
  g.clip();
  g.font = font(14, 500, FONT_NUM);
  g.textAlign = 'left';
  g.fillStyle = value ? C.ink : C.faint;
  const shown = opts.masked ? '•'.repeat(value.length) : value;
  g.fillText(shown || opts.placeholder || '', x + 14, y + h / 2);
  g.restore();

  if (editable && opts.update && g.canvas.id === 'game') {
    placeInput(x + 1, y + 1, w - 2 - gap, h - 2, value, opts, { x, y, w, h });
  }
}
