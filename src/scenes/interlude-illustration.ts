import { drawCampHero } from '../gfx/art/camp-hero';
import { drawShopkeeperArt } from '../gfx/art/shopkeeper';
import { g, VW } from '../gfx/canvas';
import { cut, drawPaperCutout, joint, lens, line, rivet, vent } from '../gfx/creature-paper';
import { clamp01 } from '../gfx/geom';
import { reduceMotion } from '../gfx/motion';
import { withAlpha } from '../gfx/theme';
import { hoverLabel } from '../gfx/ui';
import { hover, onClick } from '../input';

type StopScene = 'rest' | 'event';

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
  const x = VW / 2 - 38;
  const y = 576;
  const scale = 1.48;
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
  if (lit) hoverLabel('查看商品', x, y + 35);
}

type EventPalette = { paper: string; edge: string; accent: string; ink: string };

const EVENT_PALETTES: Record<string, EventPalette> = {
  'index-cards': { paper: '#e2c995', edge: '#8f6848', accent: '#bc8752', ink: '#30261f' },
  notebook: { paper: '#cbb28b', edge: '#735744', accent: '#a96857', ink: '#29231f' },
  keeper: { paper: '#d0bd8c', edge: '#806747', accent: '#d1a85d', ink: '#28231d' },
  'lamp-hall': { paper: '#d4bd87', edge: '#725e42', accent: '#edc575', ink: '#28231d' },
  'book-lift': { paper: '#d2ba8d', edge: '#735942', accent: '#a8664c', ink: '#28231d' },
  copier: { paper: '#c7b591', edge: '#5a665b', accent: '#84b89b', ink: '#242724' },
  'wrong-page': { paper: '#e1d0aa', edge: '#897454', accent: '#b77c6d', ink: '#30271f' },
  drawer: { paper: '#c8ae80', edge: '#644b36', accent: '#c18d53', ink: '#28221c' },
  'lamp-oil': { paper: '#d7c18f', edge: '#736044', accent: '#e2bd67', ink: '#28231d' },
  'book-cart': { paper: '#c9b18a', edge: '#624b38', accent: '#a76e52', ink: '#27221d' },
  bindery: { paper: '#cfb48a', edge: '#614638', accent: '#a76047', ink: '#29221d' },
  'shelf-gap': { paper: '#c3a987', edge: '#554538', accent: '#94a27b', ink: '#211e1b' },
  damp: { paper: '#b9b39a', edge: '#5e6753', accent: '#7e9f8b', ink: '#252723' },
  'lost-found': { paper: '#cdb891', edge: '#685645', accent: '#a67d71', ink: '#28231f' },
  'section-index': { paper: '#d2bd93', edge: '#64513e', accent: '#a8584e', ink: '#29231e' },
  'tracing-table': { paper: '#ddd0ad', edge: '#66594a', accent: '#9fb8b1', ink: '#27231f' },
  palimpsest: { paper: '#d5c19a', edge: '#705c44', accent: '#b47a55', ink: '#28221d' },
  'proof-sheets': { paper: '#cdb58a', edge: '#624b38', accent: '#a64f42', ink: '#28211c' },
  'margin-scale': { paper: '#d5c195', edge: '#5e4d3c', accent: '#b38a4c', ink: '#28231d' },
};

function eventShape(path: string, fill: string, edge: string, width = 3) {
  cut(path, fill, edge, width, .34);
}

function drawLooseCard(x: number, y: number, angle: number, accent: string, paper: string, ink: string) {
  g.save(); g.translate(x, y); g.rotate(angle);
  eventShape('M-37 -54 L33 -54 L39 49 L-31 56Z', paper, ink, 3);
  eventShape('M-25 -40 L21 -41 L20 -32 L-25 -31Z', accent, ink, 1.5);
  g.strokeStyle = withAlpha(ink, .56); g.lineWidth = 1.3;
  for (let i = 0; i < 4; i++) {
    g.beginPath(); g.moveTo(-22, -16 + i * 13); g.lineTo(17 - (i % 2) * 9, -17 + i * 13); g.stroke();
  }
  g.restore();
}

function drawOpenBook(accent: string, paper: string, edge: string, ink: string) {
  eventShape('M-125 -86 Q-72 -104 -8 -75 L-8 57 Q-68 27 -125 53Z', paper, ink, 4);
  eventShape('M8 -75 Q71 -105 125 -86 L125 53 Q66 27 8 57Z', '#b99c70', ink, 4);
  g.strokeStyle = edge; g.lineWidth = 2;
  for (let i = 0; i < 5; i++) {
    const y = -54 + i * 21;
    g.beginPath(); g.moveTo(-100, y); g.quadraticCurveTo(-58, y - 8, -24, y + 1); g.stroke();
    g.beginPath(); g.moveTo(27, y + 1); g.quadraticCurveTo(68, y - 8, 103, y); g.stroke();
  }
  eventShape('M-9 -76 L0 -86 L9 -76 L8 58 L0 66 L-8 57Z', accent, ink, 2);
}

function drawLantern(t: number, accent: string, paper: string, edge: string, ink: string) {
  g.strokeStyle = ink; g.lineWidth = 6;
  g.beginPath(); g.moveTo(0, -234); g.lineTo(0, -196); g.stroke();
  eventShape('M-61 -194 L61 -194 L45 -164 L-45 -164Z', edge, ink, 3);
  eventShape('M-43 -160 L43 -160 L35 -56 L-35 -56Z', paper, ink, 4);
  eventShape('M-25 -139 Q-8 -167 0 -124 Q19 -157 27 -117 L19 -76 L-22 -76Z', accent, ink, 2.5);
  g.fillStyle = withAlpha(accent, .14 + .04 * Math.sin(t * 4));
  g.beginPath(); g.ellipse(0, -110, 120, 143, 0, 0, Math.PI * 2); g.fill();
  eventShape('M-58 -54 L58 -54 L76 -37 L-76 -37Z', edge, ink, 3);
}

function drawEventWarden(t: number, palette: EventPalette) {
  const { paper, edge, accent, ink } = palette;
  const sway = Math.sin(t * .75) * 2;
  g.save(); g.translate(sway, 0);
  eventShape('M-71 0 L-58 -71 L-44 -112 L-40 -165 L-22 -199 L0 -211 L27 -195 L43 -163 L48 -112 L63 -70 L76 0 L48 9 L-47 9Z', '#574737', ink, 4);
  eventShape('M-61 -151 L-48 -190 L-24 -214 L5 -216 L33 -195 L47 -160 L24 -170 L3 -159 L-20 -170 L-40 -154Z', edge, ink, 3);
  eventShape('M-28 -156 L-17 -170 L7 -173 L26 -158 L22 -126 L0 -116 L-25 -126Z', ink, paper, 2);
  lens(-12, -148, 7.5, false, .78);
  lens(12, -148, 7.5, false, .78);
  eventShape('M-47 -99 L-24 -111 L0 -75 L24 -111 L48 -98 L57 -8 L0 3 L-57 -8Z', paper, ink, 3);
  eventShape('M-21 -85 L0 -74 L21 -85 L16 -30 L0 -19 L-16 -30Z', accent, ink, 2);
  vent(-13, -58, 13, 3, 5, ink);
  joint(-34, -92, 6);
  joint(34, -92, 6);
  for (const x of [-34, 34]) {
    g.save(); g.translate(x, -22); rivet(); g.restore();
  }
  g.restore();
}

function drawEventIllustration(key: string, t: number) {
  const p = EVENT_PALETTES[key];
  if (!p) return;
  const y = 610 + (reduceMotion() ? 0 : Math.sin(t * .8) * 2);
  drawPaperCutout({ size: 470 }, { x: 318, y }, () => {
    g.save();
    g.translate(318, y);
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.fillStyle = 'rgba(12,9,7,.3)';
    g.beginPath(); g.ellipse(0, 16, 176, 22, 0, 0, Math.PI * 2); g.fill();

    switch (key) {
    case 'index-cards':
      drawLooseCard(-74, -75, -.18, p.accent, p.paper, p.ink);
      drawLooseCard(0, -103, .08, p.edge, '#e4d3ad', p.ink);
      drawLooseCard(76, -58, .2, p.accent, '#cfb68b', p.ink);
      break;
    case 'notebook':
      drawOpenBook(p.accent, p.paper, p.edge, p.ink);
      eventShape('M-152 -96 L-139 -132 L-126 -96 L-139 -70Z', p.accent, p.ink, 2);
      break;
    case 'keeper':
      drawEventWarden(t, p);
      break;
    case 'lamp-hall':
      drawLantern(t, p.accent, p.paper, p.edge, p.ink);
      for (const x of [-135, 135]) {
        g.save(); g.translate(x, -77); g.scale(.52, .52); drawLantern(t + x, p.edge, p.paper, p.edge, p.ink); g.restore();
      }
      break;
    case 'book-lift':
      eventShape('M-102 4 L-102 -223 M-73 4 L-73 -223 M-103 -191 L-73 -191 M-103 -144 L-73 -144 M-103 -97 L-73 -97 M-103 -50 L-73 -50', 'transparent', p.ink, 6);
      eventShape('M-37 -216 L61 -207 L52 -117 L-45 -124Z', p.paper, p.ink, 4);
      eventShape('M-27 -200 L47 -195 L42 -183 L-30 -188Z', p.accent, p.ink, 2);
      eventShape('M-15 -112 L78 -103 L71 -86 L-20 -96Z', p.edge, p.ink, 3);
      break;
    case 'copier':
      eventShape('M-141 -114 L108 -114 L143 -78 L143 0 L-141 0Z', p.edge, p.ink, 4);
      eventShape('M-104 -173 L77 -173 L107 -120 L-122 -120Z', '#7c8977', p.ink, 3);
      eventShape('M-73 -159 L41 -159 L57 -132 L-88 -132Z', p.paper, p.ink, 2);
      eventShape('M-98 -66 L99 -66 L99 -12 L-98 -12Z', p.ink, p.paper, 2);
      eventShape('M45 -101 L74 -101 L74 -88 L45 -88Z', p.accent, p.paper, 1);
      eventShape('M-54 -8 L68 -8 L52 65 L-40 65Z', p.paper, p.ink, 3);
      break;
    case 'wrong-page':
      eventShape('M-93 -208 L72 -199 L96 -139 L82 -98 L98 -59 L76 -12 L-89 -20 L-105 -71 L-88 -111 L-107 -158Z', p.paper, p.ink, 4);
      eventShape('M-60 -168 L53 -162 M-57 -139 L31 -136 M-59 -109 L44 -107 M-55 -78 L16 -78', 'transparent', p.edge, 3);
      eventShape('M48 -199 L72 -199 L96 -139 L73 -142Z', p.accent, p.ink, 2);
      break;
    case 'drawer':
      eventShape('M-121 -198 L105 -198 L123 4 L-140 4Z', p.edge, p.ink, 4);
      for (let i = 0; i < 4; i++) {
        const y = -164 + i * 43;
        eventShape(`M-103 ${y} L91 ${y} L96 ${y + 34} L-107 ${y + 34}Z`, p.paper, p.ink, 2);
        eventShape(`M-21 ${y + 10} L16 ${y + 10} L16 ${y + 18} L-21 ${y + 18}Z`, p.accent, p.ink, 1.4);
      }
      break;
    case 'lamp-oil':
      eventShape('M-39 -158 L39 -158 L33 -130 L53 -106 L45 -31 Q0 6 -45 -31 L-53 -106 L-33 -130Z', p.paper, p.ink, 4);
      eventShape('M-22 -118 L22 -118 L34 -48 Q0 -25 -34 -48Z', p.accent, p.edge, 2);
      eventShape('M-54 -181 L54 -181 L47 -158 L-47 -158Z', p.edge, p.ink, 3);
      eventShape('M-3 -225 L3 -182', 'transparent', p.ink, 4);
      eventShape('M-99 -50 L-72 -70 L-61 -46 L-74 -13 L-103 -14Z', p.edge, p.ink, 3);
      break;
    case 'book-cart':
      eventShape('M-135 -61 L124 -61 L98 -15 L-120 -15Z', p.edge, p.ink, 4);
      eventShape('M-130 -10 L-102 -10 L-115 28 L-139 28Z M90 -10 L118 -10 L134 28 L109 28Z', 'transparent', p.ink, 6);
      for (const [x, y, a] of [[-75, -114, -.08], [0, -145, .04], [67, -108, .12]]) drawLooseCard(x, y, a, p.accent, p.paper, p.ink);
      g.strokeStyle = p.ink; g.lineWidth = 8;
      for (const x of [-105, 105]) { g.beginPath(); g.arc(x, 31, 23, 0, Math.PI * 2); g.stroke(); }
      break;
    case 'bindery':
      eventShape('M-128 -193 L-88 -193 L-88 -22 L-128 -22Z M88 -193 L128 -193 L128 -22 L88 -22Z M-128 -193 L128 -193 L128 -166 L-128 -166Z', p.edge, p.ink, 4);
      eventShape('M-71 -125 L71 -125 L86 -98 L-86 -98Z', p.accent, p.ink, 3);
      eventShape('M-83 -75 L83 -75 L83 -22 L-83 -22Z', p.paper, p.ink, 3);
      g.strokeStyle = p.paper; g.lineWidth = 5;
      g.beginPath(); g.moveTo(-20, -95); g.bezierCurveTo(-55, -53, 48, -51, 8, 9); g.stroke();
      break;
    case 'shelf-gap':
      eventShape('M-165 -199 L-46 -199 L-46 -111 L-165 -111Z M47 -199 L165 -199 L165 -111 L47 -111Z M-165 -100 L-52 -100 L-52 -12 L-165 -12Z M52 -100 L165 -100 L165 -12 L52 -12Z', p.edge, p.ink, 4);
      eventShape('M-40 -190 L41 -190 L31 -41 L-32 -41Z', p.paper, p.ink, 3);
      eventShape('M-24 -126 Q0 -157 24 -126 L18 -101 L-17 -101Z', p.ink, p.accent, 2);
      eventShape('M-11 -123 Q0 -136 11 -123 L9 -116 L-9 -116Z', p.accent, p.paper, 1);
      break;
    case 'damp':
      eventShape('M-123 -126 L122 -126 L105 0 L-108 0Z', '#877557', p.ink, 4);
      eventShape('M-123 -126 L-80 -171 L119 -164 L122 -126Z', p.paper, p.ink, 4);
      eventShape('M-49 -65 Q-55 -135 -27 -158 Q3 -176 27 -138 Q54 -105 42 -60Z', '#71836b', p.ink, 3);
      for (const [x, y] of [[-96, -213], [90, -199], [81, -139]]) {
        eventShape(`M${x} ${y} Q${x - 18} ${y + 26} ${x} ${y + 36} Q${x + 18} ${y + 26} ${x} ${y}Z`, p.accent, p.ink, 2);
      }
      break;
    case 'lost-found': {
      const wood = '#9b7353';
      const cloth = '#ab6f62';
      const canopy = '#758781';
      // 后板、立柱和两道层板把桌面上的卡与悬挂物分开。
      eventShape('M-142 -202 L139 -202 L141 -8 L-143 -8Z', '#5a4638', p.ink, 4);
      line('M-134 -166 H130 M-134 -132 H130 M-134 -100 H130 M-134 -61 H130', wood, 2);
      eventShape('M-152 -207 L-133 -207 L-139 21 L-158 21Z M131 -207 L151 -207 L157 21 L138 21Z', wood, p.ink, 4);
      eventShape('M-160 -217 L149 -217 L161 -206 L-163 -203Z', p.paper, p.ink, 4);
      eventShape('M-145 -37 L144 -37 L155 -25 L153 -15 L-154 -15 L-154 -27Z', wood, p.ink, 4);
      line('M-145 -26 H146 M-146 -187 L-150 9 M143 -187 L148 9', p.paper, 2);
      // 折起的雨伞，弯钩挂在左侧的木钉上。
      line('M-90 -145 L-75 -177 Q-68 -191 -78 -196 Q-89 -202 -95 -190 M-103 -56 L-109 -42', p.ink, 8);
      line('M-90 -145 L-75 -177 Q-68 -191 -78 -196 Q-89 -202 -95 -190 M-103 -56 L-109 -42', p.paper, 3);
      eventShape('M-85 -171 Q-115 -148 -119 -123 Q-126 -93 -108 -58 Q-86 -72 -85 -110 Q-82 -142 -85 -171Z', canopy, p.ink);
      line('M-86 -161 Q-104 -116 -108 -64 M-117 -106 L-86 -99', p.paper, 2.5);
      // 围巾从右侧木钉垂下来，两端露出条纹和流苏。
      eventShape('M75 -186 Q106 -188 109 -163 L120 -78 L97 -75 L86 -151 Q81 -154 77 -146 L69 -57 L43 -61 L53 -157 Q56 -183 75 -186Z', cloth, p.ink);
      line('M52 -76 L70 -72 M53 -83 L71 -79 M99 -92 L116 -95 M99 -98 L115 -101', p.paper, 2);
      line('M47 -61 L46 -54 M54 -60 L53 -53 M62 -58 L61 -51 M99 -76 L101 -69 M107 -77 L109 -70 M115 -78 L117 -71', p.paper, 2);
      eventShape('M-48 -64 L14 -70 L45 -52 L42 -38 L-22 -32 L-49 -49Z', '#ad9269', p.ink);
      line('M-47 -48 L-22 -37 L42 -43', p.paper, 2);
      eventShape('M-51 -66 L12 -74 L45 -56 L-23 -46Z', '#e0c99d', p.ink);
      break;
    }
    case 'section-index':
      eventShape('M-143 -169 L-18 -182 L-15 -8 L-138 5Z', '#a85c50', p.ink, 4);
      eventShape('M16 -181 L139 -168 L137 5 L15 -8Z', '#527381', p.ink, 4);
      eventShape('M-122 -143 L-35 -151 M-119 -117 L-35 -126 M-115 -91 L-34 -100 M36 -151 L120 -143 M36 -126 L116 -117 M35 -100 L113 -91', 'transparent', p.paper, 3);
      eventShape('M-11 -180 L11 -180 L10 -8 L-10 -8Z', p.edge, p.ink, 2);
      break;
    case 'tracing-table':
      eventShape('M-157 -46 L157 -46 L177 -24 L-176 -24Z', p.edge, p.ink, 4);
      eventShape('M-141 -23 L-117 -23 L-128 58 L-151 58Z M118 -23 L143 -23 L154 58 L130 58Z', p.edge, p.ink, 3);
      eventShape('M-100 -170 L91 -170 L109 -63 L-112 -63Z', p.paper, p.ink, 4);
      eventShape('M-72 -141 L65 -141 M-68 -119 L50 -119 M-64 -97 L61 -97', 'transparent', p.accent, 2.4);
      g.fillStyle = withAlpha(p.accent, .22); g.fillRect(-111, -167, 220, 102);
      break;
    case 'palimpsest':
      eventShape('M-108 -196 L108 -183 L92 -22 L-101 -30Z', p.paper, p.ink, 4);
      for (let i = 0; i < 5; i++) {
        g.strokeStyle = i < 2 ? p.accent : p.edge; g.lineWidth = 3;
        g.beginPath(); g.moveTo(-73, -153 + i * 24); g.lineTo(63 - i * 7, -149 + i * 24); g.stroke();
      }
      eventShape('M49 -222 L92 -210 L18 -92 L-5 -99Z', p.edge, p.ink, 3);
      eventShape('M-8 -101 L17 -93 L8 -80 L-17 -89Z', p.accent, p.ink, 2);
      break;
    case 'proof-sheets':
      eventShape('M-132 -191 L132 -191 L112 -148 L-112 -148Z', p.edge, p.ink, 4);
      eventShape('M-102 -144 L102 -144 L112 -112 L-112 -112Z', p.accent, p.ink, 3);
      eventShape('M-120 -94 L112 -94 L103 -18 L-111 -18Z', p.paper, p.ink, 4);
      for (let i = 0; i < 6; i++) {
        g.strokeStyle = i === 2 ? p.accent : p.edge; g.lineWidth = i === 2 ? 4 : 2;
        g.beginPath(); g.moveTo(-83, -75 + i * 9); g.lineTo(77 - (i % 3) * 14, -75 + i * 9); g.stroke();
      }
      eventShape('M-17 -16 L17 -16 L14 40 L-14 40Z', p.edge, p.ink, 3);
      break;
    case 'margin-scale':
      eventShape('M-11 -215 L11 -215 L17 -37 L-17 -37Z', p.edge, p.ink, 3);
      eventShape('M-122 -176 L122 -176 L107 -155 L-107 -155Z', p.accent, p.ink, 3);
      eventShape('M-118 -153 L-38 -153 L-22 -124 L-135 -124Z M38 -153 L118 -153 L135 -124 L22 -124Z', p.edge, p.ink, 3);
      eventShape('M-143 -123 Q-95 -30 -47 -123Z M47 -123 Q95 -30 143 -123Z', p.paper, p.ink, 3);
      eventShape('M-58 -25 L58 -25 L80 0 L-80 0Z', p.edge, p.ink, 3);
      drawLooseCard(-86, -91, -.1, p.accent, p.paper, p.ink);
      break;
    default:
      drawLooseCard(0, -88, 0, p.accent, p.paper, p.ink);
    }
    g.restore();
  });
}

/** Live foreground pieces give each stop a readable focal point and a little motion. */
export function drawInterludeIllustration(scene: StopScene, t: number, eventId?: string) {
  if (scene === 'rest') {
    drawFire(reduceMotion() ? 0 : t, 720, 529);
    drawCampHero();
  } else if (eventId) {
    drawEventIllustration(eventId, t);
  }
}
