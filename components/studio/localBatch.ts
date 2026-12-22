import type { Stroke } from "./photos";
import type { Placement } from "./logo";

export type Item = {
  index: number;
  name: string;
  out?: number;
  branded?: number;
  status: "waiting" | "review" | "ready" | "failed";
  note?: string;
};
export type Template = { name: string; marks: Stroke[] };
export type Job = {
  id: "current";
  revision?: string;
  templates: Template[];
  selection: string;
  logo?: { ratio: number };
  placement: Placement;
};
type AssetKey = `${number}:${"input" | "out" | "branded"}` | "logo";
type AssetChange = { key: AssetKey; blob?: Blob };

export async function openLocalBatch() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("wmrn-advanced-local", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("job", { keyPath: "id" });
      request.result.createObjectStore("files", { keyPath: "index" });
      request.result.createObjectStore("assets");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function completion(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = (event) => reject((event.target as IDBRequest).error);
  });
}

export async function readBatch(db: IDBDatabase) {
  const transaction = db.transaction(["job", "files"]);
  const job = transaction.objectStore("job").get("current");
  const files = transaction.objectStore("files").getAll();
  await completion(transaction);
  return { job: job.result as Job | undefined, files: files.result as Item[] };
}

// Read one encoded image by key. Listing and restoring a job reads metadata
// only. WebKit can store ArrayBuffers even when its Blob/File storage fails.
export async function readAsset(db: IDBDatabase, key: AssetKey) {
  const transaction = db.transaction("assets");
  const request = transaction.objectStore("assets").get(key);
  await completion(transaction);
  if (!request.result) throw Error("Local image data is missing");
  const { bytes, type } = request.result as { bytes: ArrayBuffer; type: string };
  return new Blob([bytes], { type });
}

export async function writeBatch(db: IDBDatabase, job: Job, items: Item[] = [], {
  clear = false, asset,
}: { clear?: boolean; asset?: AssetChange } = {}) {
  const bytes = asset?.blob ? await asset.blob.arrayBuffer() : undefined;
  const transaction = db.transaction(["job", "files", "assets"], "readwrite");
  const files = transaction.objectStore("files");
  const assets = transaction.objectStore("assets");
  if (clear) {
    files.clear();
    assets.clear();
  }
  if (asset) {
    if (bytes) assets.put({ bytes, type: asset.blob!.type }, asset.key);
    else assets.delete(asset.key);
  }
  transaction.objectStore("job").put(job);
  for (const item of items) {
    files.put(item);
    if (!item.out) assets.delete(`${item.index}:out`);
    if (!item.branded) assets.delete(`${item.index}:branded`);
  }
  await completion(transaction);
}

export function batchGroupSize() {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return memory && memory >= 8 ? 12 : memory && memory >= 4 ? 6 : 3;
}
