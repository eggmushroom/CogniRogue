import { ARCHIVE, C, CONTROL, CONTROL_FOCUS, FONT_TITLE, FONT_UI, UI_EDGE } from '../gfx/theme';

let current: HTMLDialogElement | undefined;

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

export function dialog(title: string) {
  current?.close();
  const root = element('dialog');
  current = root;
  root.className = 'question-editor';
  root.setAttribute('aria-label', title);
  // 控件的取色和画布的 button() / paperFace() 一一对应，DOM 这层不再另起一套。
  const theme = {
    panel: ARCHIVE.panel, field: ARCHIVE.inset, raised: CONTROL.ghost.hover, edge: ARCHIVE.edge,
    label: ARCHIVE.label, 'label-edge': ARCHIVE.labelEdge, backing: ARCHIVE.backing,
    ink: C.ink, ink2: C.ink2, muted: C.dim, gold: CONTROL_FOCUS, red: CONTROL.danger.ink,
    primary: CONTROL.primary.fill, 'primary-hover': CONTROL.primary.hover, 'primary-ink': CONTROL.primary.ink,
    'primary-edge': CONTROL.primary.edge, 'primary-down': CONTROL.primary.down,
    danger: CONTROL.danger.fill, 'danger-hover': CONTROL.danger.hover, 'danger-down': CONTROL.danger.down,
    'danger-edge': CONTROL.danger.edge, 'button-hover-edge': CONTROL_FOCUS,
    button: CONTROL.ghost.fill, 'button-down': CONTROL.ghost.down, 'button-edge': CONTROL.ghost.edge,
    'field-edge': UI_EDGE.control, frame: ARCHIVE.rim, selected: CONTROL.selected.fill,
    disabled: CONTROL.disabled.fill, 'disabled-edge': CONTROL.disabled.edge, 'disabled-ink': CONTROL.disabled.ink,
    'font-ui': FONT_UI, 'font-title': FONT_TITLE,
  };
  for (const [name, value] of Object.entries(theme)) root.style.setProperty(`--editor-${name}`, value);
  const header = element('header');
  const close = element('button', '×');
  close.className = 'question-editor-close';
  close.setAttribute('aria-label', '关闭');
  close.onclick = () => root.close();
  header.append(element('h2', title), close);
  const body = element('div');
  body.className = 'question-editor-body';
  root.append(header, body);
  root.addEventListener('close', () => {
    if (current === root) current = undefined;
    root.remove();
  }, { once: true });
  root.addEventListener('cancel', event => event.preventDefault());
  document.body.append(root);
  root.showModal();
  // showModal 会把焦点落在第一个可聚焦元素（关闭按钮）上，浏览器随即画出金色焦点圈，
  // 打开时看起来像另一种语言的按钮；这里把焦点收回，键盘用户仍然可以 Tab 进对话框。
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  return { root, body };
}
