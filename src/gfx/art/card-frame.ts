import type { CardType } from '../../core/model';
import { g, withContext } from '../canvas';
import { cutOutline } from '../foreground';
import { paperGrain } from '../paper-grain';
import { CARD_PAPER, PRINT, tone, withAlpha } from '../theme';
import { drawArtIcon, type ArtIconName } from './icons';

type Kind = CardType | 'junk';

// 统一用 220 宽的坐标。画窗只换下沿轮廓，类型签和画心不随文字移动。
const trim = {
  attack:  { band: '#d9bd92', seal: '#994f38', sill: 'V124 L110 147 L17 124' },
  defense: { band: '#b0c3b3', seal: '#3d696b', sill: 'V123 Q192 143 110 147 Q28 143 17 123' },
  skill:   { band: '#c6b3ad', seal: '#705562', sill: 'V134 Q203 147 190 147 H30 Q17 147 17 134' },
  junk:    { band: '#aaa397', seal: '#5e5954', sill: 'V136 L192 147 H28 L17 136' },
};

function outline(h: number, inset = 0) {
  g.beginPath();
  cutOutline(g, inset, inset, 220 - 2 * inset, h - 2 * inset);
}

function inlay(d: string, fill: string, edge?: string, width = 1) {
  const path = new Path2D(d);
  g.fillStyle = fill;
  g.fill(path);
  if (edge) {
    g.lineWidth = width; g.strokeStyle = edge; g.stroke(path);
  }
}

// 顺着折痕排短线，与立绘的刻线使用相同的明暗关系。
function hatch(x: number, y: number, count: number, length: number, color: string) {
  g.beginPath();
  for (let i = 0; i < count; i++) {
    const start = x + i * 3;
    g.moveTo(start, y);
    g.lineTo(start + length, y - length);
  }
  g.lineWidth = .85;
  g.strokeStyle = color;
  g.stroke();
}

function paintFrame(kind: Kind, icon: ArtIconName, h: number) {
  const { band, seal, sill } = trim[kind];
  const dark = PRINT.ink;
  g.lineJoin = 'round';
  // 斜裁的深色书布，纸芯只在受光面和磨破的转角露出。
  outline(h, 1);
  g.fillStyle = '#4b5653'; g.fill();
  g.lineWidth = 2; g.strokeStyle = dark; g.stroke();
  g.save();
  g.clip();
  inlay(`M2 4L208 2L218 13L206 5L150 6L154 4L47 6L7 8L5 84L3 76L4 ${h-18}Z`, '#c5b89a');
  inlay(`M218 16L214 41L213 ${h-18}L203 ${h-7}L20 ${h-5}L2 ${h-12}V${h}H219Z`, '#262824');
  inlay(`M3 ${h-21}L7 ${h-12}L15 ${h-5}L42 ${h-4}L10 ${h-3}Z M214 95L217 83L216 124Z`, '#ac9e80');
  outline(h, 8);
  g.lineWidth = 1; g.strokeStyle = '#242624bf'; g.stroke();
  outline(h, 12);
  const ink = g.createLinearGradient(0, 130, 0, h);
  ink.addColorStop(0, '#262622'); ink.addColorStop(.5, '#393935'); ink.addColorStop(1, '#302f2b');
  g.fillStyle = ink; g.fill();
  g.lineWidth = 1.25; g.strokeStyle = '#938b74'; g.stroke();
  for (const side of [-1, 1]) {
    g.save(); g.translate(110, 0); g.scale(side, 1);
    hatch(68, h - 2, 11, 5, '#16151266');
    hatch(94, h - 9, 3, 7, '#e0cfa855');
    g.restore();
  }

  // 画窗压在说明纸面上，露出窄纸边和一道平行的墨线。
  const aperture = new Path2D('M17 48 Q17 35 110 35 Q203 35 203 48 ' + sill + ' Z');
  g.save();
  g.translate(0, 3);
  g.strokeStyle = '#17151188'; g.lineWidth = 13; g.stroke(aperture);
  g.restore();
  g.strokeStyle = dark; g.lineWidth = 11; g.stroke(aperture);
  g.strokeStyle = tone(band, -.13); g.lineWidth = 7; g.stroke(aperture);
  g.strokeStyle = dark; g.lineWidth = 2.5; g.stroke(aperture);
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000'; g.fill(aperture);
  g.restore();

  // 卷标的折面用分色和排线表现，中央留给油墨印字。
  for (const side of [-1, 1]) {
    g.save(); g.translate(110, 0); g.scale(side, 1);
    inlay('M88 28Q110 36 113 59Q110 53 91 52Q81 52 83 44Z', tone(band, -.18), dark, 1.6);
    inlay('M83 46Q99 35 101 28L89 29Z', tone(band, -.6));
    hatch(87, 50, 5, 7, '#251e1977');
    g.restore();
  }
  inlay('M9 28 C10 15 60 9 110 9 S210 15 211 28 Q212 34 194 45 C177 32 43 32 26 45 Q8 34 9 28Z',
    band, dark, 1.8);
  inlay('M15 23 Q34 10 110 10 Q186 10 205 23 Q176 13 110 13 Q44 13 15 23Z', '#fff3d786');
  inlay('M21 38 Q47 30 89 33 Q46 34 26 44Z M199 38 Q173 30 131 33 Q174 34 194 44Z', '#39281940');
  hatch(180, 34, 6, 7, '#40251350');
  hatch(23, 34, 6, 7, '#40251350');
  inlay('M85 147L90 138H130L135 147L130 157H90Z', band, dark, 1.6);
  inlay('M89 152L131 152L129 156H91Z', '#33251730');

  // 角徽是分类印记，不标体力消耗。
  g.save();
  g.translate(14, 14);
  inlay('M-12 -18 H12 L18 -12 V12 L12 18 H-12 L-18 12 V-12 Z', CARD_PAPER.hi, dark, 2);
  inlay('M-9 -14 H9 L14 -9 V9 L9 14 H-9 L-14 9 V-9 Z', seal, dark, 1.6);
  drawArtIcon(icon, 0, 0, 27, '#f4e7ca');
  g.restore();

  // 仅在有墨的地方叠一次场景纸纹，镂空部分保留原画自己的纤维。
  g.globalCompositeOperation = 'source-atop';
  g.globalAlpha = .74;
  g.fillStyle = paperGrain(g); g.fillRect(-6, -6, 232, h + 12);
}

// 只缓存各类牌共用的镂空边框。精炼、悬停和实时结算均不改变原画或边框。
const frames = new Map<string, HTMLCanvasElement>();

export function cardFrame(kind: Kind, icon: ArtIconName, h: number) {
  const height = Math.round(h * 2);
  const key = kind + height;
  let frame = frames.get(key);
  if (!frame) {
    frame = document.createElement('canvas');
    frame.width = 464; frame.height = height + 24;
    const ctx = frame.getContext('2d')!;
    ctx.scale(2, 2); ctx.translate(6, 6);
    withContext(ctx, () => paintFrame(kind, icon, height / 2));
    frames.set(key, frame);
  }
  return frame;
}

export function drawCardFrame(frame: HTMLCanvasElement, scene: HTMLCanvasElement, h: number, lit: boolean) {
  g.save();
  outline(h);
  g.shadowColor = lit ? withAlpha(PRINT.ward, .5) : '#140d08bd';
  g.shadowBlur = lit ? 6 : 5;
  g.shadowOffsetY = lit ? 1 : 4;
  g.fillStyle = PRINT.ink; g.fill();
  if (lit) {
    g.lineWidth = 5; g.strokeStyle = PRINT.ward; g.stroke();
  }
  g.restore();
  g.drawImage(scene, 5, 33, 210, 210 * scene.height / scene.width);
  g.drawImage(frame, -6, -6, 232, frame.height / 2);
}
