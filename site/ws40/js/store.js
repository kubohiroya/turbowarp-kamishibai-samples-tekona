import {t} from './i18n.js';
import {createWorkshopStore} from '@kubohiroya/turbowarp-kamishibai-ws/store.js';
import {WORKSHOP_ID} from './config.js';

const {store: baseStore, storageAvailable} = createWorkshopStore(WORKSHOP_ID);
export {storageAvailable};

// WebKit can stall writing a transaction with multiple nested Blobs from a
// user-selected ZIP. Store their ArrayBuffers, and hydrate at the store edge.
// Keep the backing bytes when re-saving a restored Blob.
const restoredBytes = new WeakMap();
const portableTag = 'ws40-portable-binary-v1';
function mapValue(value, onLeaf) {
  if (Array.isArray(value)) return value.map(v => mapValue(v, onLeaf));
  if (value && Object.getPrototypeOf(value) === Object.prototype && value.tag !== portableTag) {
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, mapValue(v, onLeaf)]));
  }
  return onLeaf(value);
}
function hydrate(value) {
  return mapValue(value, item => {
    if (item?.tag !== portableTag || !(item.bytes instanceof ArrayBuffer) || typeof item.mime !== 'string') return item;
    const blob = new Blob([item.bytes], {type: item.mime});
    restoredBytes.set(blob, item);
    return blob;
  });
}
function useBackingBytes(value) {
  return mapValue(value, item => item instanceof Blob ? restoredBytes.get(item) ?? item : item);
}
async function encodeImported(value) {
  if (value instanceof Blob) return restoredBytes.get(value) ?? {tag: portableTag, bytes: await value.arrayBuffer(), mime: value.type};
  if (Array.isArray(value)) return Promise.all(value.map(encodeImported));
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    const entries = await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await encodeImported(item)]));
    return Object.fromEntries(entries);
  }
  return value;
}

export const store = {
  ...baseStore,
  get: async key => hydrate(await baseStore.get(key)),
  set: (key, value) => baseStore.set(key, useBackingBytes(value)),
};

// The workshop utility's database is one `kv` store. Replace only the
// workshop-owned keys in one transaction; a failed import leaves them intact.
export async function replaceWorkshopEntries(remove, entries) {
  const encoded = await Promise.all(entries.map(async ([key, value]) => [key, await encodeImported(value)]));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(WORKSHOP_ID, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('kv')) request.result.createObjectStore('kv');
    };
    let blocked = false;
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error(t('別のタブが保存領域を使用しています。', 'Another tab is using this storage.')));
    };
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) { database.close(); return; }
      if (!database.objectStoreNames.contains('kv')) {
        database.close();
        reject(new Error(t('教材の保存領域が見つかりません。', 'Workshop storage is unavailable.')));
        return;
      }
      const tx = database.transaction('kv', 'readwrite');
      tx.oncomplete = () => { database.close(); resolve(); };
      tx.onabort = () => { database.close(); reject(tx.error ?? new Error(t('作業を保存できませんでした。', 'Could not save your work.'))); };
      try {
        const target = tx.objectStore('kv');
        for (const key of remove) target.delete(key);
        for (const [key, value] of encoded) target.put(value, key);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
  });
}
