import { g, VH, VW } from '../gfx/canvas';
import { C, SCRIM, withAlpha } from '../gfx/theme';
import { drawBackdrop, drawMotes } from '../gfx/backdrop';
import { drawAtlas } from './atlas';
import { drawBattle } from './battle';
import { drawMap } from './map';
import { drawTitle } from './title';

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
 *
 * 遮罩因此退回单纯的氛围层（theme.ts 的 SCRIM），不再承担「挡字」的职责。
 * 顺带一个好处：被面板盖住的按钮不再注册热区，因为它们压根没被画出来。
 */

export type WorldLayer = 'full' | 'backdrop';

export function worldLayer(panelKind: string): WorldLayer {
  if (panelKind === 'none' || panelKind === 'question') return 'full';
  return 'backdrop';
}

/** 地图羊皮纸和战斗版画从独立画布合成。 */
export function drawSceneBackdrop(screen: string, t: number) {
  if (screen === 'battle' || screen === 'map') return;
  if (screen === 'atlas') {
    g.fillStyle = C.void;
    g.fillRect(0, 0, VW, VH);
    return;
  }
  if (screen !== 'title') drawBackdrop(0.58);
  drawMotes(t);
}

export interface SceneHooks {
  openPack(): void;
  openSettings(): void;
}

/** 只留背景的浮层共用遮罩；面板移动时，遮罩仍固定在画幅上。 */
export function drawSceneScrim() {
  g.fillStyle = withAlpha(C.void, SCRIM);
  g.fillRect(0, 0, VW, VH);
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
    default: drawBattle(t, dt, defeat); return;
  }
}
