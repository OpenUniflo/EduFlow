const databaseName = "eduflow-browser";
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
