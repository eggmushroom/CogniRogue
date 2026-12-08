import arenaUrl from '../../assets/arena.jpg';

/**
 * 资源表。立绘已经全部改为 `creatures.ts` 里的矢量造型，
 * 这里只剩场景背景图 `arena`，由 `backdrop.ts` 载入后做版画化处理。
 */
export interface Art {
  arena: HTMLImageElement;
}

const mk = (src: string) => {
  const im = new Image();
  im.src = src;
  return im;
};

export const ART: Art = {
  arena: mk(arenaUrl),
};

export const ready = () =>
  Object.values(ART).every((im) => im.complete && im.naturalWidth > 0);

export function loadArt(): Promise<void> {
  const imgs = Object.values(ART);
  return Promise.all(
    imgs.map((im) =>
      im.complete && im.naturalWidth > 0
        ? Promise.resolve()
        : new Promise<void>((res) => {
            im.onload = () => res();
            im.onerror = () => res();
          }),
    ),
  ).then(() => undefined);
}
