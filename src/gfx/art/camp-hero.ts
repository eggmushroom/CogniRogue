import { g, viewport, withContext } from '../canvas';
import { cut, layer, line, rivet } from '../creature-paper';
import { drawHeroExhaust, drawHeroPiston } from '../creatures';
import { paperGrain } from '../paper-grain';
import { PRINT } from '../theme';

const WIDTH = 690;
const HEIGHT = 602;
let portrait: HTMLCanvasElement | undefined;

/** 营地专用的背面近景。头盔转向火炉，气缸和肩甲压在画面前景。 */
function paintPortrait() {
  const [ink, shadow, steel, steelEdge] = PRINT.steel;
  const [bronzeDark, bronze, gold, goldEdge] = PRINT.bronze;
  const warm = '#f2c47e';
  const bronzePlate = (path: string, fill: string = bronze, edge: string = goldEdge) => cut(path, fill, edge, 1.4, .28);
  const steelPlate = (path: string, fill: string = shadow, edge: string = steelEdge) => cut(path, fill, edge, 1.4, .34);

  // 远侧肩甲和背板在气缸下方，淡金色边缘朝向炉火。
  steelPlate('M91 98 L115 85 L140 88 L155 105 L158 128 L142 148 L96 151 L82 132Z', ink);
  bronzePlate('M98 103 L119 87 L141 92 L153 105 L149 120 L137 127 L127 116 L101 118Z', bronze);
  steelPlate('M-9 119 L11 100 L36 89 L55 91 L81 99 L108 92 L130 103 L141 130 L140 158 L-9 158Z', '#35424c');
  steelPlate('M41 93 L68 95 L78 105 L110 104 L132 119 L131 152 L48 157 L26 132Z', '#536571');
  bronzePlate('M42 113 L65 109 L85 116 L103 113 L126 123 L127 153 L33 157Z', bronzeDark);
  bronzePlate('M47 119 L65 114 L84 121 L104 118 L122 126 L120 149 L38 153Z', '#805a3d');

  // 近侧肩甲分成外壳和嵌板，轮廓延出画幅。
  steelPlate('M-9 114 L9 93 L34 85 L51 92 L58 108 L44 134 L34 157 L-9 157Z', '#40545d');
  steelPlate('M-6 119 L14 98 L35 90 L46 96 L45 108 L32 129 L-7 146Z', '#627c84', '#a9b6a5');
  cut('M-7 119 L13 102 L32 96 L39 98 L25 109 L3 120 L-7 138Z', '#8b9d9c', PRINT.ink, 0);
  bronzePlate('M34 85 L49 93 L57 108 L50 122 L43 118 L47 107 L41 98 L32 94Z');
  line('M4 133 L25 126 L34 118 M2 139 L29 130', ink, 1.25);
  layer(38, 103, 0, rivet);

  // 后颈转轴、护套与头盔下方衔接。后壳只露出面向火光的一线目镜。
  steelPlate('M60 80 L71 54 L104 56 L103 75 L87 109 L53 110Z', ink);
  for (const y of [67, 73, 79, 85, 91]) {
    cut(`M68 ${y} Q79 ${y + 7} 96 ${y + 2} L94 ${y + 6} Q79 ${y + 11} 65 ${y + 4}Z`,
      steel, steelEdge, .75, 0);
  }
  bronzePlate('M48 40 Q43 29 50 19 L67 7 L90 6 L111 13 L129 29 L134 41 L127 58 L110 72 L90 76 L67 67 L55 55Z', bronzeDark);
  bronzePlate('M46 37 Q44 25 53 17 L70 5 L90 4 L114 13 L124 26 L116 31 L98 28 L84 32 L70 41 L55 53Z',
    '#cca874', warm);
  cut('M49 28 L62 15 L74 9 L89 8 L112 16 L119 24 L103 21 L88 22 L71 29 L55 42Z',
    '#e7cf9f', PRINT.ink, 0);
  steelPlate('M52 41 L67 30 L87 27 L102 34 L112 48 L105 60 L89 67 L70 63 L56 54Z', '#55656b');
  steelPlate('M61 42 L73 34 L86 32 L100 39 L103 49 L94 57 L78 59 L64 53Z', ink);
  cut('M72 43 L86 37 L96 42 L98 48 L90 53 L77 52 L70 48Z', shadow, steel, 1.1, .13);
  line('M75 44 L85 41 L92 44 M77 48 L88 48', steelEdge, .85);
  layer(62, 47, 0, rivet);
  layer(97, 56, 0, rivet);
  bronzePlate('M112 28 L123 25 L132 30 L137 42 L130 52 L120 56 L113 50 L116 41Z', gold, warm);
  steelPlate('M129 32 L136 35 L139 42 L135 48 L130 50 L127 45Z', ink);
  cut('M134 36 L138 40 L137 45 L133 47 L133 42Z', '#a9c2aa', PRINT.ink, 0);

  // 从背面看到同一组三根错落的活塞和旁侧短排汽口。
  layer(41, 98, -.08, drawHeroExhaust, 1.55, 1.55);
  steelPlate('M48 109 L67 98 L96 90 L110 96 L114 111 L104 129 L86 140 L59 135 L47 122Z', '#35424c');
  bronzePlate('M51 113 L70 103 L99 95 L106 102 L100 119 L86 130 L58 130Z', bronzeDark);
  for (const [x, y, extension] of [[61, 111, 9], [78, 104, 12], [96, 98, 10]]) {
    layer(x, y, -.19, () => drawHeroPiston(extension), 1.52, 1.52);
  }
  bronzePlate('M51 119 L64 127 L88 130 L103 122 L109 131 L95 145 L63 145 L47 134Z', bronzeDark);
  line('M56 128 L66 134 L88 137 L99 131', gold, 1.5);
  layer(67, 139, 0, rivet);
  layer(94, 137, 0, rivet);

  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = paperGrain(g);
  g.fillRect(-12, 0, 180, 160);
}

export function drawCampHero() {
  if (!portrait) {
    portrait = document.createElement('canvas');
    portrait.width = WIDTH * 2;
    portrait.height = HEIGHT * 2;
    const ctx = portrait.getContext('2d')!;
    ctx.scale(8.2, 8.2);
    ctx.lineJoin = ctx.lineCap = 'round';
    withContext(ctx, paintPortrait);
  }
  g.drawImage(portrait, viewport.x - 30, viewport.y + viewport.h - HEIGHT, WIDTH, HEIGHT);
}
