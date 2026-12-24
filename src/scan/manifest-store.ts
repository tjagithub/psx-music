import type {Manifest, ManifestStore} from "@psx/scan/manifest";

const STORE = "manifests";

const settled = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

function open(): Promise<IDBDatabase> {
  const r = indexedDB.open("psx-music", 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  return settled(r);
}

/** Disc manifests in the browser's database. Without storage every scan sweeps, as for a new disc. */
export function browserManifests(): ManifestStore {
  let db: Promise<IDBDatabase> | undefined;
  const store = async (mode: IDBTransactionMode) =>
    (await (db ??= open())).transaction(STORE, mode).objectStore(STORE);
  return {
    get: async (id) => {
      try {
        return await settled<Manifest | undefined>((await store("readonly")).get(id));
      } catch {
        return undefined;
      }
    },
    put: async (id, m) => {
      try {
        await settled((await store("readwrite")).put(m, id));
      } catch {
        // Storage is off or full: the next scan sweeps again.
      }
    },
  };
}
