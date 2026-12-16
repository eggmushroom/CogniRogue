import { g } from '../canvas';
import { lightWard } from '../creatures';
import { drawFlyingTool } from '../hero-projectile';
import { drawPulseWave, drawRanged, rangedInk } from '../hero-ranged';
import type { RangedMove } from '../../core/combat/hero-moves';

// 320 × 160 的横幅。原点放在物件的铰链或视觉中心，便于独立编排前后景。
const dark = '#272624', steel = '#56676c', sky = '#9fb3ae', ivory = '#edddba';
const ochre = '#be8c54', red = '#9a5240', teal = '#8dd4c2', amber = '#ecc67f';
const pi = Math.PI;
type Paint = () => void;
function at(x: number, y: number, scale: number, angle: number, paint: Paint) {
  g.save(); g.translate(x, y); g.rotate(angle); g.scale(scale, scale); paint(); g.restore();
}
function shape(d: string, color: string, edge = 0) {
  const path = new Path2D(d);
  g.fillStyle = color; g.fill(path);
  if (!edge) return;
  // 沿受光面提亮，下缘压暗。只在轮廓内部着墨，不给每个零件套白边和投影。
  g.save(); g.clip(path);
  g.translate(1, 2.4); g.lineWidth = edge + 1; g.strokeStyle = '#ffedb94d'; g.stroke(path);
  g.translate(-2, -6); g.strokeStyle = '#150f1859'; g.stroke(path);
  g.restore();
  g.strokeStyle = dark; g.lineWidth = edge * .64; g.stroke(path);
}

function light(x: number, y: number, radius: number, color: string) {
  const wash = g.createRadialGradient(x, y, 0, x, y, radius);
  wash.addColorStop(0, color); wash.addColorStop(1, color.slice(0, 7) + '00');
  g.fillStyle = wash; g.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}
function pen(d: string, color: string, width = 3) {
  g.strokeStyle = color; g.lineWidth = width; g.stroke(new Path2D(d));
}
function disc(x: number, y: number, r: number, color: string, edge = 0) {
  g.beginPath(); g.arc(x, y, r, 0, 2 * pi); g.fillStyle = color; g.fill();
  if (edge) { g.strokeStyle = dark; g.lineWidth = edge; g.stroke(); }
}
function joint(x: number, y: number, r: number, ink = ochre) {
  disc(x, y, r, ink, r * .19); disc(x, y, r * .62, dark); disc(x, y, r * .32, ivory);
}
function spark(x: number, y: number, size = 1, ink = amber) {
  at(x, y, size, -.18, () => {
    shape('M-89 5L-18 -5L-46 -44L-4 -16L12 -63L14 -11L68 -28L24 3L78 17L10 14L24 52L-9 16L-44 32L-22 9Z', ink);
    shape('M-55 1L-4 -6L6 -36L7 -5L44 -13L14 3L40 10L2 7L-23 20L-14 5Z', '#fff9ca');
  });
}
function page(x: number, y: number, scale: number, angle: number, color = ivory) {
  at(x, y, scale, angle, () => {
    shape('M-39 -43L14 -49L35 -28L40 43L-34 51L-43 28Z', color, 3);
    shape('M13 -48L13 -22L35 -28Z', ochre, 2);
    pen('M-25 -22L-2 -25M-25 -9L18 -14M-24 3L21 -2M-22 16L3 13', '#5f4736', 5);
    disc(18, 25, 11, red, 2); pen('M13 25L17 29L23 20', ivory, 2);
  });
}
function leaves(x: number, y: number, n: number, angle = 0) {
  at(x, y, 1, angle, () => {
    for (let i = 0; i < n; i++) at((i * 73 % 301) - 150, (i * 41 % 116) - 58, .4 + i % 4 * .19, i * 1.4, () => {
      shape('M-18 -7L16 -9L11 2L-16 9Z', i % 3 ? ivory : ochre, 1.5);
      shape('M-16 9L11 2L18 9Z', '#93745a');
    });
  });
}
function book(x: number, y: number, size: number, angle = 0) {
  at(x, y, size, angle, () => {
    shape('M-102 -18L2 2L98 -22L110 14L4 54L-107 22Z', red, 5);
    shape('M-96 -24Q-62 -46 0 -6Q50 -47 86 -37L100 8Q31 8 3 41Q-32 13 -92 15Z', ivory, 4);
    shape('M0 -6Q54 -38 86 -37L99 7Q40 4 3 41Z', '#dbc48c');
    pen('M-76 -15Q-39 -17 -17 -1M-77 -4Q-42 -7 -16 10M-73 7Q-40 5 -18 20M19 3Q44 -14 73 -16M21 15Q45 -3 75 -6', '#89644a', 4);
    shape('M24 -20L37 -26L57 36L46 32L39 45Z', red, 2);
  });
}
function bird(x: number, y: number, scale: number, a = 0) {
  at(x, y, scale, a, () => {
    shape('M-88 -8L-22 3L-54 -64L22 -1L55 -34L78 -29L60 -21L26 24L-14 32Z', ivory, 4);
    shape('M-54 -64L11 17L-22 3ZM10 17L55 -34L26 24Z', ochre);
    shape('M-39 54L-23 3L32 4Z', '#eed7a8', 3); shape('M-39 54L-23 3L-7 5Z', red);
  });
}
function gear(x: number, y: number, r: number, angle = 0, ink = ochre) {
  at(x, y, r / 60, angle, () => {
    for (let i = 0; i < 10; i++) { shape('M-9 -40L-9 -60H9L11 -40Z', ink, 3); g.rotate(pi / 5); }
    disc(0, 0, 48, ink, 4); disc(0, 0, 35, dark, 3);
    for (let i = 0; i < 5; i++) { pen('M0 0V-37', ink, 9); g.rotate(pi * .4); }
    joint(0, 0, 16, ink); pen('M-40 -12Q-32 -39 -5 -42', ivory, 3);
  });
}
function clock(x: number, y: number, r: number, a = 0) {
  at(x, y, r / 70, a, () => {
    disc(0, 0, 69, ochre, 5); disc(0, 0, 59, ivory, 4);
    for (let i = 0; i < 12; i++) { pen('M0 -51V-41', dark, 4); g.rotate(pi / 6); }
    pen('M-24 -15L0 0L12 -46', dark, 8); pen('M-8 9L35 -29', red, 4); joint(0, 0, 9);
  });
}
function plate(x: number, y: number, s: number, a: number, ink = steel) {
  at(x, y, s, a, () => {
    shape('M-52 -56L35 -65L52 -44L44 40L19 62L-58 36Z', ink, 5);
    shape('M-50 -53L33 -62L39 -53L-38 -39L-53 30Z', sky);
    shape('M44 -37L34 28L15 45L-54 28L18 58L40 38Z', '#212839');
    shape('M-54 -3L47 -32L47 -17L-54 14Z', ochre, 3);
    joint(-30, -28, 8); joint(19, 21, 8);
  });
}
function cell(x: number, y: number, s: number, a: number, color = teal) {
  at(x, y, s, a, () => {
    shape('M-24 -51H24L36 -32V31L24 50H-24L-36 31V-32Z', '#36434e', 5);
    shape('M-23 -30H23V30H-23Z', color, 3); pen('M-12 -22V18', ivory, 5);
    for (const d of [-1, 1]) at(0, 0, 1, d > 0 ? 0 : pi, () => {
      shape('M-32 -35L-34 -49L-13 -51V-61H13V-51L34 -49L32 -35Z', ochre, 4); pen('M-23 -43H12', ivory, 3);
    });
  });
}
function lens(x: number, y: number, s: number, a: number) {
  at(x, y, s, a, () => {
    shape('M21 34L44 15L112 69L91 90Z', red, 5); joint(90, 69, 10);
    disc(0, 0, 56, ochre, 5); disc(0, 0, 43, '#306772', 4);
    pen('M-29 -6Q-22 -31 6 -32', ivory, 6); pen('M-19 0H19M0 -19V19', teal, 4);
  });
}
function fire(x: number, y: number, s: number, a = 0) {
  at(x, y, s, a, () => {
    shape('M-45 45Q-75 7 -47 -43Q-43 -6 -26 -12Q-6 -29 -16 -84Q24 -62 24 -18L49 -46Q34 -5 55 7L42 49Z', '#ca4e27', 3);
    shape('M-32 46Q-55 14 -27 -14L-19 11Q7 -3 4 -48Q47 -12 25 15L41 9L28 47Z', '#f7a238');
    shape('M-23 47Q-28 31 5 -10L10 24L25 18L11 47Z', ivory);
  });
}
function ward(x: number, y: number, s = 1.5, a = 0) {
  at(x, y, s, a, () => { g.scale(1.6, 1); lightWard(1, .65); });
}
function fist(x: number, y: number, s: number, angle: number, move: 'drive' | 'bash' | 'ram' | 'drill' | 'hammer' | 'lift' = 'drive') {
  at(x, y, s, angle, () => drawFlyingTool(move, .7, false));
}
function beam(move: RangedMove, x: number, y: number, angle: number, n = 1, gap = 25, scale = 1) {
  at(x, y, scale, angle, () => {
    for (let i = 0; i < n; i++) {
      const dy = (i - (n - 1) / 2) * gap;
      drawRanged({a: {x: -340, y: dy}, b: {x: 18 - (i % 2) * 33, y: dy}, t: .95, windup: 0,
        release: .1, fly: 1, color: rangedInk[move], landed: false, seq: i, waveScale: 1.25,
        absorbed: 0, dmg: 1}, move, false);
    }
  });
}
function waves(x: number, y: number, n: number, angle: number, s = 1) {
  at(x, y, s, angle, () => {
    for (let i = 0; i < n; i++) at(-i * 230 / n, 0, 1 - i * .07, 0, () => drawPulseWave(0, .99, rangedInk.pulse, false));
  });
}
function automaton(x: number, y: number, s = 1, a = 0) {
  at(x, y, s, a, () => {
    // 屈膝的档案员，侧身护住背后的书。
    for (const side of [-1, 1]) {
      at(0, 0, 1, 0, () => {
        g.scale(side, 1);
        pen('M0 7L30 32L39 64H51', dark, 20); pen('M0 7L30 32L39 64H51', sky, 10);
        joint(30, 32, 10); shape('M24 57H50L62 72H21Z', steel, 3);
      });
    }
    shape('M-48 -25L-61 -55L-48 -60L-35 -33L-43 -68L-29 -72L-16 -32Z', ochre, 4);
    shape('M-46 -33L-21 -47L19 -29L6 14L-27 9Z', steel, 5); joint(-7, -18, 11);
    shape('M-17 -51L-5 -75L31 -78L48 -56L30 -38L0 -36Z', ivory, 4);
    shape('M-11 -48L15 -57L27 -40L-2 -39Z', dark); joint(28, -58, 19); disc(28, -58, 9, teal);
    pen('M-30 -24L-10 2L39 -8L57 -24', dark, 22); pen('M-30 -24L-10 2L39 -8L57 -24', steel, 13);
    joint(-30, -24, 14); joint(-10, 2, 10); joint(46, -14, 11);
  });
}

function bolt(x: number, y: number, s = 1, a = 0) {
  at(x, y, s, a, () => {
    const d = 'M-82 -68L-31 -8L-28 -38L24 24L14 -8L85 62';
    pen(d, '#60d6c6', 15); pen(d, ivory, 6);
  });
}
function repair(x: number, y: number, s: number, a: number) {
  at(x, y, s, a, () => {
    shape('M-110 9L-115 -7L-104 -17L20 -12L44 -38L75 -32L46 -10L54 9L87 4L76 29L45 33L20 13L-98 21Z', sky, 5);
    shape('M-100 17L22 6L46 25L75 21L47 30L19 11Z', steel); joint(-95, 2, 12);
  });
}
function steam(x: number, y: number, s: number, a: number) {
  at(x, y, s, a, () => {
    shape('M-4 6C-8 -35 -67 -28 -59 -65C-95 -59 -109 -119 -44 -120C-55 -152 18 -160 29 -116C113 -95 46 -59 28 -80C11 -62 -8 -70 -12 -84C-35 -69 17 -37 4 6Z', '#baa47fff');
    shape('M-1 0Q-5 -34 -43 -45C-66 -60 -51 -90 -22 -85C-70 -102 -80 -68 -90 -98Q-107 -137 -45 -144Q5 -174 46 -120Q73 -108 60 -80Q53 -120 8 -112C-37 -104 -3 -60 20 -86Q-7 -43 -27 -78C-40 -50 8 -37 -1 0Z', '#f3e0b8');
    pen('M7 -4C23 -42 -19 -43 -12 -63M-55 -39C-89 -61 -70 -75 -65 -76', '#fff2ceab', 3);
  });
}
function gate(x: number, y: number, s: number) {
  at(x, y, s, 0, () => {
    shape('M-90 80V-41L-52 -79H52L90 -41V80Z', steel, 5);
    shape('M-74 80V-36L-45 -64H45L74 -36V80Z', dark, 3);
    for (let i = 0; i < 5; i++) {
      const dy = i * 26 - 51;
      at(0, dy, 1, 0, () => {
        shape('M-62 -11H62V12H-62Z', i === 2 ? ochre : steel, 2);
        pen('M-58 -7H59', sky, 3); joint(-48, 1, 5); joint(48, 1, 5);
      });
    }
  });
}
function dial(x: number, y: number, s: number) {
  at(x, y, s, -.25, () => {
    disc(0, 0, 70, steel, 5); disc(0, 0, 59, ivory, 5);
    pen('M-44 0A44 44 0 0 1 18 -40', steel, 11); pen('M22 -38A44 44 0 0 1 44 0', red, 11);
    shape('M-10 11L46 -36L2 19Z', red, 2); joint(0, 12, 14); pen('M-17 37H17', dark, 5);
  });
}
function reflect(n: number, x: number, y: number) {
  ward(x, y, 1.5, .09);
  for (let i = 0; i < n; i++) at(x + 4, y + 23 * i, 1, 0, () => {
    pen('M220 70L0 0L221 -86', '#86dcec', 13); pen('M220 70L0 0L221 -86', ivory, 4);
    spark(0, 0, .64, teal);
  });
}
function waveSea(x: number, y: number, s: number) {
  at(x, y, s, 0, () => {
    shape('M-220 77Q-93 68 -56 -12Q27 -144 128 -30Q60 -51 72 21Q79 50 200 47V120H-220Z', '#2d7884', 4);
    shape('M-139 72Q-65 43 -32 -13Q44 -96 123 -33Q58 -47 66 20Q31 -14 48 -30Q-26 -3 -30 42Z', '#9ed6c6');
    pen('M-110 43Q-47 -51 12 -55Q85 -74 121 -30L91 -36L111 -14L75 -24L85 -5', ivory, 8);
    pen('M-73 73Q-26 65 2 23Q25 72 136 81', sky, 5);
  });
}
function fracture(x: number, y: number) {
  at(x, y, 1, -.19, () => {
    shape('M-19 -9L-77 -84L-38 -54L-22 -90L23 -13L73 -68L47 -12L120 -21L36 24L61 89L-5 45L-41 87L-52 28L-93 15Z', dark);
    pen('M-37 -52L-22 -86L23 -12L73 -63M67 7L35 24L60 88M-4 45L-41 86L-52 29', ivory, 5);
    leaves(4, 4, 11);
  });
}
function night() {
  light(226, 47, 148, '#ffcc80a6');
  disc(228, 48, 42, '#ffe3a0');
  shape('M0 42Q76 22 112 43L172 46L121 50L86 46L0 59ZM173 29L241 25L279 14L320 16V35L256 32Z', '#b2ae9c68');
  shape('M0 93L18 69L26 76L50 39L102 90L123 77L156 98L219 70L249 84L320 38V160H0Z', '#454757');
  for (let i = 0; i < 13; i++) {
    const x = i * 28 - 10, y = 60 + (i * 37) % 66;
    at(x, y, 1, 0, () => {
      shape('M-16 112V4L-5 -17L16 3V112Z', '#293b48');
      shape('M-21 7L-5 -21L20 4L-1 1Z', '#1b2936');
      pen('M-4 -20L17 2', '#be946a', 1.6);
      pen('M-9 10V19M-2 9V18M-9 26V35', '#e8ad5f', 3);
    });
  }
  shape('M0 82L108 135L244 119L320 72V160H0Z', '#172531');
}
function stacks() {
  // 环形书廊，窗光斜落在地砖上。
  for (const x of [-39, 66, 171, 276]) at(x, 0, 1, 0, () => {
    shape('M0 119V29Q0 -3 47 -28Q92 -4 92 29V119Z', '#7e9491', 7);
    shape('M7 41V26Q8 3 45 -19L24 99H7Z', '#d4cca667');
    pen('M46 -21V114M0 29H94M0 87H94', '#2a3d43', 4);
    pen('M20 9V102M71 7V107', '#3a4b4d', 2);
    shape('M-10 -31H4V121H-10Z', '#1e282e');
  });
  for (let i = 0; i < 10; i++) {
    const x = i * 34 - 10;
    g.fillStyle = '#242932'; g.fillRect(x, 88, 34, 30);
    for (let j = 0; j < 5; j++) {
      const h = 13 + (i * 17 + j * 13) % 13;
      g.fillStyle = ['#936145','#665750','#465357','#b29867'][(i + j) % 4];
      g.fillRect(x + 2 + 6 * j, 115 - h, 5, h);
    }
  }
  shape('M0 117H320V160H0Z', '#393b3a');
  pen('M0 121H320M0 132H320M0 151H320M130 117L44 160M191 117L283 160', '#232c31', 2);
  shape('M127 -10L184 -8L62 142H-14ZM228 -12L271 -23L150 142L89 147Z', '#fff4c225');
  shape('M0 137L194 124L217 129L54 148Z', '#c4e1c942');
  light(154, 45, 154, '#e9d19148');
}
function forge() {
  for (let i = 0; i < 6; i++) {
    const x = i * 62 - 18;
    g.fillStyle = '#45282c'; g.fillRect(x, -48, 18, 200);
    g.fillStyle = '#a34d34'; g.fillRect(x + 2, -48, 3, 197);
    fire(x, 164, .6 + i % 3 * .24, .21);
  }
}
function rush() {
  light(244, 61, 187, '#ffae50a6');
  shape('M0 -35L211 49L128 29L178 55L0 15ZM0 98L187 82L0 132ZM22 160L234 99L143 160Z', '#311e21bb');
  shape('M0 30L241 73L0 57ZM0 87L252 77L0 98ZM0 160L241 91L85 155Z', '#f4ab5055');
  pen('M0 42L126 57M0 123L153 96M205 -13L246 35M154 128L84 154', '#edbf78ac', 2);
}
function vault() {
  for (let i = 0; i < 8; i++) {
    g.fillStyle = '#5a76783b'; g.fillRect(41 * i, -48, 37, 208);
    pen('M' + (41 * i + 9) + ' -48v208', '#ead7a324', 3);
  }
  light(116, 47, 169, '#9acccb57');
}
function press() {
  gear(26, 133, 105, .38, '#755749'); gear(306, -14, 110, 0, '#675347');
  light(166, 50, 178, '#ffc26c60');
}
const sets = {
  night: ['#303e49', '#a1795c', night], hall: ['#27383f', '#5f6157', stacks],
  fire: ['#3c2b2a', '#ae5b3a', forge], wind: ['#463933', '#875d41', rush],
  deep: ['#263239', '#4c605b', vault], shop: ['#333638', '#785f4c', press],
} as const;

function impact() {
  fracture(212, 76);
  shape('M218 -9L260 33L240 -6L291 40L325 17V145L284 99L301 160L246 109L269 154L222 115Z', '#532824');
  light(256, 73, 116, '#ffbf42e8');
  spark(251, 67, 1.42);
  fist(242, 65, 1.98, -.25);
  light(247, 60, 52, '#ffedaa9a');
  pen('M235 18L278 -6M265 86L319 108M235 99L259 134M74 121L1 142', '#fff1c2', 2);
  shape('M63 77L22 65L32 80ZM265 36L287 2L295 15ZM254 108L290 137L265 128ZM280 81L322 74L302 90ZM135 126L112 155L154 132Z', '#eed4a0', 2);
}
function standGuard() {
  shape('M28 138L124 119L213 134L116 145Z', '#111a22bd');
  book(37, 124, .49, -.13);
  light(217, 71, 114, '#43cdc780');
  shape('M217 68L290 43L320 56V89L292 78ZM224 105L262 126L121 133Z', '#98efdf55');
  automaton(121, 76, .83, .12);
  ward(210, 73, 1.62, .08);
  pen('M314 28L246 58L320 48M254 77L296 106M182 128L237 128', '#bffff1', 2);
  spark(234, 61, .63, teal);
  light(226, 62, 40, '#d6ffffb0');
}
function twinPulse() {
  shape('M-5 45Q94 -7 231 22L104 63L-5 96ZM320 121L196 151H320Z', '#1c303784');
  light(202, 86, 135, '#4bd9dc8c');
  leaves(148, 66, 13);
  waves(277, 56, 2, -.21, 1.17);
  pen('M-10 103Q71 94 137 62M73 126L277 107M114 130L206 120M122 51L216 30', '#acfff0a6', 2);
  shape('M-12 114L26 98L76 119L16 148ZM277 129L303 84L330 76L325 109Z', ivory, 3);
  pen('M-3 119L17 111M5 125L30 113M294 119L308 91', '#806045', 2.5);
}
function reliefValve() {
  light(163, 105, 133, '#ffb059ad');
  steam(138, 111, .91, -.55); steam(193, 121, .88, .64);
  shape('M41 165L86 103L226 95L280 162Z', '#32363a', 5);
  shape('M65 150L97 110L222 104L245 138Z', '#58626a', 4);
  for (let i = 0; i < 5; i++) {
    const x = 112 + i * 21;
    at(x, 116 - i, 1, 0, () => {
      shape('M0 0H10L12 21H-4Z', '#2c2220');
      pen('M1 17H8', '#ffad4e', 4);
    });
  }
  joint(89, 129, 7); joint(223, 121, 7);
  pen('M82 91L72 82M232 80L258 56M153 80L148 44', '#ffdc89', 2);
}

type Scene = readonly [keyof typeof sets, Paint];
// 同系列复用舞台，不共用镜头；画面叙述技能的来源或结果，不在图里印数值。
const scenes: Record<string, Scene> = {
  'base:strike': ['wind', impact],
  'base:guard': ['hall', standGuard],
  'base:heavy': ['hall', twinPulse],
  __junk: ['deep', () => {
    page(156, 80, 1.36, -.18, '#a69b86');
    pen('M0 17Q220 130 179 33Q92 0 116 88T223 62Q210 0 146 70T215 125Q247 72 164 41Q54 30 112 117Q146 161 185 96T320 125', dark, 9);
  }],
  c02: ['shop', () => { gear(64, 107, 77); spark(112, 80, .9, teal); waves(267, 58, 1, -.2, 1.14); }],
  c05: ['deep', () => { plate(73, 105, 1.25, -.49); fist(273, 67, 1.65, -.16); }],
  c07: ['wind', () => { plate(193, 87, 1.32, -.22); spark(186, 78, .84); beam('probe', 293, 40, -.34, 1, 25, 1.45); }],
  c08: ['night', () => { leaves(148, 67, 7); beam('volley', 283, 55, -.22, 3, 33, 1.17); }],
  c19: ['shop', () => { for (let i = 0; i < 3; i++) fist(162 + 56 * i, 32 + 47 * i, .82, -.15); }],
  c96: ['shop', () => { plate(97, 86, 1, -.2); plate(155, 85, 1, -.2); plate(213, 84, 1, -.2); }],
  c93: ['hall', () => { gear(169, 129, 47); plate(104, 73, .9, -.87); page(217, 59, .91, .55); }],
  c04: ['hall', () => { page(127, 87, 1.38, -.17); lens(174, 72, .96, .01); }],
  c92: ['night', () => { book(160, 122, 1.02); bird(92, 48, .6, -.46); bird(222, 42, .52, -.32); }],
  c58: ['deep', () => { leaves(150, 74, 14); for (let i = 0; i < 4; i++) page(68 + 58 * i, 110 - i * 18, 1 - i * .1, i * .26 - .52); }],
  c75: ['deep', () => { plate(191, 80, 1.05, .2); beam('laser', 342, 61, -.14, 2, 42, 1.2); }],
  c59: ['night', () => { gate(165, 81, .98); automaton(65, 129, .39); }],
  c12: ['shop', () => { plate(222, 103, 1.3, .4); repair(97, 64, .98, .39); spark(166, 92, .79); }],
  c60: ['deep', () => { gear(88, 107, 51); gear(229, 73, 60); pen('M280 41Q160 -42 40 80M40 110Q171 195 280 83', teal, 7); }],
  c89: ['night', () => { cell(210, 95, 1, .32); bolt(116, 53); spark(185, 68, .67, teal); }],
  c30: ['hall', () => { automaton(183, 111, 1.2, .15); repair(93, 88, .91, -.46); }],
  c85: ['shop', () => { gear(98, 92, 41); gear(219, 73, 85, .34); spark(135, 69, .55); }],
  c97: ['night', () => { clock(97, 88, 62); waves(263, 73, 1, -.16, 1.25); }],
  c94: ['shop', () => { gear(52, 86, 78); beam('volley', 290, 80, -.08, 5, 27); }],
  c33: ['deep', () => { dial(124, 89, .96); bolt(224, 65, .82, -.38); }],
  c00: ['hall', () => { ward(119, 79, .86); ward(166, 79, 1.22); ward(230, 79, 1.7); }],
  c38: ['shop', () => { page(166, 89, 1.18, .21); cell(105, 84, .89, -.33); cell(207, 86, .89, .38); }],
  c78: ['night', () => { cell(151, 88, 1.24, .54); bolt(95, 66, .7, 1.63); spark(201, 39, .53, teal); }],
  c51: ['deep', () => { gear(158, 94, 57); plate(71, 81, .88, -.34); plate(237, 81, .88, .34); }],
  c100: ['shop', () => { plate(92, 90, 1, -.3); cell(240, 92, .85, .3); bolt(170, 91, .75, -.77); }],
  c16: ['deep', () => { gear(74, 93, 60); pen('M68 93L132 40L162 38', ivory, 12); waves(265, 85, 1, .19); }],
  c37: ['fire', () => { plate(197, 163, .82, 1.52); spark(178, 125, .91); fist(164, 112, 1.3, 1.01, 'hammer'); }],
  c48: ['shop', () => { clock(219, 74, 65); beam('volley', 256, 83, -.14, 2, 32, 1.35); }],
  c56: ['deep', () => { plate(159, 78, 1.45, .12); beam('matrix', 145, 74, 0, 1, 12, .81); }],
  c82: ['fire', () => { gear(104, 84, 71); dial(217, 108, .84); fire(125, 87, .9); }],
  c40: ['shop', () => { cell(132, 85, 1.04, 1.15); bolt(194, 84, 1.19, -1.31); spark(206, 61, .93); }],
  c22: ['night', () => { plate(96, 92, .87, -.5); fist(266, 59, 1.35, -.33); ward(158, 84, 1.66); }],
  c23: ['hall', () => { gear(160, 77, 71); lens(146, 72, 1.11, -.25); }],
  c47: ['wind', () => { clock(205, 86, 59); fist(177, 57, 1.24, -.7, 'lift'); spark(199, 44, .55); }],
  c10: ['wind', () => { automaton(108, 87, .84, .31); fist(265, 84, 1.24, -.08, 'ram'); }],
  c13: ['night', () => { beam('laser', 325, 57, -.16, 2, 31, 1.2); lens(156, 74, .9, -.19); }],
  c39: ['shop', () => { plate(201, 78, .98, .45); dial(102, 101, .82); }],
  c41: ['hall', () => { page(113, 84, 1.1, -.27); waves(281, 60, 4, -.19, 1.03); }],
  c17: ['night', () => { book(198, 134, 1.1); beam('probe', 235, 102, .34, 2, 29, 1.08); }],
  c57: ['deep', () => { waves(279, 64, 6, -.13, 1.13); leaves(132, 102, 7); }],
  c63: ['wind', () => { spark(255, 61, .86); for (const a of [-.39, -.18, .02, .19]) beam('volley', 245, 70, a, 1, 30, 1.31); }],
  c98: ['night', () => { for (let i = 0; i < 3; i++) { gear(52 + i * 32, 36 + i * 47, 25); beam('volley', 223 + i * 36, 33 + i * 41, -.1, 1, 30, .83); } }],
  c06: ['wind', () => { fist(232, 52, 1.19, -.22, 'bash'); fist(267, 114, 1.11, -.15, 'bash'); }],
  c54: ['night', () => { ward(123, 86, 1.5, -.17); spark(165, 78, .9, teal); leaves(188, 74, 12); }],
  c25: ['deep', () => { gear(135, 80, 67, .37, sky); waves(264, 65, 3, -.09); }],
  c67: ['wind', () => { fracture(162, 85); beam('laser', 315, 48, -.23, 1, 30, 1.05); }],
  c81: ['shop', () => { clock(133, 84, 64, -.54); dial(226, 108, .72); }],
  c24: ['night', () => { bird(182, 57, .9, -.21); beam('laser', 310, 99, -.13, 2, 27, .90); }],
  c03: ['deep', () => { page(107, 79, 1.06, -.39); gear(216, 79, 60); lens(177, 64, .77, .28); }],
  c73: ['fire', () => { dial(156, 94, 1.16); spark(206, 41, .88); }],
  c21: ['deep', () => { gear(123, 96, 68, .65); beam('volley', 267, 52, -.34, 4, 24, .9); }],
  c95: ['shop', () => { ward(226, 80); repair(134, 111, 1.14, -.38); spark(209, 72, .54, teal); }],
  c84: ['hall', () => { automaton(57, 110, .61); reflect(1, 136, 82); }],
  c32: ['night', () => { reflect(2, 105, 68); }],
  c62: ['deep', () => { ward(95, 80); plate(207, 90, .85, .37); beam('laser', 321, 58, -.19, 1, 20, 1.14); }],
  c66: ['hall', () => { cell(154, 86, 1.07, .13); ward(233, 77); ward(73, 87, 1.5, pi); }],
  c31: ['hall', () => { automaton(106, 83, .85); plate(196, 85, .84, .25); }],
  c09: ['deep', () => { for (let i = 0; i < 3; i++) plate(136 + 21 * i, 112 - 29 * i, .91, .72); }],
  c79: ['shop', () => { gear(143, 85, 91); plate(171, 84, .88, .12, red); spark(207, 36, .43); }],
  c26: ['wind', () => { gate(279, 85, .91); spark(218, 86); fist(222, 78, 1.96, .1, 'ram'); }],
  c68: ['night', () => { ward(85, 85, 1.54); beam('volley', 284, 57, -.24, 3, 26, 1.08); }],
  c64: ['hall', () => { plate(113, 78, 1.19, -.27); repair(220, 64, .82, 2.81); spark(154, 82, .47, teal); }],
  c15: ['wind', () => { page(206, 63, .93, .43); gate(70, 104, 1.1); ward(157, 80, 1.62); }],
  c36: ['shop', () => { plate(228, 77, .92, .25); spark(213, 91); fist(210, 85, 1.62, -.21, 'bash'); }],
  c69: ['deep', () => { beam('probe', 291, 49, -.26, 1, 20, 1.49); ward(122, 81, 1.67, -.34); }],
  c74: ['shop', () => { gate(178, 77, 1); cell(120, 85, 1, -.36); cell(211, 85, 1, .35); }],
  c83: ['night', () => { page(150, 87, 1.34, .19); beam('lightning', 300, 65, -.11); }],
  c65: ['hall', () => { for (let i = 0; i < 5; i++) page(62 + i * 48, 98 - 12 * Math.sin(i * .9), .89, -.72 + i * .34, sky); }],
  c14: ['deep', () => { book(149, 121, .97); beam('data', 155, 69, 0); ward(240, 85, 1.57); }],
  c18: ['hall', () => { clock(112, 82, 64); beam('data', 210, 80, 0); }],
  c46: ['shop', () => { cell(135, 82, 1.19, -.13); beam('data', 193, 88, .11); }],
  c50: ['wind', () => { page(171, 84, 1.23, .34); beam('data', 163, 91, -.38); spark(183, 87, .48, teal); }],
  c76: ['hall', () => { book(83, 119, .86, -.16); beam('volley', 283, 48, -.28, 3, 25, 1.1); }],
  c52: ['deep', () => { page(136, 66, 1.13, -.42); plate(185, 108, .99, .23); }],
  c27: ['hall', () => { book(156, 121, 1.2); gear(134, 54, 49); gear(216, 74, 34, .43, sky); }],
  c45: ['shop', () => { repair(158, 90, 1.09, .56); repair(173, 87, .97, 2.65); joint(167, 91, 21); }],
  c72: ['night', () => { clock(71, 77, 39); clock(238, 77, 39, -.45); lens(153, 82, .97, .18); }],
  c49: ['deep', () => { page(167, 92, 1.2, -.14); ward(227, 84); bolt(107, 77, .77, -.2); }],
  c70: ['hall', () => { lens(200, 87, .99, -.13); beam('probe', 215, 81, -.25, 1, 25, 1.08); }],
  c28: ['night', () => { leaves(187, 75, 9); beam('pulse', 235, 77, 0, 2, 67, .95); pen('M215 8V152', teal, 3); }],
  c11: ['shop', () => { page(134, 82, 1.33, .45); repair(163, 81, 1.12, -.37); }],
  c71: ['wind', () => { dial(91, 91, .97); beam('volley', 298, 54, -.14, 4, 31); }],
  c87: ['fire', reliefValve],
  c88: ['fire', () => { plate(145, 76, 1.09, -.29, red); fire(100, 137, .74); beam('heat', 318, 48, -.24, 1, 20, .59); }],
  c90: ['night', () => { fire(69, 95, .99, .6); beam('volley', 280, 73, -.14, 4, 29); }],
  c91: ['wind', () => { leaves(163, 80, 19); page(175, 77, 1.34, -.24); fire(218, 130, .73); }],
  c99: ['deep', () => { gate(156, 76, .89); beam('heat', 331, 55, -.19, 1, 24, 1.26); spark(154, 90, .67); }],
  c53: ['fire', () => { cell(96, 96, .93, .26, amber); beam('heat', 124, 97, 2.83, 1, 20, .72); }],
  c61: ['fire', () => { fire(142, 90, 1.12); plate(171, 106, .93, .2); ward(245, 80, 1.5, -.2); }],
  c42: ['wind', () => { plate(183, 80, 1.06, -.31); beam('heat', 273, 38, -.38, 2, 56, .72); spark(152, 86, .49); }],
  c34: ['shop', () => { gear(174, 96, 65); steam(202, 84, .78, 1.09); fire(105, 106, .93); }],
  c80: ['night', () => { for (const a of [-.31, -.05, .24]) beam('heat', 249, 72, a, 1, 15, .62); spark(244, 71, .8); }],
  c86: ['fire', () => { dial(71, 104, .8); fist(234, 122, 1.38, 1.17, 'hammer'); spark(239, 132, .8); }],
  c35: ['shop', () => { lens(212, 64, .94, .27); fist(221, 58, 1.4, -.36, 'drill'); }],
  c20: ['deep', () => { gear(127, 100, 54); gear(216, 54, 46, .25, sky); fist(155, 63, .82, -.13); }],
  c77: ['hall', () => { automaton(116, 109, 1.12, .21); cell(217, 103, .88, -.4); spark(178, 76, .57, teal); }],
  c101: ['night', () => { bolt(117, 61, .99); gate(182, 120, 1.08); spark(189, 80, .64, teal); }],
  c104: ['hall', () => { clock(157, 75, 63); book(157, 137, 1.27); leaves(134, 46, 8); }],
  c105: ['wind', () => { leaves(140, 87, 12); beam('laser', 310, 57, -.17, 3, 42, .82); spark(65, 104, .58); }],
  c106: ['deep', () => { plate(172, 86, 1.18, -.27); pen('M-5 115H81L110 68H169L200 31H325M0 136H99L122 93H195L231 52H325', teal, 5); joint(172, 68, 11); }],
  c102: ['night', () => { beam('matrix', 92, 72, .18, 1, 20, .88); beam('matrix', 221, 91, -.18, 1, 20, .93); }],
  c107: ['shop', () => { gear(168, 87, 78, .37); beam('volley', 266, 53, -.32, 3, 35, 1.21); }],
  c108: ['night', () => { for (let i = 0; i < 4; i++) gate(250 - i * 63, 99 + i * 11, .86 - i * .11); }],
  c109: ['night', () => { waveSea(125, 89, .94); beam('data', 80, 98, .25, 1, 15, .86); bird(221, 64, .63, -.22); }],
  c103: ['shop', () => { gear(169, 85, 70, .3, sky); beam('heat', 275, 13, -.63, 1, 20, .89); spark(167, 86, .93); }],
  c110: ['deep', () => { gate(96, 90, .82); gate(216, 90, .82); bolt(168, 77, .92, 1.34); }],
  c111: ['fire', () => { beam('matrix', 161, 77, 0, 1, 20, 1.04); spark(161, 76, .58); }],
  c112: ['fire', () => { steam(159, 112, 1.28, .44); dial(138, 120, .87); }],
  c113: ['night', () => { plate(109, 95, 1.1, -.36); ward(159, 79); beam('laser', 309, 56, -.27, 3, 26, .72); }],
  c114: ['deep', () => { for (let i = 0; i < 3; i++) { const y = 29 + 51 * i; gear(56, y, 22); beam('volley', 278, y, (i - 1) * .07, 2, 21, 1.08); } }],
  c115: ['fire', () => { gate(118, 78, .83); fracture(140, 80); beam('heat', 300, 53, -.17, 3, 41, .68); spark(128, 84, .77); }],
};

export const storyInk = { bird, gear, clock, fire };

export function paintScene(id: string, head: number) {
  const [stage, paint] = scenes[id] ?? scenes.__junk;
  const [top, bottom, background] = sets[stage];
  const skyInk = g.createLinearGradient(0, -head, 0, 160);
  skyInk.addColorStop(0, top); skyInk.addColorStop(.86, bottom);
  g.fillStyle = skyInk; g.fillRect(0, -head, 320, 160 + head);
  background();
  paint();
}
