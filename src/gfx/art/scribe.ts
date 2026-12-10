import { g, withContext } from '../canvas';
import { cut, drawPaperCutout, joint, layer, lens, rivet, vent } from '../creature-paper';
import { PRINT } from '../theme';

const bodies = [
  { names: ['墨墨', '小砚', '墨丸', '乌云'], ink: PRINT.steel,
    base: 'M-38 16H35L44 29L37 39H-37L-45 29Z',
    shell: 'M-26 23V-4L-14-15H16L27-4V23Z',
    head: 'M-28-12V-28L-16-39H15L25-28V-12Z', eye: [7, -25, 10] },
  { names: ['焰豆', '灯芯', '赤豆', '火苗'], ink: PRINT.bronze,
    base: 'M-20 15H20L27 38H9L0 30L-8 38H-27Z',
    shell: 'M-30-5L-18-15H17L30-5L19 23H-18Z',
    head: 'M-22-14L-25-27L-8-43L19-33L24-23L13-12H-12Z', eye: [4, -24, 9] },
  { names: ['泡泡', '雨点', '水滴', '浪花'], ink: PRINT.jade,
    base: 'M-25 16H25L37 32L25 38H-25L-37 32Z',
    shell: 'M-25 6L-15-17H15L25 6L18 23H-18Z',
    head: 'M-27-18L-22-33L-10-40H11L24-32L28-18L16-9H-17Z', eye: [0, -24, 12] },
  { names: ['青团', '苔苔', '芽芽', '叶片'], ink: PRINT.sage,
    base: 'M-31 21H31L43 34L16 36L0 29L-16 36L-43 34Z',
    shell: 'M-32-6L-20-16H20L32-6L24 24H-22Z',
    head: 'M-30-14L-17-33L8-38L23-29L18-14L-3-8Z', eye: [-3, -22, 9] },
  { names: ['栗子', '豆沙', '松果', '山核'], ink: PRINT.plum,
    base: 'M-29 21H29L35 31L24 39H-24L-35 31Z',
    shell: 'M-32 1L-20-16H20L32 1L22 25H-22Z',
    head: 'M-18-13L-13-27L1-40L17-28L22-14L11-8H-10Z', eye: [3, -22, 9] },
  { names: ['团团', '卷卷', '糯米', '圆仔'], ink: PRINT.paper,
    base: 'M-31 16H31L35 31L27 37H-27L-35 31Z',
    shell: 'M-24-13H24L34-2V13L24 26H-24L-34 13V-2Z',
    head: 'M-24-14V-29L-14-39H15L24-29V-14L15-9H-15Z', eye: [0, -24, 10] },
] as const;

const attachments = [
  'M-17-34L-14-48L-5-42L0-54L7-43L15-48L16-34Z',
  'M-23 1L-46-6L-49-21L-24-11Z M23 1L46-6L49-21L24-11Z',
  'M-14-27L-22-43L-31-45L-30-53L-20-51L-7-32Z',
  'M-22-18H-40L-49-6V15L-40 24H-23Z M18-31H33L42-24V-6H24Z',
] as const;

export function scribeOf(jobId: string) {
  let hash = 0;
  for (const char of jobId) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  // 保留已有任务的分配，同一任务在列表和详情里始终是同一个精灵。
  const kind = hash % (bodies.length * attachments.length);
  const body = bodies[kind % bodies.length];
  const attachment = Math.floor(kind / bodies.length);
  return { kind, body, attachment, name: body.names[attachment] };
}

const stamps = new Map<number, HTMLCanvasElement>();

export function drawScribe(x: number, y: number, size: number, active: boolean, scribe: ReturnType<typeof scribeOf>) {
  const key = scribe.kind * 2 + Number(active);
  let stamp = stamps.get(key);
  if (!stamp) {
    const { body, attachment } = scribe;
    const [, dark, mid, light, accent] = body.ink;
    stamp = document.createElement('canvas');
    stamp.width = stamp.height = 160;
    withContext(stamp.getContext('2d')!, () => {
      drawPaperCutout({ size: 100 }, { x: 80, y: 80 }, () => layer(80, 80, 0, () => {
        cut(attachments[attachment], accent);
        cut(body.base, dark);
        cut(body.shell, mid);
        vent(-9, 7, 9, 3, 3.6, PRINT.ink);
        joint(-25, 10, 6);
        joint(25, 10, 6);
        cut(body.head, light);
        const [eyeX, eyeY, eyeRadius] = body.eye;
        lens(eyeX, eyeY, eyeRadius, active, 0.66);
        layer(-15, 11, 0, rivet);
      }));
    });
    stamps.set(key, stamp);
  }
  g.drawImage(stamp, x - size / 2, y - size / 2, size, size);
}
