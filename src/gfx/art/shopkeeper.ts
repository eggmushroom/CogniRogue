import { g } from '../canvas';
import { cut, drawPaperCutout, joint, layer, lens, line, rivet, vent } from '../creature-paper';
import { PRINT, withAlpha } from '../theme';

interface ShopkeeperPose {
  lean: number;
  nod: number;
  lift: number;
  wave: number;
  blink: number;
  attention: number;
}

const [steelShadow, steel, steelLight, steelEdge] = PRINT.steel;
const [bronzeShadow, bronze, bronzeLight, bronzeEdge] = PRINT.bronze;
const [sageShadow, sage, sageLight, sageEdge] = PRINT.sage;

/** 原点落在柜台台面，账簿和撑在台面上的手作为姿态的支点。 */
export function drawShopkeeperArt(x: number, y: number, scale: number, pose: ShopkeeperPose) {
  g.save();
  g.translate(x, y);
  g.scale(scale, scale);
  g.fillStyle = withAlpha(PRINT.black, .52);
  g.beginPath();
  g.ellipse(-12, 4, 110, 10, 0, 0, Math.PI * 2);
  g.fill();
  drawPaperCutout({ size: 236 }, { x: 0, y: -112 }, () => {
    layer(0, -7, pose.lean, () => {
      coat();
      head(pose);
      greetingArm(pose);
    });
    counterHand();
  });
  g.restore();
}

function coat() {
  cut('M-52 7 L-57 -43 L-51 -74 L-36 -94 L-20 -110 L26 -112 L47 -94 L58 -66 L53 7Z',
    steelShadow, steelEdge, 3, .35);
  cut('M-53 -61 L-48 -84 L-32 -97 L-24 -85 L-37 -62Z', steelLight, steelEdge, 2);
  cut('M-20 -93 L-11 -82 L20 -83 L29 -97 L38 -88 L29 -64 L44 6 L-40 7 L-26 -66 L-32 -85Z',
    sage, sageEdge, 2.6, .35);
  cut('M-38 -13 L40 -15 L44 6 L-40 7Z', sageShadow, sageEdge, 1.8);
  cut('M-22 -49 L24 -48 L21 -22 L-19 -19Z', sageShadow, sageEdge, 2);
  cut('M-12 -48 L-8 -62 L7 -60 L5 -48Z', bronzeLight, bronzeEdge, 1.3, .22);
  cut('M6 -47 L12 -63 L20 -59 L16 -47Z', PRINT.parchment, bronzeEdge, 1.2, .22);
  line('M-17 -44 L19 -44 M-16 -26 L17 -28', sageLight, 1.3);
  cut('M-23 -105 L-7 -107 L14 -100 L31 -103 L27 -91 L9 -85 L-16 -91Z',
    PRINT.stamp, bronzeEdge, 2.3, .3);
  cut('M22 -96 L36 -88 L43 -65 L29 -70 L21 -85Z', PRINT.stamp, bronzeEdge, 1.8, .35);
  for (const x of [-24, 27]) layer(x, -72, 0, () => rivet());
}

function head({ nod, blink, attention }: ShopkeeperPose) {
  layer(0, -104, nod, () => {
    cut('M-27 -6 L-39 -24 L-35 -62 L-17 -79 L24 -78 L43 -58 L42 -25 L27 -10 L11 0 L-16 0Z',
      steel, steelEdge, 2.7, .34);
    cut('M34 -55 L50 -57 L54 -41 L48 -23 L36 -24Z', bronzeShadow, bronzeEdge, 2.3);
    joint(46, -41, 4.8);
    cut('M-28 -58 L-11 -65 L22 -64 L34 -54 L34 -32 L23 -26 L-14 -27 L-30 -38Z',
      PRINT.black, steelLight, 2.1, .27);
    const glow = (.66 + attention * .34) * (1 - blink * .9);
    lens(-12, -45, 9.6, false, glow);
    lens(16, -45, 12, false, glow);
    cut('M-25 -27 L28 -26 L27 -14 L12 -6 L-12 -7 L-22 -15Z', steelLight, steelEdge, 2, .25);
    vent(-10, -18, 15, 2, 4, steelShadow);
    cut('M-43 -58 L-45 -73 L-30 -103 L-6 -113 L24 -110 L43 -94 L49 -68 L34 -61 L-24 -58Z',
      sageShadow, sageEdge, 2.9, .36);
    cut('M-34 -76 L-24 -98 L-4 -105 L20 -103 L35 -91 L40 -77 L12 -73Z', sage, sageEdge, 1.7, .25);
    cut('M-54 -70 L-27 -80 L1 -79 L35 -76 L55 -66 L48 -58 L12 -64 L-28 -64 L-54 -60Z',
      sageLight, sageEdge, 2.3, .29);
    cut('M10 -97 L26 -96 L30 -86 L15 -85Z', bronze, bronzeEdge, 1.4, .22);
    line('M16 -92 L24 -91 M18 -88 L26 -88', PRINT.parchment, 1);
  });
}

function greetingArm({ lift, wave }: ShopkeeperPose) {
  layer(45, -75, -.18 - lift * 1.15, () => {
    cut('M-10 -2 L2 -10 L13 -2 L17 35 L10 44 L-4 43 L-9 31Z', steel, steelEdge, 2.3);
    cut('M-3 8 L6 5 L10 27 L3 32Z', steelLight, steelEdge, 1.1, .22);
    layer(6, 39, -.28 - lift * .63 + wave * .36, () => {
      cut('M-4 -7 L8 -8 L31 6 L32 18 L22 23 L1 12 L-8 5Z', steelLight, steelEdge, 2.3);
      cut('M18 1 L32 6 L35 15 L27 22 L17 17Z', bronzeShadow, bronzeEdge, 1.5);
      joint(0, 0, 5.4);
      layer(29, 13, 1.9 + wave, () => {
        // 三根指节和侧面的拇指让抬起的手读得出是摊开的手掌。
        cut('M-8 -13 L-15 -20 L-20 -17 L-17 -10 L-8 -4Z', bronzeLight, bronzeEdge, 1.5);
        cut('M-9 -13 L-11 -28 L-7 -33 L-3 -30 L-2 -16 L0 -34 L5 -35 L8 -31 L6 -15 L10 -29 L15 -28 L16 -23 L12 -9 L8 -2 L-5 1Z',
          bronzeLight, bronzeEdge, 1.8, .29);
        cut('M-6 -15 L7 -17 L11 -9 L6 -3 L-5 -5Z', bronze, bronzeEdge, 1.2);
        line('M0 -24 L6 -23 M10 -21 L14 -20 M-9 -23 L-4 -24', bronzeShadow, 1.1);
      });
    });
    joint(0, 0, 6.5);
  });
}

function counterHand() {
  cut('M-42 -58 L-55 -57 L-64 -31 L-58 -9 L-44 -6 L-38 -19 L-45 -32 L-34 -49Z',
    steel, steelEdge, 2.3, .33);
  joint(-53, -31, 4.2);
  cut('M-97 -8 L-64 -17 L-27 -12 L-17 4 L-52 14 L-89 11Z', bronzeShadow, bronzeEdge, 1.9);
  cut('M-93 -9 L-64 -14 L-54 -10 L-34 -12 L-25 1 L-51 9 L-84 7Z',
    PRINT.parchment, bronzeEdge, 1.6, .3);
  line('M-61 -7 L-54 6 M-86 -4 L-67 -7 M-82 1 L-64 -2 M-51 2 L-33 -3', bronze, 1.1);
  cut('M-61 -18 L-49 -22 L-38 -16 L-34 -9 L-40 -6 L-49 -11 L-47 -5 L-53 -4 L-58 -9 L-63 -9Z',
    bronzeLight, bronzeEdge, 1.6);
}
