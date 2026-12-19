import './style.css';
import { initCanvas, toLogic } from './gfx/canvas';
import { loadArt } from './gfx/assets';
import { clearFx } from './gfx/fx';
import { panelExit } from './scenes/navigation';
import { handleShortcut } from './scenes/shortcuts';
import { bindBattleAudio, playBattleSound } from './gfx/battle-audio';
import { beginTransition } from './gfx/motion';
import { bindInput, beginInput, clearWheel, consumeDragY, endInput, inputLocked, setWheelShield } from './input';
import { G, onFx } from './core/infra';
import type { Panel } from './core/model';
import { after } from './core/infra/schedule';
import { initRunStorage } from './core/infra/run-store';
import { refreshDocuments, serviceOnline } from './core/library';
import { setSettleHandler } from './core/combat';
import { drawOverlay } from './scenes/overlay';
import { resetMapScroll } from './scenes/map';
import { stopPanel } from './scenes/run-hud';
import { beginTextFields, endTextFields } from './scenes/textfield';
import { closeTaskbar, drawTaskbar, taskbarExit, taskbarOpen } from './scenes/taskbar';
import { answerbarExit, answerbarOpen, answerbarReviewOpen, closeAnswerbar, drawAnswerbar } from './scenes/answerbar';
import { initLibrary, syncLibrary } from './core/library-sync';
import { drawSceneLayers, prepareNextScene } from './scenes/layers';
import { advanceBattle, handleBattleSettle } from './scenes/battle/flow';
import { playGameEffect } from './scenes/battle/effects';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('#game 不存在');

const standalone = import.meta.env.MODE === 'offline' || location.protocol === 'file:';
const libraryToolsAvailable = () => !standalone && serviceOnline();

initCanvas(canvas);
bindInput(canvas, toLogic);
bindBattleAudio();
clearFx();
onFx(playGameEffect);
setSettleHandler(handleBattleSettle);

const modalOpen = () => G.panel.k !== 'none';
let lastPanel: Panel | undefined;
let panelOpenedAt = 0;

/** 组合根交给世界层的两个入口；场景自己不认识浮层状态。 */
const SCENE_HOOKS = {
  openPack: () => {
    if (!libraryToolsAvailable()) return;
    G.panel = { k: 'pack', msg: '', ok: true };
    void refreshDocuments();
  },
  openSettings: () => { G.panel = { k: 'settings', msg: '', ok: true }; },
};

const homeToolsVisible = () => G.screen === 'title' && !modalOpen();
const taskbarVisible = () => libraryToolsAvailable() && G.screen === 'title' && (!modalOpen() || G.panel.k === 'plan');
const sidePanelOpen = () => (taskbarVisible() && taskbarOpen()) || (homeToolsVisible() && answerbarOpen());
window.addEventListener('keydown', event => {
  if (event.repeat || event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey
      || event.metaKey || event.shiftKey || inputLocked() || document.querySelector('dialog[open]')) return;
  if (event.target instanceof HTMLElement && (event.target.isContentEditable
      || event.target.matches('input, textarea, select, button'))) return;
  if (sidePanelOpen()) {
    if (event.key === 'Escape' && !document.fullscreenElement) {
      event.preventDefault();
      (taskbarVisible() && taskbarOpen() ? taskbarExit() : answerbarExit())?.run();
    }
    return;
  }
  if (handleShortcut(event)) { event.preventDefault(); return; }
  if (event.key !== 'Escape' || document.fullscreenElement) return;
  if (mapPreview) { event.preventDefault(); closeMapPreview(); return; }
  if (!['settings', 'help', 'pile', 'deck', 'answer-review', 'relics', 'growth', 'pack', 'plan',
    'boon', 'topic', 'test-deck', 'test-end', 'run-home'].includes(G.panel.k)) return;
  event.preventDefault();
  panelExit()?.run();
});
let mapPreview = false;
const closeMapPreview = () => { mapPreview = false; };

function showMap() {
  if (G.screen === 'battle' || stopPanel()) {
    mapPreview = !mapPreview;
    if (mapPreview) resetMapScroll();
  } else resetMapScroll();
}

let t = 0;
let last = performance.now();

/** 只有面板或子页切换才触发过渡，而不是每次表单内容变化。 */
function sheetKey(panel: Panel) {
  switch (panel.k) {
    case 'none': return '';
    case 'relics': return panel.focus ? 'relics:focus' : 'relics';
    case 'settings':
      if (panel.shortcuts) return 'settings:shortcuts';
      if (panel.display) return 'settings:display';
      return `settings:${!!panel.form}:${!!panel.form?.picking}`;
    case 'pack': return `pack:${panel.deletion ? 'delete' : panel.page?.topic ? 'questions' : panel.page ? 'topics' : 'list'}`;
    case 'cardpick': return `cardpick:${panel.mode}:${panel.pick !== undefined}`;
    default: return panel.k;
  }
}

function updateNavigation(now: number, { combatHold, exitLocked, quizEntry }: ReturnType<typeof advanceBattle>) {
  const panel = G.panel;
  if (panel !== lastPanel) {
    // 不让面板中未消费的滚轮落到刚露出来的地图上。
    if (lastPanel && lastPanel.k !== 'none' && panel.k === 'none') clearWheel();
    if (panel.k === 'relics' || (panel.k !== lastPanel?.k &&
        (panel.k === 'deck' || panel.k === 'pile' || panel.k === 'help' || panel.k === 'settings'))) {
      playBattleSound('page');
    }
    panelOpenedAt = t;
    lastPanel = panel;
  }
  const navigationReady = beginTransition(G.screen, sheetKey(panel), now,
    !sidePanelOpen() && panel.k !== 'question' && (!combatHold || exitLocked))
    && (quizEntry?.ready ?? true);
  beginInput(combatHold || exitLocked || !navigationReady);
  setWheelShield(sidePanelOpen() || exitLocked || !navigationReady);
  if (exitLocked || !navigationReady) { clearWheel(); consumeDragY(); }
  return navigationReady;
}

function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  t += dt;

  if (!standalone) syncLibrary(now, homeToolsVisible(), taskbarOpen());
  const showHomeTools = homeToolsVisible();
  const showLibraryTools = libraryToolsAvailable();
  const reviewingAnswers = showHomeTools && answerbarReviewOpen();
  if (!taskbarVisible() && taskbarOpen()) closeTaskbar(true);
  if (!showHomeTools && answerbarOpen()) closeAnswerbar(true);

  const battle = advanceBattle(dt, G.panel === lastPanel ? t - panelOpenedAt : 0);
  const navigationReady = updateNavigation(now, battle);
  const { quizEntry } = battle;
  if (G.screen !== 'battle' && !stopPanel()) closeMapPreview();
  beginTextFields(navigationReady && !sidePanelOpen());
  drawSceneLayers(t, dt, {
    readingQuestion: G.panel.k === 'question' && (quizEntry?.ready ?? true),
    hooks: SCENE_HOOKS, navigationReady, mapPreview, showLibraryTools, reviewingAnswers, showMap, closeMapPreview,
    drawPanels(previewOverPanel) {
      if (!previewOverPanel) drawOverlay(t, quizEntry, t - panelOpenedAt, showLibraryTools);
      if (taskbarVisible() && (showHomeTools || taskbarOpen())) {
        drawTaskbar(dt, () => closeAnswerbar(true), showHomeTools && !reviewingAnswers);
      }
      if (showHomeTools) drawAnswerbar(dt, () => closeTaskbar(true));
    },
  });
  endInput();
  endTextFields();
  // 已经繁忙的帧不追加工作；只借用现有帧循环，不另设定时器。
  if (performance.now() - now < 6) prepareNextScene();
  requestAnimationFrame(frame);
}

async function boot() {
  await Promise.all([initLibrary(standalone), initRunStorage()]);
  if (import.meta.env.DEV) {
    // 开发 / 截图入口：生产构建不会执行这个分支。
    const { devJump } = await import('./dev/jump');
    devJump();
    const { installCog } = await import('./dev/cog');
    installCog();
  }
  loadArt().then(() => {
    const el = document.querySelector('#boot');
    if (el) {
      el.classList.add('gone');
      // 连 DOM 清理也走项目唯一的调度器：表现层不持有第二套时钟。
      after(500, () => el.remove());
    }
    requestAnimationFrame((n) => { last = n; frame(n); });
  });
}

boot();
