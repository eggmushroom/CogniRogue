import { g, withContext } from '../canvas';
import { cut, line, layer as transform, lens, dot, inkAccent, joint } from '../creature-paper';
import { paperGrain } from '../paper-grain';
import { storyInk } from './card-plates';
import { drawHeroPiston, drawHeroExhaust, drawHeroForearm, drawHeroLeg } from '../creatures';

function layer(x: number, y: number, angle: number, draw: () => void, sx = 1, sy = sx) {
  transform(x, y, angle, draw, sx, sy);
}

// 局部坐标下的道具与角色，和卡牌共用版画色板。
const ink = '#201b19', paper = '#ebce90', gold = '#d19854', brass = '#875235';
const red = '#b84731', green = '#34736f', light = '#99d5c5', deep = '#193538';
const shape = (d: string, fill: string, edge = ink, w = 3) => cut(d, fill, edge, w, .38);
function ring(x: number, y: number, r: number, fill: string, edge = gold) {
  cut(dot(x,y,r),fill,edge,Math.min(3,r*.2),.3,false);
}
function wheel(x: number,y: number,r: number) {
  layer(x,y,0,()=>{
    ring(0,0,34,deep,ink);
    ring(0,0,28,ink);
    for(let i=0;i<8;i++) layer(0,0,i*Math.PI/4,()=>{
      line('M0 -11V-27',brass,6);
      line('M-2 -11V-26',paper,1.6);
    });
    joint(0,0,12);
    line('M-28 -11Q-22 -29 -4 -31',paper,2);
  },r/34);
}
function studs(points: number[][]) {
  for(const [x,y] of points) {
    ring(x,y,4,gold,ink);
    line(`M${x-2} ${y+1}l4 -2`,ink,1.5);
  }
}
function glint(x: number,y: number,scale = 1) {
  layer(x,y,0,()=>inkAccent('M0 -17L3 -3 12 0 3 2 0 17 -3 2 -12 0 -3 -3Z','#fff1bf'),scale);
}
function glow(x: number, y: number, r: number, color: string) {
  const grad = g.createRadialGradient(x,y,0,x,y,r);
  grad.addColorStop(0,color + '96'); grad.addColorStop(1,color + '00');
  g.fillStyle = grad; g.fillRect(x-r,y-r,2*r,2*r);
}
function page(x: number, y: number, angle: number, scale: number, mark = red) {
  layer(x,y,angle,()=>{
    shape('M-59 -77L44 -77 59 -62 64 82 -57 85Z','#b08b54',ink,2);
    shape('M-59 -80Q-12 -75 43 -80L59 -64 59 80Q5 76 -59 80Z','#f1d8a6',brass,2);
    inkAccent('M-57 -78L-44 -76 -41 73 -56 79Z M40 -77L57 -61 57 -51 34 -58Z','#c49353',.6);
    shape('M43 -79L39 -62 58 -64Z',paper,brass,1.5);
    line('M-48 -67V66H48V-54 M-46 -67H31 M-43 61H44 M-44 -62V61',brass,1.5);
    line('M-35 -52H6 M14 -52H29 M-35 -46H14 M-36 -35H-12 M-6 -35H34 M-36 -29H17 M-36 29H5 M-36 35H-17 M-12 35H10 M-36 41H8 M-36 47H-4',brass,2);
    line('M-34 7Q-24 26 -6 19 M35 7Q25 26 7 19',gold,1.8);
    shape('M-11 -10L1 -19 12 -8 0 17Z M16 -6L28 -12 23 5 6 14Z M-16 -6L-28 -12 -23 5 -6 14Z',mark,brass,1);
    inkAccent('M1 -15L8 -8 1 9Z',paper,.7);
    shape('M20 46L15 72 25 65 31 73 37 46Z',mark,brass,1);
    ring(30,41,13,mark,brass);
    ring(30,41,9,mark,paper);
    line('M25 41L29 45 35 36',paper,2);
  },scale);
}
function book(x: number, y: number, a: number, size: number, cover: string) {
  layer(x,y,a,()=>{
    shape('M-91 -102L76 -119 95 -91 95 115 -70 130 -91 113Z',cover,gold);
    shape('M-82 100L87 85 89 108 -71 123 -81 116Z',paper);
    shape('M-89 -105L88 -120 93 88 -85 104Z',cover,gold);
    inkAccent('M-87 -103L-65 -105 -61 100 -85 101Z',ink,.44);
    line('M-77 108L86 94 M-64 114L79 101 M-68 -102L-64 98 M-50 -89L70 -99 74 71 -47 82Z',brass,2);
    for(const v of [-83,-63,52,72])layer(-77,v,-.1,()=>{
      shape('M-12 -4H14V4H-12Z',gold,ink,1.5);
      line('M-10 -2H12',paper,2);
    });
    for(const v of [-1,1])layer(10,-10,-.08,()=>{
      shape('M-62 -83H-23L-45 -75 -53 -60 -62 -47Z M64 -83H26L47 -75 55 -60 64 -47Z',gold,ink,2);
      studs([[-55,-76],[57,-76]]);
      line('M-41 -54Q-11 -49 0 -78Q12 -50 42 -55 M-22 -67H-14 M14 -67H22',paper,2);
    },1,v);
    line('M-63 -105L-59 99 M-55 -93L75 -104 79 76 -51 87Z M-88 -73L-63 -76 M-87 78L-60 76',paper,3);
    shape('M8 -67L54 -18 16 43 -33 -7Z',deep,gold);
    ring(11,-12,20,cover,paper);
    shape('M9 -32L17 -16 31 -12 14 -5 11 9 5 -7 -9 -11 6 -18Z',paper,gold,1);
    shape('M31 101L56 99 59 146 44 135 35 148Z',red);
  },size);
}
function lamp(x: number,y: number,s: number,lit=true) {
  layer(x,y,0,()=>{
    line('M-14 -69C-39 -108 38 -108 14 -69',ink,10);
    line('M-14 -69C-39 -108 38 -108 14 -69',gold,5);
    shape('M-44 -40L-24 -58 -17 -73 17 -73 24 -58 44 -40 31 -34 28 45 42 61 34 73 -35 73 -42 60 -29 43 -34 -34Z',brass,gold);
    shape('M-33 -34H32L26 40H-26Z',lit?'#bc4d22':deep);
    if(lit) {
      inkAccent('M-24 35Q-30 14 -11 -5L-9 10Q6 -12 0 -26Q27 2 23 36Z','#ffac31');
      inkAccent('M-13 34Q-15 7 3 -10Q1 2 15 19L12 35Z','#fff7c3');
      glow(0,5,92,'#ffc553');
    } else page(1,4,-.23,.38);
    inkAccent('M-28 -28H-20L-25 3Z M-18 -28H11L-14 -6Z M22 -20L27 -23 22 28 17 34Z','#fff9d3',.69);
    shape('M-43 -40L-21 -58 19 -58 44 -40Z',gold);
    shape('M-42 61L-28 44 27 44 42 61Z',gold);
    line('M-41 -39H42 M-33 42H34 M-17 -33L-12 38 M19 -32L14 38 M-26 -59H26 M-36 62H36',ink,5);
    line('M-38 -41H37 M-32 45H31 M-15 -33L-10 38 M20 -31L16 36 M-16 -70H16 M-37 58H36',paper,1.8);
    for(let i=-1;i<=1;i++)layer(i*12,0,0,()=>line('M0 -53V-46 M0 49V55',brass,5));
    studs([[-34,-38],[34,-38],[-28,62],[28,62]]);
  },s);
}
function cabinet(wet=false) {
  shape('M-180 -31L88 -103 180 -67 168 90 -70 167 -178 103Z',brass,gold);
  shape('M-170 -26L82 -89 164 -62 -69 14Z',ink);
  for(let i=0;i<5;i++) page(-90+i*42,-47-i*9,-.28+i*.09,.74,i===3?green:red);
  shape('M-178 -20L-67 33 179 -48 168 91 -70 168 -178 104Z',brass,gold);
  shape('M-65 33L179 -48 168 91 -70 168Z','#a76e41',ink);
  shape('M-17 44L124 0 118 57 -21 98Z',gold);
  shape('M-6 51L112 14 108 48 -8 85Z',deep);
  line('M15 60L87 37',paper,6);
  shape('M-164 1L-82 40 -85 144 -160 98Z','#673b29',brass);
  line('M-156 18L-94 50 -97 124 -151 90Z M-47 47L-53 141 150 81 159 -28 140 -22 M-36 119L140 65',gold,3);
  studs([[-152,23],[-103,54],[-105,115],[-147,87],[-35,48],[144,-13],[139,68],[-40,126]]);
  if(!wet){
    line('M5 60L10 82 93 55 98 33',ink,16);
    line('M5 60L10 82 93 55 98 33',gold,9);
    joint(5,60,10);joint(98,33,10);
  }
}
function quill() {
  shape('M-64 97Q-45 -36 50 -112L60 -82 73 -135 160 -201 150 -110 119 -71 144 -82Q102 8 16 34L56 33 -60 102Z',light,green);
  shape('M-124 202L-127 175 -112 167 -105 182Z',gold,ink,2);
  line('M-124 202L-117 183',ink,2);
  line('M-119 177L-62 96',ink,14);
  line('M-119 177L-62 96',gold,8);
  line('M-62 96Q4 -1 135 -158',gold,5);
  line('M-75 102L-62 111 M-79 108L-66 117',ink,3);
  line('M-29 65L-17 -9 M10 15L26 -55 M45 -31L94 -60 M-7 36L55 6',deep,2);
}
function keeper() {
  // 罩袍、折回的两层领口，以及从领口探出来的鸟喙面具。
  shape('M-217 128L-174 18 -112 -33 -108 -102 -40 -196 37 -186 92 -136 109 -61 96 -18 165 42 186 145 95 137 64 182 -35 158 -129 185 -147 148Z',deep,gold,4);
  shape('M-108 -59L-100 -107 -39 -189 33 -180 76 -134 23 -154 -17 -135 -74 -75Z',green);
  line('M-92 -103L-39 -179 22 -173 M-82 -107L-55 -130 M-174 91L-133 54 -162 125 -146 120 -131 173 M-72 154L-85 83 -30 140',gold,3);
  shape('M-113 -44L-68 -114 14 -160 83 -113 112 -53 60 -81 -3 -100 -64 -64Z','#437e77',gold);
  shape('M-99 -42L-60 -92 8 -132 85 -89 103 -35 48 27 -16 53 -73 3Z',ink,gold);
  line('M-101 -58L-63 -105 13 -145 76 -106 96 -72',paper,2);
  g.save();g.setLineDash([6,5]);line('M-96 -54L-60 -100 12 -138 75 -99 93 -68',gold,3);g.restore();
  wheel(-71,-32,30);
  shape('M-75 -66L6 -109 72 -75 65 -18 15 34 -43 6Z','#ae703b',paper);
  shape('M-52 -32L-13 -22 14 28 -39 3Z',brass);
  for(const x of [-24,38]) {
    lens(x,-51,29,true);
    ring(x,-51,14,'#477c70',light);
    ring(x+2,-51,8,light,ink);
    glint(x-6,-57,.65);
    glow(x,-50,30,light);
  }
  shape('M-12 -28L8 -52 33 -30 13 25Z',gold);
  inkAccent('M-8 -27L8 -48 13 19Z','#ffe4a5');
  line('M-42 -21L-31 -4 M-34 -21L-24 -6 M-26 -19L-17 -5',ink,3);
  studs([[-53,-76],[6,-94],[64,-73],[-53,-17]]);
  shape('M-166 12L-99 -26 -26 27 76 -11 121 26 24 77 -54 103 -109 57Z',green,gold);
  shape('M-163 12L-98 4 -42 44 61 3 -41 68 -100 32Z',deep);
  line('M-150 23L-104 47 -56 89 20 65 79 27 M-117 -6L-96 -15 -44 25',paper,3);
  shape('M-53 78L-21 71 -6 161 -26 142 -42 166Z',red,gold);
  ring(-37,77,24,brass);ring(-37,77,17,red,paper);glint(-37,77,.83);
  // 铜指扣着提灯的吊环。
  shape('M-10 122L41 49 74 26 105 52 65 127 31 161Z',green);
  shape('M27 54L57 27 108 62 87 96Z',brass,gold);
  line('M33 55L83 88 M52 34L100 68',paper,3);
  joint(78,28,22);
  lamp(134,88,1.09);
  shape('M69 9L88 -20 129 -33 152 -13 110 15 93 40 76 35Z',brass);
  for(let i=0;i<3;i++)layer(101+i*18,-19-i*3,.34,()=>{
    shape('M-11 4L-7 -11 7 -11 10 1 6 20 -5 21Z',gold);
    line('M-8 3H9 M-7 7H7',ink,2);
    joint(0,-5,5);
  });
  glow(129,93,113,'#ffb648');
}

const wash = inkAccent;
const steel = '#465766', rim = '#d2d9bf', ivory = '#ffe5ac';
const { bird, gear, clock } = storyInk;

// 钳尖为原点，腕轴和肘轴分别在后方 12、36 个单位。长景深由上臂和画外裁切承担。
function reach(x: number, y: number, tx: number, ty: number, scale = 1) {
  const s = scale * 1.72;
  const length = Math.hypot(tx - x, ty - y) / s;
  layer(tx, ty, Math.atan2(ty - y, tx - x), () => {
    if (length > 36) {
      line(`M-${length} 0H-36`, ink, 10);
      line(`M-${length} 0H-36`, steel, 7.6);
      line(`M-${length} -2H-36`, rim, 1);
    }
    drawHeroForearm({ x: -36, y: 0 }, { x: -12, y: 0 });
  }, s);
}

function workerArm(x: number,y: number,tx: number,ty: number,s=1,metal=steel) {
  const length = Math.hypot(tx-x,ty-y)/s;
  layer(tx,ty,Math.atan2(ty-y,tx-x),()=>{
    const dx = Math.max(50,length);
    shape(`M-31 -11L-${dx} -19V20L-31 12Z`,metal,rim,2.5);
    line(`M-${dx} -9L-34 -5M-${dx} 10L-39 6`,ink,3);
    shape('M-53 -15L-39 -18 -30 -8 -33 13 -52 17Z',brass,gold,2);
    joint(-39,0,9);
    shape('M-35 -7L-20 -16 -6 -16 1 -9 -14 -7 -16 -1 -11 3 -3 4 -8 12 -23 13 -36 6Z',gold,ivory,2.3);
    shape('M-27 -7L-14 -23 -6 -20 -13 -11Z',metal,rim,2);
    line('M-17 -12L-19 -7M-21 4L-20 11',ink,2);
    joint(-27,0,5);
  },s);
}

// 书页里的动作以落脚点排版。抬头迎信与俯身拉人分别安排颈轴、肘轴和支撑脚。
function storyHero(x: number, y: number, size: number, pulling = false) {
  const s = size / 136;
  layer(x,y,0,()=>{
    const leg = (far: boolean) => {
      const ankle = far ? {x: pulling ? 23 : 14, y: -12} : {x:-19,y:-8};
      const knee = far ? {x: pulling ? 29 : 18,y:-35} : {x:pulling ? 4 : -2,y:-30};
      drawHeroLeg({leg:{root:{x:far ? 1 : -10,y:pulling ? -47 : -51},joint:knee,tip:ankle},scale:far ? .87 : 1},far);
    };
    const arm = (sx:number,sy:number,ex:number,ey:number,angle:number,far=false)=>{
      layer(sx,sy,Math.atan2(ey-sy,ex-sx),()=>{
        shape('M-2 -4L8 -5 23 -3 24 3 9 4 -2 4Z',steel,rim,1.2);
        line('M8 -2H21',silverInk,1.6);
      },Math.hypot(ex-sx,ey-sy)/24,1);
      joint(sx,sy,far ? 5 : 6.6,far);
      drawHeroForearm({x:ex,y:ey},{x:ex+24*Math.cos(angle),y:ey+24*Math.sin(angle)},far);
    };
    wash('M-41 1Q-32 -5 24 -5L48 -1Q37 6 -41 1Z','#141918',.56);
    leg(true);
    if (pulling) arm(14,-79,27,-59,.37,true);
    else arm(8,-86,29,-88,-.82,true);
    layer(-3,pulling ? -54 : -60, pulling ? .32 : -.14,()=>{
      layer(-37,-40,-.1,drawHeroExhaust);
      shape('M-32 -34L-11 -44 4 -30 -5 -6 -31 -13Z',darkInk,rim,1.2);
      for(const [i,h] of [9,12,10].entries()) layer(-27+i*9,-27-i*4,-.21,()=>drawHeroPiston(h));
      shape('M-23 -29L-8 -40 11 -36 20 -24 14 6 6 14 -12 11 -21 -5Z',darkInk,silverInk,1.4);
      shape('M-21 -30L-9 -40 8 -37 18 -29 3 -30 -14 -21Z',gold,ivory,1);
      shape('M-9 -24L5 -30 16 -26 13 -12 4 -7 -6 -12Z','#503728',gold,1);
      lens(8,-21,5.4,true);
      line('M3 -13H10 M3 -11H8',gold,.8);
      shape('M-15 0L-2 -4 15 1 9 12 -10 12Z',brass,gold,1.1);
      shape('M2 -33L7 -46 17 -54 21 -48 11 -37 10 -32Z',steel,rim,1.2);
      joint(9,-42,4.8);
      layer(16,-53,pulling ? .27 : -.41,()=>{
        shape('M-12 0L-13 -6Q-11 -11 -5 -13L8 -14 18 -10 23 -4 22 3 15 9 4 12 -6 7Z',brass,gold,1.3);
        shape('M-12 -3L-10 -9 -5 -12 8 -13 18 -10 21 -6 9 -7 2 -4 -2 2Z','#ebd8ad',ivory,.95);
        shape('M-10 0L-3 4 4 11 -4 8 -10 4Z',steel,rim,.84);
        joint(-6,-1,3);lens(12,-1,8.5,true);wash(dot(13,-2,1.6),ivory);
      });
    });
    leg(false);
    if (pulling) arm(-5,-83,13,-64,.55);
    else arm(-18,-86,-1,-65,-.58);
  },s);
}

const darkInk = '#303945', silverInk = '#99adb1';

// 红围巾只留给信使；工匠有各自的工作头罩。
function worker(x:number,y:number,s:number,tilt:number,look:number,arm:number,
  role: 'courier' | 'mechanic' | 'printer' | 'clerk' | 'pharmacist' = 'courier') {
  layer(x,y,tilt,()=>{
    for(const side of [-1,1]) layer(0,0,0,() => {
      shape('M-3 -62L19 -57 33 -35 25 -9 41 -7 47 0H6L12 -31 -8 -47Z',steel,rim,2.6);
      line('M7 -49L21 -34 16 -14',brass,5);
      joint(21,-33,9);
    },side,1);
    shape('M-33 -83L-56 -99 -52 -116 -43 -111 -36 -94 -40 -126 -28 -127 -17 -92Z',brass,gold);
    shape('M-36 -94L-4 -111 27 -92 19 -62 2 -48 -33 -60Z',steel,rim);
    joint(5,-75,14); lens(6,-75,8,true);
    if (role === 'courier') {
      shape('M-12 -108Q-42 -124 -56 -110T-103 -124L-90 -102 -99 -93Q-61 -87 -47 -98L-19 -89Z',red,gold,2);
      shape('M-25 -108L23 -109 27 -94 -15 -90Z',red,gold,2);
    } else {
      const coat = role === 'mechanic' ? green : role === 'pharmacist' ? '#e2d5b6' : role === 'clerk' ? brass : '#384654';
      shape('M-34 -101L18 -105 32 -49 -34 -52Z',coat,paper);
      line('M-19 -99L8 -72 20 -97 M-7 -66H18',ink,2);
      studs([[-19,-86],[5,-60]]);
    }
    layer(9,-128,look,()=>{
      if (role === 'courier') {
        shape('M-34 -14L-22 -28 12 -30 34 -15 38 4 15 23 -19 20 -36 4Z',gold,ivory);
        shape('M-34 -11L-21 -26 12 -28 30 -14 -8 -10 -24 4 -35 0Z','#f2deb2',ivory,2);
        shape('M-26 2L8 -8 9 15 -10 20 -25 13Z',steel,rim,2);
        joint(-17,9,7);lens(22,-1,19,true);
        glint(26,-6,.44);
        line('M-8 1V10 M-3 0V8',ink,2);
      } else if (role === 'mechanic') {
        shape('M-39 7L-31 -29 -8 -37 24 -29 35 -4 24 25 -19 24Z',green,gold);
        shape('M-41 -11L41 -15 39 0 -38 5Z',brass,ivory);
        lens(18,3,17,true);joint(-24,9,9);
        line('M-14 11H-4 M-12 16H0',ink,2);
      } else if (role === 'pharmacist') {
        shape('M-34 -31H26L35 2 9 24 -28 13Z',ivory,rim);
        shape('M-38 -19L-29 -39 24 -37 35 -16Z',green,paper);
        line('M0 -34V-21 M-7 -27H7',ivory,4);
        lens(19,0,14,true);lens(-8,0,14,true);
      } else {
        shape('M-32 -23L30 -26 38 15 21 26 -29 18Z',role==='printer'?steel:brass,rim);
        shape('M-35 -24L-22 -37 6 -40 33 -27 47 -18 -33 -12Z',role==='printer'?red:green,gold);
        shape('M-9 -8H33V7H-9Z',ink,gold);
        line('M5 -1H26',light,4);joint(-22,-1,8);
        line('M-8 13H10 M-6 18H13',brass,2);
      }
    });
    layer(-21,-81,arm,()=>{
      workerArm(0,0,82,0,.86);
      joint(0,0,15);joint(36,0,10);
    });
  },s);
}

// 从背面看到的排汽管始终在机身左侧，不随头部转向翻转。
function backView(x: number, y: number, s: number, servicing: boolean) {
  layer(x,y,0,()=>{
    for(const side of [-1,1]) layer(0,0,0,()=>{
      if (servicing || side === -1) shape('M17 42L29 32 37 42 41 75 28 78 21 57Z',steel,rim,1.2);
      shape('M17 37L22 31 32 32 37 41 33 50 24 52 18 47Z',silverInk,rim,1.1);
      joint(26,41,7);
    },side,1);
    if (servicing) {
      shape('M-22 14L-12 12 5 31 4 37H-6Z',steel,rim,1);
      line('M-16 18L-6 29',silverInk,2);
      joint(-10,24,4);
    } else {
      shape('M-6 20H6L7 37H-7Z',steel,rim,1);
    }
    if (!servicing) line('M-5 26H5 M-5 29H5',gold,1.4);
    shape('M-22 39L-13 30 0 34 13 30 22 39 21 59 13 75 -13 75 -21 59Z',steel,silverInk,1.3);
    shape('M-19 44L-9 36H9L19 44 15 59 8 63H-8L-15 59Z','#503728',gold,1.1);
    layer(-19,30,-.22,drawHeroExhaust);
    for(const [i,h] of [9,12,10].entries())layer(-11+i*11,i===1?40:44,(i-1)*.1,()=>drawHeroPiston(h));
    shape('M-19 48L-7 53H7L19 48 16 59 9 65H-9L-16 59Z',brass,gold,1.2);
    line('M-17 51L-7 55H7L17 51 M-10 59H10 M-7 61H7',paper,.86);
    for(const i of [-1,1])joint(i*13,56,2.35);
    layer(servicing ? -14 : 3,servicing ? -6 : 0,servicing ? .34 : .09,()=>{
      shape('M-18 11L-14 4 -8 1H8L14 4 18 11 17 20 9 25 -9 25 -17 20Z',gold,ivory,1.3);
      shape('M-17 11L-14 4 -8 1H8L14 4 17 11 11 13 0 10 -11 13Z','#ebd8ad',ivory,1);
      shape('M-16 13L-8 16 0 14 8 16 16 13 15 20 9 24 -9 24 -15 20Z',steel,rim,.94);
      shape('M-10 17L-6 15H6L10 17 7 22H-7Z',darkInk,silverInk,.74);
      line('M-5 17.6H5 M-4.6 19.7H4.6',silverInk,.8);
      for(const i of [-1,1])joint(i*13,17.8,2.35);
    });
  },s);
}

function letter(x:number,y:number,s:number,a=0) {
  layer(x,y,a,()=>{
    shape('M-50 -31H50V31H-50Z','#efdbab',paper,2);
    line('M-48 28L0 -7 48 28',brass,1.7);
    shape('M-50 -30L0 7 50 -30Z',paper,ivory,2);
    ring(0,5,11,red,brass);glint(0,5,.5);
  },s);
}
function sky(moonX:number,moonY:number) {
  wash('M0 0H400V345H0Z','#172837');
  const sky = g.createLinearGradient(0,0,0,330);
  sky.addColorStop(0,'#132434'); sky.addColorStop(.6,'#486b71');sky.addColorStop(1,'#ab7448');
  g.fillStyle=sky;g.fillRect(0,0,400,345);
  glow(moonX,moonY,140,'#ffdb94');
  wash(dot(moonX,moonY,46),'#ffe7ae');
  for(let i=0;i<42;i++)wash(dot(i*71%400,i*i*5%178,1+i%3*.4),ivory,.5);
  for(let j=0;j<2;j++)for(let i=0;i<11;i++)layer(i*43-j*12,152+j*94+(i*31)%64,0,()=>{
    wash('M-27 200V-5L-10 -35 -3 -56 4 -33 28 -5V200Z',j?'#162531':'#344754');
    line('M-7 -44L20 -6 -17 -4 M-6 -46V-69','#bcc2a68c',1.6);
    for(let w=0;w<4;w++)layer(-12+(w%2)*15,6+Math.floor(w/2)*23,0,()=>{
      wash('M0 14V2L3 -3 7 3V14Z',paper,.48+.25*(w%2));
    });
  });
  wash('M0 71L172 51 114 69 222 71 55 90 0 87Z M403 111L261 99 284 110 162 120 401 133Z','#c1d6bc',.2);
}
function rain() {
  for(let i=1;i<=96;i++)layer(i*109%429,i*i*17%376,0,()=>{
    line('M0 -12L-11 14','#d6eee943',i%3?1:2.3);
  });
}
function hall(x=200) {
  sky(x,90);
  for(const side of [-1,1])layer(x,0,0,()=>{
    wash('M0 -5H340V300L77 228V103Q77 45 0 -5Z','#192329');
    for(let j=0;j<4;j++)layer(80+67*j,0,0,()=>{
      for(let r=0;r<5;r++)layer(0,r*53,0,()=>{
        for(let i=0;i<6;i++){
          g.fillStyle=['#684333','#8d6b47','#41595c','#594539'][(i+j+r)%4];
          const h=25+(i*23+j*15+r*13)%20;
          g.fillRect(i*10,47-h,8,h);
          g.fillStyle='#e5bd7466';g.fillRect(i*10,39,8,2);
        }
        line('M0 48H65','#b18656',3);
      });
    });
    line('M0 6Q68 46 68 103V234 M2 21Q55 54 56 98V222',brass,6);
    line('M0 8Q67 48 67 106V229 M4 24Q53 57 54 100V225',gold,2);
    line('M0 29V228 M0 101H54 M0 170H54',deep,4);
  },side,1);
  wash('M0 222H400V345H0Z','#35363a');
  for(let i=-5;i<=5;i++)line(`M${x+i*28} 222L${x+i*105} 345`,'#181f24',3);
  line('M0 244H400 M0 280H400 M0 329H400','#192728',4);
  wash(`M${x-50} 94H${x+47}L${x+84} 273 0 344Z`,'#ffe8ba',.13);
  glow(x,159,133,'#f8d994');
}
function desk(y:number,tilt=0) {
  layer(200,y,tilt,()=>{
    shape('M-300 0H300V350H-300Z','#754531',gold,5);
    for(let j=0;j<6;j++)layer(0,22+j*39,0,()=>{
      line('M-300 0H300','#2d2020',3);
      line('M-230 3H300 M-80 -20L30 -22 123 -21 M-140 -12H-28','#cf955566',2);
    });
  });
}
function workshop() {
  wash('M0 0H400V345H0Z','#30292b');
  for(let i=0;i<6;i++)layer(i*78,0,0,()=>{
    wash('M0 0H37V260H0Z','#493735');
    line('M4 0V257 M33 0V257',brass,3);
  });
  gear(55,104,118,.3,'#79513c');gear(239,-5,84,.22,'#8b663e');gear(348,107,74,.1,'#6e4935');
  glow(179,167,208,'#df7029');
}
function archBook(x:number,y:number,s:number,angle:number) {
  layer(x,y,angle,()=>{
    shape('M-157 -92L-13 -77 117 -116 168 83 14 111 -166 83Z',red,gold,4);
    shape('M-146 -104Q-54 -113 -6 -77Q23 -113 118 -126L154 72Q73 70 11 99Q-44 72 -152 74Z','#edd5a2',ivory);
    line('M-6 -76L11 97 M-130 -85Q-61 -88 -23 -66 M11 -67Q52 -96 104 -100',brass,3);
    for(let i=0;i<8;i++)layer(0,i*14,0,()=>{
      line('M-128 -54Q-70 -62 -30 -40 M18 -40Q68 -66 110 -68','#845738',2);
    });
    wash('M-43 -93L-6 -76 21 -98 11 97 -12 84Z','#905433',.26);
  },s);
}

function copier() {
  shape('M-151 -39L-115 -178 143 -142 171 -10 103 125 -168 88Z',deep,gold);
  shape('M-131 -51L-105 -154 119 -122 144 -24Z',green);
  shape('M-197 -17L-101 -65 191 -22 171 94 79 149 -193 98Z',green,light);
  shape('M-176 -12L-98 -53 162 -19 80 25Z',light);
  shape('M-164 28L54 58 52 108 -166 76Z',ink);
  ring(138,42,13,red);page(-55,117,.18,.96,green);glow(-28,-4,105,light);
  shape('M-115 -62L-96 -137 101 -109 122 -33Z',deep,gold);
  line('M-85 -125L89 -100 M-75 -115L-87 -75 M-64 -114L-75 -72 M-53 -111L-64 -71',green,4);
  wheel(50,-72,29);
  shape('M81 34L176 -9 163 83 79 135Z',deep,gold);
  lens(132,43,23,true);
  for(let i=0;i<4;i++)layer(0,i*7,0,()=>line('M98 95L151 69',gold,3));
  studs([[-180,5],[-180,75],[65,42],[95,43],[161,14]]);
  line('M-155 13L29 38 M-143 18L-85 26 M-149 88L-107 93 M27 115L65 120',gold,3);
  inkAccent('M-136 -17L-103 -41 -60 -35 -101 -14Z M-38 -30L-16 -26 -50 -8 -72 -9Z','#fffadc',.81);
  line('M-20 -41L-68 3','#f8ffbd',6);
  layer(-55,126,.18,()=>{
    // 印出的也是双钳，不是人手。
    wash('M-19 32L-23 1 -31 -9 -26 -29 -8 -37 -4 -26 -17 -20 -16 -8 -6 -6 6 -6 16 -8 15 -18 5 -25 10 -34 26 -28 31 -9 22 3 18 32Z',deep);
    line('M-17 7H17 M-16 13H15 M-11 24H10',light,2);
  });
}
function cart() {
  for(const x of [-110,115]){wheel(x,147,38)}
  line('M-215 -131L-166 -113 -147 112 158 112 178 -76',gold,14);
  for(let i=0;i<5;i++)book(-92+i*47,-7-i*8,(i-2)*.16,.69,i%2?red:green);
  shape('M-170 -37L174 -60 154 100 -149 101Z',brass,gold);
  line('M-130 -12L131 -33 M-120 57L113 49',ink,7);page(74,8,.28,.63);
  shape('M-154 -22L-99 -25 -87 99 -132 100Z',deep,gold);
  shape('M126 -40L160 -46 141 96 107 96Z',deep,gold);
  studs([[-134,-5],[-115,83],[140,-25],[125,81]]);
  line('M-97 6L23 -1 M-89 37L26 34 M-82 76L45 72',gold,3);
  wheel(-39,34,29);joint(67,-32,9);
  line('M-215 -131L-177 -118',ink,21);
  line('M-215 -136L-177 -123',brass,5);
}
function scales() {
  shape('M-93 173L-69 144 -20 129 -9 -134 10 -134 20 128 76 148 95 173Z',brass,gold);
  line('M-171 -52L172 -108',gold,12);ring(0,-82,26,deep,paper);
  for(const s of [-1,1])layer(s*133,-80-s*22,0,()=>{
    line('M-84 158L0 0 84 158',gold,3);
    if(s<0)page(-4,121,.19,.54,green);
    shape('M-89 150H89Q0 245 -89 150Z',brass,gold);
  });
  shape('M-107 173L-81 148H81L107 173 92 186H-92Z',deep,gold);
  line('M-85 174H84 M-67 160H65 M-9 128V-47 M9 127V-47',paper,3);
  shape('M-31 132L-15 91 14 91 33 132Z',gold);
  for(let i=0;i<6;i++)layer(0,12+i*13,0,()=>line('M-8 0H7',gold,3));
  shape('M-44 -66L-11 -129 0 -164 13 -126 45 -80 12 -24 -12 -22Z',green,gold);
  wheel(0,-81,29);
  shape('M-6 -81L-4 -128 7 -81 0 -71Z',red);
  for(const s of [-1,1])layer(s*133,-80-s*22,0,()=>{
    joint(0,0,10);
    if(s>0)shape('M-44 147L-31 117 19 92 45 147Z',red,paper);
    line('M-82 155H82 M-63 167H63 M-33 184H33',gold,3);
    line('M0 9L5 149',paper,2);
    joint(0,157,9);
  });
}

const scenes: Record<string, () => void> = {
  'index-cards'() {
    sky(304,94);
    wash('M0 0H164L42 85 10 289H0Z','#17181d');
    shape('M-5 272L401 320V361H-5Z','#543e35',gold);
    line('M0 282L400 328 M0 311L332 345',gold,4);
    worker(75,281,1.24,.16,-.53,-.48);
    wheel(150,144,18);
    line('M150 144Q274 182 339 28',ivory,2);
    line('M18 85Q117 9 204 44T365 18 M98 190Q293 259 384 86','#e6ebc977',2);
    for (const [x,y,a,s] of [[67,51,-.51,.31],[171,44,.4,.25],[287,103,.39,.35],[332,48,.79,.16]])page(x,y,a,s);
    page(219,165,-.38,.76,green);
    line('M192 196L206 162 218 172 238 138',red,3);
    reach(436,353,250,205,1.86);
    glint(250,208);glow(214,164,91,'#ffd573');
  },
  notebook() {
    hall(282);desk(96,-.19);
    lamp(65,72,1.04);archBook(204,212,1.11,-.19);
    line('M208 148Q235 94 270 122T324 88 M225 174Q251 137 278 154L313 120 M228 198L289 169',red,4);
    glow(261,148,78,'#ffa447');
    glint(238,129);glint(315,100);
    line('M100 274Q116 260 126 266T151 259',deep,2.6);
    wash(dot(100,274,3.1),deep);
    layer(87,147,-.60,quill,.54);
    reach(-28,348,91,234,1.6);
    line('M223 209L247 198 253 203 275 190',brass,3);
  },
  keeper() {
    sky(151,61);
    shape('M98 137L168 137 314 350 -77 350Z','#57423a',gold);
    for(const side of [-1,1])layer(133,137,0,()=>{
      line('M39 -27L159 72 M39 0L159 143',ink,6);
      for(let j=0;j<5;j++)layer(42+j*22,j*19,0,()=>line('M0 -28V35',brass,6));
    },side,1);
    line('M86 157L179 157 M70 176L197 176 M51 196H205',gold,2);
    worker(130,139,.39,0,.07,-.98);
    layer(315,179,.04,keeper,-.81,.81);
    backView(65,172,3.02,false);
    line('M144 296L171 316',ink,29);
    line('M144 296L171 316',steel,21);
    line('M148 293L174 312',silverInk,5);
    joint(144,296,17);
    reach(171,316,188,233,1.37);
    page(194,205,-.43,.34);
    glow(205,225,103,'#ffc361');
  },
  'lamp-hall'() {
    hall(298);
    for(let i=0;i<5;i++){
      const tx=[46,146,217,268,301][i];
      const y=90+i*19;
      line(`M${tx} 0V${y}`,ink,4);
      lamp(tx,y,1.09-i*.18,i<2);
    }
    storyHero(121,317,185);
    line('M308 179Q281 232 217 184',paper,2);
    letter(204,183,.42,.23);
    layer(226,145,0,()=>bird(0,0,.63,-.18),-1,1);
    glow(217,148,70,'#ffd176');
  },
  'book-lift'() {
    hall(84);
    layer(214,183,.45,()=>{
      for(let y=-247;y<255;y+=47)layer(0,y,0,()=>{
        shape('M-65 0H65V10H-65Z',brass,gold,2);
        studs([[-52,4],[52,4]]);
      });
      line('M-60 -260V263 M60 -260V263','#352323',19);
      line('M-61 -260V263 M59 -260V263',gold,8);
    });
    shape('M-12 4H166L159 30 -23 51Z','#35272a',gold);
    book(108,102,.73,.63,red);
    line('M37 64L55 113 M31 94L47 123 M201 49L199 84',ivory,3);
    reach(-23,333,105,176,1.63);
    reach(424,317,250,193,1.55);
    layer(214,183,.45,()=>{
      shape('M24 -12H57V-2H24Z',brass,gold,1.6);
      line('M25 -9H56',paper,1.6);
    });
    glint(113,177);
  },
  copier() {
    workshop();desk(221,.07);
    layer(224,191,-.17,copier,.83);
    g.save();g.globalAlpha=.74;reach(307,146,206,166,.99);g.restore();
    line('M124 184L309 156','#b7ffcd',4);glow(222,164,116,'#5cffe7');
    reach(-34,57,183,164,1.85);glint(193,166);
    wash('M53 193L119 142 158 146 89 197Z','#d4ffee',.52);
  },
  'wrong-page'() {
    desk(0);archBook(194,182,1.44,.09);
    shape('M117 40L311 16 320 249 99 229Z',deep,brass,6);
    g.save();g.clip(new Path2D('M122 44L304 22 315 245 103 225Z'));
    sky(239,70);rain();g.restore();
    shape('M116 40L22 4 14 286 103 229Z',green,gold);
    line('M98 56L37 34 30 254 89 218Z M34 146L90 141',deep,5);joint(54,144,11);
    wash('M100 229L315 245 430 348H-36Z','#437780',.83);
    line('M102 246L30 310 M284 255L341 292 M242 260L277 344',light,3);
    shape('M142 236L243 241 274 302 97 286Z',brass,gold);
    layer(239,263,0,()=>storyHero(0,0,178,true),-1,1);
    reach(375,372,183,201,1.85);glint(183,201);glow(183,201,44,light);
    rain();
  },
  drawer() {
    workshop();clock(288,47,58,.1);desk(193,-.09);
    layer(257,175,.13,cabinet,.79);
    for(let i=0;i<7;i++)page(85+i*3,299-i*8,1.45+i*.039,.48);
    worker(91,238,.74,.17,-.55,-.9,'clerk');
    page(163,95,.66,.49);page(195,55,.94,.27);
    reach(15,378,115,281,1.51);glow(144,111,86,'#ffcc66');
  },
  'lamp-oil'() {
    workshop();
    layer(314,245,0,()=>worker(0,0,1.36,-.12,.61,.54,'mechanic'),-1,1);
    desk(229);
    backView(126,122,4,true);
    line('M198 89Q276 72 281 149Q252 179 209 138',ink,15);
    line('M198 89Q276 72 281 149Q252 179 209 138',gold,8);
    layer(177,116,.16,()=>{
      shape('M-43 68L-34 32 -13 11 -6 -34 33 -51 73 -23 54 38 9 43 -14 29 -28 41 -36 69Z',green,gold);
      line('M6 -19L24 -37 47 -27 M-16 20L-31 36 -40 65',ivory,4);
      joint(30,8,17);
    });
    shape('M126 188Q107 216 126 216Q145 216 126 188Z','#ffaa35',ivory);
    glint(126,207,.67);glow(126,208,49,'#ffb31a');
  },
  'book-cart'() {
    hall(333);
    shape('M-24 205L423 336V371H-20Z','#513832',gold,5);
    line('M-20 222L415 350 M25 263L251 328',gold,5);
    worker(91,234,1,.30,-.5,-.91,'clerk');
    layer(235,170,.29,cart,.61);
    line('M0 47L105 85 M-22 89L81 115 M-7 136L47 151',ivory,3);
    page(255,51,.91,.41);page(42,29,-.58,.33);
    shape ('M150 146L152 125Q165 104 180 131L189 152Z',gold,ivory);joint(167,153,7);
    reach(410,338,315,220,1.25);
  },

  bindery() {
    workshop();desk(100,.12);
    archBook(207,215,.92,-.15);
    reach(-20,335,189,219,1.87);
    workerArm(424,33,260,101,1.5,green);
    shape('M183 225L251 90Q273 73 263 103Z',light,ivory);
    line('M253 103L259 91',deep,3);
    const thread='M259 92C366 -36 416 229 288 195S172 178 183 224C198 281 132 292 121 247S175 209 169 249Q164 302 65 353';
    line(thread,'#6e171b',8);line(thread,'#fb4c31',5);glint(185,222);
  },
  'shelf-gap'() {
    hall(202);
    glow(198,98,120,light);
    workerArm(296,53,202,139,1.19,brass);
    for(const side of [-1,1])layer(202,158,0,()=>{
      shape('M43 -192L250 -178 249 200 64 207 60 46 30 15 58 24 34 -29 56 -22Z','#503829',gold);
      for(let i=0;i<3;i++)layer(69,105*i-172,.05,()=>{
        for(let j=0;j<4;j++)book(10+j*36,33,.04*j,.37,[green,brass,red,deep][j]);
        shape('M-6 78H158V97H-5Z',brass,gold);
      });
    },side,1);
    letter(199,161,.96,.24);
    line('M232 173L261 190 248 156',brass,4);
    reach(67,383,188,197,1.53);glint(192,190);glow(184,174,77,'#fed17a');
  },
  damp() {
    hall(107);
    wash('M0 133Q121 159 403 121V346H0Z','#254d5b',.91);
    for(let i=1;i<24;i++)layer(i*97%400,154+i*47%180,0,()=>{
      line('M-47 0H23 M-11 7H42','#a2dbcd62',2);
    });
    layer(294,145,.17,()=>cabinet(true),.59);
    letter(268,119,.82,-.27);
    wash('M133 168Q217 225 403 170V226H130Z','#3a747d',.76);
    line('M156 254Q244 300 294 173',ivory,2.4);
    shape('M41 215L119 239 212 205 169 260 77 267Z',paper,ivory);
    shape('M72 229L119 176 152 227 121 242Z',ivory,gold);
    wash('M119 176L152 227 121 242Z',brass);
    line('M19 262Q100 291 220 254M84 286L179 277',light,3);
    layer(281,234,0,()=>drawHeroLeg({leg:{root:{x:-11,y:-48},joint:{x:5,y:-24},tip:{x:0,y:0}},scale:1},false),-4.7,4.7);
    wash('M179 254Q252 238 383 259L397 293 164 283Z','#356676',.64);
    line('M179 261Q206 251 228 259T311 261 M201 272H259 M283 250H355',light,2.4);
    rain();
  },
  'lost-found'() {
    sky(290,63);rain();desk(274,-.16);
    line('M76 0V213 M29 0V213',ink,13);
    lamp(51,107,.72);
    worker(230,262,.94,-.13,.28,.33);
    layer(220,115,.14,()=>{
      line('M-32 -90V100Q-11 140 -6 95',gold,6);
      shape('M-194 0Q-127 -101 1 -94Q121 -105 189 -1Q146 -29 96 -6Q47 -40 0 -7Q-55 -39 -98 -4Q-138 -29 -194 0Z',green,gold);
      line('M-97 -6Q-69 -86 0 -94Q80 -84 96 -6 M0 -94V-7',light,3);
      joint(0,-94,8);
      for(const x of [-182,-98,96,178])layer(x,0,0,()=>shape('M0 2Q-12 24 0 25Q12 24 0 2Z',light,deep,1));
    },.97);
    archBook(233,288,.71,-.13);page(294,213,.33,.45);
    reach(424,253,296,241,1.2);glow(149,160,90,'#ffb858');
  },
  'section-index'() {
    sky(199,64);
    wash('M0 0L145 55 132 286 0 359Z M400 0L258 51 273 279 400 347Z','#172326');
    for(const side of [-1,1])layer(200,0,0,()=>{
      line('M2 262L80 159 152 113 M58 302L163 154',ink,10);
      for(let j=0;j<10;j++)layer(39+j*12,267-j*12,-.77,()=>{
        shape('M-7 -38H7V35H-7Z',brass,gold,1.4);
      });
      line('M33 244L139 110 M12 253L110 114',paper,2);
      book(120,87,-.16,.59,side===1?'#28648a':red);
      glow(114,122,79,side===1?'#59d6ff':'#ff6126');
    },side,1);
    gear(196,330,81);line('M196 330L206 216',ink,22);line('M196 330L206 216',brass,12);
    ring(206,214,25,red);glow(206,214,70,'#ffac36');reach(70,379,202,225,1.56);
  },
  'tracing-table'() {
    workshop();desk(58,.21);
    shape('M-23 117L340 39 438 294 59 377Z',deep,gold,6);
    shape('M0 127L328 61 412 284 71 351Z','#7eb5a9',light);
    page(256,173,-.42,1.02,green);page(137,214,-.27,.89);
    g.save();g.globalAlpha=.65;
    reach(292,-10,164,151,1.55);g.restore();
    shape('M171 129L253 262 225 242 152 144Z',gold,ivory);
    reach(-10,349,186,201,1.73);
    shape('M213 246L365 225 409 246 361 248Z',rim,deep);
    line('M371 236L415 237',red,16);
    glow(168,184,80,light);glint(176,187);
  },
  palimpsest() {
    hall(230);desk(207,-.08);archBook(225,275,1.02,.11);
    for(let i=0;i<10;i++)layer(117+(i*37)%135,245-(i*29)%130,i*.3,()=>{
      wash('M0 0Q14 -10 26 1L9 3Z',gold);glint(5,4,.53);
    });
    glow(206,163,158,'#ffb637');
    layer(230,126,-.24,()=>{
      shape('M-114 1L-38 -3 -67 -103 18 -10 64 -39 99 -20 63 -16 7 41 -61 91 -33 32Z','#ed9c35',ivory);
      wash('M-65 -97L-2 15 -36 -4Z M-114 1L-32 13 -12 30Z M19 -9L61 -32 9 32Z','#fff0a0');
      line('M-42 -57L-4 -4 M-27 26L13 9',brass,2);joint(62,-24,5);
    });
    reach(-24,316,123,253,1.26);line('M99 265L178 242',ink,12);line('M128 256L178 242',rim,7);
    glint(182,237,1.43);
  },
  'proof-sheets'() {
    workshop();clock(313,69,73);
    line('M312 70L307 18 M312 70L318 35',ink,5);
    gear(0,105,130,.31);
    shape('M-21 53L132 28 182 175 -2 218Z',steel,rim);
    line('M0 93L147 66 M0 116L154 89 M0 139L161 112',ink,8);
    worker(214,271,1.32,-.26,.52,.64,'printer');
    desk(257,-.06);
    page(233,268,-.24,.79);page(326,250,.27,.82);
    line('M201 252L223 271 254 235 M307 243L349 267 M344 235L308 272',red,5);
    line('M72 328L249 187',ink,17);line('M74 324L249 187',red,10);
    reach(-5,370,134,277,1.51);
    glow(221,211,103,'#ffcf75');
  },
  'margin-scale'() {
    hall(255);
    worker(51,214,1.09,.12,.4,.5,'pharmacist');
    desk(187);layer(254,122,0,scales,.64);
    workerArm(-21,184,164,238,1.17,green);
    archBook(115,327,.93,.13);
    shape('M166 216L315 287 170 274 269 270Z',rim,light);
    ring(321,284,22,deep);ring(313,326,23,deep);joint(261,269,10);
    reach(413,359,324,302,1.22);
    glint(179,254);glow(323,146,53,'#ff965a');
  },
};

// 整幅印在书页里；固定画幅，前景可越出取景范围，不能碰到标题和装订。
let cached: { key: string; image: HTMLCanvasElement } | undefined;
export function drawEventIllustration(key: string, x: number, y: number) {
  if (cached?.key !== key) {
    const image = document.createElement('canvas');
    image.width = 1200; image.height = 1035;
    const ctx = image.getContext('2d')!;
    ctx.scale(3,3);
    ctx.lineJoin = ctx.lineCap = 'round';
    withContext(ctx, () => {
      (scenes[key] ?? hall)();
      const vignette = g.createRadialGradient(200,161,104,200,161,268);
      vignette.addColorStop(0,'#261b1300');vignette.addColorStop(1,'#180e0ab0');
      g.fillStyle = vignette;g.fillRect(0,0,400,345);
      g.fillStyle = paperGrain(g);g.fillRect(0,0,400,345);
      g.strokeStyle = '#d8b07b';g.lineWidth = 3;g.strokeRect(0,0,400,345);
    });
    cached = { key, image };
  }
  g.drawImage(cached.image,x-200,y-172.5,400,345);
}
