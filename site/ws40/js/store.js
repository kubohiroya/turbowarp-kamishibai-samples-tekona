// IndexedDBへの入力状態・画像の保存。データはこの端末のブラウザの中だけに置き、どこにも送らない。

const DB_NAME = 'tekona-ws40';
const DB_VERSION = 1;
const STORE = 'kv';

/** @returns {Promise<IDBDatabase>} */
function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('保存領域を開けません。このページを開いている他のタブを閉じてください。'));
  });
}

let dbPromise;
function db() {
  dbPromise ??= open();
  return dbPromise;
}

function run(mode, action) {
  return db().then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, mode);
    const request = action(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error('保存できませんでした。'));
  }));
}

export const store = {
  /** @param {string} key */
  get: (key) => run('readonly', (s) => s.get(key)),
  /** @param {string} key @param {unknown} value */
  set: (key, value) => run('readwrite', (s) => s.put(value, key)),
  /** @param {string} key */
  delete: (key) => run('readwrite', (s) => s.delete(key)),
  clear: () => run('readwrite', (s) => s.clear()),
};

/** 保存できない環境（プライベートブラウズ等）でも動くよう、失敗はfalseで返す。 */
export async function storageAvailable() {
  try {
    await db();
    return typeof indexedDB !== 'undefined';
  } catch {
    return false;
  }
}
