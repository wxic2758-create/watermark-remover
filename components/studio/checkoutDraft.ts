import type { LogoDraft } from "./pro-access";
import { reserveShotIds, type Shot } from "./photos";

const marker = "wmrn.checkout-draft";
const assets = ["file", "out", "beforeTouchUp"] as const;

type Encoded = { bytes: ArrayBuffer; type: string };
type SavedShot = Omit<Shot, typeof assets[number]> & Partial<Record<typeof assets[number], Encoded>>;
type Draft = { photos: Shot[]; active: number; pending: File[]; selected: number; logoDraft?: LogoDraft };
type Stored = { expires: number; photos: number; active: number; pending: number; selected: number;
  logoDraft?: Omit<LogoDraft, "logo"> & { logo?: Encoded & { ratio: number } } };

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("wmrn-checkout-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function access<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction("drafts", mode);
    const request = run(tx.objectStore("drafts"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error ?? request.error);
  });
}

const encode = async (blob: Blob): Promise<Encoded> => ({ bytes: await blob.arrayBuffer(), type: blob.type });
const decode = ({ bytes, type }: Encoded) => new Blob([bytes], { type });
const clear = (db: IDBDatabase, id: string) => access(db, "readwrite", (s) => s.delete(IDBKeyRange.bound(id, id + ":~")));

export async function saveCheckoutDraft(draft: Draft) {
  if (!draft.photos.length && !draft.pending.length) return;
  const db = await open();
  const id = crypto.randomUUID();
  try {
    const previous = sessionStorage.getItem(marker);
    for (const [index, shot] of draft.photos.entries()) {
      const { file, out, beforeTouchUp, ...metadata } = shot;
      const record: SavedShot = { ...metadata, file: await encode(file) };
      if (out) record.out = await encode(out);
      if (beforeTouchUp) record.beforeTouchUp = await encode(beforeTouchUp);
      await access(db, "readwrite", (s) => s.put(record, `${id}:photo:${index}`));
    }
    for (const [index, file] of draft.pending.entries()) {
      const record = { ...await encode(file), name: file.name, lastModified: file.lastModified };
      await access(db, "readwrite", (s) => s.put(record, `${id}:pending:${index}`));
    }
    const oldLogo = draft.logoDraft;
    const logoDraft = oldLogo ? { ...oldLogo, logo: oldLogo.logo ? { ...await encode(oldLogo.logo.blob), ratio: oldLogo.logo.ratio } : undefined } : undefined;
    await access(db, "readwrite", (s) => s.put({ logoDraft, expires: Date.now() + 86400000, photos: draft.photos.length,
      pending: draft.pending.length, active: draft.active, selected: draft.selected } satisfies Stored, id));
    sessionStorage.setItem(marker, id);
    if (previous) await clear(db, previous).catch(() => {});
  } catch (error) {
    await clear(db, id).catch(() => {});
    throw error;
  } finally { db.close(); }
}

export async function restoreCheckoutDraft(): Promise<Draft | undefined> {
  const id = sessionStorage.getItem(marker);
  if (!id) return;
  const db = await open();
  try {
    const saved: Stored | undefined = await access(db, "readonly", (s) => s.get(id));
    if (!saved || saved.expires <= Date.now()) {
      await clear(db, id);
      sessionStorage.removeItem(marker);
      return;
    }
    const photos: Shot[] = [];
    const pending: File[] = [];
    for (let index = 0; index < saved.photos; index++) {
      const { file, out, beforeTouchUp, ...metadata }: SavedShot = await access(db, "readonly", (s) => s.get(`${id}:photo:${index}`));
      photos.push({ ...metadata, file: decode(file!), out: out && decode(out), beforeTouchUp: beforeTouchUp && decode(beforeTouchUp) });
    }
    for (let index = 0; index < saved.pending; index++) {
      const { name, bytes, type, lastModified } = await access(db, "readonly", (s) => s.get(`${id}:pending:${index}`));
      pending.push(new File([bytes], name, { type, lastModified }));
    }
    const storedLogo = saved.logoDraft;
    const logoDraft = storedLogo ? { ...storedLogo, logo: storedLogo.logo ? { blob: decode(storedLogo.logo), ratio: storedLogo.logo.ratio } : undefined } : undefined;
    reserveShotIds(photos);
    return { photos, active: saved.active, pending, selected: saved.selected, logoDraft };
  } finally { db.close(); }
}
