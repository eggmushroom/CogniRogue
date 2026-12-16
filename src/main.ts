import './style.css';
import { SHIPPED_PACK } from './core/builtin';
import { EFFS } from './core/model';
import { beginFrame, fillViewport, g, initCanvas, toLogic, viewport } from './gfx/canvas';
import { loadArt } from './gfx/assets';
import { archiveBackdrop, drawMotes } from './gfx/backdrop';
import { panelExit } from './scenes/navigation';
import { handleShortcut } from './scenes/shortcuts';
import { mapDesk } from './gfx/map-backdrop';
import { battleBackdrop, titleBackdrop } from './gfx/stage-backdrop';
import { stopBackdrop } from './gfx/interlude-backdrop';
import * as FX from './gfx/fx';
import { bindBattleAudio, playBattleSound, playCardSound, playGuardGlow, updateScore } from './gfx/battle-audio';
import { beginTransition, drawRunWipe, drawTransition, reduceMotion, runWipeClosing } from './gfx/motion';
import { bindInput, beginInput, clearWheel, consumeDragY, endInput, inputScope, setInputLock, setWheelShield } from './input';
import { C } from './gfx/theme';
import { G, onFx } from './core/infra';
import type { Foe, Panel } from './core/model';
import { after } from './core/infra/schedule';
import { finishAnswerUpload, initBank, initStudyMemory, refreshDocuments, refreshRemoteBanks, sendAnswers, serviceOnline, setServiceBase, takeAnswerUpload } from './core/library';
import { setSettleHandler } from './core/combat';
import { settlePending, syncStudyQuestions } from './core/journey';
import {
  discardTarget, enemyAttackStyle, enemyGround, enemyHand, enemyTarget, heroHand, heroHitTarget, heroTarget, heroWardTarget,
  advanceBattleBanner, animateQuestion, drawBattleBanner, drawBattleForeground, drawBattleTooltip, enemyTurnQueued,
  markCardHandChange, resetBattleView,
} from './scenes/battle';
import { drawOverlay } from './scenes/overlay';
import { drawSceneScrim, drawSceneWorld, worldLayer } from './scenes/layers';
import { resetMapScroll, updateMapBackdrop } from './scenes/map';
import { drawPassiveRelics, stopPanel, pulseLife, drawRunHud, RUN_HUD_HEIGHT } from './scenes/run-hud';
import { beginTextFields, endTextFields } from './scenes/textfield';
import { closeTaskbar, drawTaskbar, taskbarExit, taskbarOpen } from './scenes/taskbar';
import { queueBankRefresh, refreshJobsSoon, tickJobs } from './scenes/jobstate';
import { answerbarExit, answerbarOpen, answerbarReviewOpen, closeAnswerbar, drawAnswerbar } from './scenes/answerbar';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('#game 不存在');

const standalone = import.meta.env.MODE === 'offline' || location.protocol === 'file:';
const libraryToolsAvailable = () => !standalone && serviceOnline();

initCanvas(canvas);
bindInput(canvas, toLogic);
bindBattleAudio();

// 逻辑层只发事件，表现层在这里翻译成"看得见的后果"
const modalOpen = () => G.panel.k !== 'none';
const replaying = () => !!G.combo && G.combo.phase !== 'answer';
let lastPanel: Panel | undefined;
let panelOpenedAt = 0;

/**
 * 上一帧面板是否开着。面板开着时滚轮归面板，关掉那一帧要把剩余增量清掉，
 * 否则它会落到刚从面板底下露出来的地图上。
 */
let panelWasOpen = false;

/** 敌人动作演出剩余时间，用来锁输入：core 的 endTurn 是同步的。 */
let enemyHold = 0;

const DEFEAT_OUT = 0.28;
let victory: { foe: Foe; elapsed: number } | null = null;
const battleWon = () => G.screen === 'battle' && (G.pending === 'clear' || G.pending === 'win');
const victoryLocked = () => victory !== null || (G.busy && battleWon() && !modalOpen());
const victoryProgress = () => victory ? victory.elapsed / DEFEAT_OUT : null;

// 退场可以与收牌并行；发奖仍等核心结算完成。
setSettleHandler(() => {
  if (modalOpen()) return;
  if (battleWon() && G.enemy) {
    if (victory?.foe !== G.enemy) victory = { foe: G.enemy, elapsed: 0 };
    return;
  }
  if (G.screen === 'battle' && G.pending === 'dead') playBattleSound('defeat');
  // 战斗奖励先显示出来，确认宝物和新卡后才离场或过幕。
  settlePending();
});

function advanceVictory(dt: number) {
  if (!victory && battleWon() && G.enemy && G.combo?.phase === 'discard' && !modalOpen()) {
    victory = { foe: G.enemy, elapsed: 0 };
  }
  if (!victory) return;
  if (!battleWon() || G.enemy !== victory.foe) { victory = null; return; }
  if (FX.playerStrikeActive()) return;
  if (reduceMotion() || victory.elapsed >= DEFEAT_OUT) {
    if (G.busy || G.combo || modalOpen()) return;
    victory = null;
    playBattleSound('victory');
    settlePending();
  } else {
    victory.elapsed = Math.min(DEFEAT_OUT, victory.elapsed + dt);
  }
}

/** 组合根交给世界层的两个入口；场景自己不认识浮层状态。 */
const SCENE_HOOKS = {
  openPack: () => {
    if (!libraryToolsAvailable()) return;
    G.panel = { k: 'pack', msg: '', ok: true };
    void refreshDocuments();
  },
  openSettings: () => { G.panel = { k: 'settings', msg: '', ok: true }; },
};

onFx((e) => {
  const enemy = G.enemy;
  switch (e.t) {
    case 'cardCommit':
      if (G.screen === 'battle') {
        markCardHandChange();
        if (e.gain && !e.wrong) FX.heroGain(heroTarget(), e.gain);
        playCardSound(e);
      }
      break;
    case 'heroWindup': {
      if (!enemy) break;
      const kind = e.eff;
      const blocked = e.absorbed > 0 && e.n === 0;
      const target = enemyTarget(blocked);
      FX.attack({
        from: heroHand(),
        formationCenter: heroTarget(),
        core: heroHitTarget,
        card: e.card,
        follow: heroHand,
        to: blocked ? target : { x: target.x, y: target.y + [0, -21, 16, -10, 24][e.seq % 5] },
        followTarget: blocked ? () => enemyTarget(true) : undefined,
        color: EFFS[kind].color,
        kind,
        seq: e.seq,
        dmg: e.n,
        absorbed: e.absorbed,
        raw: e.raw,
        hits: e.hits,
        synced: true,
      });
      break;
    }
    case 'dmg': FX.resolveStrike('enemy', e.seq, { ...e, breaksWard: e.absorbed > 0 && enemy?.block === 0 }); break;
    case 'hurt':
      if (G.screen === 'event') {
        pulseLife(-e.n);
        playBattleSound('hurt', e.n);
        break;
      }
      if (!e.fromCard && G.screen === 'battle' && e.n > 0) playBattleSound('hurt', e.n);
      FX.flash(C.red, 0.12);
      FX.shake(8);
      const at = heroTarget();
      FX.damageText(at.x, at.y - 30, e.n, C.red);
      break;
    case 'enemyWindup': {
      const dur = FX.enemyStrike({
        n: e.n, absorbed: e.absorbed, seq: e.seq, synced: true,
        style: enemyAttackStyle(),
        breaksWard: e.breaksWard,
        from: enemyTarget(),
        hitTo: heroHitTarget,
        follow: enemyHand,
        guardedTo: heroWardTarget,
      });
      enemyHold = Math.max(enemyHold, dur);
      break;
    }
    case 'enemyHit': FX.resolveStrike('hero', e.seq); break;
    case 'enemyAct': {
      const dur = FX.enemyAct({
        k: e.k, n: e.n,
        from: enemyTarget(),
        to: heroTarget(),
        discard: discardTarget(),
      });
      enemyHold = Math.max(enemyHold, dur);
      break;
    }
    case 'blk': {
      FX.heroBlock();
      if (G.screen === 'battle' && e.n > 0) playGuardGlow(e.card);
      break;
    }
    case 'heal': {
      if (G.screen === 'event' || G.panel.k === 'rest') pulseLife(e.n);
      if (!e.fromCard && (G.screen === 'battle' || G.screen === 'event' || G.panel.k === 'rest') && e.n > 0) playBattleSound('heal');
      const at = heroTarget();
      if (!modalOpen()) FX.heal(at.x, at.y, e.n);
      break;
    }
    case 'foeHeal':
      if (e.n > 0) playBattleSound('heal', undefined, 0, 0.81);
      // 敌人回血落在它自己身上，不压在血条文字上。
      const ground = enemyGround();
      if (!modalOpen()) FX.heal(ground.x, ground.y + 15, e.n);
      break;
    case 'power': {
      // 掉落面板已展示名称与效果，不再用飘字重复提示。
      playBattleSound('relic');
      break;
    }
    case 'note':
      if (G.screen !== 'event') FX.floatText(760, 210, e.text, C.ink, 26, { vy: -26 });
      break;
    default:
      break;
  }
});

const homeToolsVisible = () => G.screen === 'title' && !modalOpen();
const taskbarVisible = () => libraryToolsAvailable() && G.screen === 'title' && (!modalOpen() || G.panel.k === 'plan');
const sidePanelOpen = () => (taskbarVisible() && taskbarOpen()) || (homeToolsVisible() && answerbarOpen());
let navigationReady = true;
window.addEventListener('keydown', event => {
  if (event.repeat || event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey
      || event.metaKey || event.shiftKey || !navigationReady || document.querySelector('dialog[open]')) return;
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
let nextAnswerSync = 0;
let lastStudyRun = '';
let nextServiceProbe = 0;

function probeLibraryService(now: number) {
  nextServiceProbe = now + 10_000;
  void refreshRemoteBanks();
}

function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  t += dt;

  beginInput();
  if (!standalone) {
    tickJobs(now, taskbarOpen() || !!G.practice?.study);
    syncStudyQuestions();
  }
  const showHomeTools = homeToolsVisible();
  if (!standalone && showHomeTools && !serviceOnline() && now >= nextServiceProbe) probeLibraryService(now);
  const showLibraryTools = libraryToolsAvailable();
  const reviewingAnswers = showHomeTools && answerbarReviewOpen();
  if (!taskbarVisible() && taskbarOpen()) closeTaskbar(true);
  if (!showHomeTools && answerbarOpen()) closeAnswerbar(true);
  const syncDue = !standalone && now >= nextAnswerSync;
  if (syncDue) {
    nextAnswerSync = now + 2000;
    const upload = takeAnswerUpload();
    if (upload) void sendAnswers(upload).then((ok) => {
      finishAnswerUpload(upload, ok);
      if (ok && upload.events.some(event => event.refill)) refreshJobsSoon();
    });
  }
  if (!standalone) {
    const studyRun = G.practice?.study ? G.runId : '';
    const enteredStudy = !!studyRun && studyRun !== lastStudyRun;
    lastStudyRun = studyRun;
    // 续档时主动读一次原题库，即使补题任务已经不在后台任务列表里。
    if (enteredStudy && G.runBankId !== SHIPPED_PACK.id) queueBankRefresh(G.runBankId);
  }

  // 面板刚关掉：把面板期间攒下的滚轮增量丢掉
  if (panelWasOpen && !modalOpen()) clearWheel();
  panelWasOpen = modalOpen();

  if (enemyHold > 0) enemyHold = Math.max(0, enemyHold - dt);

  advanceVictory(dt);
  advanceBattleBanner(dt);
  const quizEntry = animateQuestion(G.panel === lastPanel ? t - panelOpenedAt : 0, dt);

  const panel = G.panel;
  if (panel !== lastPanel) {
    if (panel.k === 'relics' || (panel.k !== lastPanel?.k &&
        (panel.k === 'deck' || panel.k === 'pile' || panel.k === 'help' || panel.k === 'settings'))) {
      playBattleSound('page');
    }
    panelOpenedAt = t;
    lastPanel = panel;
  }
  const inspecting = panel.k === 'relics' && !!panel.focus;
  const age = t - panelOpenedAt;
  const sheet = panel.k === 'none' ? ''
    : inspecting ? 'relics:focus'
    : panel.k === 'settings' && panel.shortcuts ? 'settings:shortcuts'
    : panel.k === 'settings' ? (panel.display ? 'settings:display' : `settings:${!!panel.form}:${!!panel.form?.connection}`)
    : panel.k === 'pack' ? `pack:${panel.deletion ? 'delete' : panel.page?.topic ? 'questions' : panel.page ? 'topics' : 'list'}`
    : panel.k === 'cardpick' ? `cardpick:${panel.mode}:${panel.pick !== undefined}`
    : panel.k;
  const combatHold = replaying() || enemyHold > 0 || enemyTurnQueued();
  const exitLocked = victoryLocked();
  navigationReady = beginTransition(G.screen, sheet, now,
    !sidePanelOpen() && panel.k !== 'question' && (!combatHold || exitLocked))
    && (quizEntry?.ready ?? true);
  setInputLock(combatHold || exitLocked || !navigationReady);
  setWheelShield(sidePanelOpen() || exitLocked || !navigationReady);
  if (exitLocked || !navigationReady) { clearWheel(); consumeDragY(); }
  const atStop = !!stopPanel();
  if (G.screen !== 'battle' && !atStop) closeMapPreview();
  const screen = mapPreview ? 'map' : G.screen;
  const battle = screen === 'battle';
  const map = screen === 'map';
  const previewOverPanel = mapPreview && (panel.k === 'reward' || atStop);
  const fighting = battle && !!G.enemy && G.enemy.hp > 0 && G.hp > 0;
  updateScore(fighting ? G.enemy?.type === 'boss' ? 'boss' : 'battle'
    : screen === 'shop' || screen === 'rest' || screen === 'event' ? 'rest' : 'archive',
    panel.k === 'question' || panel.k === 'deck' || panel.k === 'relics' || reviewingAnswers);
  const layer = previewOverPanel || (inspecting && (battle || map)) ? 'full'
    : reviewingAnswers ? 'backdrop' : worldLayer(panel.k, screen);
  const worldInteractive = navigationReady && !exitLocked && !inspecting;
  const showHud = battle || map || screen === 'rest' || screen === 'shop' || screen === 'event';
  const passiveRelics = showHud && !inspecting && !atStop && panel.k !== 'none' && !previewOverPanel && layer !== 'covered';
  const closing = runWipeClosing();
  const backdrop = closing ? undefined : battle ? battleBackdrop(G.stage)
    : screen === 'title' ? titleBackdrop()
      : map ? mapDesk()
      : screen === 'rest' || screen === 'shop' ? stopBackdrop(screen)
      : screen === 'report' ? archiveBackdrop() : undefined;
  beginFrame(backdrop, map && !closing ? updateMapBackdrop(dt, mapPreview) : undefined);
  if (screen === 'event' && !closing) { g.fillStyle = '#000'; fillViewport(); }
  beginTextFields(navigationReady && !sidePanelOpen());

  const sh = FX.shakeOffset();
  // 旧画面由过幕快照呈现，等幕布盖住后才准备新场景。
  if (!closing) {
    if (screen === 'title' || screen === 'report') drawMotes(t);
    if (battle) {
      // 手牌扇形的底部收进战场画幅。
      g.save();
      g.beginPath();
      g.rect(viewport.x, viewport.y, viewport.w, viewport.h);
      g.clip();
    }
    g.save();
    if (!mapPreview) g.translate(sh.x, sh.y);
    if (layer === 'full') {
      inputScope(0, 0, worldInteractive,
        () => drawSceneWorld(screen, t, dt, SCENE_HOOKS, showLibraryTools, victoryProgress() ?? 0,
          mapPreview ? closeMapPreview : undefined));
      // 特效和战场在同一层，场景震动时光刃跟着走。
      if (!mapPreview) FX.draw();
    }
    g.restore();

    if (battle) {
      if (layer === 'full') inputScope(0, 0, worldInteractive, () => drawBattleForeground(dt));
      g.restore();
    }
    if (!mapPreview && layer !== 'covered') FX.drawFlash();
    if (layer === 'backdrop') drawSceneScrim();
    if (layer === 'covered') drawSceneScrim(.69);
    // 单件鉴赏保留原场景，连同顶栏一起压到遮罩下，不让切换地图或出牌穿透。
    if (inspecting && (battle || map)) drawRunHud(false, map, showMap, true, true, dt);
    if (passiveRelics) drawPassiveRelics(dt);
    drawTransition(() => inputScope(0, 0, navigationReady, () => {
      // 浮层不跟屏幕震动；只跟随导航位移，同时移动对应热区。
      if (!previewOverPanel) drawOverlay(t, quizEntry, age, showLibraryTools);
      if (taskbarVisible() && (showHomeTools || taskbarOpen())) {
        drawTaskbar(dt, () => closeAnswerbar(true), showHomeTools && !reviewingAnswers);
      }
      if (showHomeTools) drawAnswerbar(dt, () => closeTaskbar(true));
    }));
    if (battle && layer === 'full' && !inspecting) drawBattleBanner();
  }
  drawRunWipe(RUN_HUD_HEIGHT);
  if (!inspecting && showHud) {
    drawRunHud(navigationReady && !exitLocked && !combatHold, map, showMap,
      battle || map || atStop, layer !== 'covered' && !passiveRelics, dt);
  }
  if (!closing && battle && layer === 'full' && !inspecting) drawBattleTooltip();
  // 只留背景时不画残留特效，但按 4 倍速散掉：关掉面板时画面已经是干净的。
  FX.update(dt * (layer === 'full' ? 1 : 4));


  endInput();
  endTextFields();
  requestAnimationFrame(frame);
}

async function boot() {
  // 离线构建即使经 HTTP 打开，也不连接同源服务。
  setServiceBase(standalone ? 'file:' : '');

  await initStudyMemory(standalone);
  // 卡面在 cards/catalog.ts 里，启动时只把英语内置题库灌进 BANK。
  initBank(SHIPPED_PACK.id, SHIPPED_PACK.md);
  if (!standalone) probeLibraryService(performance.now());
  if (import.meta.env.DEV) {
    // 开发 / 截图入口：生产构建不会执行这个分支。
    const { devJump } = await import('./dev/jump');
    devJump();
    const { installCog } = await import('./dev/cog');
    installCog({
      holdEnemy: (s) => { enemyHold = Math.max(enemyHold, s); },
      locked: () => !navigationReady || enemyHold > 0 || enemyTurnQueued() || replaying() || victoryLocked(),
      victoryProgress,
    });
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

resetBattleView();
boot();
