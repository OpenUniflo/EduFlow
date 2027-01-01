import { frontendDemo } from "../api/previewTransport";

const databaseName = frontendDemo ? "eduflow-preview-browser" : "eduflow-browser";
const storeName = "records";
let opening: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close();
          opening = undefined;
        };
        resolve(request.result);
      };
      request.onerror = () => {
        opening = undefined;
        reject(request.error);
      };
    });
  }
  return opening;
}

function accountKey(accountId: string, category: string) {
  return JSON.stringify([accountId, category]);
}

export async function readAccountData<T>(accountId: string, category: string): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName).objectStore(storeName).get(accountKey(accountId, category));
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(request.error);
  });
}

/** Read and update within one transaction so parallel tabs cannot lose changes. */
export async function updateAccountData<T>(accountId: string, category: string, update: (current: T | undefined) => T): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readwrite");
    const store = transaction.objectStore(storeName);
    const key = accountKey(accountId, category);
    const request = store.get(key);
    let result: T;
    let updateError: unknown;
    request.onsuccess = () => {
      try {
        result = update(request.result as T | undefined);
        store.put(result, key);
      } catch (error) {
        updateError = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(updateError ?? transaction.error ?? new Error("本机数据写入已取消。"));
  });
}

/** A connection and its referencing drafts must be checked under the same write lock. */
export async function updateAccountPair<A, B>(
  account: string, first: string, second: string,
  change: (a: A | undefined, b: B | undefined) => [A, B | undefined],
) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    const left = accountKey(account, first), right = accountKey(account, second);
    const a = store.get(left), b = store.get(right);
    let failure: unknown;
    b.onsuccess = () => {
      try {
        const [next, other] = change(a.result, b.result);
        store.put(next, left);
        if (other !== undefined && other !== b.result) store.put(other, right);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(failure ?? tx.error ?? new Error("本机数据写入已取消。"));
  });
}

/** Inspect other records and compact one collection atomically, including concurrent tabs. */
export async function compactAccountCollection<T>(account: string, category: string,
  visit: (value: unknown) => void, compact: (collection: T | undefined) => T): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    const prefix = JSON.stringify([account]).slice(0, -1) + ",";
    const request = store.openCursor(IDBKeyRange.bound(prefix, prefix + "\uffff"));
    const key = accountKey(account, category);
    let collection: T | undefined;
    let result: T;
    request.onsuccess = () => {
      const cursor = request.result;
      if (cursor) {
        if (cursor.key === key) collection = cursor.value;
        else visit(cursor.value);
        cursor.continue();
      } else {
        result = compact(collection);
        store.put(result, key);
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error ?? Error("本机文件清理失败。"));
  });
}
