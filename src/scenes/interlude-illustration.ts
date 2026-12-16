import { drawCampHero } from '../gfx/art/camp-hero';
import { drawShopkeeperArt } from '../gfx/art/shopkeeper';
import { g, VH, viewport, VW } from '../gfx/canvas';
import { clamp01 } from '../gfx/geom';
import { reduceMotion } from '../gfx/motion';
import { counterDisplay } from '../gfx/art/counter';
import { hover, onClick } from '../input';

function drawFire(t: number, x: number, y: number) {
  const flicker = 0.88 + Math.sin(t * 9.2) * 0.08 + Math.sin(t * 15.4 + 1.3) * 0.04;
  g.save();
  const halo = g.createRadialGradient(x, y - 45, 6, x, y - 45, 263);
  halo.addColorStop(0, 'rgba(244,164,77,.35)');
  halo.addColorStop(1, 'rgba(226,165,92,0)');
  g.fillStyle = halo;
  g.fillRect(x - 270, y - 310, 540, 550);

  g.lineCap = 'round';
  g.strokeStyle = '#34231b';
  g.lineWidth = 15;
  g.beginPath();
  g.moveTo(x - 52, y + 5);
  g.lineTo(x + 46, y - 12);
  g.moveTo(x - 45, y - 13);
  g.lineTo(x + 52, y + 5);
  g.stroke();

  const flame = (width: number, height: number, color: string, phase: number, offset: number) => {
    const h = height * (0.91 + Math.sin(t * 7 + phase) * 0.08) * flicker;
    const tip = x + offset + Math.sin(t * 5 + phase) * width * .15;
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(x + offset - width / 2, y + 2);
    g.bezierCurveTo(x + offset - width * .9, y - h * .27, tip - width * .13, y - h * .55, tip, y - h);
    g.bezierCurveTo(tip + width * .55, y - h * .68, tip + width * .17, y - h * .57, tip + width * .31, y - h * .47);
    g.bezierCurveTo(tip + width * .89, y - h * .2, x + offset + width * .66, y - h * .07, x + offset + width / 2, y + 2);
    g.closePath();
    g.fill();
  };
  flame(88, 165, '#a95735', .2, -37);
  flame(95, 210, '#d98940', 1.1, 5);
  flame(62, 148, '#e7a855', 2.4, 39);
  flame(40, 140, '#f4cc81', 2.7, -15);
  flame(48, 106, '#f9dfa5', 4.1, 20);
  g.restore();
}

let shopkeeperAttention = 0;
let hoverAge = 1;
let wasHovered = false;

function smooth(progress: number) {
  const p = clamp01(progress);
  return p * p * (3 - 2 * p);
}

function waveAt(age: number) {
  const p = clamp01((age - .27) / .52);
  return Math.sin(p * Math.PI * 4) * Math.sin(p * Math.PI) * .22;
}

export function drawShopkeeper(t: number, dt: number, visitAge = Infinity, openShelf?: () => void) {
  // 布景按 cover 裁切，柜台台面在原画的 562–601；把手和货品落在同一条线上。
  const cover = Math.max(viewport.w / VW, viewport.h / VH);
  const y = VH / 2 + (576 - VH / 2) * cover;
  const x = VW / 2 - 38;
  const scale = 1.48 * Math.min(1.33, cover);
  counterDisplay(y);
  const bounds = { x: x - 101 * scale, y: y - 232 * scale, w: 233 * scale, h: 249 * scale };
  const lit = !!openShelf && hover(bounds.x, bounds.y, bounds.w, bounds.h);
  const still = reduceMotion();
  if (lit && !wasHovered) hoverAge = 0;
  else hoverAge = Math.min(1, hoverAge + dt);
  wasHovered = lit;
  shopkeeperAttention = still ? Number(lit)
    : clamp01(shopkeeperAttention + dt / (lit ? .29 : .37) * (lit ? 1 : -1));
  const attention = smooth(shopkeeperAttention);
  const greetingAge = visitAge - .35;
  const greeting = still ? 0 : smooth(greetingAge / .32) * (1 - smooth((greetingAge - .81) / .38));
  const lift = still ? 0 : greeting + attention * (1 - greeting);
  const idle = still ? 0 : Math.sin(t * 1.5);
  const blink = still ? 0 : Math.max(0, 1 - Math.abs((t % 4.3 - 2.7) / .095));
  drawShopkeeperArt(x, y, scale, {
    lean: idle * .008 - lift * .042,
    nod: idle * .019 + lift * .075,
    lift, blink, attention,
    wave: still ? 0 : waveAt(greetingAge) * (1 - attention) + waveAt(hoverAge) * attention,
  });
  if (openShelf) onClick(bounds.x, bounds.y, bounds.w, bounds.h, openShelf, '查看商品');
  return y;
}

export function drawRestIllustration(t: number) {
  drawFire(reduceMotion() ? 0 : t, 720, 529);
  drawCampHero();
}
