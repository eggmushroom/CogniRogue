interface Hot {
  x: number; y: number; w: number; h: number;
  fn: () => void;
  contains?: (x: number, y: number) => boolean;
  drag?: (dy: number) => void;
  /** 交互标识，供键盘与浏览器回归共用。 */
  label?: string;
  /**
   * 在同一个列表里的位置（手牌下标）。列表里少注册一项（比如还在飞的牌没有热区），
   * "第几个 card" 就和"第几张牌"对不上了：下标必须由绘制方直接给出，不能让外面去数。
   */
  idx?: number;
  cursor?: 'default' | 'pointer';
  /** 可移动目标的身份在热区重建时保持不变。 */
  clickTarget?: object;
}

export const pointer = {
  x: -9999,
  y: -9999,
  down: false,
  /** 滚轮增量，绘制时消费掉 */
  wheel: 0,
  /** 本次按下以来指针累计移动的逻辑像素；拖动判定在 pointerup 发生。 */
  dragDist: 0,
  /** 上一帧之间累计的竖直位移，`consumeDragY()` 取走 */
  dragY: 0,
};

/** 超过这个距离算拖动，不再触发点击。 */
const DRAG_MIN = 8;

let lastX = 0;
let lastY = 0;

let last: Hot[] = [];
let building: Hot[] = [];
let inputX = 0;
let inputY = 0;
let inputActive = true;

/** 位移与热区共用一个作用域；退场内容只绘制，不再接收输入。 */
export function inputScope(x: number, y: number, active: boolean, draw: () => void) {
  const previous = { x: inputX, y: inputY, active: inputActive };
  inputX += x;
  inputY += y;
  inputActive = inputActive && active;
  try { draw(); }
  finally {
    inputX = previous.x;
    inputY = previous.y;
    inputActive = previous.active;
  }
}
/**
 * 按下时记住这一帧的矩形：帧与帧之间矩形会重建，抬起来时只能比几何，不能比对象引用。
 */
let downRect: { x: number; y: number; w: number; h: number } | null = null;
/**
 * 按下时的目标身份。牌面移动时，热区和槽位下标都可能变化。
 */
let downTarget: object | undefined;
let activeDrag: { move: (dy: number) => void; y: number } | null = null;

/**
 * 最近一次被接受的点击，只给自动化用：测试据此判断"这一下有没有被吞掉"。
 */
let clickSeq = 0;
let lastClick: { label: string; idx?: number; n: number } | null = null;
export const lastClickInfo = () => lastClick;

/** 演出期间锁住点击，避免玩家点到"还没轮到他"的东西。 */
let locked = false;
let wheelShielded = false;
export const inputLocked = () => locked;

/** 操作改变界面后，旧热区在下一帧重建前不能再被点击或用快捷键触发。 */
export function lockInput() {
  locked = true;
  downRect = null;
  downTarget = undefined;
  activeDrag = null;
}

export function setWheelShield(v: boolean) {
  wheelShielded = v;
}

const inside = (r: { x: number; y: number; w: number; h: number }, x: number, y: number) =>
  x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

/** 同一个按钮的两帧矩形：位置允许小幅动画漂移，尺寸基本不变。 */
function sameBox(a: { x: number; y: number; w: number; h: number }, b: typeof a) {
  return Math.abs(a.w - b.w) < 8 && Math.abs(a.h - b.h) < 8
    && Math.abs(a.x - b.x) < 24 && Math.abs(a.y - b.y) < 24;
}

function hit(x: number, y: number): Hot | null {
  for (let i = last.length - 1; i >= 0; i--) {
    const h = last[i];
    if (inside(h, x, y) && (!h.contains || h.contains(x, y))) return h;
  }
  return null;
}

/** 当帧光标是否落在这个矩形里。位置实时算，所以没有延迟。 */
export const hover = (x: number, y: number, w: number, h: number) =>
  inputActive && pointer.x >= x + inputX && pointer.x <= x + inputX + w
    && pointer.y >= y + inputY && pointer.y <= y + inputY + h;

export function onClick(
  x: number, y: number, w: number, h: number, fn: () => void, label?: string, idx?: number,
  cursor: 'default' | 'pointer' = 'pointer',
  contains?: (x: number, y: number) => boolean,
  clickTarget?: object,
) {
  if (!inputActive) return;
  const dx = inputX, dy = inputY;
  building.push({ x: x + dx, y: y + dy, w, h, fn, label, idx, cursor, clickTarget,
    contains: contains && ((px, py) => contains(px - dx, py - dy)),
  });
}

/** 背景命中区只挡点击，不提示这里有操作。 */
export function onBlock(x: number, y: number, w: number, h: number, label?: string) {
  onClick(x, y, w, h, () => {}, label, undefined, 'default');
}

/** 可关闭的遮罩响应点击，但保留普通光标。 */
export function onDismiss(
  x: number, y: number, w: number, h: number, fn: () => void, label?: string,
) {
  onClick(x, y, w, h, fn, label, undefined, 'default');
}

/** 快捷键只复用当前可点击的操作，遵守动画锁与面板作用域。 */
export function activateControl(label: string, idx?: number) {
  if (locked || pointer.down) return false;
  const target = last.find(h => h.label === label && (idx === undefined || h.idx === idx));
  if (!target) return false;
  target.fn();
  return true;
}

export function onDrag(x: number, y: number, w: number, h: number, move: (dy: number) => void, label: string) {
  if (inputActive) building.push({ x: x + inputX, y: y + inputY, w, h, fn: () => {}, drag: move, label });
}

/** 当前帧所有可点区域（逻辑坐标）。冒烟测试用它按名字找按钮。 */
export const hotRects = () => last.map((h) => ({
  x: h.x, y: h.y, w: h.w, h: h.h, label: h.label ?? '', idx: h.idx,
}));

/** 这个点此刻会点到谁。冒烟测试用它确认"选中的那个位置真的属于那张牌"。 */
export const hitAt = (x: number, y: number) => {
  const h = hit(x, y);
  return h ? { label: h.label ?? '', idx: h.idx } : null;
};

export function beginInput(blocked: boolean) {
  building = [];
  if (blocked) lockInput();
  else locked = false;
}

export function endInput() {
  last = building;
  const target = hit(pointer.x, pointer.y);
  document.body.style.cursor = activeDrag ? 'grabbing' : target?.drag ? 'grab'
    : target?.cursor === 'default' ? 'default' : target ? 'pointer' : 'default';
}

export function consumeWheel() {
  if (wheelShielded) return 0;
  const w = pointer.wheel;
  pointer.wheel = 0;
  return w;
}

export function consumeModalWheel() {
  const w = pointer.wheel;
  pointer.wheel = 0;
  return w;
}

/**
 * 丢掉攒下的滚轮增量。面板换屏时用：那一屏没有列表，增量会攒在手心里，
 * 面板一关就整截落到地图镜头上。
 */
export function clearWheel() {
  pointer.wheel = 0;
}

/**
 * 取走这一帧累计的竖直拖动距离（逻辑像素，向下为正）。
 * 必须取走：绘制每帧重算，留着会让镜头一直往一个方向漂。
 */
export function consumeDragY() {
  const d = pointer.dragY;
  pointer.dragY = 0;
  return d;
}

export function bindInput(el: HTMLCanvasElement, toLogic: (cx: number, cy: number) => { x: number; y: number }) {
  let cursor: { clientX: number; clientY: number } | undefined;
  const position = ({ clientX, clientY }: MouseEvent) => {
    cursor = { clientX, clientY };
    return toLogic(clientX, clientY);
  };
  const set = (e: PointerEvent) => {
    const p = position(e);
    lastX = pointer.x;
    lastY = pointer.y;
    pointer.x = p.x;
    pointer.y = p.y;
    if (activeDrag) { activeDrag.move(p.y - activeDrag.y); return; }
    if (pointer.down) {
      // 只在按下期间累计：没按住时的移动只是悬停，不该被当成拖拽。
      const dx = p.x - lastX;
      const dy = p.y - lastY;
      // 起点那一帧 lastX/lastY 可能是 (-9999,-9999)，那一下的位移不算拖动
      if (Math.abs(dx) < 4000 && Math.abs(dy) < 4000) {
        pointer.dragDist += Math.hypot(dx, dy);
        pointer.dragY += dy;
      }
    }
  };

  el.addEventListener('pointermove', set);

  el.addEventListener('pointerdown', (e) => {
    set(e);
    pointer.down = true;
    // 归零：上一次拖动的余量不算进这一次
    pointer.dragDist = 0;
    pointer.dragY = 0;
    if (locked) { downRect = null; downTarget = undefined; return; }
    const h = hit(pointer.x, pointer.y);
    if (h?.drag) {
      activeDrag = { move: h.drag, y: pointer.y };
      h.drag(0);
    }
    downRect = h ? { x: h.x, y: h.y, w: h.w, h: h.h } : null;
    downTarget = h?.clickTarget;
    // 合成事件可能没有合法 pointerId，捕获失败不打断点击
    try { el.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
  });

  el.addEventListener('pointerup', (e) => {
    set(e);
    const scrollbar = !!activeDrag;
    activeDrag = null;
    const dragged = pointer.dragDist > DRAG_MIN;
    pointer.down = false;
    pointer.dragDist = 0;
    pointer.dragY = 0;
    if (locked) { downRect = null; downTarget = undefined; return; }
    // 拖动过就不算点击，否则拖着地图会在松手时把底下那个节点点进去。
    if (dragged || scrollbar) { downRect = null; downTarget = undefined; return; }
    // 牌面抬起或被邻牌盖住时，完成按下时认领的那张牌的点击。
    const h = downTarget ? last.find(target => target.clickTarget === downTarget) : hit(pointer.x, pointer.y);
    if (h && downRect && (downTarget || (inside(downRect, pointer.x, pointer.y) && sameBox(h, downRect)))) {
      lastClick = { label: h.label ?? '', idx: h.idx, n: ++clickSeq };
      h.fn();
    }
    downRect = null;
    downTarget = undefined;
  });

  const release = () => {
    cursor = undefined;
    pointer.x = -9999;
    pointer.y = -9999;
    pointer.down = false;
    pointer.dragDist = 0;
    pointer.dragY = 0;
    downRect = null;
    downTarget = undefined;
    activeDrag = null;
  };
  el.addEventListener('pointerleave', release);
  el.addEventListener('pointercancel', release);
  const reflow = () => {
    const previous = cursor;
    release();
    last = [];
    if (!previous) return;
    cursor = previous;
    const p = toLogic(previous.clientX, previous.clientY);
    pointer.x = p.x;
    pointer.y = p.y;
  };
  window.addEventListener('resize', reflow);
  document.addEventListener('fullscreenchange', reflow);

  el.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      // A wheel event can arrive without a preceding pointermove.
      const p = position(e);
      pointer.x = p.x;
      pointer.y = p.y;
      pointer.wheel += e.deltaY;
    },
    { passive: false },
  );
}
