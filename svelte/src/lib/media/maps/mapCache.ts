import { MAP_FPS, validMap, type ClipMap, type MapKind } from './mapData';
import { models } from './mapModels';

// The model, input tensor size and sampling rate invalidate old results
// automatically. Increment the processing revision for other algorithm changes.
export async function cacheKey(clip: Blob, kind: MapKind) {
  const digest = await crypto.subtle.digest('SHA-256', await clip.arrayBuffer());
  const hash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('');
  const { revision, width, height, sha256 } = models[kind];
  const version = ['v' + revision, width + 'x' + height, MAP_FPS, sha256].join('-');
  return version + '/' + kind + '/' + hash;
}

function openCache() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('beatsmaxxer-clip-maps', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('maps');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
}

export async function cachedMap(key: string, kind: MapKind) {
  const db = await openCache();
  try {
    const data = await new Promise<ClipMap | undefined>((resolve, reject) => {
      const read = db.transaction('maps').objectStore('maps').get(key);
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    });
    return data && validMap(data, kind) ? data : null;
  } finally {
    db.close();
  }
}

export async function cacheMap(key: string, data: ClipMap) {
  const db = await openCache();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('maps', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.objectStore('maps').put(data, key);
    });
  } finally {
    db.close();
  }
}
