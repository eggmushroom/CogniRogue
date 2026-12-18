/**
 * 冒烟测试：真的开 Chrome、真的点鼠标，走一遍「标题 → 地图 → 出牌 → 答题 → 结束回合」。
 *
 *   npm run smoke
 *   SMOKE_CPU=6 npm run smoke   # 调慢渲染线程，模拟慢机器
 *
 * 专盯命中区域：canvas 的点击是手写矩形判定，改布局最容易在这里静默坏掉。
 * 两条时序约定：等状态（`handReady()`）不等固定 sleep；按 idx 点牌并用 `probe()` 确认。
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 先确认开发服务器在跑：有的机器 vite 只监听 ::1，两个都探一下。 */
async function resolveUrl() {
  if (process.env.SMOKE_URL) return process.env.SMOKE_URL;
  for (const u of ['http://127.0.0.1:5178/', 'http://[::1]:5178/']) {
    try {
      // 5 秒不是随便给的：vite 第一次请求要现转译 main.ts，冷启动常超过 1 秒，
      // 窗口太窄会把"服务器其实在跑"判成连不上。
      const r = await fetch(u, { signal: AbortSignal.timeout(5000) });
      if (r.ok) return u;
    } catch { /* 换下一个 */ }
  }
  console.error('连不上 http://127.0.0.1:5178/ —— 先在另一个终端跑 `npm run dev`。');
  process.exit(2);
}

async function continueWrong() {
  if (!await waitFor('quiz-continue') || await S('cog.hots().some(h => h.label === "opt")')) {
    throw new Error('错答必须停留在题面，不能重新选择');
  }
  await clickLabel('quiz-continue');
}

const URL_ = await resolveUrl();
const PORT = Number(process.env.SMOKE_PORT || 9333);

const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

const bin = CANDIDATES.find((p) => existsSync(p));
if (!bin) {
  console.error('找不到 Chrome / Edge，跳过冒烟测试');
  process.exit(2);
}

const profile = await mkdtemp(join(tmpdir(), 'cog-smoke-'));

const chrome = spawn(bin, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-proxy-server',
  '--hide-scrollbars',
  '--window-size=1600,900',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 等 n 个真实的渲染帧。慢机器上"睡 40ms"可能一帧都没到，悬停抬升还没进热区。 */
const nextFrames = (n = 2) => evalJs(`new Promise((r) => {
  let k = ${n};
  const tick = () => { if (--k <= 0) r(true); else requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
})`);

async function pageTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch { /* 还没起来 */ }
    await sleep(150);
  }
  throw new Error('Chrome 调试端口没开');
}

const target = await pageTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let seq = 0;
const pending = new Map();
const errors = [];

ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) rej(new Error(msg.error.message));
    else res(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    errors.push(msg.params.exceptionDetails.exception?.description ?? '未知异常');
  }
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
  }
};

function send(method, params = {}) {
  const id = ++seq;
  return new Promise((res, rej) => {
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

async function boot(url = URL_, retryCold = true) {
  await send('Page.enable');
  await send('Runtime.enable');
  const previous = await evalJs('performance.timeOrigin').catch(() => null);
  await send('Page.navigate', { url });
  for (let i = 0; i < 120; i++) {
    const ok = await evalJs(`performance.timeOrigin !== ${JSON.stringify(previous)} && !!(window.cog && document.querySelector("#game"))`).catch(() => false);
    if (ok) { await sleep(600); return; }
    await sleep(150);
  }
  // The first cold Vite module graph can outlive the readiness window on Windows.
  if (retryCold) return boot(url, false);
  throw new Error('页面没有完成启动：' + url);
}

/**
 * 按标签点一次：拿当前帧的命中矩形，换算成屏幕坐标，发真实的鼠标按下/抬起。
 *
 * 移动和按下之间要留一帧：手牌悬停会整张抬起来，矩形跟着变。真实玩家移动和点击之间
 * 至少隔一次刷新，所以这里也让它先落定 —— 否则按下时取到的是抬起后的旧矩形。
 */
async function clickPoint(p, settle = 140) {
  const base = { x: p.x, y: p.y, button: 'left', clickCount: 1 };
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
  await sleep(40);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base });
  await sleep(70); // 真人不会在 0ms 内松手，帧一定会在这中间重画
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base });
  if (settle) await sleep(settle);
}

/** 用逻辑画布坐标点一次，用于验证抽屉覆盖区。 */
async function clickLogical(x, y) {
  const point = await evalJs(`cog.toScreen(${x}, ${y})`);
  const before = await evalJs('(cog.lastClick() || { n: 0 }).n');
  await clickPoint(point);
  return waitClick(before);
}

/** 等一次"新鲜的"点击落地：n 比点之前大，才说明这一下真的被接受了。 */
async function waitClick(before, ms = 1200) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const c = await evalJs('cog.lastClick()');
    if (c && c.n > before) return c;
    await sleep(40);
  }
  return null;
}

async function labelPoint(label, nth = 0) {
  if (!await waitUnlocked()) throw new Error(`点「${label}」之前输入一直被锁着`);
  const hit = await evalJs(`(() => {
    const list = window.cog.hots().filter((h) => h.label === ${JSON.stringify(label)});
    const h = list[${nth}];
    if (!h) return null;
    const p = window.cog.toScreen(h.x + h.w / 2, h.y + h.h / 2);
    return { x: p.x, y: p.y };
  })()`);
  if (!hit) throw new Error(`画面上找不到「${label}」`);
  return hit;
}

async function clickLabel(label, nth = 0) {
  const hit = await labelPoint(label, nth);
  const before = await evalJs('(cog.lastClick() || { n: 0 }).n');
  await clickPoint(hit);
  const got = await waitClick(before);
  if (!got) throw new Error(`「${label}」点了没反应：` + JSON.stringify(await clickReport()));
  if (got.label !== label) throw new Error(`「${label}」点歪了，落到「${got.label}」`);
}

/** 用真实按键验证游戏操作不会被触发。 */
async function pressKey(key, code, vk) {
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await sleep(120);
}

async function clickNextFrame(label, expression) {
  const point = await labelPoint(label);
  await evalJs(`window.__clickFrame = new Promise((resolve) => {
    const signal = AbortSignal.timeout(3000);
    signal.addEventListener('abort', () => resolve(null), { once: true });
    document.querySelector('#game').addEventListener('pointerup', () => {
      requestAnimationFrame(() => resolve(${expression}));
    }, { once: true, signal });
  }); true`);
  await clickPoint(point, 0);
  return evalJs('window.__clickFrame');
}

async function clickField(label) {
  const selector = JSON.stringify(`.game-text-field[aria-label="${label}"]`);
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const point = await evalJs(`(() => {
      const field = document.querySelector(${selector});
      const r = field?.getBoundingClientRect();
      return r ? { x: r.left + r.width - 8, y: r.top + r.height / 2 } : null;
    })()`);
    if (point) {
      await clickPoint(point);
      if (await evalJs(`document.activeElement === document.querySelector(${selector})`)) return;
    }
    await nextFrames();
  }
  throw new Error(`未能用鼠标聚焦「${label}」`);
}

async function typeText(text) {
  await send('Input.insertText', { text });
}

/** 等手牌全部飞完并停稳。抽牌是按 dt 推的，慢机器上固定 sleep 一定不够。 */
async function waitHand(ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await evalJs('window.cog.handReady()')) return true;
    await sleep(50);
  }
  return false;
}

/**
 * 确保手牌里有一张**需要答题**的知识卡，返回它的下标。
 * 后续回合不保证抽到知识卡；这些用例不测抽牌，找不到就替换第 0 张。
 */
async function ensureKnowledge() {
  await ensureQuestions();
  const idx = await evalJs(`(() => {
    const h = cog.state.hand;
    return h.findIndex((id) => {
      if (id.startsWith('base:')) return false;
      const d = cog.pack.cards.find((x) => x.id === id);
      return d?.kind === 'knowledge';
    });
  })()`);
  if (idx >= 0) return idx;
  await evalJs(`(() => {
    const id = cog.pack.cards.find((c) => c.kind === 'knowledge').id;
    cog.state.hand[0] = id;
  })()`);
  return 0;
}

/**
 * 保证这一场还有新题可问。
 *
 * 题池是按牌组算出来的，一场只有 6–20 道；跑测试时如果前面的用例把新题答光了，
 * 后面"点牌 → 出题"会走复用路径（仍然能出题，但问的是本章问得最少的题）。
 * 这些用例要验的是"常规出题"那条路，所以开局先补几道新题，别让它们踩到边界。
 */
async function ensureQuestions(n = 12) {
  await evalJs(`(() => {
    const G = cog.state;
    if (G.qLeft.length >= 3) return;
    const bank = cog.bank;
    const pool = Object.values(bank.byTopic).flat();
    for (const q of pool.slice(0, ${n})) {
      if (!G.qLeft.some((x) => x.qid === q.qid)) G.qLeft.push(q);
    }
  })()`);
}
/**
 * 点手牌里下标为 idx 的那一张。
 * 不能拿"第 nth 个 card 热区"当下标（还在飞的牌不注册热区），
 * 也不能点矩形中心（牌多时相邻牌会盖住）。先按 idx 找矩形，再在内部找一个 probe 确认属于自己的点。
 */
async function selectCard(idx) {
  if (!await waitReady()) throw new Error('战斗指令还没法落地（输入锁 / 忙碌 / 面板挡着）');
  if (!await waitHand()) throw new Error('手牌没有停稳');

  /**
   * 在当前帧的热区里找一个 probe 确认属于 idx 的点，同时返回逻辑坐标和屏幕坐标。
   *
   * 每轮重新读 `hots()`：扇形牌悬停时会抬高，上一轮的位置可能已被邻牌覆盖。
   * 坐标也要避开倾斜边缘，不能恰好用浏览器缩放后可能被舍入到边外的点。
   */
  const findPoint = () => evalJs(`(() => {
    const h = window.cog.hots().find((h) => h.label === 'card' && h.idx === ${idx});
    if (!h) return null;
    for (const fy of [0.5, 0.34, 0.66, 0.18, 0.82]) {
      for (let k = 0; k <= 24; k++) {
        const x = h.x + 4 + (h.w - 8) * (k / 24);
        const y = h.y + h.h * fy;
        if ([[0, 0], [-2, 0], [2, 0], [0, -2], [0, 2]].every(([dx, dy]) => {
          const t = window.cog.probe(x + dx, y + dy);
          return t?.label === 'card' && t.idx === ${idx};
        })) {
          const s = window.cog.toScreen(x, y);
          return { x: s.x, y: s.y, lx: x, ly: y };
        }
      }
    }
    return null;
  })()`);

  let p = null;
  // 先把指针移过去，等悬停抬起后再 probe 一次。通常一轮就稳；不稳就按当前热区
  // 重新挑点再移，最多三轮 —— 悬停是幂等的，第二轮之后位置不会再变。
  for (let attempt = 0; attempt < 3; attempt++) {
    const deadline = Date.now() + 3000;
    p = await findPoint();
    while (!p && Date.now() < deadline) {
      await nextFrames();
      p = await findPoint();
    }
    if (!p) throw new Error(`手牌里第 ${idx} 张找不到能点到的位置`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
    await nextFrames(2);
    const now = await evalJs(`cog.probe(${p.lx}, ${p.ly})`);
    if (now && now.label === 'card' && now.idx === idx) break;
    if (attempt === 2) {
      throw new Error(`手牌第 ${idx} 张悬停后位置归属变了：` + JSON.stringify(now));
    }
  }

  const before = await evalJs('(cog.lastClick() || { n: 0 }).n');
  await clickPoint(p);
  const got = await waitClick(before);
  if (!got) throw new Error(`手牌第 ${idx} 张点了没反应：` + JSON.stringify(await clickReport()));
  if (got.label !== 'card' || got.idx !== idx) {
    throw new Error(`手牌第 ${idx} 张点歪了，落到 ${got.label}#${got.idx}`);
  }
}

async function clickCard(idx) {
  await selectCard(idx);
  if (!await waitFor('submit-combo')) throw new Error('选牌之后不能提交');
  await clickLabel('submit-combo');
}

async function answerCardCorrectly(idx) {
  await clickCard(idx);
  if (!await waitFor('opt')) throw new Error('提交后没有出题');
  await clickLabel('opt', await S('cog.state.panel.view.answer'));
}

/**
 * 等输入解锁。演出期间按下会被直接丢掉。
 * 只等 locked 不等 busy：这个助手也用于非战斗面板。
 */
async function waitUnlocked(ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (!await evalJs('cog.locked()')) return true;
    await sleep(50);
  }
  return false;
}

/**
 * 等一条战斗指令能落地：输入解锁、没有面板、上一层动作已结算完。
 * 出牌器和「结束回合」的卫兵都是 `if (busy || panel) return`，不看这三样点击会被吞掉。
 */
async function waitReady(ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const st = await evalJs('({ busy: cog.state.busy, locked: cog.locked(), panel: cog.state.panel.k })');
    if (!st.busy && !st.locked && st.panel === 'none') return true;
    await sleep(50);
  }
  return false;
}

/** 上一次点击之后，屏幕上到底发生了什么。失败时用来说清楚"是被吞了还是点歪了"。 */
async function clickReport() {
  return evalJs(`(() => ({
    last: cog.lastClick(),
    busy: cog.state.busy,
    locked: cog.locked(),
    panel: cog.state.panel.k,
    stamina: cog.state.stamina,
  }))()`);
}

const results = [];
async function step(name, fn, verify) {
  try {
    await fn();
    const ok = await verify();
    results.push({ name, ok });
  } catch (e) {
    results.push({ name, ok: false, err: e.message });
  }
}

/**
 * 等按钮进入实际命中表：入场演出期间直接找坐标会扑空。
 */
async function waitFor(label, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const n = await evalJs(`cog.hots().filter((h) => h.label === ${JSON.stringify(label)}).length`);
    if (n > 0) return true;
    await sleep(60);
  }
  return false;
}

async function waitGone(label, ms = 3000) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (!await evalJs(`cog.hots().some((h) => h.label === ${JSON.stringify(label)})`)) return true;
    await sleep(40);
  }
  return false;
}

/** Canvas 没有 DOM 文本节点；读取作答详情的同一帧题干、选项和标记。 */
const readAnswerPaint = (left = 280, right = 1320) => evalJs(`new Promise(resolve => {
  const ctx = document.querySelector('#game').getContext('2d');
  const original = ctx.fillText;
  const rows = [];
  ctx.fillText = function(value, x, y, ...rest) {
    if (x >= ${left} && x <= ${right}) rows.push({ value: String(value), x, y });
    return original.call(this, value, x, y, ...rest);
  };
  requestAnimationFrame(() => requestAnimationFrame(() => {
    ctx.fillText = original;
    resolve(rows);
  }));
})`);

async function waitAnswerPaint(label) {
  const until = Date.now() + 5000;
  while (Date.now() < until) {
    const painted = await readAnswerPaint();
    if (painted.some(row => row.value === label)) return painted;
    await sleep(50);
  }
  throw new Error('作答详情没有显示「' + label + '」');
}

function verifyAnswerOption(painted, label, value) {
  const mark = painted.find(row => row.value === label);
  if (!mark || !painted.some(row => row.value === value && row.y === mark.y && row.x < mark.x)) {
    throw new Error('「' + label + '」没有标在对应选项上：' + value);
  }
}

/** 等开局三个模式里出现任意一个，返回它的完整 label（`mode:<id>`）。 */
async function waitBoon(ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const l = await evalJs(
      `(cog.hots().find((h) => h.label.startsWith('mode:')) || {}).label || ''`,
    );
    if (l) return l;
    await sleep(60);
  }
  return '';
}

async function openEndlessDeck() {
  await clickLabel('topic:0');
  await clickLabel('topic:1');
  await clickLabel('下一步：组牌');
  if (!await waitFor('开始无尽测试')) throw new Error('没有打开默认牌组');
}

async function startEndless() {
  await openEndlessDeck();
  await clickLabel('开始无尽测试');
  if (!await waitFor('结束测试')) throw new Error('没有进入无尽测试');
}

const S = (path) => evalJs(`(${path})`);

async function waitAnimation(condition, ms = 3000) {
  const until = Date.now() + ms;
  do {
    await nextFrames();
    if (await S(condition)) return true;
  } while (Date.now() < until);
  return false;
}

/**
 * 调慢渲染线程，模拟慢机器。动画按 dt 推进，这一档用来提前发现固定 sleep 的坑。
 *
 *   SMOKE_CPU=6 npm run smoke
 */
const CPU_RATE = Number(process.env.SMOKE_CPU || 0);
if (CPU_RATE > 0) {
  await send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });
  console.log(`· 渲染节流 ×${CPU_RATE}`);
}

const setDesktopViewport = (width, height, deviceScaleFactor = 1) =>
  send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
// Pixel comparisons in the scene regressions use the 16:9 reference layout.
await setDesktopViewport(1600, 900);
await step('答题存档：旧版与离线回退可迁移，增量事件和归档重载不丢', async () => {
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const mode = new URLSearchParams(location.search).get('study-smoke');
    if (!mode) return;
    const fetchLive = window.fetch;
    window.fetch = (url, ...args) => new URL(url, location.href).pathname === '/api/answers'
      ? Promise.reject(new Error('离线测试')) : fetchLive(url, ...args);
    if (mode !== 'legacy') return;
    Object.defineProperty(window, 'indexedDB', { value: undefined });
    localStorage.setItem('cognirogue.answers.pending.v2', JSON.stringify([{
      type: 'answer', id: 'old-answer', bankId: 'words', runId: 'legacy-run', topic: '测试章', qid: 'old',
      right: true, choice: 1, archived: true,
    }, {
      type: 'archive', id: 'old-archive', bankId: 'words', runId: 'legacy-run', topic: '', qid: '', archived: true,
    }]));
    localStorage.setItem('cognirogue.stage-memory.v2', JSON.stringify({
      测试章: { ok: 1, bad: 0, q: { old: { ok: 1, bad: 0, attempts: [1] } } },
    }));
  })()` });
  const topic = '测试章';
  const check = (source) => evalJs(`(async () => {
    const mem = window.cog.study;
    const topic = ${JSON.stringify(topic)};
    const want = (ok, why) => { if (!ok) throw new Error(why); };
    ${source}
  })()`);
  try {
    await boot(URL_ + '?study-smoke=legacy');
    await check(`
      want(mem.rightCount(topic, 'old') === 1, '旧掌握数据没有加载');
      mem.recordAnswer({ stageTopic: topic, qid: 'new', right: false, choice: 2 });
      want(!!localStorage.getItem('cognirogue.study-recovery.v3'), '禁用数据库后没有写回退档');
    `);
    await boot(URL_ + '?study-smoke=reload');
    await check(`
      want(mem.pendingAnswerEvents().map(r => r.qid).join() === 'old,,new', '迁移后事件顺序错误');
      want(mem.rightCount(topic, 'old') === 1 && mem.wrongCount(topic, 'new') === 1, '迁移后掌握数据不全');
      want(!localStorage.getItem('cognirogue.study-recovery.v3'), '成功迁移后未清理回退档');
      mem.markAnswersUploaded([{ id: 'old-answer', archived: false }]);
      want(mem.pendingAnswerEvents().some(r => r.id === 'old-answer' && r.archived), '过期确认删掉了归档中的事件');
      const sent = mem.pendingAnswerEvents().find(r => r.qid === 'new');
      // 先占住真实数据库的写锁，刷新时再中断排队的事务，稳定复现尚未落盘的情况。
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('cognirogue-study');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const gate = db.transaction('pending', 'readwrite');
      const store = gate.objectStore('pending');
      const hold = () => { store.get(sent.id).onsuccess = hold; };
      hold();
      const writes = [];
      const transaction = IDBDatabase.prototype.transaction;
      const release = () => {
        clearTimeout(timer);
        for (const tx of [...writes, gate]) {
          try { tx.abort(); } catch { /* 事务已经结束 */ }
        }
        db.close();
      };
      const timer = setTimeout(release, 5000);
      window.addEventListener('pagehide', release, { once: true });
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = transaction.apply(this, args);
        if (this.name === db.name && tx.mode === 'readwrite') writes.push(tx);
        return tx;
      };
      try {
        mem.markAnswersUploaded([{ id: sent.id, archived: false }]);
        mem.clearQuestionMemory('words', topic, 'old');
        mem.recordAnswer({ stageTopic: topic, qid: 'new', right: true, choice: 3 });
      } finally {
        IDBDatabase.prototype.transaction = transaction;
      }
    `);
    await boot(URL_ + '?study-smoke=reload');
    await check(`
      const events = mem.pendingAnswerEvents();
      want(events.map(r => r.type).join() === 'answer,archive,reset,answer' && events[0].archived, '重载后事件缺失、未删或乱序');
      want(!localStorage.getItem('cognirogue.study-recovery.v3'), '恢复后没有清理退出备份');
      want(mem.rightCount(topic, 'old') === 0, '重置后的旧记录复活');
      const entry = mem.stageMemOf(topic);
      want(entry.ok === 2 && entry.bad === 1 && entry.q.new.attempts.join() === '2,3', '重载后增量掌握数据不正确');
      mem.resetStageMemory();
    `);
    await boot(URL_ + '?study-smoke=reload');
    await check(`
      want(mem.pendingAnswerEvents().length === 0 && mem.rightCount(topic, 'old') === 0, '清空后旧版档案再度迁移');
    `);
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await check(`
      for (const key of ['cognirogue.answers.pending.v2', 'cognirogue.stage-memory.v2', 'cognirogue.study-recovery.v3']) localStorage.removeItem(key);
      mem.resetStageMemory();
    `);
  }
}, async () => true);

await step('答题存档：IndexedDB v1 迁移按题库分开，重载后仍隔离', async () => {
  await boot();
  const seed = `(async () => {
    const result = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await result(indexedDB.deleteDatabase('cognirogue-study'));
    const request = indexedDB.open('cognirogue-study', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('pending');
      request.result.createObjectStore('memory');
    };
    const db = await result(request);
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['pending','memory'], 'readwrite');
      tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
      const m = tx.objectStore('memory');
      m.put(true, 'ready');
      m.put({ topic:'同章', ok:8, bad:0 }, ['同章']);
      m.put({ topic:'同章', qid:'same', stat:{ok:8,bad:0,attempts:[1]} }, ['同章','same']);
      tx.objectStore('pending').put({seq:1,event:{id:'offline-a',bankId:'bank-a',topic:'同章',qid:'same',
        type:'answer',right:true,choice:1,archived:false}}, 'offline-a');
    });
    db.close();
    return true;
  })()`;
  await evalJs(seed);
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const fetchLive = window.fetch;
    window.fetch = (url, ...args) => {
      const path = new URL(url, location.href).pathname;
      if (path === '/api/answers') return Promise.reject(new Error('离线测试'));
      if (path === '/api/answers/progress-events') return Promise.resolve(Response.json(
        ['bank-a','bank-b'].map((bankId,i) => ({id:'same-client-id',bankId,topic:'同章',qid:'same',
          type:'answer',right:i===0,choice:i+1}))
      ));
      return fetchLive(url, ...args);
    };
  })()` });
  const check = (source) => evalJs(`(async () => {
    const mem = window.cog.study;
    ${source}
    return true;
  })()`);
  try {
    await boot();
    await check(`
      if(mem.rightCount('同章','same','bank-a') !== 2 || mem.wrongCount('同章','same','bank-b') !== 1)
        throw Error('旧 IDB 流水未按题库恢复');
      mem.clearQuestionMemory('bank-b','同章','same');
    `);
    await boot();
    await check(`
      if(mem.rightCount('同章','same','bank-a') !== 2 || mem.wrongCount('同章','same','bank-b') !== 0)
        throw Error('重载后串进度，或重放覆盖了重置');
    `);
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await check('mem.resetStageMemory();');
  }
}, async () => true);

await step('战斗补题：失败时能在出牌区重试，结束回合始终可用', async () => {
  await boot(URL_ + '?dev=battle');
  await evalJs(`(async () => {
    const { registerJobs } = await import('/src/scenes/jobstate.ts');
    const bankId = 'ui-refill-bank', topicId = 't_' + 'a'.repeat(24);
    const failed = { id:'ui-failed',state:'fail',bankId,topicId,taskType:'generate',title:'第一章',
      trigger:'study-refill',tail:'服务不可用',ms:0 };
    const next = { ...failed, id:'ui-retry', state:'queued' };
    const original = window.fetch;
    window.refillRetries = 0;
    window.fetch = (url, ...args) => {
      const path = new URL(url,location.href).pathname;
      if (path === '/api/health') return Promise.resolve(Response.json({ apiVersion: 1 }));
      if (path === '/api/jobs/ui-failed/retry') {
        window.refillRetries++;
        return Promise.resolve(Response.json({ok:true,job:next}));
      }
      if (path === '/api/jobs') return Promise.resolve(Response.json([window.refillRetries ? next : failed]));
      return original(url, ...args);
    };
    Object.assign(cog.state, { runBankId:bankId, topics:[topicId], studyTurnBlocked:true,
      practice:{study:true,battle:1,lastAsked:{}} });
    registerJobs([failed]);
    return true;
  })()`);
  if (!await waitFor('retry-study-refill') || !await waitFor('endturn')) throw Error('未显示重试或结束回合按钮');
  await clickLabel('retry-study-refill');
  for (let i = 0; i < 40 && !await evalJs('window.refillRetries === 1'); i++) await sleep(75);
  if (!await evalJs('window.refillRetries === 1')) throw Error('没有触发当前章节重试');
  if (!await waitFor('endturn')) throw Error('重试影响结束回合');
}, async () => true);

await step('选牌后题库停用最后一道可用题，仍可撤回或结束回合', async () => {
  await boot(URL_ + '?dev=battle');
  await evalJs(`(async () => {
    const { useBank } = await import('/src/core/library/bank.ts');
    const bankId = 'smoke-queued-card', topic = '测试章';
    const first = { qid: 'already-asked', q: '第一题', options: ['甲', '乙'], answer: 0 };
    const last = { ...first, qid: 'last-question', q: '第二题' };
    const original = window.fetch;
    window.disableLastQuestion = false;
    window.fetch = (url, ...args) => new URL(url, location.href).pathname === '/api/banks/' + bankId
      ? Promise.resolve(Response.json({
        text: JSON.stringify({ byTopic: { [topic]: [first, { ...last, disabled: window.disableLastQuestion }] } }),
      })) : original(url, ...args);
    const result = await useBank(bankId);
    if (!result.ok) throw Error(result.msg);
    const pool = result.bank.byTopic[topic];
    Object.assign(cog.state, { runBankId: bankId, topics: [topic], runQuestions: pool.slice(),
      practice: { study: true, battle: 1, lastAsked: {} }, studyAskedThisTurn: new Set([pool[0].qid]),
      runOk: 0, runBad: 1 });
  })()`);
  await selectCard(0);
  if (!await waitFor('submit-combo') || !await waitHand()) throw Error('刷新前选牌不可提交');
  const { x, y } = await S('cog.battleLayout().hud.queue');
  if (await evalJs(`(async () => {
    const { refreshBank } = await import('/src/core/library/bank.ts');
    window.disableLastQuestion = true;
    return refreshBank('smoke-queued-card');
  })()`) !== 'ready') throw Error('未刷新测试题库');
  await nextFrames(3);
  if (!await S('cog.state.studyTurnBlocked && cog.state.selected.length === 1 && cog.state.runQuestions.length === 1')
    || !await waitFor('endturn', 2000) || !await waitGone('submit-combo', 2000)) {
    throw Error('停用最后一道可用题后未切换到结束回合');
  }
  await clickLogical(x, y);
  if (!await S('cog.state.selected.length === 0')) throw Error('题池受限后无法撤回');
  const turn = await S('cog.state.turn');
  await clickLabel('endturn');
  if (!await waitReady() || !await S(`cog.state.turn === ${turn + 1}`)) throw Error('题池受限后无法结束回合');
}, async () => true);

await step('血条只播放本场掉血残影，地图扣血进战斗时直接显示当前血量', async () => {
  await boot(URL_ + '?dev=battle');
  if (!await waitFor('endturn')) throw Error('战斗未就绪');
  await evalJs(`(async () => {
    const { HP_BAR, withAlpha } = await import('/src/gfx/theme.ts');
    const ctx = document.querySelector('#game').getContext('2d');
    const sample = document.createElement('canvas').getContext('2d');
    sample.fillStyle = withAlpha(HP_BAR.trail, 0.4);
    const trailColor = sample.fillStyle;
    const { hpTop, hpY } = cog.battleLayout().hud;
    const fillRect = ctx.fillRect;
    window.hpTrailPaints = 0;
    ctx.fillRect = function (x, y, w, h) {
      if (x < 800 && y === hpTop && h === 2 * (hpY - hpTop) && this.fillStyle === trailColor) window.hpTrailPaints++;
      return fillRect.call(this, x, y, w, h);
    };
    cog.state.hp -= 4;
  })()`);
  await nextFrames(6);
  if (!await S('window.hpTrailPaints > 0')) throw Error('战斗内扣血没有播放残影');
  await S('Object.assign(cog.state, { screen: "map", enemy: null, panel: { k: "none" } })');
  await nextFrames(12);
  await evalJs(`(async () => {
    const { startBattle } = await import('/src/core/combat/play.ts');
    const G = cog.state;
    const node = G.map.flat().find((n) => n.type === 'fight');
    G.hp -= 8;
    window.hpTrailPaints = 0;
    startBattle(node);
  })()`);
  if (!await waitFor('endturn') || !await S('window.hpTrailPaints === 0')) throw Error('新战斗沿用了上场血条残影');
}, async () => true);

await boot();

await step('任务抽屉可交互，栏外点击关闭', async () => {
  await clickLabel('后台任务');
  if (!await waitFor('×')) throw new Error('任务侧栏没有打开');
  const inside = await clickLogical(1570, 800);
  if (inside?.label !== '任务抽屉面板') throw new Error('任务栏空白处未被抽屉拦截：' + JSON.stringify(inside));
  if (!await waitFor('×')) throw new Error('点击任务栏内部后抽屉意外关闭');
  const outside = await clickLogical(800, 80);
  if (outside?.label !== '任务抽屉遮罩') throw new Error('栏外点击没有触发任务抽屉关闭：' + JSON.stringify(outside));
  if (!await waitGone('任务抽屉遮罩')) throw new Error('栏外点击后任务抽屉没有关闭');
  await clickLabel('后台任务');
  if (!await waitFor('×')) throw new Error('任务侧栏无法重新打开');
  await clickLabel('×');
}, async () => !!(await waitFor('后台任务')) && !(await waitFor('×', 500)));

await step('抽屉过渡：热区随动、退出停止响应、快速反向与减少动态效果', async () => {
  // 从静止后的实际按钮位置取基准，抽屉宽度改变时仍验证热区随动。
  const close = `cog.hots().find(h => h.label === '×')?.x`;
  await evalJs(`(() => {
    window.__drawerXs = [];
    let frames = 0;
    const tick = () => {
      const close = cog.hots().find((h) => h.label === '×');
      if (close) __drawerXs.push(close.x);
      if (++frames < 60) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })()`);
  await clickLabel('答题记录');
  if (!await waitAnimation('__drawerXs.length >= 3 && __drawerXs.at(-1) === __drawerXs.at(-3)')) throw new Error('抽屉未落位');
  const closeX = await S(close);
  const settle = () => waitAnimation(`${close} === ${closeX}`);
  const xs = await evalJs('__drawerXs');
  if (!xs.some((x) => x < closeX) || xs.some((x, i) => i > 0 && x < xs[i - 1])) {
    throw new Error('抽屉热区没有沿入场方向平滑落位：' + JSON.stringify(xs));
  }
  const exiting = await clickNextFrame('×', `({
    button: cog.hots().some((h) => h.label === '×'),
    mask: cog.hots().some((h) => h.label === '答题记录遮罩'),
  })`);
  if (!exiting || exiting.button || exiting.mask) throw new Error('退场仍有抽屉点击区域：' + JSON.stringify(exiting));
  await clickLabel('答题记录');
  if (!await settle()) throw new Error('退出过程中反向打开未落位');
  await clickLabel('×');
  for (let n = 0; n < 20 && await evalJs('cog.hots().some((h) => h.label === "答题记录遮罩")'); n++) await nextFrames(2);
  if (await evalJs('cog.hots().some((h) => h.label === "答题记录遮罩")')) throw new Error('关闭后残留遮罩');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  try {
    await clickLabel('答题记录');
    if (await evalJs('cog.hots().find((h) => h.label === "×")?.x') !== closeX) throw new Error('减少动态效果未立即打开抽屉');
    const hasShield = await clickNextFrame('×', "cog.hots().some((h) => h.label === '答题记录遮罩')");
    if (hasShield !== false) throw new Error('减少动态效果未立即关闭抽屉');
  } finally {
    await send('Emulation.setEmulatedMedia', { features: [] });
  }
  await clickLabel('答题记录');
  if (!await settle()) throw new Error('答题记录抽屉未落位');
  const drawer = await S(`cog.hots().find(h => h.label === '答题记录面板')`);
  const inside = await clickLogical(drawer.x + 10, drawer.y + drawer.h - 10);
  if (inside?.label !== '答题记录面板') throw new Error('答题记录栏空白处未被抽屉拦截：' + JSON.stringify(inside));
  if (await evalJs('document.body.style.cursor') !== 'default') throw new Error('答题记录抽屉空白处仍显示可选择光标');
  if (!await waitFor('×')) throw new Error('点击答题记录栏内部后抽屉意外关闭');
  const outside = await clickLogical(800, 80);
  if (outside?.label !== '答题记录遮罩') throw new Error('栏外点击没有触发答题记录抽屉关闭：' + JSON.stringify(outside));
  if (!await waitGone('答题记录遮罩')) throw new Error('栏外点击后答题记录抽屉没有关闭');
}, async () => true);

/**
 * 首页只该有三个入口。这条同时守住"题库不再是一张单独的卡片"和
 * "玩法说明搬进设置"：多了少了都是版式回来了。
 */
await step('首页三个入口，设置能开能关', async () => {
  const want = ['开始游戏', '题库', '设置'];
  const got = await evalJs(`cog.hots().map((h) => h.label)`);
  for (const w of want) {
    if (!got.includes(w)) throw new Error(`首页没有「${w}」：${got.join(' / ')}`);
  }
  await clickLabel('设置');
  if (!await waitFor('玩法说明')) throw new Error('设置面板没打开');
  await pressKey('Escape', 'Escape', 27);
  if (await S('cog.state.panel.k') !== 'settings') throw new Error('Esc 关闭了设置');
  await clickLabel('×');
  if (await waitFor('玩法说明', 800)) throw new Error('关闭按钮未退出设置');
}, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));

await step('菜单过渡：旧热区退场、落位后可操作，减少动态效果立即切换', async () => {
  const firstFrame = (kind, staleLabel) => evalJs(`new Promise((resolve) => {
    const deadline = performance.now() + 5000;
    const frame = () => {
      const labels = cog.hots().map((h) => h.label);
      if (cog.state.panel.k === ${JSON.stringify(kind)} && !labels.includes(${JSON.stringify(staleLabel)})) {
        resolve({ locked: cog.locked(), labels });
      } else if (performance.now() < deadline) requestAnimationFrame(frame);
      else resolve(null);
    };
    requestAnimationFrame(frame);
  })`).catch(() => null);
  const early = firstFrame('settings', '设置');
  await clickLabel('设置');
  const entry = await early;
  if (!entry?.locked || entry.labels.length) throw new Error('旧画面尚在时仍有可点击热区');
  if (!await waitFor('出题模型')) throw new Error('设置面板未交还输入');
  const settingsClose = await S('cog.hots().find((h) => h.label === "×")');

  const exit = await clickNextFrame('×', `({
    kind: cog.state.panel.k, locked: cog.locked(), labels: cog.hots().map((h) => h.label),
  })`);
  if (exit?.kind !== 'none' || !exit.locked || exit.labels.length) throw new Error('关闭设置后的首帧不该注册首页热区');
  if (!await waitFor('设置')) throw new Error('关闭后首页未交还输入');

  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  try {
    const immediate = firstFrame('pack', '题库');
    await clickLabel('题库');
    const pack = await immediate;
    if (!pack || pack.locked || !pack.labels.includes('×')) throw new Error('减少动态效果时仍等待转场');
    await nextFrames(2);
    const packClose = await S('cog.hots().find((h) => h.label === "×")');
    if (!settingsClose || !packClose
      || settingsClose.w !== packClose.w || settingsClose.h !== packClose.h) {
      throw new Error('题库与设置的关闭按钮尺寸不一致');
    }
  } finally {
    if (await S('cog.state.panel.k === "pack"')) await clickLabel('×');
    await send('Emulation.setEmulatedMedia', { features: [] });
  }
  if (!await waitFor('题库')) throw new Error('关闭后未返回首页');
}, async () => true);

await step('设置 › 出题模型：点击输入、保存和逐级返回', async () => {
  await clickLabel('设置');
  if (!await waitFor('玩法说明')) throw new Error('设置面板没打开');
  await clickLabel('出题模型');
  if (!await waitFor('保存')) throw new Error('模型表单没打开');
  if (await evalJs('cog.state.panel.form.connection')) throw new Error('连接设置默认没有折叠');
  await clickField('模型名称');
  const before = await evalJs('cog.state.panel.form.model.value');
  await typeText('abc');
  const after = await evalJs('cog.state.panel.form.model.value');
  if (after !== before + 'abc') throw new Error(`输入框没收到按键：${JSON.stringify(before)} → ${JSON.stringify(after)}`);
  await clickField('密钥');
  await typeText('smoke');
  if (!await S("document.activeElement.type === 'password' && cog.state.panel.form.key.value === 'smoke'")) {
    throw new Error('密钥未录入或未隐藏');
  }
  if (!await waitFor('清空密钥')) throw new Error('录入密钥后未出现清空按钮');
  await clickLabel('清空密钥');
  if (await S('cog.state.panel.form.key.value')) throw new Error('无法点击清空密钥');
  await clickLabel('连接设置');
  await clickField('接口地址');
  await clickLabel('连接设置');
  if (await S('!!document.querySelector(\'.game-text-field[aria-label="接口地址"]\')')) throw new Error('收起后仍显示接口地址');
  await clickLabel('返回');
  if (await waitFor('保存', 800)) throw new Error('返回后模型表单未关闭');
  if (!await waitFor('玩法说明')) throw new Error('未回到设置列表');
  await clickLabel('玩法说明');
  if (!await waitFor('返回') || await waitFor('×', 150)) throw new Error('玩法说明没有唯一的返回入口');
  await clickLabel('返回');
  if (!await waitFor('出题模型')) throw new Error('从玩法说明返回后没有回到设置列表');
  await clickLabel('出题模型');
  await clickField('模型名称');
  await evalJs(`(() => {
    const fetch = window.fetch;
    window.__restoreConfigFetch = () => { window.fetch = fetch; };
    window.__configRequests = [];
    window.fetch = (url, init) => {
      if (new URL(url, location.href).pathname !== '/api/config') return fetch(url, init);
      window.__configRequests.push(JSON.parse(init.body));
      return Promise.resolve(new Response(JSON.stringify({ ok: true })));
    };
  })()`);
  try {
    await pressKey('Enter', 'Enter', 13);
    if (await S('window.__configRequests.length')) throw new Error('回车保存了模型表单');
    await clickLabel('保存');
    if (!await waitFor('玩法说明') || await S('window.__configRequests.length') !== 1) {
      throw new Error('点击保存未提交并返回设置列表');
    }
  } finally {
    await evalJs('window.__restoreConfigFetch(); delete window.__restoreConfigFetch; delete window.__configRequests; true');
  }
  await clickLabel('×');
  if (await waitFor('玩法说明', 800)) throw new Error('关闭按钮未退出设置');
}, async () => !(await evalJs('!!cog.state.panel.form')));

const libraryHits = () => S('cog.hots().map((h) => h.label)');

await step('题库逐级打开：题库列表 → 主题 → 题目，逐级返回', async () => {
  await clickLabel('题库');
  if (!await waitFor('bank:words')) throw new Error('入口没有显示题库列表');
  let hits = await libraryHits();
  if (hits.some((label) => label.startsWith('topic:') || label.startsWith('q:'))) {
    throw new Error('题库列表提前显示了主题或题目');
  }
  await clickLabel('bank:words');
  if (!await waitFor('返回') || await waitFor('×', 150)) throw new Error('主题列表没有唯一的返回入口');
  const hitsAtHeader = await S('cog.hots()');
  const back = hitsAtHeader.find(h => h.label === '返回');
  const firstTopic = hitsAtHeader.find(h => h.label.startsWith('topic:'));
  if (!back || !firstTopic || back.x >= firstTopic.x || back.y + back.h >= firstTopic.y) {
    throw new Error('主题列表的返回按钮不在左上角');
  }
  hits = await libraryHits();
  const topics = hits.filter((label) => label.startsWith('topic:'));
  if (topics.length < 2 || hits.some((label) => label.startsWith('bank:') || label.startsWith('q:'))) {
    throw new Error('主题页的内容层级不正确');
  }
  await clickLabel(topics[1]);
  if (!await waitFor('返回')) throw new Error('题目列表没有返回入口');
  hits = await libraryHits();
  const first = hits.find((label) => label.startsWith('q:'));
  if (!first || hits.some((label) => label.startsWith('bank:') || label.startsWith('topic:'))) {
    throw new Error('题目页的内容层级不正确');
  }
  const height = (label) => S(`cog.hots().find((h) => h.label === ${JSON.stringify(label)})?.h ?? 0`);
  const initialHeight = await height(first);
  const trackHeight = () => evalJs(`(() => {
    const heights = window.__questionHeights = [];
    const sample = () => {
      if (heights !== window.__questionHeights) return;
      const h = cog.hots().find(h => h.label === ${JSON.stringify(first)})?.h;
      if (h !== undefined) heights.push(h);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  })()`);
  await trackHeight();
  await clickLabel(first);
  await nextFrames(24);
  const fullHeight = await height(first);
  const opening = await S('window.__questionHeights');
  if (!opening.some(h => h > initialHeight && h < fullHeight)) throw new Error('题目展开没有经过中间高度');
  await trackHeight();
  await clickLabel(first);
  await nextFrames(24);
  const closing = await S('window.__questionHeights');
  await evalJs('delete window.__questionHeights');
  if ((await height(first)) !== initialHeight || !closing.some(h => h > initialHeight && h < fullHeight)) {
    throw new Error('题目没有平滑收起');
  }

  await clickLabel('返回');
  if (!await waitFor(topics[0])) throw new Error('点击返回后没有回到主题列表');
  await clickLabel(topics[0]);
  if (!await waitFor('返回')) throw new Error('另一个主题没有返回入口');
  if ((await libraryHits()).includes(first)) throw new Error('换主题后仍显示原题目');
  const t0 = topics[0].slice('topic:'.length);
  const hist = JSON.parse(await evalJs(`(async () => {
    const m = await import('/src/core/library/index.ts');
    const t = ${JSON.stringify(t0)};
    const qs = m.sourceBank().byTopic[t];
    for (let i = 0; i < 3; i++) m.recordAnswer({ stageTopic: t, qid: qs[0].qid, right: true, choice: qs[0].answer + 1 });
    m.recordAnswer({ stageTopic: t, qid: qs[1].qid, right: false, choice: qs[1].answer === 0 ? 2 : 1 });
    return JSON.stringify({ t, done: qs[0].qid, bad: qs[1].qid });
  })()`));
  await sleep(200);
  const order = await evalJs('cog.hots().filter((h) => h.label.startsWith("q:")).map((h) => h.label)');
  if (order[0] !== `q:${hist.bad}`) throw new Error(`答错的那道没排到最前：${order[0]}`);
  if (order.includes(`q:${hist.done}`)) throw new Error('已掌握的那道还留在前面');

  await clickLabel(`q:${hist.bad}`);
  if (!await waitFor(`reset:${hist.bad}`)) throw new Error('答过的题展开之后没有「重置」');
  await clickLabel(`reset:${hist.bad}`);
  const left = await evalJs(`(async () => {
    const m = await import('/src/core/library/index.ts');
    return m.rightCount(${JSON.stringify(hist.t)}, ${JSON.stringify(hist.bad)})
      + m.wrongCount(${JSON.stringify(hist.t)}, ${JSON.stringify(hist.bad)});
  })()`);
  if (left !== 0) throw new Error(`重置之后还留着 ${left} 次记录`);

  await clickLabel('返回');
  if (!await waitFor(topics[0])) throw new Error('返回按钮跳过了主题列表');
  await clickLabel('返回');
  if (!await waitFor('bank:words')) throw new Error('返回按钮没有回到题库列表');
  await clickLabel('×');
}, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));

await step('题库：超过一屏的长题目仍可展开和收起', async () => {
  await clickLabel('题库');
  await clickLabel('bank:words');
  const topic = (await libraryHits()).find((label) => label.startsWith('topic:'));
  await clickLabel(topic);
  if (!await waitFor('返回')) throw new Error('题目页没有返回入口');
  await nextFrames(12);
  const first = await evalJs('cog.hots().find((h) => h.label.startsWith("q:"))');
  const label = first.label;
  // Compare two blank spots in the title: the second is inside the leaked code background.
  const titleContrast = () => S(`(() => {
    const row = cog.hots().find(h => h.label === ${JSON.stringify(label)});
    const canvas = document.querySelector('#game');
    const rect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d');
    const lightness = (dy) => {
      const { x, y } = cog.toScreen(row.x + 600, row.y + dy);
      const px = Math.floor((x - rect.left) * canvas.width / rect.width);
      const py = Math.floor((y - rect.top) * canvas.height / rect.height);
      const [r, g, b] = ctx.getImageData(px, py, 1, 1).data;
      return r + g + b;
    };
    return lightness(32) - lightness(39);
  })()`);
  if (first.h > 48) await clickLabel(label);
  await evalJs(`(async () => {
    const m = await import('/src/core/library/index.ts');
    const q = Object.values(m.sourceBank().byTopic).flat().find((q) => 'q:' + q.qid === ${JSON.stringify(label)});
    globalThis.__menuLong = { q, old: { q: q.q, options: q.options, explain: q.explain } };
    q.q = ['请判断这段代码：', String.fromCharCode(96).repeat(3) + 'js',
      ...Array.from({ length: 32 }, (_, i) => '  console.log(' + i + ');'), String.fromCharCode(96).repeat(3)].join('\\n');
    q.options = q.options.map(() => '这个选项描述所有权转移后原变量能否继续使用。'.repeat(8));
    q.explain = '变量离开作用域后会释放其拥有的资源。'.repeat(16);
  })()`);
  try {
    await clickLabel(label);
    await nextFrames();
    const expanded = await evalJs(`cog.hots().find((h) => h.label === ${JSON.stringify(label)})`);
    if (!expanded || expanded.h <= 48) throw new Error('长题目展开后失去点击区域');
    if (expanded.y < 234 || expanded.y + expanded.h > 770) throw new Error('长题目热区越过列表边界');
    await nextFrames(24);
    if ((await titleContrast()) <= 3) throw new Error('展开后题干代码块背景没有显示');
    await clickLabel(label);
    await nextFrames(24);
    const collapsed = await evalJs(`cog.hots().find((h) => h.label === ${JSON.stringify(label)})`);
    if (!collapsed || collapsed.h !== 48) throw new Error('长题目无法收起');
    if (Math.abs(await titleContrast()) > 3) throw new Error('收起后题干仍有代码块黑线');
  } finally {
    await evalJs('Object.assign(__menuLong.q, __menuLong.old); delete globalThis.__menuLong;');
    await clickLabel('返回');
    await clickLabel('返回');
    await clickLabel('×');
  }
}, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));

await step('后台任务：区分余额失败并且只重试这个主题', async () => {
  await evalJs(`(async () => {
    const { registerJobs } = await import('/src/scenes/jobstate.ts');
    const originalFetch = window.fetch;
    const old = { id: 'retry-old', bankId: 'demo', planId: 'demo-plan', topic: 1, topicId: 'borrow', title: '引用与借用',
      taskType: 'generate', state: 'fail', ms: 1, tail: '', traceId: '1'.repeat(32),
      failure: { stage: 'generate', code: 'balance' } };
    const job = { ...old, id: 'retry-new', traceId: '2'.repeat(32), retryOfJobId: old.id, state: 'running', failure: undefined };
    const rows = [old];
    const ctx = document.querySelector('canvas').getContext('2d');
    const fillText = ctx.fillText;
    window.__retryEvidence = { paths: [], shown: new Set() };
    ctx.fillText = function (text, ...args) {
      window.__retryEvidence.shown.add(text);
      return fillText.call(this, text, ...args);
    };
    window.__restoreRetry = () => { window.fetch = originalFetch; ctx.fillText = fillText; };
    window.fetch = (input, init) => {
      const path = new URL(String(input), location.href).pathname;
      if (path === '/api/jobs') return Promise.resolve(Response.json(rows));
      if (path === '/api/jobs/retry-old/retry' && init?.method === 'POST') {
        window.__retryEvidence.paths.push(path);
        return new Promise(resolve => {
          window.__acceptRetry = () => { rows.push(job); resolve(Response.json({ ok: true, job })); };
        });
      }
      return originalFetch(input, init);
    };
    registerJobs(rows);
  })()`);
  try {
    await clickLabel('后台任务');
    if (!await waitFor('任务:retry-old')) throw new Error('任务列表没有显示失败主题');
    await clickLabel('任务:retry-old');
    if (!await waitFor('重试这个主题')) throw new Error('失败详情没有重试入口');
    if (!await S("[...window.__retryEvidence.shown].some(text => text.includes('余额不足'))")) {
      throw new Error('没有显示出题接口余额不足');
    }
    await clickLabel('重试这个主题');
    if (!await waitGone('重试这个主题')) throw new Error('请求在途仍然可以重试');
    await evalJs('window.__acceptRetry(); true');
    if (!await waitFor('查看上次任务')) throw new Error('重试后没有打开新任务及原任务入口');
    await clickLabel('查看上次任务');
    if (!await waitFor('查看重试任务') || (await S('window.__retryEvidence.paths.length')) !== 1) {
      throw new Error('没有复用原任务的重试入口，或重复提交了请求');
    }
    await clickLabel('返回');
    await clickLabel('×');
  } finally {
    await evalJs('window.__restoreRetry(); delete window.__retryEvidence;');
  }
}, async () => await waitGone('任务抽屉遮罩'));

// 模拟任务只在这一页的内存里，后面的开局流程从正常首页开始。
await step('出题 Agent：首次出题、混合更新、显式选用与删除', async () => {
  await evalJs(`(() => {
    const fetch = window.fetch;
    window.__restoreTopicMocks = () => { window.fetch = fetch; canvas.fillText = fillText; };
    window.__topicRequests = [];
    window.__deleteRequests = [];
    let generated = false;
    let bankRead = false;
    let jobs = [];
    const doc = { docId: 'saved-doc-test', name: '已保存文档.md', kind: 'md', chars: 100,
      createdAt: '2026-11-20', planId: 'saved-plan', importedPlanId: 'saved-plan' };
    const topics = ['基础', '进阶', '附录'].map((title, index) => ({ id: 'chapter-' + index, title, chars: 100,
      summary: '已保存的正文', summarized: 'none' }));
    const canvas = document.querySelector('canvas').getContext('2d');
    const fillText = canvas.fillText;
    const shown = new Set();
    canvas.fillText = function (text, ...args) {
      shown.add(text);
      fillText.call(this, text, ...args);
    };
    window.__topicShown = (text) => shown.has(text);
    window.__setTopicDraft = () => {
      const job = jobs.find(item => item.id === 'topic-job-0');
      job.activity = [{ kind: 'index', active: true, ms: 0 }, { kind: 'source', title: '基础定义', active: false, ms: 1000 }, { kind: 'draft', active: true, ms: 1001 }];
    };
    window.__setTopicReview = () => {
      const job = jobs.find(item => item.id === 'topic-job-0');
      job.progress = { phase: 'review', completed: 2, total: 3 };
      job.activity.push({ kind: 'review', total: 3, active: true, ms: 2000 });
    };
    window.__finishTopicJobs = () => {
      jobs = jobs.map(job => ({ ...job, state: 'done', progress: { phase: 'complete', completed: 1, total: 1, written: 3 },
        activity: job.activity && [...job.activity, { kind: 'reviewed', passed: 3, rejected: 0, pending: 0, active: false, ms: 3000 }] }));
      generated = true;
    };
    window.__topicBankRead = () => bankRead;
    window.fetch = (input, init) => {
      const path = new URL(String(input), location.href).pathname;
      const json = (data) => Promise.resolve(new Response(JSON.stringify(data)));
      if (path === '/api/health') return json({ ok: true, apiVersion: 1, canGenerate: true });
      if (path === '/api/docs') return json([doc]);
      if (path === '/api/docs/saved-doc-test') return json({ ...doc, plan: { topics, tier: 'toc', notes: [] } });
      if (path === '/api/banks') return json(generated ? [{ id: doc.docId, name: doc.name }] : []);
      if (path === '/api/banks/delete') {
        window.__deleteRequests.push(JSON.parse(init.body));
        return new Promise(resolve => {
          window.__finishDelete = () => { generated = false; resolve(json({ ok: true })); };
        });
      }
      if (path === '/api/banks/saved-doc-test') {
        bankRead = true;
        return Promise.resolve(new Response(
          '# 已保存文档\\n## 基础\\n### 示例题？\\nA) 正确\\nB) 错误\\n= A\\n'));
      }
      if (path === '/api/jobs') return json(jobs);
      if (path === '/api/generate') {
        const body = JSON.parse(init.body);
        window.__topicRequests.push(body);
        const prefix = window.__topicRequests.length === 1 ? 'topic-job-' : 'topic-update-';
        jobs = body.topics.map((topicId, i) => {
          const topic = topics.findIndex(row => row.id === topicId);
          return { id: prefix + topic, topic, topicId, planId: doc.planId, title: topics[topic].title,
          bankId: doc.docId, state: i ? 'queued' : 'running', ms: 0, taskType: 'generate', traceId: String(topic + 1).repeat(32),
          tail: '', progress: { phase: 'topics', completed: 0, total: 1 } };
        });
        return json({ ok: true, jobs });
      }
      return fetch(input, init);
    };
    return true;
  })()`);
  try {
    await clickLabel('题库');
    const label = 'bank:saved-doc-test';
    await clickLabel(label);
    if (!await waitFor('select-topic:0', 5000)) throw new Error('已导入主题不可勾选');
    if (await waitFor('生成所选主题', 200)) throw new Error('未选择时可以提交');
    await clickLabel('全选');
    await clickLabel('取消全选');
    await clickLabel('select-topic:0');
    await clickLabel('select-topic:2');
    await clickLabel('生成所选主题');
    const [body] = await S('window.__topicRequests');
    if (!body || body.docId !== 'saved-doc-test' || body.plan !== 'saved-plan' || body.topics.join() !== 'chapter-0,chapter-2') {
      throw new Error('批量提交未使用勾选的主题');
    }
    await nextFrames();
    const hits = await S('cog.hots().map((h) => h.label)');
    if (hits.includes('select-topic:0') || hits.includes('select-topic:2') || !hits.includes('select-topic:1')) {
      throw new Error('运行中和排队中的主题仍可重复勾选');
    }
    await clickLabel('出题中 ›');
    if (!await waitFor('返回') || !await S("window.__topicShown('出题') && window.__topicShown('审核') && window.__topicShown('入库')")) {
      throw new Error('文档主题页的任务侧栏未显示三个阶段');
    }
    await evalJs('window.__setTopicDraft(); true');
    const draftDeadline = Date.now() + 4000;
    const draftShown = "window.__topicShown('已请求模型出题') && window.__topicShown('已读《基础定义》')";
    while (Date.now() < draftDeadline && !await S(draftShown)) await sleep(60);
    if (!await S(draftShown)) throw new Error('任务详情没有显示本轮读过的章节与出题动作');
    await evalJs('window.__setTopicReview(); true');
    const reviewDeadline = Date.now() + 4000;
    const reviewShown = "window.__topicShown('审核中 · 2/3') && window.__topicShown('提交 3 道候选题审核')";
    while (Date.now() < reviewDeadline && !await S(reviewShown)) await sleep(60);
    if (!await S(reviewShown)) throw new Error('任务详情没有更新审核进度与工作记录');
    await clickLogical(610, 130);
    if (!await waitGone('任务抽屉遮罩') || !await waitFor('审核中 · 2/3 ›')) throw new Error('关闭侧栏后未返回文档主题');
    await clickLabel('返回');
    await clickLabel('×');
    await clickLabel('后台任务');
    if (!await waitFor('任务:topic-job-0', 5000) || !await waitFor('任务:topic-job-2', 5000)) {
      throw new Error('后台任务缺少各主题的独立记录');
    }
    await clickLabel('任务:topic-job-0');
    await clickLabel('返回');
    if (!await waitFor('任务:topic-job-0')) throw new Error('点击返回后没有回到后台任务列表');
    await clickLabel('任务:topic-job-0');
    await evalJs('window.__finishTopicJobs(); true');
    for (let i = 0; i < 100 && !await S('window.__topicBankRead()'); i++) await sleep(60);
    if (!await S("window.__topicBankRead() && window.__topicShown('已入库 3 道')")) {
      // The bank fetch can finish before the next canvas frame paints the updated label.
      await nextFrames();
      if (!await S("window.__topicBankRead() && window.__topicShown('已入库 3 道')")) throw new Error('任务完成后未显示入库数量或刷新题库');
    }
    if (!await S("window.__topicShown('3 道通过 · 0 道拒绝')")) throw new Error('任务完成后没有保留审核结果');
    if (await S("cog.hots().some(h => h.label === '复制 Trace ID')")) throw new Error('默认应收起技术详情');
    await clickLabel('技术详情');
    if (!await waitFor('复制 Trace ID') || !await waitFor('下载 Trace')) throw new Error('任务详情没有 Trace 入口');
    await evalJs(`(() => {
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function() {
        window.__downloadedTrace = { url: new URL(this.href).pathname, filename: this.download };
        HTMLAnchorElement.prototype.click = click;
      };
      return true;
    })()`);
    await clickLabel('下载 Trace');
    const trace = await S('window.__downloadedTrace');
    if (trace?.url !== '/api/traces/' + '1'.repeat(32) || trace?.filename !== 'trace-' + '1'.repeat(32) + '.jsonl') {
      throw new Error('下载链接没有指向当前任务的 Trace');
    }
    await clickLabel('返回');
    if (!await waitFor('任务:topic-job-0')) throw new Error('返回按钮跳过了后台任务列表');
    await clickLabel('×');
    await clickLabel('题库');
    await clickLabel(label);
    if (!await waitFor('文档主题', 5000)) throw new Error('生成结束后无法打开题库与文档主题');
    const active = () => evalJs(`import('/src/core/library/index.ts').then(m => ({
      id: m.activeBankId(), name: m.sourceBank().name, saved: localStorage.getItem('cognirogue.bank.active.v1')
    }))`);
    if (!await waitFor('选择此题库', 5000) || (await active()).id !== 'words') {
      throw new Error('打开生成题库时未显示选择按钮，或已经自动切换');
    }
    await clickLabel('topic:基础');
    if (!await waitFor('返回') || !await S('cog.hots().some(h => h.label.startsWith("q:"))')) {
      throw new Error('未选中的题库无法预览题目');
    }
    await clickLabel('返回');
    await clickLabel('返回');
    if ((await active()).id !== 'words' || (await active()).saved === 'saved-doc-test') {
      throw new Error('仅浏览题库就改变了当前使用或已保存的题库');
    }
    await clickLabel(label);
    if (!await waitFor('选择此题库', 5000)) throw new Error('重新打开题库后无法选择');
    const detailHits = await S('cog.hots()');
    const select = detailHits.find(h => h.label === '选择此题库');
    const detailBack = detailHits.find(h => h.label === '返回');
    // 转场期间两个热区共用同一个纵向偏移。
    if (!select || !detailBack || select.x + select.w !== 1312 || Math.abs(select.y - detailBack.y - 616) > 0.01) {
      throw new Error('题库选择按钮不在右下角');
    }
    await clickLabel('选择此题库');
    const selected = await active();
    if (selected.id !== 'saved-doc-test' || selected.name !== '已保存文档' || selected.saved !== selected.id
      || await waitFor('选择此题库', 200)) {
      throw new Error('确认后没有切换题源、保存选择或隐藏选择按钮');
    }
    await clickLabel('返回');
    await clickLabel('bank:words');
    if (!await waitFor('选择此题库', 5000) || (await active()).id !== selected.id) {
      throw new Error('内置题库不能预览并重新选用');
    }
    await clickLabel('选择此题库');
    if ((await active()).id !== 'words') throw new Error('确认后未切回内置题库');
    await clickLabel('返回');
    await clickLabel(label);
    if (!await waitFor('文档主题', 5000)) throw new Error('切回内置题库后不能再次打开生成题库');
    await clickLabel('文档主题');
    if (!await waitFor('select-topic:0', 5000)) throw new Error('生成结束后不能重新选择主题');
    await clickLabel('select-topic:0');
    await clickLabel('select-topic:1');
    await clickLabel('生成所选主题');
    const [, update] = await S('window.__topicRequests');
    if (update?.topics.join() !== 'chapter-0,chapter-1') throw new Error('混合提交未使用勾选的主题');
    await evalJs('window.__finishTopicJobs(); true');
    await clickLabel('返回');
    await clickLabel('删除生成题目');
    if (!await waitFor('确认删除', 5000)) throw new Error('删除入口没有打开确认页');
    if (await S('cog.hots().some(h => h.label.startsWith("bank:") || h.label === "文档主题")')) {
      throw new Error('确认页背后仍可切换题库或打开文档');
    }
    await pressKey('Enter', 'Enter', 13);
    await clickLabel('取消');
    if (!await waitFor('删除生成题目', 5000)) throw new Error('取消后没有回到原题库');
    await clickLabel('删除生成题目');
    await clickLabel('返回');
    if (!await waitFor('删除生成题目', 5000)) throw new Error('点击返回后没有回到原题库');
    if ((await S('window.__deleteRequests')).length) throw new Error('确认前提交了删除请求');
    await clickLabel('删除生成题目');
    await clickLabel('确认删除');
    if (await waitFor('确认删除', 300)) throw new Error('提交中仍可重复确认');
    const deletes = await S('window.__deleteRequests');
    if (deletes.length !== 1 || deletes[0].id !== 'saved-doc-test') throw new Error('删除请求次数或题库编号不正确');
    await evalJs('window.__finishDelete(); true');
    if (!await waitFor(label, 5000)) throw new Error('删除后没有返回题库列表，或文档条目消失');
    if (await S('cog.hots().some(h => h.label === "删除题库" || h.label === "删除生成题目")')) {
      throw new Error('删除后没有回到内置题库');
    }
    await clickLabel(label);
    if (!await waitFor('select-topic:0', 5000)) throw new Error('删除题目后无法使用文档主题');
    await clickLabel('select-topic:0');
    if (!await waitFor('生成所选主题')) throw new Error('删除题目后不能重新出题');
    await clickLabel('返回');
    await clickLabel('×');
  } finally {
    await evalJs('window.__restoreTopicMocks(); delete window.__restoreTopicMocks; delete window.__topicRequests; delete window.__finishTopicJobs; delete window.__setTopicReview; delete window.__setTopicDraft; delete window.__topicShown; delete window.__topicBankRead; delete window.__deleteRequests; delete window.__finishDelete; true');
  }
}, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));

await boot();
await step('题库原文：按需查询、无出处、失败重试、迟到响应和滚动阅读全文', async () => {
  const topic = 't_' + '1'.repeat(24);
  const bankId = 'source-doc-test';
  const path = '/api/banks/' + bankId + '/topics/' + topic + '/questions/';
  const pack = ['# 原文测试题库', '## 测试主题 <!-- topic: ' + topic + ' -->',
    '### 有出处的题？', '^ q_evidence', 'A) 正确', 'B) 错误', '= A', '+ 解析示例。',
    '### 旧题？', '^ q_old', 'A) 正确', 'B) 错误', '= A',
  ].join('\n');
  await evalJs(`(() => {
    const fetch = window.fetch;
    const context = CanvasRenderingContext2D.prototype;
    const fillText = context.fillText;
    const shown = new Set();
    context.fillText = function (text, ...args) {
      shown.add(text);
      fillText.call(this, text, ...args);
    };
    const doc = { docId: ${JSON.stringify(bankId)}, name: '引用测试.pdf', kind: 'pdf', chars: 100,
      createdAt: '2026-11-20', planId: '' };
    const id = 'sec_' + '1'.repeat(16);
    const source = { documentName: '引用测试.pdf',
      sections: [{ id, title: '原文小节', excerpt: '这是节选。', pages: [2, 6] }] };
    const perQuestion = [];
    window.__sourceSmoke = { shown, perQuestion, restore() {
      window.fetch = fetch;
      context.fillText = fillText;
      delete window.__sourceSmoke;
    } };
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
    window.fetch = async (input, init) => {
      const url = new URL(String(input), location.href);
      const route = url.pathname;
      if (route === '/api/health') return json({ ok: true, apiVersion: 1 });
      if (route === '/api/docs') return json([doc]);
      if (route === '/api/banks') return json([{ id: doc.docId, kind: 'generated', name: doc.name }]);
      if (route === '/api/banks/' + doc.docId) return new Response(${JSON.stringify(pack)});
      if (route.startsWith(${JSON.stringify(path)})) {
        const qid = route.split('/').at(-2);
        if (url.searchParams.has('section')) {
          if (qid !== 'q_evidence' || url.searchParams.get('section') !== id) return json({ section: null });
          const text = ['全文开头正文', ...Array.from({ length: 80 }, (_, i) => '本节正文第 ' + i + ' 行'), '全文结尾正文'].join(String.fromCharCode(10));
          return json({ section: { id, title: '原文小节', text, pages: [2, 6, 7] } });
        }
        perQuestion.push(qid);
        if (qid === 'q_old') return json({ source: null });
        const count = perQuestion.filter(id => id === qid).length;
        if (count === 1) return json({}, 503);
        if (count === 2) return new Promise(resolve => {
          window.__sourceSmoke.finishLate = () => resolve(json({ source }));
        });
        return json({ source });
      }
      return fetch(input, init);
    };
  })()`);
  try {
    await evalJs("(async () => (await import('/src/core/library/index.ts')).refreshRemoteBanks())()");
    await clickLabel('题库');
    await clickLabel('bank:' + bankId);
    await clickLabel('topic:' + topic);
    await clickLabel('q:q_evidence');
    if ((await S('window.__sourceSmoke.perQuestion')).length) throw new Error('展开题目时提前查询了出处');
    if (!await waitFor('查看原文')) throw new Error('展开题目后没有原文入口');
    await clickLabel('查看原文');
    await clickLabel('重试');
    await nextFrames(12);
    if (!await S("window.__sourceSmoke.shown.has('正在查询原文…')")) throw new Error('没有加载状态');
    await clickLabel('q:q_old');
    if (!await waitFor('查看原文')) throw new Error('旧题没有原文入口');
    await clickLabel('查看原文');
    await nextFrames(12);
    await evalJs('window.__sourceSmoke.finishLate(); true');
    await nextFrames(12);
    if (!await S("window.__sourceSmoke.shown.has('暂无原文出处')")) throw new Error('旧题没有无出处提示');
    if (await S("window.__sourceSmoke.shown.has('原文小节')")) throw new Error('迟到响应写入了另一道题');
    await clickLabel('q:q_evidence');
    if (!await waitFor('查看原文')) throw new Error('切回题目后没有原文入口');
    await clickLabel('查看原文');
    await nextFrames(24);
    if (!await S("['章节原文节选', '原文小节', 'PDF 第 2、6 页', '这是节选。'].every(text => window.__sourceSmoke.shown.has(text))")) {
      throw new Error('原文小节、页码或节选没有画出来');
    }
    await clickLabel('阅读本节全文');
    if (!await waitFor('scroll:pack:source-reader', 4000)) throw new Error('长原文没有滚动条');
    if (!await S("window.__sourceSmoke.shown.has('全文开头正文')") || await S("window.__sourceSmoke.shown.has('全文结尾正文')")) {
      throw new Error('全文阅读器没有从小节开头开始');
    }
    const thumb = await S(`(() => {
      const h = cog.hots().find(h => h.label === 'scroll:pack:source-reader');
      return cog.toScreen(h.x + h.w / 2, h.y + h.h / 2);
    })()`);
    const end = await S('cog.toScreen(800, 773)');
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: thumb.x, y: thumb.y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: thumb.x, y: end.y, button: 'left', buttons: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: thumb.x, y: end.y, button: 'left', clickCount: 1 });
    await nextFrames(12);
    if (!await S("window.__sourceSmoke.shown.has('全文结尾正文')")) throw new Error('拖到底仍读不到原文结尾');
    await clickLabel('返回');
    if (!await waitFor('阅读本节全文', 4000)) throw new Error('退出全文未回到原题的出处节选');
    await clickLabel('收起原文');
    if (!await waitFor('查看原文')) throw new Error('无法收起原文');
    await clickLabel('返回');
    await clickLabel('返回');
    await clickLabel('×');
  } finally {
    await evalJs('window.__sourceSmoke.restore(); true');
  }
}, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));

await boot();
await step('上传混合 PDF：保留漏读提示，手动分章后可导入主题', async () => {
  await evalJs(`(() => {
    const fetch = window.fetch;
    const click = HTMLInputElement.prototype.click;
    // 切换面板时可能先绘制到过渡画布，不只监听主画布。
    const context = CanvasRenderingContext2D.prototype;
    const fillText = context.fillText;
    const shown = new Set();
    window.__importCaptionShown = (text) => shown.has(text);
    context.fillText = function (text, ...args) {
      shown.add(text);
      fillText.call(this, text, ...args);
    };
    window.__restoreImportMocks = () => {
      window.fetch = fetch;
      HTMLInputElement.prototype.click = click;
      context.fillText = fillText;
      delete window.__importCaptionShown;
    };
    const doc = { docId: 'new-doc-test', name: '混合文档.pdf', kind: 'pdf', chars: 100, planId: '',
      pdfExtraction: { pageCount: 5, imagePages: [3], unreadablePages: [4], blankPages: [5] } };
    const requests = window.__importRequests = [];
    let savedPlan;
    let failedPlanReads = 0;
    const planJobs = [];
    const plans = {
      auto: { tier: 'fixed', topics: [{ title: '段落预览', chars: 100, summary: '原文首句', summarized: 'none' }] },
      agentic: { tier: 'agentic', agenticWindow: 9000, agenticOverlapChars: 1375, topics: [{ title: '模型主题', chars: 100,
        summary: '分章摘要', summarized: 'model', subtopics: [{ title: '子主题标题', summary: '子主题摘要', pageFrom: 2, pageTo: 3 }] }] },
    };
    HTMLInputElement.prototype.click = function() {
      if (this.type !== 'file') return click.call(this);
      const data = new DataTransfer();
      data.items.add(new File(['无目录的正文'], doc.name));
      this.files = data.files;
      this.dispatchEvent(new Event('change'));
    };
    window.fetch = (input, init) => {
      const path = new URL(String(input), location.href).pathname;
      const json = (data) => Promise.resolve(new Response(JSON.stringify(data)));
      if (path === '/api/health') return json({ ok: true, apiVersion: 1, canGenerate: true });
      if (path === '/api/docs' && init?.method === 'POST') {
        requests.push({ path });
        return json({ ok: true, ...doc });
      }
      if (path === '/api/docs') return json([doc]);
      if (path === '/api/banks') return json([]);
      if (path === '/api/docs/new-doc-test') {
        if (doc.planId === 'auto-plan' && failedPlanReads === 0) {
          failedPlanReads++;
          return Promise.resolve(new Response(null, { status: 503 }));
        }
        return json({ ...doc, plan: savedPlan });
      }
      if (path === '/api/docs/new-doc-test/topics') {
        const body = JSON.parse(init.body);
        requests.push({ path, body });
        doc.importedPlanId = body.plan;
        return json({ ok: true });
      }
      if (path === '/api/plan') {
        const body = JSON.parse(init.body);
        requests.push({ path, body });
        savedPlan = { ...plans[body.mode], chars: 100, notes: [] };
        doc.planId = body.mode + '-plan';
        const job = { id: 'split-' + body.mode, taskType: 'plan', state: 'done', title: '目录解析', ms: 0, tail: '' };
        planJobs.push(job);
        return json({ ok: true, job: job.id });
      }
      if (path === '/api/jobs') return json(planJobs);
      if (path === '/api/generate') {
        requests.push({ path, body: JSON.parse(init.body) });
        return json({ ok: false, error: '模拟生成请求' });
      }
      return fetch(input, init);
    };
    return true;
  })()`);
  try {
    await clickLabel('题库');
    await clickLabel('从文档建题库');
    if (!await waitFor('确认主题划分', 8000)) throw new Error('文档接口临时失败后没有自动读取划分结果');
    const fallback = await S('cog.state.panel.data');
    if (fallback.tier !== 'fixed' || !fallback.msg.includes('未识别到目录主题')) {
      throw new Error('没有标明目录解析回落');
    }
    const warning = 'PDF 第 3、4 页未提取到正文；出题仅使用已提取的正文。';
    await nextFrames(3);
    if (fallback.pdfWarning !== warning || !await S(`window.__importCaptionShown(${JSON.stringify(warning)})`)) {
      throw new Error('PDF 漏读提示没有显示，或误将空白页列为漏读：' + JSON.stringify(fallback.pdfWarning));
    }
    if (await waitFor('select-topic:0', 200)) throw new Error('预览期间可以选择出题主题');
    if (fallback.agenticOverlapChars !== 800) throw new Error('默认重叠量应为 800 字符');
    await clickLabel('+');
    await clickField('重叠字符数');
    await typeText('1375');
    await clickLabel('模型分章');
    if (!await waitFor('确认主题划分', 8000)) throw new Error('模型分章后没有恢复划分确认');
    const prepared = await S('cog.state.panel.data');
    const requests = await S('window.__importRequests');
    if (prepared.tier !== 'agentic' || prepared.topics[0].title !== '模型主题'
        || prepared.agenticOverlapChars !== 1375 || requests.at(-1)?.body?.agenticOverlapChars !== 1375
        || requests.at(-1)?.body?.agenticWindow !== 9000
        || requests.map((r) => r.body?.mode ?? r.path).join() !== '/api/docs,auto,agentic') {
      throw new Error('预览阶段请求错误：' + JSON.stringify(requests));
    }
    if (!await S('window.__importCaptionShown("· 子主题标题  ·  第 2–3 页") && window.__importCaptionShown("子主题摘要")')) {
      throw new Error('分章预览未显示子主题及页码');
    }
    if (prepared.pdfWarning !== fallback.pdfWarning) throw new Error('重新划分时丢失 PDF 漏读提示');
    await clickLabel('确认主题划分');
    if (!await waitFor('select-topic:0', 5000)) throw new Error('确认后未直接进入主题勾选');
    const imported = await S('window.__importRequests.at(-1)');
    if (imported.path !== '/api/docs/new-doc-test/topics' || imported.body.plan !== 'agentic-plan'
        || await S('window.__importRequests.some((r) => r.path === "/api/generate")')) {
      throw new Error('导入没有保存主题，或意外启动了出题');
    }
    await clickLabel('返回');
    if (!await waitFor('bank:new-doc-test', 5000)) throw new Error('确认主题后无法返回题库列表');
    await clickLabel('×');
  } finally {
    await evalJs('window.__restoreImportMocks(); delete window.__restoreImportMocks; delete window.__importRequests; true');
  }
}, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));

await step('划分计划：主题操作与退回', async () => {
  await evalJs(`(() => {
    cog.state.panel = { k: 'plan', data: {
      docId: 'words', name: '文档.md', tier: 'toc', chars: 100,
      topics: Array.from({ length: 12 }, (_, i) => ({ title: '主题 ' + (i + 1), chars: 100, summary: '内容摘要', summarized: 'model' })),
      notes: [], canAgentic: true, imported: true, selected: new Set(), busy: '', msg: '', ok: true, planId: 'existing-plan',
    } };
    return 1;
  })()`);
  for (const w of ['全选', 'select-topic:0']) {
    if (!await waitFor(w, 3000)) {
      const labels = await evalJs('cog.hots().map((h) => h.label)');
      throw new Error(`计划面板缺「${w}」：${labels.join(' / ')}`);
    }
  }
  const labels = await evalJs('cog.hots().map((h) => h.label)');
  if (labels.includes('按固定大小切')) throw new Error('技术切分选项仍暴露在界面上');
  const hits = await S('cog.hots()');
  const back = hits.find((h) => h.label === '返回');
  if (!back || hits.some((h) => h.label === '×')) throw new Error('划分面板没有唯一的返回入口');
  // 热区跟着浮层一起位移，按返回按钮推回面板原点。
  const listTop = back.y - 24 + 184;
  const buttons = hits.filter((h) => h.label.startsWith('select-topic:'));
  if (!buttons.length || buttons.some((h) => h.y < listTop - 0.01 || h.y + h.h > listTop + 404.01)) {
    throw new Error('屏幕外主题仍注册了选择热区：' + JSON.stringify({ listTop, buttons }));
  }
  await clickLabel('返回');
  let k = await evalJs('cog.state.panel.k');
  for (let i = 0; i < 40 && k !== 'pack'; i++) { await sleep(80); k = await evalJs('cog.state.panel.k'); }
  if (k !== 'pack') throw new Error(`点击返回后未回到题库面板：${k}`);
  await clickLabel('×');
}, async () => (await waitFor('开始游戏')) || (await waitFor('继续这一局')));

await step('学习跳过选题进入完整塔、复习可只选一个主题', async () => {
  await clickLabel('开始游戏');
  await waitBoon();
  await clickLabel('mode:study');
  if (!await S(`cog.state.screen === 'map' && cog.state.mode === 'study' && cog.state.practice?.study
    && cog.state.stage === 1 && cog.state.map.length === 15
    && new Set(cog.state.runQuestions.map(q => q.topic)).size === cog.state.topics.length`)) {
    throw new Error('学习没有跳过选题直接进入完整塔');
  }
  await boot(URL_);
  await clickLabel('继续这一局');
  if (!await S(`cog.state.screen === 'map' && cog.state.practice?.study && cog.state.map.length === 15`)) {
    throw new Error('刷新后无法恢复学习章节');
  }
  const runId = await S('cog.state.runId');
  await clickLabel('node');
  if (!await waitFor('回到首页')) throw new Error('战斗没有回首页入口');
  await clickCard(0);
  if (!await waitFor('opt')) throw new Error('战斗没有进入答题');
  await clickLabel('回到首页');
  await clickLabel('留下');
  if (!await waitFor('opt') || await S('cog.state.panel.k') !== 'question') throw new Error('取消返回后没有恢复原题');
  await clickLabel('回到首页');
  await clickLabel('确认返回首页');
  await clickLabel('继续这一局');
  if (!await S(`cog.state.screen === 'map' && !cog.state.pos && cog.state.runId === ${JSON.stringify(runId)}`)) {
    throw new Error('离开战斗后未恢复到同一局的上一个节点');
  }
  await clickLabel('回到首页');
  await clickLabel('确认返回首页');
  if (!await waitFor('开始新的一局')) throw new Error('从章节地图回到首页后，没有新局入口');
  await clickLabel('开始新的一局');
  await waitBoon();
  await clickLabel('mode:review');
  await clickLabel('topic:0');
  await clickLabel('开始这一局');
  if (!await S(`cog.state.screen === 'map' && cog.state.mode === 'review' && cog.state.topics.length === 1
    && !!cog.state.practice && !cog.state.practice.study && cog.state.runId !== ${JSON.stringify(runId)}`)) {
    throw new Error('单选主题未开启复习短关');
  }
  await evalJs(`(async () => {
    const journey = await import('/src/core/journey/index.ts');
    journey.clearRun(); journey.backToTitle();
  })()`);
}, () => waitFor('开始游戏'));

await step('无尽测试：选主题、自选牌组、击杀后直接换敌、主动结束', async () => {
  await clickLabel('开始游戏');
  await waitBoon();
  await clickLabel('mode:test');
  await openEndlessDeck();
  await clickLabel('返回');
  if (!await waitFor('下一步：组牌') || !await S('cog.state.panel.picks.length === 2')) {
    throw new Error('从组牌返回丢失测试范围');
  }
  await clickLabel('下一步：组牌');
  await clickLabel('test-remove:base:strike');
  if (!await waitGone('开始无尽测试')) throw new Error('未凑满牌组仍可开局');
  const add = (await libraryHits()).find(label => label.startsWith('test-add:c'));
  if (!add) throw new Error('未展示可选知识卡');
  await clickLabel(add);
  await clickLabel('开始无尽测试');
  if (!await waitHand()) throw new Error('无尽没有直接进入战斗');
  const replace = add.slice('test-add:'.length);
  if (!await S(`cog.state.mode === 'test' && cog.state.endless.kills === 0 && !cog.state.map.length
    && cog.state.deck.includes(${JSON.stringify(replace)}) && cog.state.topics.length === 2
    && !cog.state.powers.length && cog.state.runQuestions.every(q => cog.state.topics.includes(q.topic))`)) {
    throw new Error('测试未使用所选主题或牌组');
  }
  const first = await S('cog.state.enemy.key');
  const hp = await S('cog.state.hp - 7');
  await evalJs(`cog.state.hp = ${hp}; cog.state.enemy.hp = 1; cog.state.hand[0] = "base:heavy"; true`);
  await answerCardCorrectly(0);
  for (let i = 0; i < 100 && !await S('cog.state.endless.kills === 1'); i++) await sleep(60);
  if (!await waitHand() || !await S(`cog.state.endless.kills === 1 && cog.state.hp === ${hp}
    && cog.state.enemy.key !== ${JSON.stringify(first)} && cog.state.panel.k === 'none'`)) {
    throw new Error('击杀后没有直接换敌，或生命被刷新');
  }

  await clickCard(0);
  if (!await waitFor('opt')) throw new Error('换敌后没有继续出题');
  const qid = await S('cog.state.panel.qid');
  await clickLabel('结束测试');
  await clickLabel('继续挑战');
  if (!await waitFor('opt') || await S('cog.state.panel.qid') !== qid) throw new Error('取消结束后没有恢复原题');
  await clickLabel('结束测试');
  await clickLabel('结束并结算');
  if (!await waitFor('再来一局') || !await S(`cog.state.panel.data.test.reason === 'quit'
    && cog.state.panel.data.test.kills === 1 && cog.state.panel.data.test.answered === 1
    && cog.state.panel.data.test.firstCorrect === 1`)) {
    throw new Error('主动结束的成绩不正确');
  }
}, () => waitFor('回到首页'));

await step('无尽测试：角色阵亡后自动结算', async () => {
  await clickLabel('再来一局');
  await waitBoon();
  await clickLabel('mode:test');
  await startEndless();
  await evalJs(`cog.state.hp = 1; cog.state.turn = 2; cog.state.enemy.moves = [{ k: 'atk' }]; true`);
  if (!await waitHand() || !await waitFor('endturn')) throw new Error('无尽战斗没有进入玩家回合');
  await clickLabel('endturn');
  if (!await waitFor('回到首页') || !await S(`cog.state.panel.data.test.reason === 'dead'
    && cog.state.panel.data.test.kills === 0 && cog.state.panel.data.test.answered === 0`)) {
    throw new Error('阵亡后没有自动结算，或误记了成绩');
  }
  await clickLabel('回到首页');
}, () => waitFor('开始游戏'));

// 完整塔仍可读旧断点，后续旧战斗的冒烟回归用无宝物的兼容路线。
await evalJs(`(async () => { (await import('/src/core/journey/index.ts')).startRun('test'); })()`);
await step('地图 → 进节点', async () => {
  if (!await waitFor('node')) throw new Error('开局地图上的第一个节点没有落位');
  await clickLabel('node');
}, async () => (await S('cog.state.screen')) === 'battle');
// 提交后第一张牌翻成题面。
await step('选择一张知识卡并提交 → 翻成题面，落位后可作答', async () => {
  // 开局的手牌是从牌堆飞进来的，飞行途中没有热区（点它等于点空气），必须等它落地
  if (!await waitHand()) throw new Error('手牌一直没落位');
  globalThis.__staminaBeforeAsk = await S('cog.state.stamina');
  // 固定一张会触发冲刺的 知识卡，避免随机起手绕过答对后的攻击演出。
  await ensureQuestions();
  await evalJs('cog.state.hand[0] = "c02"');
  const entryFrames = evalJs(`new Promise((resolve) => {
    const values = [];
    const deadline = performance.now() + 12000;
    const frame = () => {
      if (cog.state.panel.k === 'question') {
        const quiz = cog.quiz();
        if (quiz.phase === 'ask') {
          const opts = cog.hots().some((h) => h.label === 'opt');
          values.push({ entry: quiz.entry, opts, locked: cog.locked() });
          if (quiz.entry === 'ready' && opts) { resolve(values); return; }
        }
        if (performance.now() >= deadline) { resolve(values); return; }
      } else if (performance.now() >= deadline) { resolve(values); return; }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  })`);
  await selectCard(0);
  await pressKey(' ', 'Space', 32);
  if (!await S('cog.state.selected.length === 1 && cog.state.panel.k === "none"')) {
    throw new Error('错题继续不应提交手牌');
  }
  await pressKey('Enter', 'Enter', 13);
  globalThis.__questionEntryFrames = await entryFrames;
}, async () => {
  const p = await S('cog.state.panel');
  const frames = globalThis.__questionEntryFrames ?? [];
  const phases = [...new Set(frames.map((frame) => frame.entry))];
  if (phases.join() !== 'travel,ready'
      || frames.some((frame) => frame.entry !== 'ready' && (frame.opts || !frame.locked))) {
    throw new Error('题框入场顺序或输入锁异常：' + JSON.stringify(frames));
  }
  return p.k === 'question' && typeof p.qid === 'string' && Array.isArray(p.view.options) && frames.at(-1)?.opts;
});

// 押注机制已经整个拿掉：面板里只该有一道题 + 四个选项，不该再有任何"换档/押注"按钮。
// 这条断言是死的：只要有人把档位加回来，它就会红。
await step('答题面板里没有档位按钮', async () => {
  const n = await evalJs(`cog.hots().filter((h) => h.label === 'tier').length`);
  if (n !== 0) throw new Error(`还剩 ${n} 个档位按钮`);
}, async () => true);

await step('选牌按键不串入答题：Esc 和数字键不改变当前题', async () => {
  const before = await S('cog.state.panel.qid');
  await pressKey('Escape', 'Escape', 27);
  await pressKey('1', 'Digit1', 49);
  await pressKey('2', 'Digit2', 50);
  await nextFrames();
  if (await S('cog.state.panel.qid') !== before) throw new Error('按键改变了当前题');
}, async () => await S('cog.state.panel.k === "question" && !cog.hots().some(h => h.label === "×")'));

// 答对才会触发打击动画，所以这里点「正确答案」而不是第一个选项
await step('选对 → 判定面板一帧都不画出来', async () => {
  // 选项每次出题都会重新排，正确答案的位置只能从本次的 panel.view 里读
  const right = await evalJs('cog.state.panel.view.answer');
  // 题面缩回期间允许继续绘制原题，但不能出现判定面板或要求二次确认。
  await evalJs(`window.__answerClosed = new Promise(resolve => {
    const until = performance.now() + 4000;
    const tick = () => {
      const { drawn, phase } = cog.quiz();
      const panel = cog.state.panel.k;
      if ((drawn && phase !== 'ask') || !['question', 'none'].includes(panel)
          || cog.hots().some(h => h.label === '返回手牌')) return resolve(false);
      if (!drawn && panel === 'none') return resolve(true);
      if (performance.now() > until) return resolve(false);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }); true`);
  await pressKey('abcd'[right], 'Key' + 'ABCD'[right], 65 + right);
}, () => S('window.__answerClosed'));

// 答对之后不该再要一次确认：演出演完，面板自己收掉，手牌立刻能继续打。
await step('答对 → 不用点「继续」，自己回到可以出牌的状态', async () => {
  if (!await waitReady(15000)) throw new Error('答对之后一直没回到可出牌的状态');
}, async () => (await S('cog.state.panel.k')) === 'none');

await step('答对不消耗体力', async () => {},
  async () => await S('cog.state.stamina') === globalThis.__staminaBeforeAsk);

await step('结束回合 → 敌人行动期间锁住输入，随后回合前进', async () => {
  if (!await waitReady()) throw new Error('上一步一直没结算完');
  // 固定一招来消除随机敌人和先手招式的差异。
  await evalJs("cog.state.enemy.moves = [{ k: 'def', v: 4 }]; cog.state.enemy.mv = 0");
  globalThis.__battleTurnBefore = await S('cog.state.turn');
  await clickLabel('endturn');
}, async () => await S(`new Promise(resolve => {
  const until = performance.now() + 3000;
  const frame = () => {
    if (cog.fx().enemy > 0 && cog.locked()) resolve(true);
    else if (performance.now() >= until) resolve(false);
    else requestAnimationFrame(frame);
  };
  frame();
})`));

// 敌人回合以前是静默的：只有真掉血才发 hurt，被全挡下、举盾、塞杂念、变强、观察
// 全都是"数字变了但画面没动"。现在每个分支都发 enemyAct，这里盯两件事：
// 演出确实在画面上（fx().enemy > 0），以及演完之后飞行单元没残留在屏幕上。
await step('敌人演完 → 输入解锁、演出单元清空、新回合手牌飞回来', async () => {
  // 演出时长受机器负载影响（后台节流时能拖到好几秒），固定 sleep 一定会不够。
  // 用状态轮询：演出单元清零 + 输入解锁 + 手牌真的全部停稳，三件事同时成立才算演完。
  const t0 = Date.now();
  // 8 秒在正常机器上绰绰有余，CPU ×6 时敌人演出 + 五张牌依次飞回来会拖到
  // 十几秒。上限给宽不拖慢正常情况：状态一成立就立刻返回。
  while (Date.now() - t0 < 30000) {
    const st = await S('({ enemy: cog.fx().enemy, locked: cog.locked(), ready: cog.handReady() })');
    if (st.enemy === 0 && !st.locked && st.ready) return;
    await sleep(60);
  }
}, async () => {
  const st = await S('({ enemy: cog.fx().enemy, locked: cog.locked(), ready: cog.handReady(), hand: cog.state.hand.length })');
  if (!st.ready) throw new Error('手牌没有归位：' + JSON.stringify(st));
  return st.enemy === 0 && !st.locked && st.hand > 0
    && await S('cog.state.turn') === globalThis.__battleTurnBefore + 1;
});

await step('五种敌人意图各演一次 → 每种都产生演出单元', async () => {
  const counts = [];
  for (const k of ['atk', 'def', 'jam', 'buff', 'calm']) {
    await evalJs(`cog.enemyAct(${JSON.stringify(k)}, 0)`);
    await sleep(70);
    counts.push(await S('cog.fx().enemy'));
  }
  globalThis.__enemyCounts = counts;
}, async () => {
  const c = globalThis.__enemyCounts;
  return c.length === 5 && c.every((n) => n > 0);
});

await boot(URL_ + '?dev=battle');
await step('战斗飘字：双方受击数字由大变小，全挡只显示蓝色数字', async () => {
  await evalJs(`(() => {
    const ctx = document.querySelector('#game').getContext('2d');
    const stroke = ctx.strokeText;
    window.__combatLabels = {};
    ctx.strokeText = function (value, ...args) {
      if (['9', '-7', '12', '全挡下 · 12', '吸收 12'].includes(value)) {
        const m = this.getTransform();
        const px = Number(/([0-9]+)px/.exec(this.font)?.[1]) * Math.hypot(m.a, m.b);
        (__combatLabels[value] ??= []).push(px);
      }
      return stroke.call(this, value, ...args);
    };
    cog.strike();
    cog.enemyAct('atk', 7);
  })()`);
  const until = async (label) => {
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      if (await S(`__combatLabels[${JSON.stringify(label)}]?.length > 0`)) return;
      await sleep(40);
    }
    throw new Error('没有绘制战斗飘字：' + label);
  };
  await until('9');
  await until('-7');
  await evalJs("cog.enemyAct('atk', 0)");
  await until('12');
  const labels = await S('__combatLabels');
  const shrinks = values => values.length > 2 && values[0] > values.at(-1) * 1.5
    && values.every((n, i) => !i || n <= values[i - 1] + 0.01);
  if (!(shrinks(labels['9']) && shrinks(labels['-7'])
    && labels['12'][0] < labels['9'][0]
    && !('全挡下 · 12' in labels) && !('吸收 12' in labels))) {
    throw new Error('飘字字号或全挡提示不正确：' + JSON.stringify(labels));
  }
}, async () => true);

const VERDICT_RIGHT_MS = 176;
const VERDICT_WRONG_MS = 124;
const RETURN_CARD_MS = 116;
const ROUTE_MS = 196;
const PURCHASE_MS = 236;
const RELIC_MS = 328;

async function watchBattleSounds(card = 'base:strike') {
  await evalJs(`cog.state.hand[0] = ${JSON.stringify(card)};
    Object.assign(cog.state.enemy, { hp: 100, maxHp: 100, block: 0, mech: undefined });
    cog.state.powers = [];
  `);
  if (!await waitHand()) throw new Error('音效测试的手牌没有停稳');
  await watchSounds();
}

async function watchSounds() {
  await evalJs(`(() => {
    window.__battleSamples = [];
    window.__audioStarts = [];
    window.__blockWhenSoundStarted = [];
    window.__verdictSamples = [];
    const nativeStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      nativeStart.apply(this, args);
      if (this.buffer) {
        const ms = Math.round(this.buffer.duration * 1000);
        __battleSamples.push(ms);
        __audioStarts.push({ ms, at: args[0] ?? 0 });
        __blockWhenSoundStarted.push(cog.state.block);
        if (ms === ${VERDICT_RIGHT_MS} || ms === ${VERDICT_WRONG_MS}) {
          __verdictSamples.push({ ms, phase: cog.state.combo?.phase, at: cog.state.combo?.at });
        }
      }
    };
  })()`);
}

async function expectOnlyBattleSounds(...expected) {
  const samples = await S('__battleSamples');
  if (samples.join() !== expected.join()) {
    throw new Error(`预期音效 ${expected.join()}，实际 ${samples.join()}`);
  }
}

async function selectAudioQuizCard() {
  await clickCard(0);
  if (!await waitFor('opt')) throw new Error('音效测试的卡牌没有出题');
  await expectOnlyBattleSounds(84); // select.wav
  await evalJs('__battleSamples.length = 0; __blockWhenSoundStarted.length = 0');
}

async function playAudioQuizCard() {
  await selectAudioQuizCard();
  await clickLabel('opt', await S('cog.state.panel.view.answer'));
  if (!await waitReady() || !await waitHand()) throw new Error('卡牌结算未结束');
}

await boot(URL_ + '?dev=battle');
await step('增益：预览静音，输出倍增生效一次并带动抬臂', async () => {
  await ensureQuestions();
  await watchBattleSounds('c85');
  await evalJs(`import('/src/gfx/fx.ts').then(fx => {
    window.__gainPeak = 0;
    const start = performance.now();
    function check() {
      __gainPeak = Math.max(__gainPeak, fx.heroMotion().gain);
      if (performance.now() - start < 8000 && __gainPeak < .7) requestAnimationFrame(check);
    }
    check();
  })`);
  await selectAudioQuizCard();
  if (await S('__gainPeak || cog.state.nextBoost')) throw new Error('预览触发了增益');
  await clickLabel('opt', await S('cog.state.panel.view.answer'));
  if (!await waitReady() || !await waitHand()) throw new Error('增益未结算');
  await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 362, 168);
}, async () => await S('cog.state.nextBoost?.mul === 2 && (__gainPeak > 0 || matchMedia("(prefers-reduced-motion: reduce)").matches)'));

await boot(URL_ + '?dev=battle');
await step('战斗音效：玩家出手后，敌方完全挡下时只响一次碰盾声', async () => {
  await watchBattleSounds();
  await evalJs('cog.state.enemy.block = 99');
  await playAudioQuizCard();
  await waitBattleSamples(96); // thrust.wav
  const deadline = Date.now() + 12000;
  while (await S('cog.victory().striking')) {
    if (Date.now() > deadline) throw new Error('玩家攻击未结束');
    await nextFrames();
  }
  await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 96, 181, 168);
}, async () => true);

await step('战斗音效：怪物破风声先于受伤或碰盾声，每段各一次', async () => {
  await evalJs('__battleSamples.length = 0');
  await evalJs('cog.enemyAct("atk", 6)');
  await waitBattleSamples(141); // hurt.wav
  await evalJs('cog.enemyAct("atk", 0)');
  await waitBattleSamples(181); // block.wav
}, async () => await S('__battleSamples.join() === "137,141,137,181"'));

await step('战斗音效：怪物架盾、塞牌、强化、回血依次各响一次', async () => {
  await evalJs('__battleSamples.length = 0; cog.enemyAct("def"); cog.enemyAct("jam"); cog.enemyAct("buff")');
  await evalJs(`import('/src/core/infra/events.ts').then(({ emit }) => emit({ t: 'foeHeal', n: 3 }))`);
  await nextFrames();
}, async () => await S('__battleSamples.join() === "520,277,406,457"'));

await boot(URL_ + '?dev=battle');
await step('卡牌音效：悬停静音，选中和撤回各响一次且可以区分', async () => {
  await ensureQuestions();
  await watchBattleSounds('c02');
  const point = await S(`(() => {
    const h = cog.hots().find((v) => v.label === 'card' && v.idx === 0);
    return cog.toScreen(h.x + 14, h.y + h.h / 2);
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  await nextFrames(3);
  await expectOnlyBattleSounds();
  await selectCard(0);
  await selectCard(0);
  await expectOnlyBattleSounds(84, RETURN_CARD_MS);
  await evalJs('__battleSamples.length = 0');
  await selectAudioQuizCard();
  await pressKey('Escape', 'Escape', 27);
  await expectOnlyBattleSounds();
}, async () => true);

await boot(URL_ + '?dev=battle');
await step('战斗音效：盾牌生成时播放光晕，不抢播也不播碰盾声', async () => {
  await watchBattleSounds('base:guard');
  const block = await S('cog.state.block');
  await playAudioQuizCard();
  await waitBattleSamples(520); // guard.wav
  if (await S('__blockWhenSoundStarted[__battleSamples.indexOf(520)]') <= block) throw new Error('格挡生成音在盾牌亮起前抢播');
  await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 520, 168);
}, async () => true);

await step('战斗音效：攻击附加格挡时按实际命中、破盾、全挡选择单一接触声', async () => {
  for (const enemyBlock of [0, 1, 99]) {
    await boot(URL_ + '?dev=battle');
    await ensureQuestions();
    await watchBattleSounds('c05');
    await evalJs(`cog.state.enemy.block = ${enemyBlock}`);
    const before = await S('({ block: cog.state.block, hp: cog.state.enemy.hp, enemyBlock: cog.state.enemy.block })');
    await playAudioQuizCard();
    await waitBattleSamples(96); // thrust.wav
    const after = await S('({ block: cog.state.block, hp: cog.state.enemy.hp, enemyBlock: cog.state.enemy.block })');
    if (after.block <= before.block) throw new Error('未实际生成格挡');
    if (enemyBlock < 99 ? after.hp >= before.hp || after.enemyBlock !== 0 : (after.hp !== before.hp || after.enemyBlock >= before.enemyBlock)) {
      throw new Error('攻击未按预期命中或被挡');
    }
    await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 96, enemyBlock === 0 ? 141 : enemyBlock === 1 ? 234 : 181, 168);
  }
}, async () => true);

await boot(URL_ + '?dev=battle');
await step('战斗音效：攻击叠加回血、自伤、抽牌，只播出手和命中', async () => {
  await ensureQuestions();
  await watchBattleSounds('c89');
  await evalJs(`cog.state.powers = ['mirrorcard']; cog.state.hp = cog.state.maxHp - 15;
    cog.state.draw.push('base:guard')`);
  const before = await S('({ hp: cog.state.hp, drawn: cog.state.drawnThisTurn })');
  await playAudioQuizCard();
  const after = await S('({ hp: cog.state.hp, drawn: cog.state.drawnThisTurn })');
  if (after.hp !== before.hp + 6 - 2 || after.drawn !== before.drawn + 1) {
    throw new Error('回血、自伤或抽牌没有实际结算');
  }
  await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 149, 141, 168);
}, async () => true);

await boot(URL_ + '?dev=battle');
await step('战斗音效：多段攻击保留每一段穿刺，附带抽牌静音', async () => {
  await ensureQuestions();
  await watchBattleSounds('c17');
  await evalJs(`cog.state.powers = ['mirrorcard']; cog.state.draw.push('base:guard')`);
  await playAudioQuizCard();
  await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 96, 141, 96, 141, 168);
}, async () => true);

await boot(URL_ + '?dev=battle');
await step('卡牌音效：格挡压过同一手抽牌，回合末先弃牌落堆、再抽牌', async () => {
  await ensureQuestions();
  await watchBattleSounds('c93');
  await evalJs(`cog.state.powers = ['mirrorcard']; cog.state.draw.push('base:guard')`);
  await playAudioQuizCard();
  await expectOnlyBattleSounds(VERDICT_RIGHT_MS, 520, 168);
  await evalJs(`__battleSamples.length = 0;
    cog.state.enemy.moves = [{ k: 'def', v: 4 }]; cog.state.enemy.mv = 0`);
  if (!await waitFor('endturn')) throw new Error('卡牌结算后未恢复结束回合按钮');
  await clickLabel('endturn');
  await waitBattleSamples(168, 152); // discard.wav, draw.wav
  if (!await waitHand()) throw new Error('新回合发牌未结束');
  await expectOnlyBattleSounds(168, 520, 152);

  // 0 伤敌招没有动作占位，也不能让新回合抽牌抢在弃牌触底之前。
  await evalJs(`__battleSamples.length = 0;
    Object.assign(cog.state.enemy, { dmg: 0, moves: [{ k: 'atk' }], mv: 0 })`);
  if (!await waitFor('endturn')) throw new Error('新回合未恢复结束回合按钮');
  await clickLabel('endturn');
  await waitBattleSamples(168, 152);
  if (!await waitHand()) throw new Error('无敌方演出时发牌未结束');
  await expectOnlyBattleSounds(168, 152);
}, async () => true);

await boot(URL_ + '?dev=battle');
await step('战斗音效：错叉只响一声，不叠加焰灭、补救格挡和抽牌声', async () => {
  await ensureQuestions();
  await watchBattleSounds('c02');
  await evalJs(`cog.state.powers = ['eraser', 'scratch']; cog.state.draw.push('base:guard')`);
  const before = await S('({ block: cog.state.block, drawn: cog.state.drawnThisTurn })');
  await selectAudioQuizCard();
  await clickLabel('opt', await S('(cog.state.panel.view.answer + 1) % cog.state.panel.view.options.length'));
  await continueWrong();
  if (!await waitReady() || !await waitHand()) throw new Error('答错补抽的手牌没有停稳');
  const after = await S('({ block: cog.state.block, drawn: cog.state.drawnThisTurn })');
  if (after.block <= before.block || after.drawn !== before.drawn + 1) throw new Error('答错补救未结算');
  await expectOnlyBattleSounds(VERDICT_WRONG_MS, 168);
}, async () => true);

await boot(URL_ + '?dev=reward');
await step('卡牌音效：拿走奖励牌时播放一次选牌声', async () => {
  if (!await waitFor('rewardcard')) throw new Error('奖励面板未打开');
  if (await S("cog.hots().some(h => h.label === '×')")) throw new Error('奖励页不能通过关闭按钮放弃选牌');
  await pressKey('Escape', 'Escape', 27);
  await nextFrames(2);
  if (!await S("cog.state.panel.k === 'reward'")) throw new Error('Esc 不应放弃选牌');
  await watchSounds();
  const before = await S('cog.state.deck.length');
  await clickLabel('rewardcard');
  await expectOnlyBattleSounds(84);
  if (await S('cog.state.deck.length') !== before + 1) throw new Error('奖励牌未入牌组');
}, async () => true);

await boot(URL_ + '?dev=map');
await step('地图音效：空白处无声，只在进入节点后播一次落印', async () => {
  if (!await waitFor('node')) throw new Error('地图没有可前往的节点');
  await watchSounds();
  await clickLogical(1480, 808);
  await expectOnlyBattleSounds();
  await clickLabel('node');
  if (!await waitHand() || await S('cog.state.screen') !== 'battle') throw new Error('没有进入战斗');
  if (await S(`__battleSamples.filter(ms => ms === ${ROUTE_MS}).length`) !== 1) {
    throw new Error('进入节点没有播放唯一的一次落印声');
  }
}, async () => true);

await boot(URL_ + '?dev=shop');
await step('商店：点击卡面直接购买，已售商品不能从标价重买', async () => {
  if (!await waitFor('离开商店') || await S('cog.state.panel.browsing')) throw new Error('进店没有先显示商人');
  if (await S("cog.hots().some(h => h.label === '购买')")) throw new Error('进店时出现了独立购买按钮');
  await clickLabel('查看商品');
  if (!await waitFor('购买')) throw new Error('商店没有可购买商品');
  if (await S("cog.hots().some(h => h.label === '查看商品')")) throw new Error('货架展开时仍可点击商人');
  await watchSounds();
  const buy = await S("cog.hots().find(h => h.label === '购买')");
  const card = await S(`cog.probe(${buy.x + buy.w / 2}, ${buy.y - 80})`);
  if (card?.label !== '商店卡牌' || card.idx !== buy.idx) throw new Error('卡面和标价没有对应同一商品');
  const before = await S(`(() => {
    const { panel, gold, deck, node } = cog.state;
    const offer = panel.offers.find(o => o.k === 'card' && o.price <= gold);
    return { gold, length: deck.length, offer, r: node.r, i: node.i };
  })()`);
  await clickLogical(buy.x + buy.w / 2, buy.y - 80);
  await expectOnlyBattleSounds(PURCHASE_MS);
  if (!await S(`cog.state.gold === ${before.gold - before.offer.price}
    && cog.state.deck.length === ${before.length + 1}
    && cog.state.deck.at(-1) === ${JSON.stringify(before.offer.id)}
    && cog.state.panel.offers.some(o => o.id === ${JSON.stringify(before.offer.id)} && o.sold)
    && cog.state.panel.notice.endsWith('已加入牌组')`)) {
    throw new Error('购买没有正确扣款、入牌组或标记售出');
  }
  await clickLogical(buy.x + buy.w / 2, buy.y + buy.h / 2);
  if (await S('cog.state.deck.length') !== before.length + 1) throw new Error('售出的牌可以重复购买');
  await expectOnlyBattleSounds(PURCHASE_MS);
  await clickLabel('返回商人');
  if (!await waitFor('离开商店') || await S('cog.state.panel.browsing')) throw new Error('没有返回商人');
  await clickLabel('查看商品');
  if (!await waitFor('返回商人') || !await S(`cog.state.panel.offers.some(o => o.id === ${JSON.stringify(before.offer.id)} && o.sold)`)) {
    throw new Error('重新打开货架后库存发生刷新');
  }
  await clickLabel('返回商人');
  if (!await waitFor('离开商店')) throw new Error('商人按钮未在货架收起后恢复');
  await clickLabel('离开商店');
  if (!await S(`cog.state.panel.k === 'none' && cog.state.screen === 'map'
    && cog.state.pos.r === ${before.r} && cog.state.pos.i === ${before.i}`)) {
    throw new Error('点击离开商店后没有完成节点');
  }
  const snap = await S(`JSON.parse(localStorage.getItem(
    Object.keys(localStorage).find(k => /^cognirogue\\.run\\.v\\d+$/.test(k))
  ))`);
  if (snap?.gold !== before.gold - before.offer.price || snap?.deck.at(-1) !== before.offer.id) {
    throw new Error('金币与新卡没有一起保存');
  }
}, async () => true);

await boot(URL_ + '?dev=shop');
await step('宝物：购买藏书票、返回原库存、离店后在宝物列表查看', async () => {
  await clickLabel('查看商品');
  if (!await waitFor('购买宝物')) throw new Error('商店没有可购买宝物');
  await watchSounds();
  const before = await S(`(() => {
    const { panel, deck, powers, node } = cog.state;
    const relics = panel.offers.filter(o => o.k === 'relic');
    const price = relics[0].price;
    const first = panel.offers.findIndex(o => o.k === 'relic');
    const ex = panel.offers.findIndex(o => o.id === 'exlibris');
    if (ex >= 0) [panel.offers[first], panel.offers[ex]] = [panel.offers[ex], panel.offers[first]];
    else panel.offers[first] = { k: 'relic', id: 'exlibris', price };
    cog.state.gold = price * 2;
    return { gold: cog.state.gold, price, deck: deck.length, powers: powers.length, key: node.key,
      ids: panel.offers.map(o => o.id).join(',') };
  })()`);
  await nextFrames(2);
  const relic = await S("cog.hots().find(h => h.label === '购买宝物')");
  for (const dy of [59, 17]) {
    const item = await S(`cog.probe(${relic.x + relic.w / 2}, ${relic.y - dy})`);
    if (item?.label !== '商店宝物' || item.idx !== relic.idx) throw new Error('宝物图标、名称和标价没有对应同一商品');
  }
  await clickLogical(relic.x + relic.w / 2, relic.y - 59);
  await expectOnlyBattleSounds(PURCHASE_MS); // 商店宝物只响交易声，不叠加掉落提示。
  if (!await S(`cog.state.panel.k === 'cardget' && cog.state.panel.returnShop.k === 'shop'
    && cog.state.gold === ${before.gold - before.price}
    && cog.state.powers.length === ${before.powers + 1} && cog.state.powers.includes('exlibris')
    && cog.state.deck.length === ${before.deck} + cog.state.panel.ids.length`)) {
    throw new Error('藏书票交易或即时赠牌没有结算');
  }
  if (!await waitFor('返回商店')) throw new Error('赠牌页面没有返回商店按钮');
  await clickLabel('返回商店');
  if (!await S(`cog.state.panel.k === 'shop' && cog.state.panel.browsing && cog.state.node.key === ${JSON.stringify(before.key)}
    && cog.state.panel.offers.map(o => o.id).join(',') === ${JSON.stringify(before.ids)}
    && cog.state.panel.offers.some(o => o.id === 'exlibris' && o.sold)`)) {
    throw new Error('展示赠牌后没有回到原商店，或库存发生刷新');
  }
  await clickLabel('返回商人');
  if (!await waitFor('离开商店')) throw new Error('商人按钮未在货架收起后恢复');
  await clickLabel('离开商店');
  await clickLabel('查看宝物', await S("cog.state.powers.indexOf('exlibris')"));
  if (!await S("cog.state.panel.focus?.id === 'exlibris'")) throw new Error('没有打开藏书票详情');
  await clickLabel('全部宝物');
  if (!await S("cog.state.panel.k === 'relics' && !cog.state.panel.focus")) throw new Error('没有打开持有宝物列表');
  await clickLabel('×');
  const snap = await S(`JSON.parse(localStorage.getItem(
    Object.keys(localStorage).find(k => /^cognirogue\\.run\\.v\\d+$/.test(k))
  ))`);
  if (await S('cog.state.panel.k') !== 'none' || snap?.gold !== before.gold - before.price || !snap?.powers.includes('exlibris')) {
    throw new Error('关闭宝物列表未返回地图，或交易没有保存');
  }
}, async () => true);

await step('宝物音效：精英奖励不叠放选牌声，过幕掉落等胜利尾音结束', async () => {
  for (const type of ['elite', 'boss']) {
    await boot(URL_ + '?dev=battle&stage=1');
    await watchBattleSounds();
    await evalJs(`cog.state.node.type = '${type}'; cog.state.enemy.hp = 1`);
    await answerCardCorrectly(0);
    if (type === 'elite') {
      if (!await waitFor('rewardcard')) throw new Error('精英战未进入奖励');
      await evalJs('__battleSamples.length = 0');
      await clickLabel('rewardcard');
      await expectOnlyBattleSounds(RELIC_MS);
    }
    if (!await waitFor('知道了') || await S('cog.state.panel.k') !== 'powerdrop') throw new Error('没有打开宝物掉落面板');
    if (type === 'boss' && !await S(`(() => {
      const win = __audioStarts.find(s => s.ms === 391);
      const relics = __audioStarts.filter(s => s.ms === ${RELIC_MS});
      return win && relics.length === 1 && relics[0].at >= win.at + 0.39;
    })()`)) throw new Error('宝物提示没有避让胜利声');
  }
}, async () => true);

await step('营地音效：只在实际回复生命时播放', async () => {
  for (const injured of [false, true]) {
    await boot(URL_ + '?dev=rest');
    await watchSounds();
    if (injured) await evalJs('cog.state.hp = 30');
    await clickLabel('休息');
    await expectOnlyBattleSounds(...(injured ? [457] : []));
  }
}, async () => true);

await boot(URL_ + '?dev=refine');
await step('卡牌音效：选中精炼预览与拿奖励使用同一选牌声', async () => {
  if (!await waitFor('pick')) throw new Error('精炼列表未打开');
  await watchSounds();
  await clickLabel('pick');
  await expectOnlyBattleSounds(84);
  if (!await S("cog.state.panel.k === 'cardpick' && cog.state.panel.pick !== undefined")) {
    throw new Error('精炼预览未打开');
  }
}, async () => true);

async function waitBattleSamples(...expected) {
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    const samples = await S('__battleSamples');
    if (expected.every((ms) => samples.includes(ms))) return samples;
    await nextFrames();
  }
  throw new Error('战斗动作没有播放预期采样：' + expected.join());
}

await boot(URL_);
await step('配乐：翻页响一次，关闭音乐不静音游戏音效，重新加载保留偏好', async () => {
  await watchSounds();
  await clickLabel('设置');
  await clickLabel('背景音乐');
  await expectOnlyBattleSounds(158);
  await boot(URL_);
  const saved = await evalJs(`import('/src/gfx/battle-audio.ts').then(a => !a.musicEnabled() && a.battleSoundEnabled())`);
  await clickLabel('设置');
  await clickLabel('背景音乐');
  if (!saved) throw new Error('音乐偏好丢失或误关音效');
}, async () => await S('localStorage.getItem("cognirogue.music") === "on"'));

await boot(URL_);
await step('游戏音效：从设置关闭后，战斗和地图都保持静音', async () => {
  await clickLabel('设置');
  await clickLabel('游戏音效');
  try {
    if (await S('localStorage.getItem("cognirogue.impactSound")') !== 'off') {
      throw new Error('静音偏好没有保存');
    }
    await boot(URL_ + '?dev=battle');
    await ensureQuestions();
    await watchBattleSounds('c02');
    await clickCard(0);
    if (!await waitFor('opt')) throw new Error('静音时卡牌没有出题');
    await clickLabel('opt', await S('cog.state.panel.view.answer'));
    if (!await waitReady() || await S('cog.victory().striking || __battleSamples.length !== 0')) {
      throw new Error('打击未结束，或关闭后仍播放音效');
    }
    await boot(URL_ + '?dev=map');
    await watchSounds();
    await clickLabel('node');
    if (!await waitHand()) throw new Error('地图没有进入战斗');
    await expectOnlyBattleSounds();
  } finally {
    await evalJs('localStorage.removeItem("cognirogue.impactSound")');
  }
}, async () => await S('__battleSamples.length === 0'));

await boot(URL_ + '?dev=battle');
await step('基础格挡与敌人防御 → 抬盾、合甲后恢复操作', async () => {
  await evalJs(`cog.state.hand[0] = 'base:guard'`);
  const block = await S('cog.state.block');
  // Sample the pose during the click rather than assuming the click helper returns mid-animation.
  const motion = evalJs(`new Promise((resolve) => {
    const deadline = performance.now() + 12000;
    const tick = () => {
      if (cog.state.block > ${block} && cog.guardPose().hero > 0.5) resolve(true);
      else if (performance.now() >= deadline) resolve(false);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })`);
  await answerCardCorrectly(0);
  if (!await motion) throw new Error('Hero did not raise the book after gaining block');
  await evalJs('cog.enemyAct("def")');
  const deadline = Date.now() + 3500;
  while (!await S('cog.guardPose().enemy > 0.5')) {
    if (Date.now() >= deadline) throw new Error('Enemy did not close its ward panels');
    await nextFrames(1);
  }
  if (!await waitReady()) throw new Error('Defense animation did not release input');
}, async () => await S('cog.guardPose().hero < 0.5 && cog.guardPose().enemy < 0.5'));

await boot(URL_ + '?dev=battle');
await step('双方护盾：等命中后逐帧淡出，回合清除也不瞬间跳变', async () => {
  await evalJs(`Object.assign(cog.state.enemy, { block: 1, dmg: 12, mech: undefined, moves: [{ k: 'atk' }], mv: 0 });
    cog.state.turn = 2; cog.state.block = 1; cog.state.hand[0] = 'base:strike';`);
  if (!await waitHand()) throw new Error('手牌未就绪');
  const wardValue = (side) => S(`cog.wards().${side}`);
  async function waitFull(side) {
    const deadline = Date.now() + 10000;
    while (await wardValue(side) < 1 && Date.now() < deadline) await nextFrames(1);
    if (await wardValue(side) < 1) throw new Error(side + ' 护盾没出现');
  }
  async function verifyRelease(side, action, waitsForHit = true) {
    await waitFull(side);
    const sample = evalJs(`new Promise(resolve => {
      const deadline = performance.now() + 12000;
      const check = [];
      const tick = () => {
        const power = cog.wards().${side};
        const block = ${side === 'hero' ? 'cog.state.block' : 'cog.state.enemy.block'};
        if (!block) check.push(power);
        if ((check.length && power === 0) || performance.now() > deadline) resolve(check);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })`);
    await action();
    const values = await sample;
    if ((waitsForHit && values[0] !== 1) || new Set(values.filter((n) => n > 0 && n < 1)).size < 2 || values.at(-1) !== 0) {
      throw new Error(side + ' 护盾没有保留到命中并逐帧淡出：' + JSON.stringify(values));
    }
  }
  await verifyRelease('enemy', () => answerCardCorrectly(0));
  if (!await waitReady()) throw new Error('打击演出没有结束');
  if (!await waitFor('endturn')) throw new Error('玩家命中后结束回合按钮没有恢复');
  await verifyRelease('hero', () => clickLabel('endturn'));
  if (!await waitReady()) throw new Error('敌人演出没有结束');
  if (!await waitFor('endturn')) throw new Error('新回合发牌后结束回合按钮没有恢复');
  await evalJs(`cog.state.block = 5; cog.state.enemy.moves = [{ k: 'def', v: 0 }];`);
  await verifyRelease('hero', () => clickLabel('endturn'), false);
}, async () => await S('cog.wards().hero === 0 && cog.wards().enemy === 0'));

// 增益是**掉落**，不是牌。掉落面板只有确认按钮，不再有可点击的能力牌、
// 面板出现时它已经在生效列表里（掉落即生效，这一屏只是收据）。
// 这条挂了说明它又退化成"拿进牌组、要自己打出"，或者面板把玩家卡住
// （掉落没有"拒绝"的语义，所以连 × 都不该有）。
await boot(URL_ + '?dev=powerdrop');
await step('增益掉落 → 无卡牌热区、只有「知道了」、掉落即已生效', async () => {
  const st = await S('({ k: cog.state.panel.k, id: cog.state.panel.id, pw: cog.state.powers.slice() })');
  if (st.k !== 'powerdrop') throw new Error('没有打开掉落面板：' + JSON.stringify(st));
  if (st.id !== 'lamp') throw new Error('掉落的不是长明灯：' + st.id);
  // 关键：面板还开着的时候，它就已经在工作了 —— 不是"确认之后才开始生效"
  if (!st.pw.includes('lamp')) throw new Error('面板还开着，长明灯却不在生效列表里：' + st.pw.join(','));
  // 面板上只有"知道了"一个按钮 —— 多出来的那个会是"不要/跳过"这类不该存在的出口
  const labels = await evalJs('cog.hots().filter((h) => h.label && h.label !== "card").map((h) => h.label)');
  if (!labels.includes('知道了')) throw new Error('掉落面板上没有「知道了」：' + labels.join(','));
  if (labels.includes('powerdrop')) throw new Error('掉落面板仍有可点击的能力牌');
  if (labels.some((l) => /跳过|不要/.test(l))) throw new Error('掉落面板上出现了拒绝的出口：' + labels.join(','));
  globalThis.__pwBefore = st.pw.length;
  await pressKey('Enter', 'Enter', 13);
  await pressKey(' ', 'Space', 32);
  if (await S('cog.state.panel.k') !== 'powerdrop') throw new Error('按键确认了掉落');
  await clickLabel('知道了');
  await nextFrames(3);
}, async () => {
  const st = await S('({ k: cog.state.panel.k, pw: cog.state.powers.slice(), n: cog.state.powers.length })');
  if (st.k !== 'none') throw new Error('面板没关掉：' + st.k);
  // 关面板不该改变任何数值：它只是收据
  if (st.n !== globalThis.__pwBefore) throw new Error('关面板把增益数量改了：' + JSON.stringify(st));
  if (!st.pw.includes('lamp')) throw new Error('长明灯没了：' + st.pw.join(','));
  return true;
});

// 藏书：一次往牌组里塞几张随机知识卡。只飘一句「藏书 生效」的话，
// 玩家永远不知道是哪几张 —— 关掉增益面板之后必须把牌面摆出来。
await boot(URL_ + '?dev=powerdrop&id=exlibris');
await step('藏书 → 关掉增益后摆出拿到的牌', async () => {
  await clickLabel('知道了');
  const st = await S(`({
    k: cog.state.panel.k, ids: cog.state.panel.ids, deck: cog.state.deck,
  })`);
  if (st.k !== 'cardget') throw new Error('没有转到牌面，面板是 ' + st.k);
  // 张数由 stage 的 6y 按 BAL.exlibrisCards 钉住；这里只管"摆出来的都真的在牌组里"。
  if (!st.ids.length) throw new Error('面板上一张卡都没有');
  if (!st.ids.every((id) => st.deck.includes(id))) {
    throw new Error('摆出来的卡不在牌组里：' + JSON.stringify(st));
  }
  await clickLabel('知道了');
}, async () => {
  const st = await S('({ k: cog.state.panel.k })');
  if (st.k !== 'none') throw new Error('看过之后面板没收起：' + st.k);
  return true;
});

// 答错作废当前牌，消耗一点体力，但不补格挡或抽牌。
await boot(URL_ + '?dev=battle');
await step('答错 → 失去一点体力，当前牌不生效', async () => {
  if (!await waitHand()) throw new Error('手牌一直没落位');
  const pick = await ensureKnowledge();
  globalThis.__missHand = await evalJs('cog.state.hand.length');
  globalThis.__missStamina = await S('cog.state.stamina');
  globalThis.__missQ = await S('cog.state.qLeft.length');
  globalThis.__missBlk = await S('cog.state.block');
  globalThis.__missDc = await S('cog.state.spentCards.length');
  await clickCard(pick);
  if (!await waitFor('opt')) throw new Error('点牌之后没有出题');
  const wrong = await evalJs(`(() => {
    const v = cog.state.panel.view;
    return { wrong: (v.answer + 1) % v.options.length };
  })()`);
  globalThis.__badBefore = await evalJs('cog.state.runBad');
  await clickLabel('opt', wrong.wrong);
  await continueWrong();
  if (!await waitReady()) throw new Error('答错后没有自动结算');
}, async () => {
  const st = await evalJs(`({
    hand: cog.state.hand.length,
    stamina: cog.state.stamina,
    bad: cog.state.runBad,
    q: cog.state.qLeft.length,
    blk: cog.state.block,
    dc: cog.state.spentCards.length,
  })`);
  // 手牌少一张 = 打出去那手作废了，而且**没有补位** —— 这是这版规则的核心取舍。
  // 弃牌堆 +1 可以断言了：不补抽，就不会出现"抽到同一种把计数冲掉"的飘移。
  const ok = st.hand === globalThis.__missHand - 1
    && st.stamina === globalThis.__missStamina - 1
    && st.bad === globalThis.__badBefore + 1
    && st.q === globalThis.__missQ - 1
    && st.blk === globalThis.__missBlk
    && st.dc === globalThis.__missDc + 1;
  if (!ok) throw new Error('实际状态：' + JSON.stringify(st));
  return true;
});

await boot(URL_ + '?dev=battle');
await step('战斗操作区：顶栏牌组、左右牌堆和右侧回合按钮可用', async () => {
  if (!await waitReady() || !await waitHand()) throw new Error('战斗未就绪');
  const checkControls = (queued) => S(`(() => {
    const { topbar, controls } = cog.battleLayout().hud;
    const find = label => cog.hots().find(h => h.label === label);
    const matches = (label, box) => {
      const h = find(label);
      return h && ['x', 'y', 'w', 'h'].every(k => h[k] === box[k]);
    };
    const { draw, discard, deck, stamina, end, submit } = controls;
    return matches('draw-pile', draw) && matches('discard-pile', discard)
      && matches('deck', deck) && deck.y - topbar.y === 12 && topbar.y + topbar.h - deck.y - deck.h === 12
      && deck.x > topbar.x + topbar.w / 2 && deck.x + deck.w < topbar.x + topbar.w
      && draw.x < topbar.w / 4 && discard.x > 3 * topbar.w / 4 && draw.y === discard.y
      && draw.y - (stamina.y + stamina.r) === 12 && discard.y - (end.y + end.h) === 12
      // 出牌和结束回合共用右下角这一个按钮，同一时刻只该有一个热区。
      && (${queued} ? matches('submit-combo', submit) && !find('endturn')
        : matches('endturn', end) && !find('submit-combo'));
  })()`);
  if (!await checkControls(false)) throw new Error('战斗进场时四角操作区未按新布局呈现');
  await selectCard(0);
  if (!await waitFor('submit-combo') || !await checkControls(true)) throw new Error('选牌后提交连招热区错误');
  await clickLabel('draw-pile');
  if (!await S('cog.state.panel.k === "pile" && cog.state.panel.kind === "draw"')) throw new Error('抽牌堆按钮没有打开牌堆');
  await clickLabel('×');
  if (!await waitFor('discard-pile')) throw new Error('关闭抽牌堆后未回到战斗');
  await clickLabel('discard-pile');
  if (!await S('cog.state.panel.k === "pile" && cog.state.panel.kind === "discard"')) throw new Error('右侧弃牌堆未打开');
  await clickLabel('×');
  if (!await waitFor('deck')) throw new Error('关闭弃牌堆后顶栏牌组未恢复');
  await clickLabel('deck');
  if (!await S('cog.state.panel.k === "deck"')) throw new Error('顶栏牌组按钮未打开');
}, async () => true);

// 同一对牌换序：格挡转伤害，而不是按类别领奖励。
await step('叠盾联动：同一手牌先叠盾多伤，倒序仍正常生效', async () => {
  for (const [ids, dmg] of [
    [['c93', 'c84'], 8],
    [['c84', 'c93'], 0],
  ]) {
    await boot(URL_ + '?dev=battle');
    await ensureQuestions();
    await evalJs(`cog.state.block = 0; cog.state.draw = []; cog.state.discard = [];
      cog.state.hand.splice(0, 2, ...${JSON.stringify(ids)});
      Object.assign(cog.state.enemy, { hp: 999, maxHp: 999, block: 0, mech: undefined });`);
    for (const id of ids) {
      const i = await S(`cog.state.hand.indexOf(${JSON.stringify(id)})`);
      if (i < 0) throw new Error('第一手漏抽联动牌 ' + id);
      await selectCard(i);
    }
    if (!await waitHand()) throw new Error('队列没有落位');
    const card = await S('cog.battleLayout().cards.find(c => c.order === 1)');
    const point = await S(`cog.toScreen(${card.x}, ${card.y})`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await nextFrames(2);
    const hover = await S('cog.battleLayout().hud.tooltip');
    if (hover) {
      throw new Error('排队牌不应显示组合预估或重复牌面说明：' + JSON.stringify(hover));
    }
    await clickLabel('submit-combo');
    for (const _ of ids) {
      if (!await waitFor('opt')) throw new Error('队列有牌没有出题');
      if (!await S('cog.state.enemy.hp === 999 && cog.state.block === 0')) {
        throw new Error('尚未答完整组，牌提前结算了');
      }
      await clickLabel('opt', await S('cog.state.panel.view.answer'));
    }
    if (!await waitReady() || !await S(`cog.state.enemy.hp === ${999 - dmg} && cog.state.block === 8`)) {
      throw new Error('没有按实际牌序结算：' + ids.join(' → '));
    }
  }
}, async () => true);

await boot(URL_ + '?dev=synergy');
await step('卡面数字：多段、倍率和追加次数独立高亮', async () => {
  await evalJs("cog.state.hand = ['c94', 'c85', 'c97', 'c93', 'c89', 'c22']");
  if (!await waitHand()) throw new Error('手牌未落位');
  const observed = await evalJs(`(async () => {
    const { C } = await import('/src/gfx/theme.ts');
    const ctx = document.querySelector('#game').getContext('2d');
    const fillText = ctx.fillText;
    const text = [];
    ctx.fillText = function (value, ...args) {
      text.push([value, this.fillStyle, this.font]);
      return fillText.call(this, value, ...args);
    };
    try {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    } finally {
      ctx.fillText = fillText;
    }
    const want = [
      ['3×5', C.numDmg], ['×2', C.numRule], ['+1', C.numRule], ['+2', C.numRule],
      ['8', C.numBlk], ['1', C.numDraw], ['6', C.numHeal], ['2', C.numCost],
    ];
    return want.filter(([value, color]) => !text.some(([v, c, f]) =>
      v === value && c === color && (f.startsWith('bold ') || f.startsWith('700 '))))
      .map(([v]) => v);
  })()`);
  if (observed.length) throw new Error('数值缺少高亮：' + observed.join('、'));
}, async () => true);

await boot(URL_ + '?dev=synergy');
await step('蓄势联动：五页飞刃实际发动时显示 6×6，排队时不揭示', async () => {
  await ensureQuestions();
  const ids = ['c85', 'c97', 'c93', 'c94'];
  for (const id of ids) await selectCard(await S(`cog.state.hand.indexOf('${id}')`));
  if (!await waitHand()) throw new Error('队列未落位');
  const card = await S('cog.battleLayout().cards.find(c => c.order === 3)');
  const point = await S(`cog.toScreen(${card.x}, ${card.y})`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await nextFrames(2);
  const hover = await S('cog.battleLayout().hud.tooltip');
  if (hover) {
    throw new Error('队列悬停不应显示倍率、段数预估：' + JSON.stringify(hover));
  }
  const face = await captureComboFace('c94', async () => {
    await clickLabel('submit-combo');
    for (const _ of ids) {
      if (!await waitFor('opt')) throw new Error('连招中缺题');
      if (!await S('cog.state.block === 0 && cog.state.enemy.hp === 999 && cog.state.combo.cards.every(c => !c.applied)')) {
        throw new Error('尚在答题就显示或结算了联动');
      }
      await clickLabel('opt', await S('cog.state.panel.view.answer'));
    }
    if (!await waitReady() || !await S('cog.state.enemy.hp === 963 && cog.state.block === 8 && !cog.state.nextBoost')) {
      throw new Error('叠加联动错误，没有打出 36 点或结算状态不正确');
    }
  });
  if (!face.includes('6×6') || face.includes('3×5')) {
    throw new Error('发动时卡面没有显示实际数值：' + face.join('、'));
  }
}, async () => true);

/** 记录目标牌发动期间实际画出的文字，而不只检查核心状态。 */
async function captureComboFace(id, run) {
  await evalJs(`(() => {
    const ctx = document.querySelector('#game').getContext('2d');
    const original = ctx.fillText;
    const seen = new Set();
    ctx.fillText = function (value, ...args) {
      const line = cog.state.combo;
      if (line?.phase === 'effect' && line.cards[line.at]?.id === ${JSON.stringify(id)}) seen.add(value);
      return original.call(this, value, ...args);
    };
    window.__finishComboFace = () => { ctx.fillText = original; return [...seen]; };
  })()`);
  let text;
  try { await run(); }
  finally { text = await S('window.__finishComboFace()'); }
  return text;
}

await boot(URL_ + '?dev=synergy');
await step('发动数值：续火答错时，五页飞刃实战显示 3×6', async () => {
  await ensureQuestions();
  const ids = ['c85', 'c97', 'c94'];
  for (const id of ids) await selectCard(await S(`cog.state.hand.indexOf('${id}')`));
  const face = await captureComboFace('c94', async () => {
    await clickLabel('submit-combo');
    for (const [i] of ids.entries()) {
      if (!await waitFor('opt')) throw new Error('连招中缺题');
      const view = await S('cog.state.panel.view');
      await clickLabel('opt', i === 0 ? (view.answer + 1) % view.options.length : view.answer);
      if (i === 0) await continueWrong();
    }
    if (!await waitReady() || await S('cog.state.enemy.hp') !== 981) throw new Error('答错的续火仍然增伤');
  });
  if (!face.includes('3×6') || face.includes('6×6') || face.includes('3×5')) {
    throw new Error('发动牌还在用基础值或全对预估：' + face.join('、'));
  }
}, async () => true);

await boot(URL_ + '?dev=links');
await step('架盾联动：格挡和攻击分别兑现，攻击不吃掉格挡倍率', async () => {
  await ensureQuestions();
  const ids = ['c00', 'c85', 'c02', 'c96'];
  await evalJs(`cog.state.hand = ${JSON.stringify(ids)}; cog.state.powers = [];
    cog.state.block = 0; Object.assign(cog.state.enemy, { hp: 999, maxHp: 999, block: 5, mech: undefined });`);
  for (const id of ids) await selectCard(await S(`cog.state.hand.indexOf('${id}')`));
  if (!await waitHand()) throw new Error('队列未落位');
  const face = await captureComboFace('c96', async () => {
    await clickLabel('submit-combo');
    for (const _ of ids) {
      if (!await waitFor('opt')) throw new Error('连招中缺题');
      await clickLabel('opt', await S('cog.state.panel.view.answer'));
    }
    if (!await waitReady() || !await S('cog.state.enemy.hp === 988 && cog.state.enemy.block === 0 && cog.state.block === 32 && !cog.state.nextBoost')) {
      throw new Error('攻击应造成 16 伤（5 挡抵消），格挡应翻倍为 32');
    }
  });
  if (!face.includes('32')) {
    throw new Error('发动时格挡仍显示基础值：' + face.join('、'));
  }
}, async () => true);

await boot(URL_ + '?dev=links');
await step('战斗说明只在悬停时显示，待出牌不挡点击，排队后可直接撤回或答题', async () => {
  const move = async (x, y) => {
    const point = await S(`cog.toScreen(${x}, ${y})`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await nextFrames(2);
    return S('cog.battleLayout().hud.tooltip');
  };
  if (!await waitHand() || !await waitReady()) throw new Error('战斗未就绪');
  const { controls, queue } = (await S('cog.battleLayout()')).hud;
  if (await move(queue.x, 440)) throw new Error('没有悬停仍显示说明');
  const endHint = await move(controls.end.x + 20, controls.end.y + 20);
  if (endHint?.title || !endHint?.detail.includes('敌人行动')) throw new Error('结束回合只应提示操作后果');
  if (await move(queue.x, queue.y) || await S(`cog.probe(${queue.x}, ${queue.y})`)) {
    throw new Error('空出牌区出现悬停提示或点击热区');
  }
  const pile = await move(controls.draw.x + 20, controls.draw.y + 20);
  const stamina = await move(controls.stamina.x, controls.stamina.y);
  if (pile?.title !== '抽牌堆' || stamina?.title !== '体力' || await move(queue.x, 440)) {
    throw new Error('牌堆、体力说明没有按悬停出现和消失');
  }
  const first = await S('cog.battleLayout().cards[0]');
  const handHint = await move(first.x - first.w / 2 + 24, first.y - first.h / 2 + 42);
  if (handHint) throw new Error('手牌上不应出现重复牌面说明：' + JSON.stringify(handHint));
  await selectCard(0);
  if (!await waitHand() || !await waitFor('submit-combo')) throw new Error('选牌后缺少答题入口');
  const queued = await S('cog.battleLayout().cards[0]');
  if (await move(queue.x, queue.y)) throw new Error('排队牌悬停不应弹出额外说明');
  const preview = await S('cog.battleLayout().cards[0]');
  const foot = preview.y + preview.h / 2 - 6;
  if (foot <= queued.y + queued.h / 2) throw new Error('队列牌没有向下展开');
  if (await move(queue.x, foot)) throw new Error('展开部分不应弹出额外说明');
  if (!await S(`cog.probe(${queue.x}, ${foot})?.idx === 0`)) throw new Error('展开部分没有维持撤回热区');
  await clickLogical(queue.x, foot);
  if (!await waitGone('submit-combo') || !await S('cog.state.selected.length === 0')) throw new Error('点击队列卡没有撤回');
  await selectCard(0);
  await clickLabel('submit-combo');
  if (!await waitFor('opt') || !await S('cog.state.panel.k === "question" && !cog.battleLayout().hud.tooltip')) {
    throw new Error('无法进入答题，或答题时仍残留战斗提示');
  }
}, async () => true);

await boot(URL_ + '?dev=battle');
await step('八张手牌：底部扇形、逐张上浮到同一高度，外侧牌仍能点击', async () => {
  await evalJs(`cog.state.hand = Array(8).fill('base:guard'); cog.state.block = cog.state.enemy.block = 6`);
  const move = async (x, y) => {
    const p = await S(`cog.toScreen(${x}, ${y})`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p });
    await nextFrames(2);
  };
  await move(800, 400);
  if (!await waitReady() || !await waitHand()) throw new Error('八张手牌尚未就绪');
  const { cards, heroX, hud: { hpTop, hpY, status } } = await S('cog.battleLayout()');
  const left = cards[0], middle = cards[3], right = cards.at(-1);
  if (cards.length !== 8 || !(left.rotation < -0.1 && right.rotation > 0.1)
      || Math.abs(left.y - right.y) > 1 || left.y - middle.y < 25) {
    throw new Error('手牌没有在底部对称扇开：' + JSON.stringify(cards));
  }
  if (!await S('cog.hots().filter(h => h.label === "card").every(h => h.y + h.h <= 900.01)')) {
    throw new Error('手牌热区溢出了底部画幅');
  }
  const topOf = ({ y, w, h, rotation }) => y - (w * Math.abs(Math.sin(rotation)) + h * Math.cos(rotation)) / 2;
  if (cards.some(card => topOf(card) < 2 * hpY - hpTop + 8)) throw new Error('静止手牌遮住血条');
  if (cards.some(card => card.y + card.h / 2 <= 900)) throw new Error('未选中手牌没有收进画幅底部');
  // 横扫所有槽位。两侧起点低，需要比中间牌多抬一些才能到同一高度。
  let focusY;
  for (const [i, home] of cards.entries()) {
    await move(home.x, home.y);
    if (!await waitAnimation(`cog.battleLayout().cards[${i}].rotation === 0`)) throw new Error(`第 ${i + 1} 张牌没有转正`);
    const shown = await S('cog.battleLayout().cards');
    const pose = shown[i];
    focusY ??= pose.y;
    if (pose.x !== home.x || home.y - pose.y < 60 || Math.abs(pose.y - focusY) > 0.5 || Math.abs(pose.w / home.w - 1.3) > 0.005) {
      throw new Error(`第 ${i + 1} 张悬停牌的高度或缩放不一致：${JSON.stringify(pose)}`);
    }
    if ((i === 0 && shown[1].x <= cards[1].x) || (i === 7 && shown[6].x >= cards[6].x)) {
      throw new Error('相邻手牌没有给放大的牌让位');
    }
    if (topOf(pose) < status.y + status.size / 2 + 8 || pose.y + pose.h / 2 > 900) {
      throw new Error('悬停牌遮住了状态或牌底被裁切：' + JSON.stringify(pose));
    }
    if (i === 0) {
      const x = heroX + status.dx;
      await move(x, status.y);
      if (!await S('cog.battleLayout().hud.tooltip')) {
        throw new Error('从左侧手牌移至护盾图标时没有显示状态提示');
      }
    }
    if (home === middle) {
      const blankY = 897;
      await move(middle.x, blankY);
      if (await S(`cog.probe(${middle.x}, ${blankY})?.label === 'card'`)) throw new Error('手牌下方空白处仍然可以选牌');
    }
  }
  await move(800, 400);
  if (!await waitAnimation(`cog.battleLayout().cards.every((c, i) => {
    const home = ${JSON.stringify(cards)}[i];
    return c.x === home.x && c.y === home.y && c.w === home.w && c.rotation === home.rotation;
  })`)) throw new Error('移开鼠标后，手牌没有恢复原来的扇形');
  await selectCard(0);
  await selectCard(7);
  if (!await S('cog.state.selected.join() === "0,7"')) throw new Error('两侧手牌的实际选中顺序错误');
}, async () => true);

await boot(URL_ + '?dev=battle');
await step('战斗 HUD：左上增益、护盾蓝边、状态层数随值更新，悬停才显示说明', async () => {
  if (!await waitReady()) throw new Error('战斗画面没有解锁');
  const layout = await S('cog.battleLayout()');
  const { power, status, hpY, hpTop, topbar } = layout.hud;
  const move = async (x, y) => {
    const point = await S(`cog.toScreen(${x}, ${y})`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await nextFrames(2);
    return S('cog.battleLayout().hud.tooltip');
  };
  if (!await S("cog.state.mode === 'study' && cog.state.powers.join() === 'syllabus,paperweight'")
      || (await move(power.x, power.y))?.title !== '课表') {
    throw new Error('默认战斗预览未展示学习模式的初始增益');
  }
  await evalJs(`Object.assign(cog.state, { block: 10, powers: ['lamp'] });
    Object.assign(cog.state.enemy, { block: 7, mech: 'thorns', dmg: cog.state.enemy.baseDmg + 4 })`);
  await nextFrames(2);
  const blueFrame = (cx) => S(`(async () => {
    // 半透明护盾光的 RGB 不能当作屏幕上的颜色；取合成后的像素。
    const { VW, VH } = await import('/src/gfx/canvas.ts');
    const captureFrame = cog.capture;
    const canvas = document.createElement('canvas');
    canvas.width = VW;
    canvas.height = VH;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    captureFrame(ctx);
    const x = Math.floor(${cx});
    const y = Math.floor(${hpTop - 2});
    const pixels = ctx.getImageData(x, y - 2, 1, 5).data;
    return [0, 4, 8, 12, 16].some(i => pixels[i + 2] > 170 && pixels[i + 2] > pixels[i] + 32);
  })()`);
  if (power.x >= 100 || power.y <= topbar.y + topbar.h || power.y >= topbar.y + topbar.h + 60
      || (await move(power.x, power.y))?.title !== '长明灯') {
    throw new Error('增益没有在左上角正常悬停');
  }
  if (status.y <= hpY || !await blueFrame(layout.heroX) || !await blueFrame(layout.enemyX)) {
    throw new Error('有格挡时双方血量条没有蓝色外圈，或图标不在血条下方');
  }
  const player = await move(layout.heroX + status.dx, status.y);
  const enemy = await move(layout.enemyX + status.dx, status.y);
  const thorns = await move(layout.enemyX + status.dx + status.step, status.y);
  const buff = await move(layout.enemyX + status.dx + status.step * 2, status.y);
  if (player?.title !== '护盾' || player.layers !== 10 || enemy?.title !== '护盾' || enemy.layers !== 7
      || thorns?.title !== '反伤' || buff?.title !== '强化' || buff.layers !== 4) {
    throw new Error('状态图标或层数错误：' + JSON.stringify({ player, enemy, thorns, buff }));
  }
  await evalJs('cog.state.block = 0; cog.state.enemy.block = 0');
  await nextFrames(2);
  if (await blueFrame(layout.heroX) || await blueFrame(layout.enemyX)
      || await move(layout.heroX + status.dx, status.y)
      || (await move(layout.enemyX + status.dx, status.y))?.title !== '反伤'
      || await move(layout.axis, hpY)) {
    throw new Error('护盾耗尽后边框或图标未消失，或说明不是仅悬停显示');
  }
}, async () => true);

await boot(URL_ + '?dev=battle');
await step('战斗顶栏：重答不重复计覆盖，作答详情分开查看错题和答对记录且不推进战斗', async () => {
  await evalJs(`(() => {
    const G = cog.state;
    const [a, b, c] = G.runQuestions;
    [a, b, c].forEach((q, i) => Object.assign(q, {
      q: ['第一道题', '第二道题', '第三道题'][i], options: ['正确选项', '错误选项'], answer: 0,
      noShuffle: false, explain: '作答解析示例',
    }));
    G.qLeft = [a, c, b, a];
    G.hand = Array(5).fill('base:guard');
  })()`);
  const assertTopbar = async () => {
    if (!await S(`(async () => {
      // 顶栏底色跟着色板走，不写死像素：换色板时这里不会悄悄变红。
      const { ARCHIVE } = await import('/src/gfx/theme.ts');
      const want = [1, 3, 5].map(i => parseInt(ARCHIVE.panel.slice(i, i + 2), 16)).join();
      const { topbar, power } = cog.battleLayout().hud;
      const canvas = document.querySelector('#game');
      const ctx = canvas.getContext('2d');
      const box = canvas.getBoundingClientRect();
      const { viewport } = await import('/src/gfx/canvas.ts');
      const panelAt = (cx, cy) => {
          const p = cog.toScreen(cx, cy);
          const x = Math.floor((p.x - box.left) * canvas.width / box.width);
          const y = Math.floor((p.y - box.top) * canvas.height / box.height);
          return ctx.getImageData(x, y, 1, 1).data.slice(0, 3).join() === want;
      };
      const center = topbar.x + topbar.w / 2;
      const sampleY = topbar.y + 5;
      return topbar.x === viewport.x && topbar.y === viewport.y && topbar.w === viewport.w
        && power.y > topbar.y + topbar.h
        && [topbar.x + 8, center, topbar.x + topbar.w - 8].every(x => panelAt(x, sampleY));
    })()`)) throw new Error('进度栏外边距或底色错误');
  };
  const assertProgress = async (answered) => {
    const { total, progress } = await S('({ total: cog.state.runQuestions.length, progress: cog.battleLayout().hud.progress })');
    if (total < 3 || progress.floor !== 1 || progress.answered !== answered || progress.unanswered !== total - answered) {
      throw new Error('战斗进度统计错误：' + JSON.stringify({ total, progress, expected: answered }));
    }
  };
  await assertProgress(0);
  await assertTopbar();
  if (!await waitGone('本局错题')) throw new Error('无作答时不应有详情热区');
  const views = [];
  for (const idx of [0, 1, 2, 3]) await selectCard(idx);
  await clickLabel('submit-combo');
  for (const [right, before, after] of [[false, 0, 1], [true, 1, 2], [false, 2, 3], [true, 3, 3]]) {
    if (!await waitFor('opt')) throw new Error('没有显示进度测试题');
    await assertTopbar();
    if (!await S(`(() => {
      const { topbar } = cog.battleLayout().hud;
      return cog.quiz().geom.y > topbar.y + topbar.h
        && !cog.hots().some(h => ['本局错题', '本局答对', 'draw-pile', 'discard-pile', 'deck', 'endturn', 'submit-combo'].includes(h.label));
    })()`)) {
      throw new Error('答题面板覆盖顶栏，或答题期间仍可看记录或操作底栏');
    }
    await assertProgress(before);
    const view = await S('cog.state.panel.view');
    views.push(view);
    await clickLabel('opt', right ? view.answer : (view.answer + 1) % view.options.length);
    if (!right) await continueWrong();
    if (!await waitAnimation(`cog.state.runAnswers.length === ${before + 1}`)) throw new Error('作答未提交');
    await assertProgress(after);
  }
  if (!await waitGone('本局错题')) throw new Error('结算演出期间仍可查看作答详情');
  if ((await readAnswerPaint()).some(row => row.value === '→')) throw new Error('战场上仍有长选项纠错条');
  if (!await waitReady()) throw new Error('进度测试后战斗没有解锁');
  // 确认同步确实移除了待上传事件，详情仍可完整回看。
  const synced = await evalJs(`(async () => {
    const m = await import('/src/core/library/index.ts');
    const { runId, runBankId } = cog.state;
    const deadline = Date.now() + 8000;
    while (m.pendingAnswerEvents().some(row => row.runId === runId) && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 100));
    const records = (await m.remoteAnswerRun(runBankId, runId))?.reverse();
    return records?.length === 4 && records.every((row, i) =>
      row.optionOrder?.join() === cog.state.runAnswers[i].optionOrder.join())
      && !m.pendingAnswerEvents().some(row => row.runId === runId);
  })()`);
  if (!synced) throw new Error('测试作答还未同步到服务');
  await selectCard(0);
  const battleState = `(() => {
    const { turn, hand, selected, stamina, hp, block, enemy } = cog.state;
    return JSON.stringify({ turn, hand, selected, stamina, hp, block, enemy });
  })()`;
  const before = await S(battleState);
  if (!await waitFor('本局错题')) throw new Error('本局错题未开放点击');
  await clickLabel('本局错题');
  if (!await waitFor('作答详情窗口') || !await waitGone('本局错题') || !await waitGone('submit-combo')) {
    throw new Error('详情窗口未打开，或仍可操作战斗');
  }
  for (const [click, page, i, title, right] of [
    [null, '1 / 1', 2, '第三道题', false],
    ['查看答对', '第 2 / 2 次作答', 3, '第一道题', true],
    ['上一次作答', '第 1 / 2 次作答', 0, '第一道题', false],
    ['下一次作答', '第 2 / 2 次作答', 3, '第一道题', true],
    ['下一题', '2 / 2', 1, '第二道题', true],
  ]) {
    if (click) await clickLabel(click);
    const painted = await waitAnswerPaint(page);
    if (![title, right ? '答对' : '答错', '本局答错 1 次'].every(value => painted.some(row => row.value === value))
      || painted.some(row => row.value === '作答解析示例')) {
      throw new Error(`作答详情第 ${i + 1} 次的顺序、判定或说明不正确`);
    }
    verifyAnswerOption(painted, right ? '正确答案 · 你的选择' : '正确答案', '正确选项');
    if (!right) verifyAnswerOption(painted, '你的选择', '错误选项');
    views[i].options.forEach((value, position) => verifyAnswerOption(painted, value, String.fromCharCode(65 + position)));
  }
  await clickLabel('上一题');
  await waitAnswerPaint('1 / 2');
  await pressKey('Enter', 'Enter', 13);
  if (await S('cog.state.panel.k') !== 'answer-review') throw new Error('回车键穿透详情窗口');
  await clickLabel('×');
  if (!await waitFor('本局错题') || before !== await S(battleState)) throw new Error('关闭窗口改变了战斗状态');
  await clickLabel('本局答对');
  await waitAnswerPaint('1 / 2');
  await clickLabel('查看第2题');
  await waitAnswerPaint('2 / 2');
  await clickLabel('查看错题');
  await waitAnswerPaint('1 / 1');
  if (!await waitGone('查看第2题')) throw new Error('已改对的题仍在错题列表');
  if (!await waitFor('×')) throw new Error('再次打开后没有关闭按钮');
  await clickLabel('×');
  if (!await waitFor('本局错题') || before !== await S(battleState)) throw new Error('点击关闭没有返回同一战斗');
}, async () => true);

await boot(URL_ + '?dev=battle');
await step('连招叠牌：卡牌飞到上方时缩小，双方立绘尺寸固定，点露边撤回', async () => {
  await ensureQuestions();
  await evalJs("cog.state.hand = ['base:strike', 'base:guard', 'base:strike']");
  const sampleMove = async (idx, picked) => {
    await evalJs(`(() => {
      const frames = window.__queueFrames = [];
      const tick = () => {
        const layout = cog.battleLayout();
        const card = layout.cards[${idx}];
        const selected = cog.state.selected.includes(${idx});
        frames.push({ ...card, creatureScale: layout.creatureScale });
        if (frames.length < 240 && (selected !== ${picked} || card.moving)) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })()`);
    await selectCard(idx);
    // 移出手牌，排除悬停放大对牌位的影响。
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await S('cog.toScreen(800, 440)') });
    if (!await waitHand()) throw new Error('叠牌动画没有结束');
    return S('window.__queueFrames');
  };
  if (!await waitHand()) throw new Error('手牌没有停稳');
  const frames = await sampleMove(2, true);
  const start = frames.findLast((f) => f.order < 0);
  const end = frames.at(-1);
  if (!start || end.y >= 250 || start.y < 600
      || end.w > start.w * 0.6 || end.h > start.h * 0.6
      || Math.abs(end.w / end.h - start.w / start.h) > 0.001
      || !frames.some((f) => f.moving && f.y < start.y && f.y > end.y && f.w < start.w && f.w > end.w)
      || start.creatureScale !== 0.55 || frames.some((f) => f.creatureScale !== start.creatureScale)) {
    throw new Error('没有边缩小边飞到上方出牌区，或人物立绘在变大变小');
  }
  const hand = await S('cog.battleLayout()');
  const rest = hand.cards.filter((f) => f.order < 0);
  if (rest.length !== 2 || Math.abs((rest[0].x + rest[1].x) / 2 - hand.axis) > 1
      || rest[1].x <= rest[0].x || rest[1].x - rest[0].x > rest[0].w) {
    throw new Error('点选后剩余手牌没有收拢居中');
  }
  await selectCard(0);
  await selectCard(1);
  if (!await waitHand()) throw new Error('叠牌没有停稳');
  const stack = await S('cog.battleLayout().cards.toSorted((a, b) => a.order - b.order)');
  if (stack.map((f) => f.idx).join() !== '2,0,1' || stack.some((f, i) =>
    i > 0 && !(f.x > stack[i - 1].x && f.x - stack[i - 1].x < f.w))) {
    throw new Error('实体牌没有按点击顺序叠放：' + JSON.stringify(stack));
  }
  const [left, mid, right] = stack;
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await S(`cog.toScreen(${mid.x}, ${mid.y})`) });
  await nextFrames(16);
  const preview = await S('cog.battleLayout().cards');
  const expanded = preview[mid.idx];
  if (expanded.focused || expanded.w < mid.w * 1.45 || Math.abs(expanded.y - expanded.h / 2 - (mid.y - mid.h / 2)) > 1
      || preview[left.idx].x >= left.x || preview[right.idx].x <= right.x
      || !await S(`cog.probe(${expanded.x + expanded.w / 2 - 5}, ${expanded.y})?.idx === ${mid.idx}`)) {
    throw new Error('队列预览没有置顶向下展开，或两侧牌未让位');
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await S('cog.toScreen(800, 440)') });
  await nextFrames(32);
  const reset = await S('cog.battleLayout().cards');
  if (stack.some(c => Math.abs(reset[c.idx].x - c.x) > 1 || Math.abs(reset[c.idx].w - c.w) > 1)) {
    throw new Error('移出队列后预览没有复位');
  }
  const back = await sampleMove(2, false);
  if (!back.some((f) => f.moving && f.y > 400 && f.y < 600 && f.w > end.w)
      || back.at(-1).y < 600 || !await S('cog.state.selected.join() === "0,1"')) {
    throw new Error('没有从露边撤回正确的副本，或剩余顺序被打乱');
  }
}, () => true);

await boot(URL_ + '?dev=battle');
await step('五牌连招：每题即时判定，只保留对牌依次行动', async () => {
  await ensureQuestions();
  await evalJs(`Object.assign(cog.state, {
    hand: ['base:guard', 'base:strike', 'base:guard', 'base:strike', 'base:strike'],
    powers: [],
  }); Object.assign(cog.state.enemy, { hp: 999, block: 0, mech: undefined })`);
  const slots = [3, 1, 0, 2, 4];
  for (const idx of slots) await selectCard(idx);
  if (!await waitHand()) throw new Error('叠牌没有停稳');
  const layout = await S('cog.battleLayout()');
  const stack = layout.cards.toSorted((a, b) => a.order - b.order);
  if (Math.abs((stack[0].x + stack.at(-1).x) / 2 - layout.axis) > 1
      || (layout.heroX + layout.enemyX) / 2 !== layout.axis
      || stack.some((c) => c.y !== stack[0].y)) {
    throw new Error('队列与双方立绘没有沿中轴对齐：' + JSON.stringify(layout));
  }
  if (await S('cog.state.panel.k') !== 'none') throw new Error('确认前不应出题');
  const snapshot = `({ hp: cog.state.enemy.hp, block: cog.state.block, stamina: cog.state.stamina,
    hand: cog.state.hand, spent: cog.state.spentCards.length, turn: cog.state.turn, move: cog.state.enemy.mv })`;
  const before = await S(snapshot);
  await watchSounds();
  await clickLabel('submit-combo');

  const expected = ['right', 'right', 'wrong', 'right', 'wrong'];
  for (let i = 0; i < expected.length; i++) {
    if (!await waitFor('opt')) throw new Error('没有显示题目 ' + i);
    const q = await S('({ idx: cog.state.panel.idx, phase: cog.state.combo.phase, entry: cog.quiz().entry })');
    if (q.phase !== 'answer' || q.idx !== slots[i]) {
      throw new Error('题目顺序不对：' + JSON.stringify(q));
    }
    const previous = expected.slice(0, i);
    const stamina = before.stamina - previous.filter(result => result === 'wrong').length;
    if (JSON.stringify(await S(snapshot)) !== JSON.stringify({ ...before, stamina })
        || await S('cog.fx().discard > 0 || cog.battleLayout().cards.some(c => c.stamp)')) {
      throw new Error('答题期间扣体力异常、提前盖章、执行效果或弃牌');
    }
    if (i === expected.length - 1) await evalJs(`(() => {
      const trace = window.__comboReplay = [];
      const deadline = performance.now() + 14000;
      const tick = () => {
        const line = cog.state.combo;
        if (!line || performance.now() >= deadline) return;
        if (line.phase !== 'answer') {
          const queue = cog.battleLayout().cards.filter(c => c.order >= 0).sort((a, b) => a.order - b.order);
          const play = { ...${snapshot}, phase: line.phase, at: line.at, locked: cog.locked(),
            fx: cog.fx().discard, queue: queue.map(c => c.idx), stamps: queue.map(c => c.stamp ?? '-'),
            focused: queue.filter(c => c.focused).map(c => c.idx),
            enlarged: queue.filter(c => c.w > ${stack[0].w * 1.2}).map(c => c.idx),
            result: line.cards[line.at]?.result };
          trace.push(play);
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })()`);
    const v = await S('cog.state.panel.view');
    await clickLabel('opt', expected[i] === 'right' ? v.answer : (v.answer + 1) % v.options.length);
    if (expected[i] === 'wrong') await continueWrong();
  }

  if (!await waitReady()) throw new Error('连招没有自动结算完');
  const cues = await S('__verdictSamples');
  if (cues.length !== expected.length || cues.some((cue, i) =>
    cue.phase !== 'stamp' || cue.at !== i || cue.ms !== (expected[i] === 'right' ? VERDICT_RIGHT_MS : VERDICT_WRONG_MS))) {
    throw new Error('判定音效没有跟随对错盖章逐张播放：' + JSON.stringify(cues));
  }
  const frames = await S('window.__comboReplay');
  const verdicts = frames.filter((f, i) => f.phase === 'stamp'
    && (i === 0 || frames[i - 1].at !== f.at || frames[i - 1].phase !== f.phase));
  const actions = frames.filter((f) => f.phase === 'effect' && f.at >= 0);
  const resolved = [0, 1, 3].map((i) => actions.findLast((f) => f.at === i));
  const sweep = frames.filter((f) => f.phase === 'discard');
  if (verdicts.map((f) => f.result).join() !== expected.join()
      || verdicts.some((f, i) => f.stamps.join() !== expected.map((v, j) => j <= i ? v : '-').join())
      || frames.findIndex((f) => f.phase === 'filter') <= frames.lastIndexOf(verdicts.at(-1))
      || frames.findIndex((f) => f.phase === 'effect') <= frames.findLastIndex((f) => f.phase === 'stamp')
      || !frames.some((f) => f.phase === 'filter' && f.fx === 2)
      || [...new Set(actions.map((f) => f.at))].join() !== '0,1,3'
      || resolved.some((f) => !f)
      || actions.some((f) => f.queue.join() !== '3,1,2')
      || frames.some(f => f.phase !== 'stamp' && f.stamps.some(mark => mark !== '-'))
      || frames.some((f) => !f.locked || (f.phase === 'stamp' && f.fx > 0))
      || !sweep.some((f) => f.fx === 3 && f.hand.length === 0 && f.spent === before.spent + 5)) {
    throw new Error('盖章、结算和整组弃牌的次序不符：' + JSON.stringify({ verdicts, resolved, sweep: sweep[0] }));
  }
  if (frames.some((f) => (f.phase === 'stamp' || f.phase === 'filter') && (f.focused.length || f.enlarged.length))
      || resolved.some((f) => f.focused.join() !== String(slots[f.at]) || f.enlarged.join() !== f.focused.join())) {
    throw new Error('只有当前生效的牌应该放大并高亮：' + JSON.stringify({ verdicts, resolved }));
  }
  if (frames.some((f) => (f.phase === 'stamp' || f.phase === 'filter')
        && (f.hp !== before.hp || f.block !== before.block || f.stamina !== before.stamina - 2))
      || resolved[0].hp >= before.hp || resolved[1].hp >= resolved[0].hp
      || resolved[2].hp !== resolved[1].hp || resolved[2].block <= before.block
      || !sweep.every((f) => f.hp === resolved[2].hp && f.block === resolved[2].block && f.stamina === before.stamina - 2)) {
    throw new Error('有错牌发动，或正确的牌没有按顺序生效：' + JSON.stringify(resolved));
  }
  const after = await S(snapshot);
  if (after.hand.length || after.turn !== before.turn || after.move !== before.move) {
    throw new Error('手牌打空后应留在当前回合，敌人不行动：' + JSON.stringify(after));
  }
}, async () => true);

await step('手牌打空 → 按键不推进，点击结束回合才让敌人行动', async () => {
  const turn = await S('cog.state.turn');
  const move = await S('cog.state.enemy.mv');
  if (!await waitFor('endturn')) throw new Error('连招收尾后没有恢复结束回合');
  await pressKey('Enter', 'Enter', 13);
  await pressKey(' ', 'Space', 32);
  await nextFrames(4);
  if (!await S(`cog.state.turn === ${turn} && cog.state.enemy.mv === ${move}`)) {
    throw new Error('按键结束了回合');
  }
  await clickLabel('endturn');
  if (!await waitReady()) throw new Error('敌方回合未结算完');
  if (!await S(`cog.state.turn === ${turn + 1} && cog.state.enemy.mv === ${move + 1}`)) {
    throw new Error('手动结束后应恰好推进一个回合');
  }
}, async () => true);

await boot(URL_ + '?dev=battle');
await step('体力耗尽 → 跳过剩余题，等手动结束；敌人只在点击后行动', async () => {
  await ensureQuestions();
  await evalJs("cog.state.hand = ['base:guard', 'base:strike']; cog.state.powers = []; cog.state.enemy.moves = [{ k: 'def', v: 3 }]; cog.state.enemy.mech = undefined; cog.state.stamina = 1");
  await selectCard(0);
  await selectCard(1);
  if (!await waitFor('submit-combo')) throw new Error('没有提交按钮');
  await clickLabel('submit-combo');
  if (!await waitFor('opt')) throw new Error('提交后没有出题');
  const snapshot = `({ picked: JSON.stringify(cog.state.qPicked), bad: cog.state.runBad, turn: cog.state.turn,
    move: cog.state.enemy.mv, stamina: cog.state.stamina, hand: cog.state.hand.length, combo: cog.state.combo })`;
  const before = await S(snapshot);
  await clickLabel('opt', await S('(cog.state.panel.view.answer + 1) % cog.state.panel.view.options.length'));
  await continueWrong();
  if (!await waitAnimation('cog.state.combo?.cards[1].result === "skipped" && cog.state.panel.k === "none"')) {
    throw new Error('体力不足时没有跳过剩余牌');
  }
  if (!await waitReady() || !await waitFor('endturn')) throw new Error('结算后没有恢复结束回合按钮');
  const after = await S(snapshot);
  if (after.picked !== before.picked || after.bad !== before.bad + 1
      || after.turn !== before.turn || after.move !== before.move || after.stamina !== 0 || after.hand || after.combo) {
    throw new Error('耗尽后应跳过余题并留在当前回合：' + JSON.stringify(after));
  }
  await clickLabel('endturn');
  if (!await waitReady() || !await S(`cog.state.turn === ${before.turn + 1}
      && cog.state.enemy.mv === ${before.move + 1} && cog.state.stamina === 5`)) {
    throw new Error('手动结束后，敌人没有行动或体力没有恢复');
  }
}, async () => true);

// ── 第二阶段：三个弹层各自点一次，确认按钮真的能按 ──
await boot(URL_ + '?dev=rest');
await step('营地 → 休息回血', async () => {
  // 满血时休息不会回血，先把血扣下去，才测得出"点了真的生效"
  await evalJs('cog.state.hp = 30');
  await clickLabel('休息');
  globalThis.__hpBefore = 30;
}, async () => {
  const hp = await S('cog.state.hp');
  return (await S('cog.state.panel.k')) === 'none' && hp > globalThis.__hpBefore;
});

// 带「便签」的四选一：张数最多的那一屏。曾经四张 280px 卡算出来 1222px，
// 比 1220px 的面板还宽，卡片左右各压出边框 1px。这里既测点击，也钉住留白。
await boot(URL_ + '?dev=reward&sticky=1');
await step('战后选卡（便签四选一不贴边）→ 牌组 +1', async () => {
  globalThis.__deckBefore = await S('cog.state.deck.length');
  globalThis.__rewardBoxes = await S(
    "cog.hots().filter(h => h.label === 'rewardcard').map(h => ({ x: h.x, w: h.w }))",
  );
  await clickLabel('rewardcard', 0);
}, async () => {
  const bs = globalThis.__rewardBoxes;
  // 奖励面板固定 x=190..1410；四张时左右各至少留 40px，不许再压到框上
  const left = Math.min(...bs.map((b) => b.x));
  const right = Math.max(...bs.map((b) => b.x + b.w));
  const inFrame = bs.length === 4 && left - 190 >= 40 && 1410 - right >= 40;
  return inFrame && (await S('cog.state.deck.length')) === globalThis.__deckBefore + 1;
});

// ── 开局即可浏览整幕，只有可达节点接受点击 ───────────────────
await boot(URL_ + '?dev=map&stage=3');

async function scrollMap(deltaY) {
  const { x, y } = await evalJs('cog.toScreen(800, 400)');
  await send('Input.dispatchMouseEvent', {
    type: 'mouseWheel', x, y, deltaX: 0, deltaY, button: 'none', clickCount: 0,
  });
  await nextFrames();
}

// 地图底板在另一张画布上，前景透明区可以用来区分连线和空白。
function hasMapInk(x1, y1, x2, y2) {
  return evalJs(`(() => {
    const a = cog.toScreen(${x1}, ${y1}), b = cog.toScreen(${x2}, ${y2});
    const canvas = document.querySelector('#game');
    const rect = canvas.getBoundingClientRect();
    const rx = canvas.width / rect.width, ry = canvas.height / rect.height;
    const pixels = canvas.getContext('2d').getImageData((a.x - rect.left) * rx, (a.y - rect.top) * ry,
      (b.x - a.x) * rx, (b.y - a.y) * ry).data;
    let ink = 0;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 100) ink++;
    return ink > 12;
  })()`);
}

function mapPixel(x, y, paper = false) {
  return evalJs(`(() => {
    const canvas = document.querySelector(${JSON.stringify(paper ? '.game-scene-layer' : '#game')});
    const point = cog.toScreen(${x}, ${y}), rect = canvas.getBoundingClientRect();
    const px = (point.x - rect.left) * canvas.width / rect.width;
    const py = (point.y - rect.top) * canvas.height / rect.height;
    return Array.from(canvas.getContext('2d').getImageData(px, py, 1, 1).data);
  })()`);
}

async function hasMapSurfaceEdge(insideY, outsideY) {
  const [inside, outside, side] = await Promise.all([
    mapPixel(800, insideY, true), mapPixel(800, outsideY, true), mapPixel(238, outsideY, true),
  ]);
  // 浅米色草纸的边缘之外显示下层桌面。
  if (!(inside[0] > 175 && inside[0] > inside[1] && inside[1] > inside[2]
    && inside[3] > 240 && outside[3] === 0 && side[3] === 0)) {
    throw new Error('地图纸缘和外围色差不正确：' + JSON.stringify({ insideY, inside, outsideY, outside, side }));
  }
}

await step('地图 → 开局显示后续房间和路线，可滚动到顶部首领', async () => {
  if (!await waitFor('node')) throw new Error('地图没有显示起点');
  const visible = await evalJs(`({ ...cog.mapCam(), starts: cog.state.map[0].length,
    targets: cog.hots().filter(h => h.label === 'node').length })`);
  if (visible.cam !== 0 || visible.manual || visible.starts !== visible.targets) {
    throw new Error('地图初始位置或入口不正确：' + JSON.stringify(visible));
  }
  const startY = await S(`Math.min(...cog.hots().filter(h => h.label === 'node').map(h => h.y + h.h / 2))`);
  if (!await hasMapInk(377, startY - 54, 1223, startY - 35)) throw new Error('起点与下一层之间没有连线');
  await hasMapSurfaceEdge(842, 889);
  const legend = (await mapPixel(1320, 345)).join();
  const header = (await mapPixel(300, 12)).join();
  await scrollMap(-4000);
  if (!await hasMapInk(758, 350, 842, 434)) throw new Error('地图顶部没有显示首领');
  await hasMapSurfaceEdge(130, 55);
  if (await mapPixel(1320, 345).then(pixel => pixel.join()) !== legend
    || await mapPixel(300, 12).then(pixel => pixel.join()) !== header
    || !await hasMapInk(1281, 356, 1313, 378)) {
    throw new Error('滚动改变了顶栏或图例的位置');
  }
  await clickLogical(800, 390);
}, async () => {
  return evalJs(`cog.mapCam().manual && cog.mapCam().cam > cog.state.map.length - 8
    && !cog.hots().some(h => h.label === 'node') && cog.state.screen === 'map' && !cog.state.node`);
});

await step('地图 → 回到当前位置可从首领跳回起点', async () => {
  await clickLabel('回到当前位置');
}, async () => evalJs(`cog.mapCam().cam === 0 && !cog.mapCam().manual
  && cog.hots().filter(h => h.label === 'node').length === cog.state.map[0].length`));

await step('地图 → 拖动起点能翻页，松手不会进入房间', async () => {
  const point = await evalJs(`(() => {
    const h = cog.hots().find(h => h.label === 'node');
    return cog.toScreen(h.x + h.w / 2, h.y + h.h / 2);
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 1,
  });
  for (let i = 1; i <= 3; i++) {
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: point.x, y: point.y + i * 6, button: 'left', buttons: 1,
    });
    await nextFrames();
  }
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: point.x, y: point.y + 18, button: 'left', buttons: 0, clickCount: 1,
  });
}, async () => evalJs("cog.mapCam().cam > 0 && cog.mapCam().manual && cog.state.screen === 'map' && !cog.state.node"));

await step('地图 → 完成房间后跟随新出口，可回看已走过的路', async () => {
  await scrollMap(-4000);
  // 补齐经过的房间，模拟战斗结算返回地图。
  await evalJs(`(() => {
    const s = cog.state;
    let i = 0;
    for (let r = 0; r <= 8; r++) {
      const nd = s.map[r][i];
      s.seen[nd.key] = true;
      s.pos = { r, i };
      i = nd.next[0];
    }
    s.floors = 9;
  })()`);
  for (let i = 0; i < 40; i++) {
    const c = await evalJs('cog.mapCam()');
    if (!c.manual && Math.abs(c.cam - 7) < 0.1) break;
    if (i === 39) throw new Error('镜头没有跟随新出口：' + JSON.stringify(c));
    await sleep(60);
  }
  await scrollMap(4000);
  if (!await evalJs("cog.mapCam().cam === 0 && !cog.hots().some(h => h.label === 'node')")) {
    throw new Error('地图无法回看已走过的路');
  }
  await clickLabel('回到当前位置');
}, async () => evalJs(`cog.mapCam().cam === 7 && !cog.mapCam().manual
  && cog.hots().filter(h => h.label === 'node').length === cog.state.map[cog.state.pos.r][cog.state.pos.i].next.length`));

await step('地图 → 宝物固定在顶栏下，悬停放大并显示完整效果', async () => {
  const move = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await evalJs(`cog.toScreen(${x}, ${y})`) });
    await nextFrames();
  };
  await evalJs(`(() => {
    cog.state.powers = ['bookmark', 'lamp'];
    window.__hoverText = new Set();
    const ctx = document.querySelector('#game').getContext('2d');
    window.__mapFillText = ctx.fillText;
    ctx.fillText = function (value, ...args) {
      window.__hoverText.add(value);
      return window.__mapFillText.call(this, value, ...args);
    };
  })()`);
  try {
    await move(800, 430);
    const normal = await mapPixel(90, 190);
    const badge = (await mapPixel(48, 88)).join();
    await scrollMap(-4000);
    if (await mapPixel(48, 88).then(pixel => pixel.join()) !== badge) throw new Error('宝物随地图滚动了');
    const power = await S('cog.battleLayout().hud.power');
    await move(power.x, power.y);
    if (!await waitAnimation(`cog.hots().some(h => h.label === '查看宝物' && h.idx === 0 && h.w === 64
      && h.y + h.h === ${power.y + 64})`)) throw new Error('宝物没有向下移动并放大至两倍');
    await move(power.x, power.y + 56);
    if (!await S(`cog.probe(${power.x}, ${power.y + 56})?.idx === 0`)) throw new Error('图标下沿丢失焦点');
    if ((await mapPixel(90, 190))[3] <= normal[3] || !await evalJs(`['书签', '每场一次']
      .every(line => __hoverText.has(line)) && [...__hoverText].join('').replace(/\\s/g, '').includes('每场战斗第一次答对，获得2点格挡')`)) {
      throw new Error('宝物未放大，或缺少名称、效果和触发条件');
    }
    await move(800, 430);
    if ((await mapPixel(90, 190))[3] !== normal[3]) throw new Error('移开鼠标后宝物预览没有消失');
    await clickLabel('查看宝物', 1);
    if (!await waitFor('全部宝物') || !await S(`cog.state.panel.focus?.id === 'lamp' && !cog.hots().some(h => h.label === 'node')`)) {
      throw new Error('没有选中第二件宝物，或地图节点仍可点击');
    }
    await clickLabel('全部宝物');
    await clickLabel('查看宝物详情', 0);
    if (!await S(`cog.state.panel.focus?.id === 'bookmark'`)) throw new Error('列表未打开书签详情');
    await clickLabel('返回');
    if (!await waitFor('查看宝物详情')) throw new Error('详情没有回到原列表');
    await clickLabel('×');
    await clickLabel('deck');
    if (await mapPixel(48, 88).then(pixel => pixel.join()) !== badge) throw new Error('打开牌组后隐藏了已持有宝物');
    await clickLabel('×');
  } finally {
    await evalJs("document.querySelector('#game').getContext('2d').fillText = window.__mapFillText");
  }
}, async () => waitFor('deck'));

// 冒烟用实际画布采样，确认幕布顺序和顶栏的独立层次。
await step('战斗 → 宝物详情拦截底层操作，点击场外回到原回合', async () => {
  await boot(URL_ + '?dev=battle');
  if (!await waitFor('endturn') || !await waitHand()) throw new Error('战斗未就绪');
  await evalJs("cog.state.powers = ['syllabus', 'bookmark']; cog.state.onceUsed.bookmark = true");
  await nextFrames();
  const snapshot = () => S(`JSON.stringify([cog.state.turn, cog.state.hand, cog.state.hp,
    cog.state.stamina, cog.state.onceUsed, cog.state.combo])`);
  const before = await snapshot();
  const end = await labelPoint('endturn');
  await clickLabel('查看宝物', 1);
  if (!await waitFor('全部宝物') || !await S(`cog.state.panel.focus?.id === 'bookmark'
    && !cog.hots().some(h => ['card', 'endturn', 'deck'].includes(h.label))`)) throw new Error('详情未隔离战斗输入');
  await clickPoint(end);
  if (!await waitFor('endturn') || before !== await snapshot()) throw new Error('关闭宝物时误操作或消耗了宝物');
}, async () => S("cog.state.screen === 'battle' && cog.state.panel.k === 'none'"));

async function watchRunWipe() {
  await S(`(() => {
    const canvas = document.querySelector('#game');
    const ctx = canvas.getContext('2d');
    const pixel = (x, y) => {
      const p = cog.toScreen(x, y), r = canvas.getBoundingClientRect();
      return ctx.getImageData((p.x - r.left) * canvas.width / r.width,
        (p.y - r.top) * canvas.height / r.height, 1, 1).data.join();
    };
    const bar = [10, 800, 1590].map(x => pixel(x, 8)).join();
    const { heroX, enemyX, hud } = cog.battleLayout();
    const badge = cog.state.panel.k === 'none' ? pixel(hud.power.x, hud.power.y) : null;
    const from = cog.state.screen;
    const trace = window.__runWipe = { covers: [], stable: true, arrival: false, done: false };
    const fillText = ctx.fillText;
    const offsets = new Map();
    ctx.fillText = function (value, x, y, ...args) {
      if (y === hud.hpY + 1 && (x === heroX || x === enemyX)) {
        offsets.set(x, this.getTransform().e);
      }
      return fillText.call(this, value, x, y, ...args);
    };
    const until = performance.now() + 5000;
    const record = () => {
      if (cog.state.screen !== from && cog.locked()) {
        trace.stable &&= bar === [10, 800, 1590].map(x => pixel(x, 8)).join()
          && (badge === null || badge === pixel(hud.power.x, hud.power.y));
        const mask = [110, 445, 801].map(y => Number(pixel(758, y) === '8,7,6,255')).join('');
        if (trace.covers.at(-1) !== mask) trace.covers.push(mask);
        const rect = canvas.getBoundingClientRect();
        const middle = (cog.toScreen(0, 0).x - rect.left) * canvas.width / rect.width;
        trace.arrival ||= mask !== '111' && offsets.get(heroX) < middle - 2 && offsets.get(enemyX) > middle + 2;
      }
      if ((cog.state.screen !== from && !cog.locked()) || performance.now() >= until) {
        trace.done = true;
        ctx.fillText = fillText;
      } else requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
  })()`);
}

async function assertRunWipe(enteringBattle = false) {
  const trace = await S(`new Promise(resolve => {
    const collect = () => __runWipe.done ? resolve(__runWipe) : requestAnimationFrame(collect);
    collect();
  })`);
  const fullyCovered = trace.covers.indexOf('111');
  if (!trace.stable || fullyCovered < 1 || (enteringBattle && !trace.arrival)
    || !trace.covers.slice(0, fullyCovered).some(mask => mask === '100' || mask === '110')
    || !trace.covers.slice(fullyCovered + 1).some(mask => mask === '100' || mask === '110')) {
    throw new Error('过幕方向、角色入场或常驻顶栏不正确：' + JSON.stringify(trace));
  }
}

await boot(URL_ + '?dev=map');
await step('地图和战斗双向过幕，顶栏宝物常驻，战斗中可打开路线图', async () => {
  await S("cog.state.powers = ['bookmark']");
  if (!await waitFor('node')) throw new Error('没有可进入的起点');
  await nextFrames();
  await watchRunWipe();
  await clickLabel('node');
  const turn = await S('cog.state.turn');
  const end = await S('cog.battleLayout().hud.controls.end');
  await clickLogical(end.x + end.w / 2, end.y + end.h / 2);
  await assertRunWipe(true);
  if (await S('cog.state.turn') !== turn || !await waitFor('endturn')) throw new Error('过幕期间能结束回合或战场没解锁');

  await clickLabel('路线图');
  if (!await waitFor('关闭路线图') || await S("cog.hots().some(h => ['node', 'endturn'].includes(h.label))")) {
    throw new Error('战斗中的路线图仍可选择节点或操作战斗');
  }
  await pressKey('Enter', 'Enter', 13);
  await clickLabel('关闭路线图');
  if (!await waitFor('endturn') || await S('cog.state.turn') !== turn) throw new Error('关闭路线图改变了战斗回合');

  await S("import('/src/core/journey/index.ts').then(m => m.openReward(0))");
  if (!await waitFor('rewardcard')) throw new Error('没有打开奖励面板');
  await clickLabel('路线图');
  if (!await waitFor('关闭路线图') || await S("cog.hots().some(h => h.label === 'rewardcard')")) {
    throw new Error('奖励热区穿透了路线图');
  }
  await clickLabel('关闭路线图');
  if (!await waitFor('rewardcard')) throw new Error('退出路线图后奖励没有恢复');
  await watchRunWipe();
  await clickLabel('跳过选牌');
  await assertRunWipe();
}, async () => waitFor('node'));

// ── 精炼：只改挑中的那一张，而且看得见效果 ──────────────────
// 两条都是玩家报过的：
//   1. "精炼看不到效果" —— 面板上画的必须是**选完之后**的数值（预览即结果）；
//   2. "精炼只针对单张卡，不能是一类卡" —— 牌组里四张基础斩击要各占一格，
//      点哪一个格子就只有那一张变成 7 伤，另外三张还是 4 伤。
await boot(URL_ + '?dev=rest');
await step('营地 → 精炼面板：每份副本各一格，且只改挑中的那一张', async () => {
  await clickLabel('精炼一张卡');
  if (!await waitFor('pick')) throw new Error('精炼面板没有可选牌');
  // 牌组里 4 张基础斩击 = 4 个可点的格子，而不是 1 个"×4"
  globalThis.__upSlots = await evalJs(`(() => {
    const h = cog.hots().filter((x) => x.label === 'pick');
    return { n: h.length, deck: cog.state.deck.length };
  })()`);
  if (globalThis.__upSlots.n !== globalThis.__upSlots.deck) {
    throw new Error('精炼面板的格子数 != 牌组张数：' + JSON.stringify(globalThis.__upSlots));
  }
  // 点第一个格子。不假设它是哪一张 —— 断言只关心"只有一张变强了"。
  globalThis.__upBefore = await evalJs(`(() => {
    const d = cog.state.deck;
    return { len: d.length, up: d.filter((id) => id.endsWith('+')).length };
  })()`);
  // 点第一个格子 → 进入预览态（不直接精炼）。面板仍是 cardpick，
  // 但多了一个 pick 下标；牌组这时必须一张没变。
  await clickLabel('pick', 0);
  await (async () => {
    const t = Date.now();
    while (Date.now() - t < 10000) {
      const s = await evalJs(`({ k: cog.state.panel.k, pick: cog.state.panel.pick })`);
      if (s.k === 'cardpick' && s.pick !== undefined) return;
      await sleep(60);
    }
    throw new Error('点了牌没有进入精炼预览');
  })();
  const mid = await evalJs(`({
    deck: cog.state.deck,
    up: cog.state.deck.filter((id) => id.endsWith('+')).length,
  })`);
  if (mid.up !== globalThis.__upBefore.up) {
    throw new Error('预览态就把牌改了：' + JSON.stringify(mid));
  }
  // 确认精炼。
  await clickLabel('确认精炼');
}, async () => {
  const st = await evalJs(`({
    deck: cog.state.deck,
    panel: cog.state.panel.k,
    up: cog.state.deck.filter((id) => id.endsWith('+')),
  })`);
  // 牌组张数不变、正好多出一张带 + 的牌，而且它**只有一张** ——
  // 这正是"精炼只针对单张卡"：同名的其余副本仍然是白板。
  const ok = st.panel === 'none'
    && st.deck.length === globalThis.__upBefore.len
    && st.up.length === globalThis.__upBefore.up + 1;
  if (!ok) {
    throw new Error('实际状态：' + JSON.stringify({
      panel: st.panel, len: st.deck.length, before: globalThis.__upBefore, up: st.up,
    }));
  }
  return true;
});

/*
 * 精炼的第二态：待选列表只画**原样**，点中之后才画精炼后的样子。
 * 这条断言看的是两件事：列表里没有一张卡带 `+`、以及预览里的数值确实变了。
 */
await boot(URL_ + '?dev=rest');
await step('精炼面板：待选列表画原样，点开才显示精炼后', async () => {
  await clickLabel('精炼一张卡');
  if (!await waitFor('pick')) throw new Error('精炼面板没有可选牌');

  // 列表态：面板上没有"确认精炼"按钮，也没有 pick 下标。
  const listState = await evalJs(`({
    pick: cog.state.panel.pick,
    hasConfirm: cog.hots().some((x) => x.label === '确认精炼'),
    slots: cog.hots().filter((x) => x.label === 'pick').length,
  })`);
  if (listState.pick !== undefined) throw new Error('列表态不该有 pick 下标');
  if (listState.hasConfirm) throw new Error('列表态不该有确认按钮');
  if (!listState.slots) throw new Error('列表里没有可点的牌');

  // 点进去：出现确认按钮，牌组还没改。
  await clickLabel('pick', 0);
  const t1 = Date.now();
  while (Date.now() - t1 < 10000) {
    if (await evalJs(`cog.hots().some((x) => x.label === '确认精炼')`)) break;
    await sleep(60);
  }
  const hasConfirm = await evalJs(`cog.hots().some((x) => x.label === '确认精炼')`);
  if (!hasConfirm) throw new Error('预览态没有确认按钮');
  const upNow = await evalJs(`cog.state.deck.filter((id) => id.endsWith('+')).length`);
  if (upNow !== 0) throw new Error('预览态不该改牌组');

  // 返回：回到列表，牌组仍是一张没变。
  await clickLabel('返回');
  const t2 = Date.now();
  while (Date.now() - t2 < 10000) {
    if (!(await evalJs(`cog.hots().some((x) => x.label === '确认精炼')`))) break;
    await sleep(60);
  }
  const back = await evalJs(`({
    pick: cog.state.panel.pick,
    k: cog.state.panel.k,
    up: cog.state.deck.filter((id) => id.endsWith('+')).length,
  })`);
  if (back.k !== 'cardpick' || back.pick !== undefined) {
    throw new Error('返回后应回到列表态：' + JSON.stringify(back));
  }
  if (back.up !== 0) throw new Error('返回后牌组不该被改：' + JSON.stringify(back));
}, async () => {
  // 断言都在上面走完了：列表无确认按钮、点开有、返回不改牌组。
  // 这里再确认一次终端状态，防止上面的 if 被删掉而这条测试仍然"通过"。
  const fin = await evalJs(`({
    k: cog.state.panel.k,
    pick: cog.state.panel.pick,
    up: cog.state.deck.filter((id) => id.endsWith('+')).length,
  })`);
  return fin.k === 'cardpick' && fin.pick === undefined && fin.up === 0;
});

await boot(URL_ + '?dev=refine');
await step('精炼面板：滚轮能滚动列表', async () => {
  if (!await waitFor('pick')) throw new Error('精炼面板没有打开');
  // 初始牌组能放进两排；补到 14 张，列表才会真的溢出（max > 0）。
  await evalJs(`(() => {
    const d = cog.state.deck;
    while (d.length < 14) d.push('base:guard');
  })()`);
  await nextFrames(3);
  const cells = () => evalJs(
    `JSON.stringify(cog.hots().filter((h) => h.label === 'pick').map((h) => Math.round(h.y)))`,
  );
  globalThis.__pick0 = await cells();
  const p = JSON.parse(await evalJs('JSON.stringify(cog.toScreen(800, 450))'));
  await send('Input.dispatchMouseEvent', {
    type: 'mouseWheel', x: p.x, y: p.y, deltaX: 0, deltaY: 420, pointerType: 'mouse',
  });
  await nextFrames(4);
  globalThis.__pick1 = await cells();
}, async () => {
  // 玩家报过"精炼 / 遗忘的时候滚轮卡住"：面板画在地图之上，而地图每帧先把滚轮
  // 增量取走再判断有没有面板挡着 —— 取走之后 overlay 永远拿到 0，列表就死了。
  if (globalThis.__pick0 === globalThis.__pick1) {
    throw new Error('滚了一格，列表一动没动：' + globalThis.__pick0);
  }
  return true;
});

await boot(URL_ + '?dev=rest');
await step('精炼面板：滚动找到后排的回锋连缀，只精炼未精炼副本', async () => {
  const idx = await evalJs(`(() => {
    const target = cog.pack.cards.find(c => c.id === 'c107');
    const earlier = cog.pack.cards.filter(c => c.name.localeCompare(target.name) < 0).slice(0, 18);
    cog.state.deck = [...earlier.map(c => c.id), target.id, target.id + '+'];
    cog.state.powers = ['press'];
    return earlier.length;
  })()`);
  const picks = () => evalJs("cog.hots().filter(h => h.label === 'pick').map(h => h.idx)");
  await clickLabel('精炼一张卡');
  if (!await waitFor('pick')) throw new Error('精炼面板没有打开');
  if ((await picks()).includes(idx)) throw new Error('测试牌应在第一屏之外');
  if (await S("cog.hots().some(h => ['上一屏', '下一屏'].includes(h.label))")) throw new Error('精炼列表仍有分页按钮');
  const scrollPicks = async deltaY => {
    const { x, y } = await evalJs('cog.toScreen(800, 400)');
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY, pointerType: 'mouse' });
    await nextFrames();
  };
  await scrollPicks(2400);
  const second = await picks();
  if (!second.includes(idx) || second.includes(idx + 1)) throw new Error('候选没有区分普通和已精炼副本');
  await clickLabel('pick', second.indexOf(idx));
  if ((await S('cog.state.panel.pick')) !== idx) throw new Error('预览没选中回锋连缀');
  await clickLabel('返回');
  if (!await waitFor('pick') || !(await picks()).includes(idx)) throw new Error('退出预览后没有保留画面位置');
  await scrollPicks(-2400);
  if ((await picks()).includes(idx)) throw new Error('向上滚动没有回到开头');
  await scrollPicks(2400);
  await clickLabel('pick', (await picks()).indexOf(idx));
  await clickLabel('确认精炼');
  if (!(await evalJs(`cog.state.deck.slice(${idx}).every(id => id === 'c107+')`))) {
    throw new Error('确认精炼后回锋连缀没有升级');
  }
}, async () => (await S('cog.state.panel.k')) === 'none');

await boot(URL_ + '?dev=rest');
await step('遗忘面板：只给已精炼的同名副本绘制 + 号', async () => {
  await evalJs(`(() => {
    cog.state.deck = ['c107', 'c107+', 'base:strike', 'base:guard', 'base:heavy'];
  })()`);
  await clickLabel('遗忘');
  if (!await waitFor('pick')) throw new Error('没有打开遗忘列表');
  const slots = await evalJs(`cog.hots().filter(h => h.label === 'pick' && (h.idx === 0 || h.idx === 1))`);
  if (slots.length !== 2) throw new Error('普通和精炼副本应各占一格');
  const marks = await evalJs(`new Promise(resolve => {
    const ctx = CanvasRenderingContext2D.prototype;
    const original = ctx.fillText;
    const marks = [];
    ctx.fillText = function (value, x, y, ...rest) {
      if (value === '+') marks.push({ x, y });
      return original.call(this, value, x, y, ...rest);
    };
    requestAnimationFrame(() => requestAnimationFrame(() => {
      ctx.fillText = original;
      resolve(marks);
    }));
  })`);
  const marked = slots.filter(h => marks.some(({ x, y }) =>
    x > h.x && x < h.x + h.w && y > h.y && y < h.y + h.h));
  if (marked.length !== 1 || marked[0].idx !== 1) throw new Error('金色 + 号应只画在精炼副本上');
}, async () => (await S('cog.state.panel.mode')) === 'rm');

// ── 同名副本：点哪一份，动的是哪一份 ────────────────────────
await boot(URL_ + '?dev=battle');
await step('三张同名卡：点第 3 张，被拿走的就是第 3 张', async () => {
  await evalJs(`(() => {
    cog.state.hand = ['base:strike', 'base:strike', 'base:strike', 'base:guard'];
    window.__removedSlots = [];
  })()`);
  if (!await waitHand()) throw new Error('手牌没有落位');
  // 手牌只存 id，三张基础斩击在规则上完全等价 ——「拿走的是第几份」从手牌内容
  // 上看不出来。给 G.hand 套一层 Proxy，记下批次收牌时真正滤掉的下标。
  await evalJs(`(() => {
    const real = cog.state.hand;
    cog.state.hand = new Proxy(real, {
      get(t, p) {
        if (p === 'filter') return (keep) => t.filter((id, idx) => {
          if (keep(id, idx, t)) return true;
          window.__removedSlots.push(idx);
          return false;
        });
        const v = Reflect.get(t, p);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
  })()`);
  await answerCardCorrectly(2);
  if (!await waitReady()) throw new Error('同名牌连招没有结算完');
  globalThis.__playIdx = await evalJs('window.__removedSlots.slice()');
}, async () => {
  const s = globalThis.__playIdx;
  if (s.join() !== '2') throw new Error('点的是第 3 张，实际离手的下标：' + s.join());
  return true;
});

// ── 回合结束：没打出的牌飞进弃牌堆，新牌从抽牌堆翻出 ─────────
await boot(URL_ + '?dev=battle');
await step('结束回合 → 旧牌缩进弃牌堆，新牌正面朝上、错峰落位且不交叉', async () => {
  await evalJs(`(() => {
    const G = cog.state;
    G.hand = ['base:strike'];
    G.powers = [];
    G.drawCut = 0;
    Object.assign(G.enemy, { dmg: 0, moves: [{ k: 'atk' }], mv: 0 });
    // 关键：抽牌堆里留着**同种牌的另一份**，而且抽完 5 张之后它还在堆里 ——
    // 牌是从尾部 pop 的，所以把它放在第 0 位。表现层早先拿 G.draw.includes(id) 判去处，
    // id 是牌种不是副本，于是这张进弃牌堆的斩击会被画成飞回抽牌堆 ——
    // 玩家看到的就是"这一轮没打出的牌没有回到弃牌堆"。
    // 注意别让抽牌堆见底：见底会把弃牌堆整个洗回来，那张牌就真的回牌堆了。
    G.draw = ['base:strike', 'base:guard', 'base:guard', 'base:guard', 'base:guard', 'base:guard'];
  })()`);
  if (!await waitHand()) throw new Error('手牌没有落位');
  // 测试搭手牌会让原有的牌离场，也要等它们收完再观察本次结束回合。
  const oldDiscardsEnd = Date.now() + 5000;
  while (await S('cog.fx().discard') && Date.now() < oldDiscardsEnd) await nextFrames();
  if (await S('cog.fx().discard')) throw new Error('上一次弃牌还没收完');
  // 观察同一条绘制轨迹：不能用恒等于「弃牌堆」的调试标签验证飞行方向。
  const flight = await evalJs(`new Promise((resolve) => {
    const { discard, draw } = cog.battleLayout().hud.controls;
    const distance = (p, pile) => Math.hypot(p.x - pile.x - pile.w / 2, p.y - pile.y - pile.h / 2);
    const deadline = performance.now() + 5000;
    let first = null, last = null;
    const drawn = new Map();
    let peakDraw = 0, settledWithHots = false, tooEarly = false, crossed = false;
    const tick = (now) => {
      const { discardCards, drawCards } = cog.fx();
      const [p] = discardCards;
      if (p) { first ??= p; last = p; }
      const hots = cog.hots().filter(h => h.label === 'card');
      for (const card of drawCards) {
        if (!drawn.has(card.idx)) drawn.set(card.idx, { origin: distance(card, draw), start: now, startScale: card.scale });
        drawn.get(card.idx).endScale = card.scale;
        tooEarly ||= hots.some(h => h.idx === card.idx);
      }
      // drawCards 按最终手牌下标排列；飞行时右侧牌不能落到左侧牌后面。
      crossed ||= drawCards.some((card, i) => i > 0 && card.x < drawCards[i - 1].x);
      peakDraw = Math.max(peakDraw, drawCards.length);
      settledWithHots = cog.handReady() && hots.length === cog.state.hand.length;
      if ((drawn.size && settledWithHots) || performance.now() >= deadline) {
        resolve(last && { start: distance(first, discard), end: distance(last, discard), draw: distance(last, draw),
          startScale: first.scale, endScale: last.scale, drawn: [...drawn.values()],
          peakDraw, hand: cog.state.hand.length, settledWithHots, tooEarly, crossed });
      } else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    cog.endTurn();
  })`);
  if (!flight || flight.end >= flight.start * 0.25 || flight.end >= flight.draw || flight.endScale >= flight.startScale * 0.55) {
    throw new Error('结束回合后，牌没有向弃牌堆落下：' + JSON.stringify(flight));
  }
  if (flight.crossed) throw new Error('同批手牌在飞入扇面时交叉');
  if (flight.drawn.length !== flight.hand || flight.drawn.some(f => f.origin > 175 || f.endScale <= f.startScale)
      || new Set(flight.drawn.map(f => f.start)).size < 2
      || flight.peakDraw < 2 || !flight.settledWithHots || flight.tooEarly) {
    throw new Error('发牌没有从牌堆放大飞入、错峰落位并在落位后才可点击：' + JSON.stringify(flight));
  }
}, async () => {
  if (!await S('cog.state.discard.includes("base:strike") && cog.state.draw.includes("base:strike")')) {
    throw new Error('斩击的两个副本应分别留在弃牌堆和抽牌堆');
  }
  return true;
});

// 上面那条只放 1 张牌，验的是「方向」；这条验「张数」。
// 抽牌堆里留同名牌，新手牌会和旧手牌 id 重合：表现层早先按 id 对齐，把这些
// 副本认成「没动过」，于是只有 1 张牌飞向弃牌堆 —— 玩家读作「有的牌没回去」。
await boot(URL_ + '?dev=battle');
await step('结束回合 → 3 张没打出的牌一张不落地全飞进弃牌堆', async () => {
  await evalJs(`(() => {
    const G = cog.state;
    G.hand = ['base:strike', 'base:guard', 'c08'];
    G.draw = ['base:guard', 'base:guard', 'base:guard', 'base:guard', 'base:guard', 'base:strike'];
    G.discard = ['c02'];
    G.enemy.hp = 9999; G.enemy.maxHp = 9999; G.hp = 999; G.maxHp = 999;
    G.pending = null; G.busy = false; G.panel = { k: 'none' };
  })()`);
  if (!await waitHand()) throw new Error('手牌没有落位');
  // 逐帧取同时在飞的弃牌张数峰值：动画只有 0.3 秒，点完再读一定错过。
  await evalJs(`(() => {
    window.__peak = 0;
    window.__stop = false;
    const tick = () => {
      window.__peak = Math.max(window.__peak, cog.fx().discard);
      if (!window.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    cog.endTurn();
  })()`);
  await sleep(900);
  globalThis.__turnPeak = await evalJs('(window.__stop = true, window.__peak)');
  globalThis.__turnDiscard = await S('cog.state.discard.slice()');
}, async () => {
  const peak = globalThis.__turnPeak ?? 0;
  if (peak < 3) throw new Error(`3 张旧手牌只飞出去 ${peak} 张：有牌没回弃牌堆`);
  const pile = globalThis.__turnDiscard ?? [];
  for (const id of ['base:strike', 'base:guard', 'c08']) {
    if (!pile.includes(id)) throw new Error(`${id} 没进弃牌堆`);
  }
  return true;
});

await boot(URL_ + '?dev=event');
await step('事件 → 选一个选项', () => clickLabel('eventopt', 0), async () =>
  (await S('cog.state.panel.k')) !== 'event');

// 事件白送的卡：选项上只能写「获得一张随机知识卡」，卡名要到选完才知道；
// 而只报一个名字，玩家仍然不知道它打出来是几点。这一屏必须把牌面本身摆出来。
await boot(URL_ + '?dev=event&ev=index-cards');
await step('事件拿卡 → 摆出牌面，看过才回地图', async () => {
  globalThis.__deckBefore = await S('cog.state.deck.length');
  await clickLabel('eventopt', 0);
  const st = await S(`({
    k: cog.state.panel.k, ids: cog.state.panel.ids, deck: cog.state.deck,
  })`);
  if (st.k !== 'cardget') throw new Error('没有摆出卡面，面板是 ' + st.k);
  if (st.deck.length !== globalThis.__deckBefore + 1) {
    throw new Error('卡没进牌组：' + st.deck.length);
  }
  // 摆出来的必须就是刚进牌组的那一张 —— 不是"某一张长得差不多的"。
  if (st.ids.length !== 1 || st.ids[0] !== st.deck[st.deck.length - 1]) {
    throw new Error('摆出来的不是刚进牌组的那一张：' + JSON.stringify(st));
  }
  await clickLabel('知道了');
}, async () => {
  const st = await S(`({ k: cog.state.panel.k, deck: cog.state.deck.length })`);
  if (st.k !== 'none') throw new Error('看过之后面板没收起：' + st.k);
  if (st.deck !== globalThis.__deckBefore + 1) throw new Error('牌组不对：' + st.deck);
  return true;
});

// 选牌类事件（旧笔记本：精炼一张，失去 10 点生命）打开面板后取消，
// 必须回到事件本身、一分血不扣、也不白拿收益 —— 这条路径以前会把节点空丢在半路。
await boot(URL_ + '?dev=event&ev=notebook');
await step('事件选牌 → 取消回到事件，代价一起清掉', async () => {
  const before = await S('cog.state.hp');
  globalThis.__hpBefore = before;
  await clickLabel('eventopt', 0);
  if ((await S('cog.state.panel.k')) !== 'cardpick') throw new Error('没有打开选牌面板');
  if ((await S('cog.state.pendingCost')) !== 10) throw new Error('待付代价没挂上');
  await clickLabel('返回');
}, async () => {
  const st = await S(`({
    panel: cog.state.panel.k, cost: cog.state.pendingCost,
    heal: cog.state.pendingHeal, hp: cog.state.hp,
  })`);
  const ok = st.panel === 'event' && st.cost === 0 && st.heal === 0 && st.hp === globalThis.__hpBefore;
  if (!ok) throw new Error('实际状态：' + JSON.stringify(st));
  return true;
});

// ── 断点 ───────────────────────────────────────────────────
// 跨幕长局需要能从地图断点恢复。
// 这里走完整条路：写一份断点 → 真的刷新一次 → 首页出现「继续这一局」
// → 点它回到同一幕同一层，血、牌组、走过的路都还在。
// 刷新的那一次走的是没有 dev 参数的首页 —— 除了「继续」按钮，`saveRun()` 在
// 别的画面上一个字都不会写。
await boot(URL_ + '?dev=map&stage=3');
globalThis.__snap = await evalJs(`(() => {
  const s = cog.state;
  const nd = s.map[6][0];
  s.pos = { r: 6, i: nd.i };
  s.floors = 6;
  s.hp = 41;
  cog.save();
  // 不抄版本号：存档 key 带版本后缀，版本一升这里就读成 null。按前缀扫。
  let raw = null;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith('cognirogue.run.')) raw = localStorage.getItem(k);
  }
  return { len: raw ? raw.length : 0, deck: s.deck.length, hp: s.hp };
})()`);
await boot(URL_);
await step('断点：刷新之后首页能「继续这一局」，回到同一幕同一层', async () => {
  if (!globalThis.__snap.len) throw new Error('cog.save() 什么都没写进去');
  // 首页的两个按钮是"有存档 / 没存档"两套版式，位置不同 —— 按标签找，不猜坐标
  if (!await waitFor('继续这一局')) throw new Error('刷新后首页没有「继续这一局」');
  await clickLabel('继续这一局');
}, async () => {
  const st = await S(`({
    screen: cog.state.screen, stage: cog.state.stage,
    r: cog.state.pos ? cog.state.pos.r : -1,
    hp: cog.state.hp, deck: cog.state.deck.length,
    panel: cog.state.panel.k, pending: cog.state.pending,
  })`);
  const ok = st.screen === 'map' && st.stage === 3 && st.r === 6
    && st.hp === globalThis.__snap.hp && st.deck === globalThis.__snap.deck
    && st.panel === 'none' && st.pending === null;
  if (!ok) throw new Error('实际状态：' + JSON.stringify(st));
  return true;
});

// 无尽测试不续档，与原有地图断点互不覆盖。
await boot(URL_);
await step('无尽开局不覆盖原有地图断点', async () => {
  if (!await waitFor('开始新的一局')) throw new Error('首页没有「开始新的一局」');
  await clickLabel('开始新的一局');
  if (!await waitBoon()) throw new Error('开局选模式没有出现');
  await clickLabel('mode:test');
  await startEndless();
  await boot(URL_);
}, async () => {
  return await waitFor('继续这一局') && (await S('cog.state.screen')) === 'title';
});

/* ── 机制联动回归：前一张牌真的改变后一张牌的数值 ──────────────
 * 这里验的是规则，不是演出：伤害数字必须随抽牌数 / 护甲 / 攻击蓄势 /
 * 同名卡累计次数真实变化，卡面、答题面板、结算读的是同一份 liveStatOf。
 * ─────────────────────────────────────────────────────────────── */

/** 答对并打出一张知识卡，返回敌人损失的生命值。 */
async function playRight(idx) {
  const hp = await S('cog.state.enemy.hp');
  await clickCard(idx);
  if (!await waitFor('opt')) throw new Error('知识卡没有出题');
  const right = await S('cog.state.panel.view.answer');
  await clickLabel('opt', right);
  if (!await waitReady()) throw new Error('知识卡答对之后没有结算完');
  return hp - (await S('cog.state.enemy.hp'));
}

/** 出牌会让整排左移、抽牌还会往末尾塞新牌，所以按牌种找下标，不写死位置。 */
async function playRightId(id) {
  const idx = await evalJs(`cog.state.hand.indexOf(${JSON.stringify(id)})`);
  if (idx < 0) throw new Error(`手牌里没有 ${id}`);
  return playRight(idx);
}

await boot(URL_ + '?dev=links');
await step('联动：四张牌的数值由战场状态现算，不是印死的', async () => {
  await waitHand();
}, async () => {
  const L = await S('cog.links()');
  return L.live.c83 === 3 + L.drawn   // 本回合每抽 1 张 +1
    && L.live.c84 === L.block        // 当前护甲等额
    && L.live.c85 === 0
    && L.live.c86 === 4;
});

await step('联动：真的抽一张牌，「博览强记」的伤害当场 +1', async () => {
  globalThis.__linkBefore = await S('cog.links()');
  await playRightId('c04');
}, async () => {
  const L = await S('cog.links()');
  return L.drawn === globalThis.__linkBefore.drawn + 1
    && L.live.c83 === globalThis.__linkBefore.live.c83 + 1;
});

await step('联动：打出「续火」后，下一张牌的伤害真的翻倍', async () => {
  globalThis.__dmg85 = await playRightId('c85');   // 纯效果，留 ×2
}, async () => {
  const L = await S('cog.links()');
  return globalThis.__dmg85 === 0
    && L.next && L.next.mul === 2 && L.next.hits === 0
    && L.live.c86 === 8;                     // 4 × 2
});

await step('联动：下一张吃到 ×2 打 8 点，同名卡开始按本场次数累加', async () => {
  globalThis.__dmg86a = await playRightId('c86');  // 第一张 c86，吃到 ×2
}, async () => {
  const L = await S('cog.links()');
  return globalThis.__dmg86a === 8
    && L.next === null                       // 倍率已被这一手消耗
    && L.plays.c86 === 1
    && L.live.c86 === 7;                     // 4 + 1×3
});

await step('联动：同一张「叠章」再打一次，7 点落地、下次底数涨到 10', async () => {
  globalThis.__dmg86b = await playRightId('c86');  // 第二张 c86
}, async () => {
  const L = await S('cog.links()');
  return globalThis.__dmg86b === 7
    && L.plays.c86 === 2
    && L.live.c86 === 10;                    // 4 + 2×3
});

await step('联动：护甲与抽牌数变化立刻改写攻击底数', async () => {
  const b = await S('cog.links()');
  globalThis.__linkB = b;
  await evalJs('(() => { cog.state.block += 6; cog.state.drawnThisTurn += 4; })()');
}, async () => {
  const L = await S('cog.links()');
  return L.live.c84 === globalThis.__linkB.live.c84 + 6
    && L.live.c83 === globalThis.__linkB.live.c83 + 4;
});

await boot(URL_ + '?dev=battle');
await step('万页齐鸣：选入队列保持当前伤害，结算与卡面一致', async () => {
  await ensureQuestions();
  await evalJs(`cog.state.hand[0] = 'c102';
    cog.state.drawnThisBattle = 5;
    Object.assign(cog.state.enemy, { hp: 999, maxHp: 999, block: 0, mech: undefined });`);
  if (!await waitHand()) throw new Error('手牌没有落位');
  const hits = () => S('cog.battleLayout().cards.find(c => c.idx === 0)?.hits?.join()');
  if (await hits() !== '5,5,5,5') throw new Error('手牌没有显示已累计的抽牌加成');
  await selectCard(0);
  if (!await waitHand() || await hits() !== '5,5,5,5') throw new Error('排队错误地重置了抽牌加成');
  await clickLabel('submit-combo');
  if (!await waitFor('opt')) throw new Error('万页齐鸣没有出题');
  await clickLabel('opt', await S('cog.state.panel.view.answer'));
  if (!await waitReady()) throw new Error('万页齐鸣未完成结算');
}, () => S('cog.state.enemy.hp === 979'));

await boot(URL_ + '?dev=battle');
await step('答题框居中，长代码题可滚动到选项并作答', async () => {
  await waitHand();
  const idx = await ensureKnowledge();
  await clickCard(idx);
  if (!await waitFor('opt')) throw new Error('没有出题');
  const checkCentered = async () => {
    const g = await S('cog.quiz().geom');
    if (g.x + g.w / 2 !== 800 || g.y + g.h / 2 !== 450) {
      throw new Error('答题框没有居中：' + JSON.stringify(g));
    }
  };
  await checkCentered();
  await evalJs(`(() => {
    const p = cog.state.panel;
    const fence = String.fromCharCode(96).repeat(3);
    const code = [fence + 'js', ...Array.from({ length: 28 }, (_, i) => '  console.log(' + i + ');'), fence].join('\\n');
    p.q = { ...p.q, q: '**输出是什么？**\\n' + code, explain: code };
  })()`);
  await nextFrames();
  await checkCentered();
  const v = await S('cog.state.panel.view');
  if (await S('cog.hots().some(h => h.label === "opt")')) throw new Error('不可见选项仍可点击');
  const pt = await S(`(() => {
    const thumb = cog.hots().find(h => h.label === 'scroll:quiz-body');
    return thumb && cog.toScreen(thumb.x + thumb.w / 2, thumb.y + thumb.h / 2);
  })()`);
  if (!pt) throw new Error('长代码题没有滚动滑块');
  const bottom = await S('cog.quiz().optionBottom');
  const end = await S(`cog.toScreen(cog.quiz().geom.x, ${bottom - 1})`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: end.y, button: 'left', buttons: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: end.y, button: 'left', clickCount: 1 });
  await nextFrames();
  const options = await S('cog.hots().filter(h => h.label === "opt")');
  if (options.length !== v.options.length || options.some((h) => h.y + h.h > bottom)) {
    throw new Error('长代码题滚动后选项不可达，或热区越过内容区：' + JSON.stringify({ options, expected: v.options.length, pt }));
  }
  await clickLabel('opt', (v.answer + 1) % v.options.length);
  await continueWrong();
  if (!await waitReady()) throw new Error('滚动答题后没有自动回到战斗');
}, async () => (await S('cog.lastAnswer()?.right')) === false);

await boot(URL_ + '?dev=report');
await step('结算 → 查看成长档案 → 切换五档预览 → 返回结算', async () => {
  await clickLabel('查看成长档案');
  if (!await waitFor('返回') || await S('cog.state.panel.k') !== 'growth') throw new Error('未打开成长档案');
  if (await S('cog.hots().filter(h => h.label?.startsWith("Lv. ")).length') !== 5) throw new Error('成长档案没有五个等级');
  for (const level of [5, 1, 3]) {
    await clickLabel(`Lv. ${level}`);
    if (await S('cog.state.panel.level') !== level) throw new Error(`没有切换到 Lv. ${level}`);
  }
  await clickLabel('返回');
}, async () => await waitFor('再来一局'));
await step('结算 → 再来一局 → 重新选模式', async () => {
  globalThis.__floorBefore = await S('cog.state.floors');
  await clickLabel('再来一局');
  if (!await waitBoon()) throw new Error('再来一局没有回到模式选择');
  const label = 'mode:test';
  await clickLabel(label);
  await startEndless();
  globalThis.__mode2 = label.slice('mode:'.length);
}, async () => {
  const st = await evalJs(`({ p: cog.state.panel.k, floor: cog.state.floors, mode: cog.state.mode })`);
  return st.p === 'none' && st.floor === 0 && st.mode === globalThis.__mode2;
});

await step('答题记录和任务只在首页出现', async () => {
  for (const scene of ['boon', 'map', 'battle', 'question', 'report']) {
    await boot(URL_ + '?dev=' + scene);
    const leaked = await evalJs(`cog.hots().some((h) => ['答题记录', '后台任务', '答题记录遮罩', '任务抽屉遮罩'].includes(h.label))`);
    if (leaked) throw new Error(`${scene} 仍有首页工具热区`);
  }
  await boot(URL_);
  if (!await waitFor('答题记录') || !await waitFor('后台任务')) throw new Error('首页工具没有恢复');
}, async () => true);

await step('结算按钮用原题库，存档失败在地图可见', async () => {
  await boot(URL_);
  const bankId = await evalJs(`(async () => {
    const bank = await import('/src/core/library/index.ts');
    const journey = await import('/src/core/journey/index.ts');
    const id = 'smoke-study-' + Date.now();
    const pack = '# A 库 ' + Date.now() + '\\n\\n## A 章\\n\\n### A 题\\nA) 正解\\nB) 错解\\n= A\\n';
    const originalFetch = window.fetch;
    window.fetch = (url, ...args) => {
      const path = new URL(url, location.href).pathname;
      if (path === '/api/banks/' + id) return Promise.resolve(new Response(pack));
      if (path === '/api/banks') return Promise.resolve(Response.json([{ id, name: 'A 库', kind: 'generated' }]));
      return originalFetch(url, ...args);
    };
    window.__restoreStudyFetch = () => { window.fetch = originalFetch; };
    await bank.refreshRemoteBanks();
    if (!(await bank.useBank(id)).ok || !journey.startStudy()) throw new Error('无法建立 A 库学习档');
    journey.backToTitle();
    await bank.useBank('words');
    if (!journey.resumeRun()) throw new Error('无法恢复 A 库学习档');
    bank.recordAnswer({ stageTopic: 'A 章', qid: cog.state.runQuestions[0].qid, right: false, choice: 2 });
    journey.endRun(false);
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function() {
      window.__studyExport = JSON.parse(decodeURIComponent(this.href.split(',')[1]));
      HTMLAnchorElement.prototype.click = original;
    };
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === journey.SAVE_KEY) throw new DOMException('Storage full', 'QuotaExceededError');
      return setItem.call(this, key, value);
    };
    window.__restoreRunStorage = () => { Storage.prototype.setItem = setItem; };
    return id;
  })()`);
  try {
    if (!await waitFor('导出错题')) throw new Error('结算按钮未就绪');
    await clickLabel('导出错题');
    if (!await S('window.__studyExport?.topics["A 章"]?.bad === 1')) throw new Error('结算导出了首页题库');
    if (!await waitFor('继续学习')) throw new Error('原题库可用但不能继续学习');
    await clickLabel('继续学习');
    if (!await S(`cog.state.screen === "map" && cog.state.runBankId === ${JSON.stringify(bankId)}`)) {
      throw new Error('继续学习开了首页题库');
    }
    const warning = '本次进度未保存 · 已有存档不受影响';
    if (!(await readAnswerPaint(0, 1600)).some(row => row.value === warning)) throw new Error('丢档没有提示');
    await evalJs(`(async () => {
      window.__restoreRunStorage();
      const journey = await import('/src/core/journey/index.ts');
      if (!journey.saveRun()) throw new Error('存储恢复后仍无法保存');
      journey.clearRun();
    })()`);
    if ((await readAnswerPaint(0, 1600)).some(row => row.value === warning)) throw new Error('成功保存后仍有失败提示');
  } finally {
    await evalJs('window.__restoreRunStorage?.(); window.__restoreStudyFetch?.();');
    await boot(URL_);
  }
}, async () => true);

await step('首页答题记录：显示对局详情并移除归档入口', async () => {
  if (!await waitFor('答题记录', 30000)) throw new Error('首页答题记录入口未就绪');
  const created = await evalJs(`(async () => {
    const m = await import('/src/core/library/index.ts');
    const j = await import('/src/core/journey/index.ts');
    const topic = Object.keys(cog.bank.byTopic)[0];
    const [q, q2, q3] = cog.bank.byTopic[topic];
    const qid = q.qid;
    const correct = q.answer + 1;
    const wrong = correct === 1 ? 2 : 1;
    // 通过真实开局路径生成 runId，避免测试绕过游戏状态初始化。
    j.startRun(null, [], [topic], [], 'words');
    const legacyRunId = cog.state.runId;
    // 直接用旧事件协议灌入历史数据，不为测试保留游戏里的废弃写入口。
    if (!await m.sendAnswers({ v: 2, bankId: 'words', events: [
      { id: legacyRunId + '-answer', type: 'answer', runId: legacyRunId, topic, qid, right: true, choice: correct, archived: true },
      { id: legacyRunId + '-archive', type: 'archive', runId: legacyRunId, archived: true },
    ] })) throw new Error('旧归档写入失败');
    j.startRun(null, [], [topic], [], 'words');
    const otherRunId = cog.state.runId;
    const events = Array.from({ length: 101 }, (_, i) => ({
      id: otherRunId + '-' + i, type: 'answer', runId: otherRunId, topic,
      qid, right: i > 0, choice: i > 0 ? correct : wrong,
    }));
    j.startRun(null, [], [topic], [], 'words');
    const runId = cog.state.runId;
    m.recordAnswer({ stageTopic: topic, qid: q2.qid, right: true, choice: q2.answer + 1 });
    m.recordAnswer({ stageTopic: topic, qid, right: false, choice: wrong });
    m.recordAnswer({ stageTopic: topic, qid: q3.qid, right: true, choice: q3.answer + 1 });
    j.backToTitle();
    if (!await m.sendAnswers({ v: 2, bankId: 'words', events })) throw new Error('长局作答写入失败');
    return { runId, otherRunId, legacyRunId };
  })()`);
  // 同步确认后浏览器会删掉临时事件，同时验证新记录和旧归档都能从服务取回。
  let remote = null;
  const syncStarted = Date.now();
  while (!remote && Date.now() - syncStarted < 10000) {
    const found = await evalJs(`(async () => {
      const m = await import('/src/core/library/index.ts');
      const [rows, archive] = await Promise.all([m.remoteAnswerRuns(false), m.remoteAnswerRuns(true)]);
      const pending = m.pendingAnswerEvents().some(r => ${JSON.stringify(Object.values(created))}.includes(r.runId));
      return !pending && rows?.some(r => r.runId === ${JSON.stringify(created.runId)} && r.total === 3)
        && rows.some(r => r.runId === ${JSON.stringify(created.otherRunId)} && r.total === 101)
        && archive?.some(r => r.runId === ${JSON.stringify(created.legacyRunId)});
    })()`);
    remote = found;
    if (!remote) await sleep(100);
  }
  if (!remote) throw new Error('新记录或旧归档未同步到服务端');

  const waitPaint = waitAnswerPaint;
  const row = `答题局:words:${created.runId}`;
  const otherRow = `答题局:words:${created.otherRunId}`;
  const legacyRow = `答题局:words:${created.legacyRunId}`;
  await clickLabel('答题记录');
  if (!await waitFor(row) || !await waitFor(otherRow)) throw new Error('左侧记录列表没有显示新记录');
  if (await evalJs(`cog.hots().some(h => ['归档本局', '已归档', ${JSON.stringify(legacyRow)}].includes(h.label))`)) {
    throw new Error('新记录列表仍有手动归档按钮或混入了旧归档');
  }
  const box = await evalJs(`cog.hots().find(h => h.label === ${JSON.stringify(row)})`);
  const rightClick = await clickLogical(box.x + box.w - 12, box.y + box.h / 2);
  if (rightClick?.label !== row || !await waitFor('作答详情窗口')) throw new Error('点击对局后没有打开详情窗口');
  const standardFrame = await evalJs(`(async () => {
    const { MENU_X, MENU_Y, MENU_W, MENU_H } = await import('/src/scenes/overlay/common.ts');
    const modal = cog.hots().find(h => h.label === '作答详情窗口');
    return modal?.x === MENU_X && modal.y === MENU_Y && modal.w === MENU_W && modal.h === MENU_H;
  })()`);
  if (!standardFrame || !await waitGone(otherRow) || !await waitGone('题库') || !await waitGone('后台任务')) {
    throw new Error('作答详情没有复用菜单窗口框架，或者底层仍可交互');
  }
  const painted = await waitPaint('1 / 1');
  verifyAnswerOption(painted, '正确答案', '放弃');
  verifyAnswerOption(painted, '你的选择', '相信');
  if (painted.some(row => row.value.includes('abandon 的常见中文释义'))) throw new Error('作答详情仍在渲染解析');
  if (!await waitGone('上一题')) throw new Error('第一题不应还能往前翻');
  await clickLabel('查看答对');
  const second = await waitPaint('1 / 2');
  verifyAnswerOption(second, '正确答案 · 你的选择', '实现');
  if (second.some(row => row.value.includes('abandon 的常见中文释义'))) throw new Error('翻页后不应同时显示上一题');
  await clickLabel('下一题');
  verifyAnswerOption(await waitPaint('2 / 2'), '正确答案 · 你的选择', '接受');
  if (!await waitGone('下一题')) throw new Error('最后一题不应还能往后翻');
  await clickLabel('上一题');
  verifyAnswerOption(await waitPaint('1 / 2'), '正确答案 · 你的选择', '实现');
  await clickLabel('返回');
  if (!await waitFor(row) || !await waitGone('作答详情窗口')) throw new Error('点击关闭后没有返回对局列表');
  await clickLabel(otherRow);
  const latest = await waitPaint('第 101 / 101 次作答');
  verifyAnswerOption(latest, '正确答案 · 你的选择', '放弃');
  if (!latest.some(row => row.value === '本局答错 1 次') || !await waitGone('下一题')) {
    throw new Error('跨页重答未归并为一题，或首答错次丢失');
  }
  await clickLabel('上一次作答');
  await waitPaint('第 100 / 101 次作答');
  await clickLabel('返回');
  if (!await waitFor(otherRow)) throw new Error('关闭详情后没有返回对局列表');

  // 相同题号，不同来源题库；用模拟的题库响应验证不会从当前英语库误读答案。
  const source = await evalJs(`(async () => {
    const m = await import('/src/core/library/index.ts');
    const j = await import('/src/core/journey/index.ts');
    const topic = Object.keys(cog.bank.byTopic)[0];
    const qid = cog.bank.byTopic[topic][0].qid;
    const bank = 'review-probe-' + ${JSON.stringify(created.runId)};
    const originalFetch = window.fetch;
    window.__reviewSourceAvailable = true;
    window.__restoreReviewFetch = () => { window.fetch = originalFetch; };
    window.fetch = (url, ...args) => {
      if (new URL(url, location.href).pathname !== '/api/banks/' + bank) return originalFetch(url, ...args);
      const md = ['# 作答详情测试', '## ' + topic, '### 原题库题干', '^ ' + qid,
        'A) 原题库正确项', 'B) 原题库所选项', '= A', '+ 原题库解析'].join(String.fromCharCode(10));
      return Promise.resolve(window.__reviewSourceAvailable ? new Response(md) : new Response('', { status: 404 }));
    };
    j.startRun(null, [], [topic], [], bank);
    const runId = cog.state.runId;
    m.recordAnswer({ stageTopic: topic, qid, right: false, choice: 2 });
    j.backToTitle();
    return { bank, runId };
  })()`);
  try {
    const sourceRow = `答题局:${source.bank}:${source.runId}`;
    await clickLabel('×');
    if (!await waitGone('答题记录遮罩')) throw new Error('未关闭答题记录抽屉');
    const syncUntil = Date.now() + 10000;
    let ready = false;
    while (!ready && Date.now() < syncUntil) {
      ready = await evalJs(`(async () => {
        const m = await import('/src/core/library/index.ts');
        const runId = ${JSON.stringify(source.runId)};
        return (await m.remoteAnswerRuns(false))?.some(r => r.runId === runId)
          && !m.pendingAnswerEvents().some(r => r.runId === runId);
      })()`);
      if (!ready) await sleep(100);
    }
    if (!ready) throw new Error('原题库作答未同步');
    await clickLabel('答题记录');
    const openSourceDetail = async () => {
      if (await waitFor('测试记录', 2000)) await clickLabel('测试记录');
      if (!await waitFor(sourceRow)) throw new Error('原题库作答没有出现在列表');
      await clickLabel(sourceRow);
      if (!await waitFor('作答详情窗口')) throw new Error('没有打开原题库作答明细');
    };
    await openSourceDetail();
    const original = await waitPaint('原题库题干');
    verifyAnswerOption(original, '正确答案', '原题库正确项');
    verifyAnswerOption(original, '你的选择', '原题库所选项');
    if (!original.some(row => row.value === '原题库题干')) throw new Error('没有按原题库查看题目');
    await clickLabel('返回');
    await clickLabel('×');
    if (!await waitGone('答题记录遮罩')) throw new Error('未关闭答题记录抽屉');
    await evalJs('window.__reviewSourceAvailable = false');
    await clickLabel('答题记录');
    await openSourceDetail();
    if (!await waitFor('重试')) throw new Error('原题库缺失时没有提供重试');
    await waitPaint('原题库不可用，无法查看题目和正确答案。');
    await evalJs('window.__reviewSourceAvailable = true');
    await clickLabel('重试');
    await waitPaint('原题库题干');
  } finally {
    await evalJs('window.__restoreReviewFetch()');
  }

  const autoArchived = await evalJs(`(async () => {
    const m = await import('/src/core/library/index.ts');
    const j = await import('/src/core/journey/index.ts');
    const topic = Object.keys(cog.bank.byTopic)[0];
    const q = cog.bank.byTopic[topic][0];
    j.startRun(null, [], [topic], [], 'words');
    m.recordAnswer({ stageTopic: topic, qid: q.qid, right: false, choice: q.answer === 0 ? 2 : 1 });
    const id = m.answerHistory().at(-1).id;
    j.endRun(false);
    return m.answerHistory().find((r) => r.id === id).archived;
  })()`);
  if (autoArchived) throw new Error('游戏结束时自动归档了答题记录');
}, async () => true);

await boot(URL_ + '?dev=battle');
await step('击败敌人 → 最后一击与退场播完后才显示奖励', async () => {
  if (!await waitHand()) throw new Error('手牌一直没落位');
  await evalJs(`(() => {
    const G = cog.state;
    G.hand[0] = 'base:strike';
    G.enemy.hp = 1;
    G.enemy.block = 0;
    G.node.type = 'fight';
  })()`);
  const transition = evalJs(`new Promise((resolve, reject) => {
    const frames = [];
    const deadline = performance.now() + 12000;
    const tick = () => {
      const v = cog.victory();
      if (v.exit !== null) {
        frames.push(v.exit);
        if (v.exit < 1 && (cog.state.screen !== 'battle' || cog.state.panel.k !== 'none')) {
          reject(new Error('奖励在敌人退场前覆盖了战场'));
          return;
        }
      }
      const cards = cog.hots().filter((h) => h.label === 'rewardcard').length;
      if (cog.state.panel.k === 'reward' && cards > 0) {
        resolve({ panel: cog.state.panel.k, frames, cards });
      } else if (performance.now() > deadline) {
        reject(new Error('击败敌人后没有进入奖励面板'));
      } else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })`);
  await answerCardCorrectly(0);
  globalThis.__victoryTransition = await transition;
}, async () => {
  const v = globalThis.__victoryTransition;
  if (v.panel !== 'reward' || !v.cards || v.frames.length < 2 || v.frames.at(-1) <= v.frames[0]) {
    throw new Error(JSON.stringify(v));
  }
  return true;
});

await step('五幕战场 → 按幕换景，答题保留幕景，返回首页换成前厅', async () => {
  // 取队列、立绘和面板之外的布景像素；不把手牌随机性算进场景签名。
  const sample = (xs) => evalJs(`(async () => {
    const { VW, VH } = await import('/src/gfx/canvas.ts');
    const captureFrame = cog.capture;
    const canvas = document.createElement('canvas');
    canvas.width = VW;
    canvas.height = VH;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    captureFrame(ctx);
    return JSON.stringify([132, 318, 468, 583].map(y =>
      ${JSON.stringify(xs)}.map(x => Array.from(ctx.getImageData(x, y, 1, 1).data))));
  })()`);
  const aligned = () => evalJs(`(() => {
    const layers = document.querySelectorAll('.game-backdrop');
    if (layers.length !== 1) return false;
    const box = layers[0].getBoundingClientRect();
    const a = cog.toScreen(0, 0);
    const b = cog.toScreen(1600, 900);
    return box.left === 0 && box.top === 0 && box.right === innerWidth && box.bottom === innerHeight
      && getComputedStyle(layers[0]).objectFit === 'cover'
      && Math.abs((b.x - a.x) / 1600 - (b.y - a.y) / 900) < 0.001
      && document.elementFromPoint(0, 0)?.id === 'game'
      && document.elementFromPoint(innerWidth - 1, innerHeight - 1)?.id === 'game';
  })()`);
  const prints = new Set();
  for (let stage = 1; stage <= 5; stage++) {
    await boot(URL_ + '?dev=battle&stage=' + stage);
    if (!await evalJs(`cog.state.screen === 'battle' && cog.state.stage === ${stage}`)) {
      throw new Error('预览未进入第 ' + stage + ' 幕战斗');
    }
    if (!await aligned()) throw new Error('背景尺寸、层级或点击穿透不正确');
    prints.add(await sample([118, 490, 911, 1460]));
  }
  if (prints.size !== 5) throw new Error('不同幕复用了同一张战场背景');

  const questionPrints = new Set();
  for (const stage of [1, 4]) {
    await boot(URL_ + '?dev=question&stage=' + stage);
    if (!await evalJs(`cog.state.stage === ${stage} && cog.state.panel.k === 'question'`)) {
      throw new Error('未在第 ' + stage + ' 幕进入答题');
    }
    questionPrints.add(await sample([1460, 1540]));
  }
  if (questionPrints.size !== 2) throw new Error('答题时丢失了所在幕的战场背景');

  await setDesktopViewport(1100, 950, 2);
  await nextFrames(3);
  if (!await aligned()) throw new Error('缩放窗口后战斗背景没有覆盖视口');
  if (!await evalJs(`(() => {
    const c = document.querySelector('#game');
    const ctx = c.getContext('2d');
    const left = ctx.getImageData(1, 8, 1, 1).data;
    const right = ctx.getImageData(c.width - 2, 8, 1, 1).data;
    return left[3] === 255 && left.every((value, i) => value === right[i]);
  })()`)) throw new Error('缩放窗口后常驻顶栏没有贴在视口顶部');
  await evalJs(`Object.assign(cog.state, { screen: 'title', panel: { k: 'none' } }); true`);
  if (!await evalJs(`(async () => {
    const { titleBackdrop } = await import('/src/gfx/stage-backdrop.ts');
    const title = titleBackdrop();
    // Vite may load a timestamped copy of the module after an edit. Compare the image it draws.
    const sample = (canvas) => canvas.getContext('2d').getImageData(700, 270, 32, 32).data;
    const expected = sample(title);
    const deadline = performance.now() + 3000;
    while (performance.now() < deadline) {
      const backdrop = document.querySelector('.game-backdrop');
      if (backdrop && sample(backdrop).every((value, i) => value === expected[i])) return true;
      await new Promise(requestAnimationFrame);
    }
    return false;
  })()`)) throw new Error('返回首页后没有切换到前厅背景');
  if (!await aligned()) throw new Error('前厅背景没有覆盖视口');
  await clickLabel('设置');
  if (!await evalJs("cog.state.panel.k === 'settings'")) throw new Error('窄窗口内设置按钮点击错位');
}, async () => true);

await step('桌面显示设置：档位随比例换算、记住选项、进入和退出全屏', async () => {
  await clickLabel('显示');
  const renderWidth = (h) => evalJs(`Math.round(innerWidth * ${h} / innerHeight)`);
  const checkSize = (h) => evalJs(`(() => {
    const canvas = document.querySelector('#game');
    const rect = canvas.getBoundingClientRect();
    return canvas.width === Math.round(innerWidth * ${h} / innerHeight) && canvas.height === ${h}
      && rect.width === innerWidth && rect.height === innerHeight;
  })()`);
  for (const h of [720, 1440, 900, 1080]) {
    const w = await renderWidth(h);
    await clickLabel(`${w} × ${h}`);
    if (!await checkSize(h)) throw new Error(`没有应用 ${w} × ${h}`);
  }
  for (const [w, h, label] of [[1600, 900, '1920 × 1080'], [1440, 900, '1728 × 1080'],
    [1200, 900, '1440 × 1080'], [2100, 900, '2520 × 1080']]) {
    await setDesktopViewport(w, h);
    await nextFrames(3);
    if (!await checkSize(1080) || !await waitFor(label, 1500)) throw new Error('窗口变化后没有更新分辨率和标签');
  }
  await send('Emulation.clearDeviceMetricsOverride');
  await boot(URL_);
  if (!await checkSize(1080)) throw new Error('刷新后未保留选中的分辨率');
  await send('Page.bringToFront');
  await clickLabel('设置');
  await clickLabel('显示');
  await clickLabel('进入全屏');
  if (!await waitFor('退出全屏') || !await evalJs('document.fullscreenElement === document.documentElement')
    || !await checkSize(1080)) throw new Error('桌面全屏没有生效');
  await clickLabel('退出全屏');
  if (!await waitFor('进入全屏') || !await evalJs('document.fullscreenElement === null')) {
    throw new Error('无法退出全屏');
  }
}, async () => true);

await step('非 16∶9 桌面：顶栏、地图纸、节点与战斗控件随窗口重新排版', async () => {
  const distance = [];
  for (const [width, height] of [[1200, 900], [1440, 900], [2100, 900]]) {
    await setDesktopViewport(width, height);
    await boot(URL_ + '?dev=map');
    if (!await waitFor('node')) throw new Error('缺少地图起点');
    const onPaper = await evalJs(`(() => {
      const paper = document.querySelector('.game-scene-layer')?.getBoundingClientRect();
      const { topbar } = cog.battleLayout().hud;
      const barEnd = cog.toScreen(0, topbar.y + topbar.h).y;
      const nodes = cog.hots().filter(h => h.label === 'node');
      return paper && Math.abs(paper.top - barEnd) < 1 && Math.abs(paper.bottom - innerHeight) < 1
        && paper.left > 0 && paper.right < innerWidth && nodes.length === cog.state.map[0].length
        && nodes.every(h => {
          const p = cog.toScreen(h.x + h.w / 2, h.y + h.h / 2);
          return p.x > paper.left && p.x < paper.right && p.y > paper.top && p.y < paper.bottom;
        });
    })()`);
    if (!onPaper) throw new Error('地图纸和起点位置不一致');
    await scrollMap(-4000);
    if (!await waitFor('回到当前位置') || !await evalJs('cog.mapCam().manual && cog.mapCam().cam > 0')) {
      throw new Error('无法滚到地图顶端');
    }
    await clickLabel('回到当前位置');
    if (!await waitFor('node')) throw new Error('返回后没有显示起点');
    await clickLabel('node');
    if (!await waitFor('endturn') || !await waitHand()) throw new Error('从自适应地图进入战斗失败');
    // 进地图节点时的指针可能恰好落在手牌上，移出扇面后再检查静止高度。
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await S('cog.toScreen(800, 440)') });
    if (!await waitAnimation('cog.battleLayout().cards.every(c => c.w === 178)')) throw new Error('悬停结束后手牌没有复位');
    const layout = await evalJs(`(() => {
      const { cards, heroX, enemyX, hud: { topbar, controls } } = cog.battleLayout();
      const screen = (x, y) => cog.toScreen(x, y);
      const { draw, discard, deck, end } = controls;
      const matches = (label, box) => cog.hots().some(h => h.label === label
        && h.x === box.x && h.y === box.y && h.w === box.w && h.h === box.h);
      const top = screen(topbar.x, topbar.y);
      const topRight = screen(topbar.x + topbar.w, topbar.y);
      const dock = screen(draw.x, draw.y);
      const right = screen(discard.x + discard.w, discard.y);
      const scale = (screen(0, topbar.y + topbar.h).y - top.y) / topbar.h;
      return { side: enemyX - heroX, aligned: Math.abs(top.x) < 1 && Math.abs(top.y) < 1
        && Math.abs(top.x - (innerWidth - topRight.x)) < 1
        && dock.x > 0 && Math.abs(dock.x - (innerWidth - right.x)) < 1
        && Math.abs(dock.y - right.y) < 1 && Math.abs(innerHeight - dock.y - draw.h * scale - dock.x) < 1
        && matches('deck', deck) && matches('endturn', end) && matches('discard-pile', discard)
        && cards.every(card => screen(card.x, card.y).y > innerHeight * 0.8) };
    })()`);
    if (!layout.aligned) throw new Error('战斗顶栏、操作区或手牌位置错误');
    distance.push(layout.side);
    await selectCard(0);
    if (!await waitFor('submit-combo')) throw new Error('没有选中手牌');
    await clickLabel('draw-pile');
    if (!await evalJs("cog.state.panel.k === 'pile' && cog.state.panel.kind === 'draw'")) {
      throw new Error('抽牌堆命中错位');
    }
  }
  if (!(distance[0] === distance[1] && distance[1] < distance[2])) {
    throw new Error('立绘未随可用宽度重新排布');
  }
}, async () => true);

ws.close();
chrome.kill();
await rm(profile, { recursive: true, force: true }).catch(() => {});

let bad = 0;
for (const r of results) {
  if (r.ok) console.log(`  ✓ ${r.name}`);
  else { bad += 1; console.log(`  ✗ ${r.name}${r.err ? ` — ${r.err}` : '（状态不对）'}`); }
}
if (errors.length) {
  bad += 1;
  console.log('\n运行时报错：');
  errors.forEach((e) => console.log('  ' + e.split('\n')[0]));
}
console.log(bad ? `\n✗ 冒烟测试失败：${bad} 项` : `\n✓ 冒烟通过：${results.length} 步`);
process.exit(bad ? 1 : 0);
