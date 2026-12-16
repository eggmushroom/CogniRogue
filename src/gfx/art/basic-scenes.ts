import { g, withContext } from '../canvas';
import { paperGrain } from '../paper-grain';
import { paintScene } from './card-plates';

// 在原画上方多画一小段天空，给卷标的弧线留出遮挡余量。
const WIDTH = 320, HEIGHT = 160, HEAD = 16;
const artCache = new Map<string, HTMLCanvasElement>();

export function drawCardScene(id: string) {
  let scene = artCache.get(id);
  if (!scene) {
    scene = document.createElement('canvas');
    scene.width = WIDTH * 1.5; scene.height = (HEAD + HEIGHT) * 1.5;
    const ctx = scene.getContext('2d')!;
    ctx.scale(1.5, 1.5); ctx.translate(0, HEAD); ctx.lineJoin = ctx.lineCap = 'round';
    withContext(ctx, () => paintScene(id, HEAD));
    ctx.fillStyle = paperGrain(ctx); ctx.fillRect(0, -HEAD, WIDTH, HEAD + HEIGHT);
    artCache.set(id, scene);
  }
  g.drawImage(scene, 5, 33, 210, 210 * (HEAD + HEIGHT) / WIDTH);
}
