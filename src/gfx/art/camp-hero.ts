import { g, viewport, withContext } from '../canvas';
import { cut, joint, layer, line, rivet } from '../creature-paper';
import { drawHeroExhaust, drawHeroPiston } from '../creatures';
import { paperGrain } from '../paper-grain';
import { PRINT } from '../theme';

const WIDTH = 690;
const HEIGHT = 602;
let portrait: HTMLCanvasElement | undefined;

/** 营地专用的背面近景。头盔转向火炉，气缸和肩甲压在画面前景。 */
export function paintPortrait() {
  const [ink, shadow, steel, steelEdge] = PRINT.steel;
  const [bronzeDark, bronze, gold, goldEdge] = PRINT.bronze;
  const bronzePlate = (path: string, fill: string = bronze, edge: string = goldEdge) => cut(path, fill, edge, 1.4, .28);
  const steelPlate = (path: string, fill: string = shadow, edge: string = steelEdge) => cut(path, fill, edge, 1.4, .34);

  // 远侧肩甲和背板在气缸下方，淡金色边缘朝向炉火。
  steelPlate('M102 89 L124 78 L144 82 L157 97 L155 116 L143 136 L113 144 L96 123Z', '#40545d');
  steelPlate('M115 90 L124 83 L141 87 L151 98 L150 112 L134 126 L122 127 L131 109Z', '#627c84');
  joint(141, 100, 8, true);
  steelPlate('M-9 119 L11 100 L36 89 L55 91 L81 99 L108 92 L130 103 L141 130 L140 158 L-9 158Z', '#35424c');
  steelPlate('M41 93 L68 95 L78 105 L110 104 L132 119 L131 152 L48 157 L26 132Z', '#536571');
  bronzePlate('M42 113 L65 109 L85 116 L103 113 L126 123 L127 153 L33 157Z', bronzeDark);
  bronzePlate('M47 119 L65 114 L84 121 L104 118 L122 126 L120 149 L38 153Z', '#805a3d');

  // 和战斗立绘一样，青铜肩轴接在蓝钢上臂外侧。
  steelPlate('M-9 148 L3 122 L17 105 L34 103 L46 115 L39 135 L22 158 L-9 158Z', '#40545d');
  steelPlate('M-6 145 L11 120 L25 109 L36 111 L39 118 L28 138 L10 152 L-9 157Z', '#627c84', '#a9b6a5');
  cut('M-4 141 L13 120 L28 111 L34 114 L23 124 L7 140 L-9 152Z', '#8b9d9c', PRINT.ink, 0);
  line('M5 145 L21 133 M10 148 L26 137', ink, 1.25);
  joint(30, 109, 11);

  // 窄钢支架向炉火前倾，连接战斗立绘上的圆形颈轴。
  steelPlate('M77 102 L83 81 L101 52 L114 57 L107 73 L91 99Z', ink);
  steelPlate('M82 96 L89 78 L102 60 L107 64 L96 83 L88 96Z', steel);
  joint(96, 78, 9);

  // 目镜随正面转到远侧。近侧露出陶瓷顶盖、青铜后壳和小轴承。
  bronzePlate('M66 38 Q64 28 77 21 L100 15 L123 13 L140 20 L148 30 L147 42 L136 50 L117 59 L101 67 L86 66 L74 57Z', bronze);
  bronzePlate('M66 42 L78 50 L93 56 L110 53 L133 43 L147 35 L147 42 L137 51 L117 59 L101 67 L86 66 L73 57Z', bronzeDark);
  bronzePlate('M67 39 Q65 29 77 21 L100 15 L123 13 L140 20 L147 28 L138 32 L123 31 L109 38 L92 46 L75 47Z', '#ebd8ad', '#f7ebd1');
  cut('M72 32 Q76 25 84 23 L102 18 L122 17 L137 22 L143 27 L132 26 L119 25 L99 31 L80 41 L72 41Z',
    '#f4e7c6', PRINT.ink, 0);
  steelPlate('M69 43 L75 48 L88 52 L101 53 L105 59 L94 64 L85 64 L74 56Z', shadow);
  joint(86, 54, 5.3);
  line('M111 55 L132 46 L141 40', gold, 1.55);

  // 从背面看到同一组三根错落的活塞和旁侧短排汽口。
  layer(41, 98, -.08, drawHeroExhaust, 1.55, 1.55);
  steelPlate('M48 109 L67 98 L96 90 L110 96 L114 111 L104 129 L86 140 L59 135 L47 122Z', '#35424c');
  bronzePlate('M51 113 L70 103 L99 95 L106 102 L100 119 L86 130 L58 130Z', bronzeDark);
  for (const [x, y, extension] of [[60, 113, 9], [78, 104, 12], [98, 96, 10]]) {
    layer(x, y, .13, () => drawHeroPiston(extension), 1.52, 1.52);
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
