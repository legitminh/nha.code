import { PREFIX, readPref } from '../preferences';

/**
 * Where the open project is kept between visits: project.json in localStorage, or in IndexedDB
 * when it is too large for that, and attached samples in IndexedDB by their key.
 */
const KEY = 'editor:project';
const LARGE = { kept: 'indexeddb' };
let opening: Promise<IDBDatabase> | undefined;

function database() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('nhacode', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('samples'); request.result.createObjectStore('project'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((cause) => { opening = undefined; throw cause; });
  return opening;
}
async function run<T>(store: 'samples' | 'project', mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const transaction = (await database()).transaction(store, mode);
  const request = work(transaction.objectStore(store));
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? request.error);
  });
}

/** The project of the last visit, if it is at hand; `large` when it has to be asked for. */
export function savedProject(): { text?: string; large?: boolean } {
  const saved = readPref<unknown>(KEY, null, (value): value is unknown => value !== null);
  if (!saved) return {};
  return (saved as typeof LARGE).kept === LARGE.kept ? { large: true } : { text: JSON.stringify(saved) };
}
export const largeProject = () => run<string | undefined>('project', 'readonly', (store) => store.get('open'));

/** Keeps the project; resolves to false if the browser has no room for it. */
export async function keepProject(text: string): Promise<boolean> {
  try {
    localStorage.setItem(PREFIX + KEY, text);
    return true;
  } catch { /* over the quota */ }
  try {
    await run('project', 'readwrite', (store) => store.put(text, 'open'));
    localStorage.setItem(PREFIX + KEY, JSON.stringify(LARGE));
    return true;
  } catch {
    return false;
  }
}

export const sampleKeys = async () => (await run('samples', 'readonly', (store) => store.getAllKeys())) as string[];
export const readSample = (key: string) => run<Uint8Array<ArrayBuffer> | undefined>('samples', 'readonly', (store) => store.get(key));
export const keepSample = (key: string, data: Uint8Array) => run('samples', 'readwrite', (store) => store.put(data, key));
export const dropSample = (key: string) => run('samples', 'readwrite', (store) => store.delete(key));
