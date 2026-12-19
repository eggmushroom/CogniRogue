export const databaseAvailable = () => typeof indexedDB !== 'undefined';

export function openDatabase(name: string, version: number, stores: readonly string[]): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    let blocked = false;
    request.onupgradeneeded = (event) => {
      if (event.oldVersion > 0) return;
      for (const store of stores) request.result.createObjectStore(store);
    };
    request.onblocked = () => { blocked = true; reject(new Error('数据库升级被另一个窗口阻塞')); };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) db.close();
      else {
        db.onversionchange = () => db.close();
        resolve(db);
      }
    };
  });
}

export function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('存储事务已中断'));
  });
}
