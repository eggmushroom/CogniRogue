import { fillViewport, g } from '../gfx/canvas';
import { C, SCRIM, withAlpha } from '../gfx/theme';
import { drawStopArrival } from '../gfx/motion';
import { drawAtlas } from './atlas';
import { drawBattle } from './battle';
import { drawMap } from './map';
import { drawTitle } from './title';
import { drawEventScene } from './overlay';
import { drawRestScene } from './rest';
import { drawShopScene } from './overlay/shop';
import { G } from '../core/infra';
import { drawInterludeIllustration, drawShopkeeper } from './interlude-illustration';

/**
 * 分层绘制：组合根按「背景 / 世界 / 浮层」三层决定这一帧画到哪一层。
 *
 * 以前每块浮层都用一层很重的半透明黑把底下压住，遮罩被迫同时干两件事：
 * 营造氛围、挡住底层的白字和手牌。alpha 从 0.72 一路调到 0.9，
 * 标题大字、地图 HUD、幽灵手牌仍会在边框外透出来，而书架氛围也快被压没了。
 *
 * 现在每块浮层声明自己要看到多少底层世界：
 *   full      答题 —— 战场与立绘都要看得见，沿用 dimQuestion 的渐变
 *   backdrop  其余浮层 —— 只画场景背景，根本不生成会被透出来的文字和卡
 *   covered   战后奖励 —— 只保留压暗的战场布景，隐藏手牌与宝物栏
 *
 * 遮罩因此退回单纯的氛围层（theme.ts 的 SCRIM），不再承担「挡字」的职责。
 * 顺带一个好处：被面板盖住的按钮不再注册热区，因为它们压根没被画出来。
 */

export type WorldLayer = 'full' | 'backdrop' | 'covered';

export function worldLayer(panelKind: string, screen?: string): WorldLayer {
  if (screen === 'battle' && ['reward', 'powerdrop', 'cardget'].includes(panelKind)) return 'covered';
  if (screen === 'event') return panelKind === 'event' ? 'full' : 'backdrop';
  if (screen === 'rest' || screen === 'shop') return 'full';
  if (panelKind === 'none' || panelKind === 'question') return 'full';
  return 'backdrop';
}

export interface SceneHooks {
  openPack(): void;
  openSettings(): void;
}

/** 只留背景的浮层共用整屏遮罩。 */
export function drawSceneScrim(alpha = SCRIM) {
  g.fillStyle = withAlpha(C.void, alpha);
  fillViewport();
}

/** 世界层：HUD / 节点 / 立绘 / 手牌，以及它们各自的点击热区。 */
export function drawSceneWorld(
  screen: string, t: number, dt: number, hooks: SceneHooks, showLibraryTools: boolean,
  defeat: number, closeMapPreview?: () => void,
) {
  switch (screen) {
    case 'atlas': drawAtlas(t); return;
    case 'title': drawTitle(hooks.openSettings, showLibraryTools ? hooks.openPack : undefined); return;
    case 'map': drawMap(closeMapPreview); return;
    case 'rest': drawInterludeIllustration('rest', t); drawStopArrival('rest', () => drawRestScene(dt)); return;
    case 'shop': {
      const shop = G.panel;
      if (shop.k === 'shop') drawShopScene(shop, t, dt);
      else drawShopkeeper(t, dt);
      return;
    }
    case 'event':
      if (G.panel.k === 'event') {
        drawInterludeIllustration('event', t, G.panel.ev.id);
        drawStopArrival('event', drawEventScene);
      }
      return;
    default: drawBattle(t, dt, defeat); return;
  }
}
