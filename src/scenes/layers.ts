import { archiveBackdrop, drawMotes } from '../gfx/backdrop';
import { mapDesk } from '../gfx/map-backdrop';
import { battleBackdrop, titleBackdrop } from '../gfx/stage-backdrop';
import { stopBackdrop } from '../gfx/interlude-backdrop';
import * as FX from '../gfx/fx';
import { updateScore } from '../gfx/battle-audio';
import { inputLocked, inputScope } from '../input';
import { openingHandArt } from './battle/hand';
import { drawBattleTooltip } from './battle/arena';
import { drawPassiveRelics, stopPanel, drawRunHud, RUN_HUD_HEIGHT } from './run-hud';
import { beginFrame, fillViewport, g, viewport } from '../gfx/canvas';
import { C, SCRIM, withAlpha } from '../gfx/theme';
import { drawStopArrival, drawRunWipe, drawTransition, runWipeClosing } from '../gfx/motion';
import { drawAtlas } from './atlas';
import { drawBattle, drawBattleBanner, drawBattleForeground, firstBattleArt, prepareBattleFrame } from './battle';
import { drawMap, prepareMap, updateMapBackdrop } from './map';
import { drawTitle } from './title';
import { drawEventScene } from './event';
import { drawRestScene } from './rest';
import { drawShopScene } from './overlay/shop';
import { G } from '../core/infra';
import { drawRestIllustration, drawShopkeeper } from './interlude-illustration';

// 遮罩只负责压暗背景；被遮住的世界不绘制，也不注册热区。
type Screen = typeof G.screen;
type WorldLayer = 'full' | 'backdrop' | 'covered';

function worldLayer(screen: Screen, panelKind: typeof G.panel.k): WorldLayer {
  if (screen === 'battle' && ['reward', 'powerdrop', 'cardget'].includes(panelKind)) return 'covered';
  if (screen === 'event') return panelKind === 'event' ? 'full' : 'backdrop';
  if (screen === 'rest' || screen === 'shop') return 'full';
  if (panelKind === 'none' || panelKind === 'question') return 'full';
  return 'backdrop';
}

function backdropFor(screen: Screen) {
  switch (screen) {
    case 'battle': return battleBackdrop(G.stage).finish();
    case 'title': return titleBackdrop();
    case 'map': return mapDesk();
    case 'rest': case 'shop': return stopBackdrop(screen);
    case 'report': return archiveBackdrop();
  }
}

let firstArt: Generator<void> | undefined = firstBattleArt();
let openingArt: Generator<void> | undefined;

export function prepareNextScene() {
  const closing = G.screen === 'battle' && runWipeClosing();
  if (!closing) openingArt = undefined;
  if (G.screen === 'title') {
    if (!prepareMap()) return;
  } else if (G.screen !== 'map' && !closing) return;

  const stage = G.screen === 'title' ? 1 : G.stage;
  if (!battleBackdrop(stage).advance()) return;
  // 快速进入时优先准备本场实际抽到的牌，不等通用素材全部就绪。
  if (closing && !(openingArt ??= openingHandArt()).next().done) return;
  if (firstArt?.next().done) firstArt = undefined;
}

/** 只留背景的浮层共用整屏遮罩。 */
function drawSceneScrim(alpha: number) {
  g.fillStyle = withAlpha(C.void, alpha);
  fillViewport();
}

interface FrameOptions {
  readingQuestion: boolean;
  hooks: { openPack(): void; openSettings(): void };
  navigationReady: boolean;
  mapPreview: boolean;
  showLibraryTools: boolean;
  reviewingAnswers: boolean;
  showMap(): void;
  closeMapPreview(): void;
  drawPanels(previewOverPanel: boolean): void;
}

function drawSceneWorld(screen: Screen, t: number, dt: number, options: FrameOptions) {
  const { hooks, showLibraryTools, mapPreview, closeMapPreview } = options;
  switch (screen) {
    case 'atlas':
      if (import.meta.env.DEV) drawAtlas(t);
      return;
    case 'title': drawTitle(hooks.openSettings, showLibraryTools ? hooks.openPack : undefined); return;
    case 'map': drawMap(mapPreview ? closeMapPreview : undefined); return;
    case 'rest': drawRestIllustration(t); drawStopArrival('rest', () => drawRestScene(dt)); return;
    case 'shop': {
      const shop = G.panel;
      if (shop.k === 'shop') drawShopScene(shop, t, dt);
      else drawShopkeeper(t, dt);
      return;
    }
    case 'event':
      if (G.panel.k === 'event') drawStopArrival('event', drawEventScene);
      return;
  }
}

function drawWorld(screen: Screen, t: number, dt: number, options: FrameOptions, interactive: boolean) {
  const { mapPreview } = options;
  const battle = screen === 'battle' ? prepareBattleFrame(dt) : undefined;
  if (battle) {
    // 手牌扇形的底部收进战场画幅。
    g.save();
    g.beginPath();
    g.rect(viewport.x, viewport.y, viewport.w, viewport.h);
    g.clip();
  }
  g.save();
  if (!mapPreview) {
    const sh = FX.shakeOffset();
    g.translate(sh.x, sh.y);
  }
  inputScope(0, 0, interactive, () => {
    if (battle) drawBattle(t, dt, battle, options.readingQuestion);
    else drawSceneWorld(screen, t, dt, options);
  });
  // 特效和战场在同一层，场景震动时光刃跟着走。
  if (!mapPreview) FX.draw();
  g.restore();
  if (battle) {
    inputScope(0, 0, interactive, () => drawBattleForeground(battle));
    g.restore();
  }
}

export function drawSceneLayers(t: number, dt: number, options: FrameOptions) {
  const { mapPreview, showMap, navigationReady, reviewingAnswers, drawPanels } = options;
  const panel = G.panel;
  const inspecting = panel.k === 'relics' && !!panel.focus;
  const atStop = !!stopPanel();
  const screen = mapPreview ? 'map' : G.screen;
  const battle = screen === 'battle';
  const map = screen === 'map';
  const previewOverPanel = mapPreview && (panel.k === 'reward' || atStop);
  const stop = screen === 'rest' || screen === 'shop' || screen === 'event';
  const foe = battle && G.hp > 0 ? G.enemy : null;
  const music = foe && foe.hp > 0 ? (foe.type === 'boss' ? 'boss' : 'battle') : (stop ? 'rest' : 'archive');
  updateScore(music, panel.k === 'question' || panel.k === 'deck' || panel.k === 'relics' || reviewingAnswers);

  const inspectWorld = inspecting && (battle || map);
  const layer = previewOverPanel || inspectWorld ? 'full'
    : reviewingAnswers ? 'backdrop' : worldLayer(screen, panel.k);
  const showHud = battle || map || stop;
  const passiveRelics = showHud && !inspecting && !atStop && panel.k !== 'none' && !previewOverPanel && layer !== 'covered';
  const closing = runWipeClosing();
  const showBattleUi = !closing && battle && layer === 'full' && !inspecting;
  beginFrame(closing ? undefined : backdropFor(screen), map && !closing ? updateMapBackdrop(dt, mapPreview) : undefined);
  if (screen === 'event' && !closing) { g.fillStyle = '#000'; fillViewport(); }

  if (!closing) {
    if (screen === 'title' || screen === 'report') drawMotes(t);
    if (layer === 'full') drawWorld(screen, t, dt, options, !inputLocked() && !inspecting);
    if (!mapPreview && layer !== 'covered') FX.drawFlash();
    if (layer !== 'full') drawSceneScrim(layer === 'covered' ? .69 : SCRIM);
    // 单件鉴赏保留原场景，连同顶栏一起压到遮罩下，不让切换地图或出牌穿透。
    if (inspectWorld) drawRunHud(false, map, showMap, true, true, dt);
    if (passiveRelics) drawPassiveRelics(dt);
    drawTransition(() => inputScope(0, 0, navigationReady, () => drawPanels(previewOverPanel)));
    if (showBattleUi) drawBattleBanner();
  }
  drawRunWipe(RUN_HUD_HEIGHT);
  if (!inspecting && showHud) {
    drawRunHud(!inputLocked(), map, showMap,
      battle || map || atStop, layer !== 'covered' && !passiveRelics, dt);
  }
  if (showBattleUi) drawBattleTooltip();
  // 只留背景时不画残留特效，但按 4 倍速散掉：关掉面板时画面已经是干净的。
  FX.update(dt * (layer === 'full' ? 1 : 4));
}
