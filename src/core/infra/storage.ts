/**
 * 有没有可用的本地存储。Node 里没有 localStorage，写入口要先问这一句，
 * 否则每局都会白白序列化一次章节记忆。
 */
export function storeAvailable(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
}

/**
 * localStorage 的安全封装：Node 里没有它，隐私模式下 setItem 也会抛。
 * 两种情况都不该让规则崩掉。
 */
export function readStore(key: string): string | null {
  return readStoredValue(key) ?? null;
}

/** null 表示不存在，undefined 表示无法判断（例如浏览器拒绝访问）。 */
export function readStoredValue(key: string): string | null | undefined {
  try {
    return localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

export function writeStore(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false; // 不影响当前牌局，由调用方决定如何处理写入失败。
  }
}

export function removeStore(key: string): void {
  try { localStorage.removeItem(key); } catch { /* 存储不可用 */ }
}

/** 给还没完成的存储写入留一个同步收尾的机会。 */
export function onStoragePageHide(callback: () => void): void {
  if (typeof window !== 'undefined') window.addEventListener('pagehide', callback);
}
