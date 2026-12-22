"use client";

import "@/app/local-batch.css";
import { useEffect, useRef, useState } from "react";
import { archive, fileName, decode } from "@/lib/repair";
import { Modal } from "./Modal";
import { LogoControls, LogoPicker, LogoScene } from "./LogoPreview";
import { addLogo, defaultPlacement, readLogo, type Logo, type Placement } from "./logo";
import { readSelection, openFile, release, runShot, suggestText, errorText } from "./photos";
import { saveBlob } from "./Share";
import { batchGroupSize, openLocalBatch, readAsset, readBatch, writeBatch, type Item, type Job } from "./localBatch";

const blankJob: Job = { id: "current", templates: [], selection: "", placement: defaultPlacement };
const photoTypes = /\.(jpe?g|png|webp|avif)$/i;

function splitDownloads(items: Item[], size: "out" | "branded", maxBytes: number) {
  const parts: Item[][] = [];
  let bytes = 0;
  for (const item of items) {
    const next = item[size];
    if (!next) continue;
    if (!parts.length || bytes + next > maxBytes) {
      parts.push([]);
      bytes = 0;
    }
    parts.at(-1)!.push(item);
    bytes += next;
  }
  return parts;
}

export default function AdvancedBatch({ close, queued, expiry, authorizeAction, onFirstUse }: {
  close: () => void;
  queued?: () => File[];
  expiry?: string;
  authorizeAction?: () => Promise<boolean>;
  onFirstUse?: () => void;
}) {
  const [job, setJob] = useState<Job>(blankJob);
  const [items, setItems] = useState<Item[]>([]);
  const [selected, select] = useState<File[]>([]);
  const [filter, setFilter] = useState<"all" | "review">("all");
  const [focused, focus] = useState<number>();
  const [original, showOriginal] = useState(false);
  const [label, nameTemplate] = useState("");
  const [authorized, authorize] = useState(false);
  const [confirmLogo, approveLogo] = useState(false);
  const [draftPlacement, setDraftPlacement] = useState<Placement>();
  const [logoImage, showLogo] = useState<Logo>();
  const [firstImage, showFirst] = useState<Blob>();
  const [detailImage, showDetail] = useState<Blob>();
  const [message, say] = useState("");
  const [working, setWorking] = useState(false);
  const [initialized, ready] = useState(false);
  const db = useRef<IDBDatabase>(null);
  const operation = useRef<AbortController>(null);
  const report = useRef(true);
  const used = useRef(false);
  const groupSize = batchGroupSize();

  useEffect(() => {
    report.current = true;
    let live = true;
    void openLocalBatch().then(async (local) => {
      if (!live) { local.close(); return; }
      db.current = local;
      const saved = await readBatch(local);
      if (!live) return;
      setJob(saved.job ?? blankJob);
      setItems(saved.files);
      ready(true);
    }).catch(() => { if (live) say("This browser couldn’t open local batch storage."); });
    return () => {
      live = false;
      report.current = false;
      operation.current?.abort();
      db.current?.close();
    };
  }, []);

  const leave = () => {
    operation.current?.abort();
    close();
  };

  function task(f: (local: IDBDatabase, signal: AbortSignal) => Promise<void>) {
    const local = db.current;
    if (!local || operation.current) return;
    if (!navigator.locks) {
      say("Open this workspace with a current mobile or desktop browser.");
      return;
    }
    const ctl = new AbortController();
    operation.current = ctl;
    setWorking(true);
    say("");
    void navigator.locks.request("wmrn-isolated-batch", { ifAvailable: true }, async (lock) => {
      if (!lock) {
        say("This job is open in another tab. Close it there and try again.");
        return;
      }
      const saved = await readBatch(local);
      // A new tab might have changed this job since the editor loaded it.
      if (saved.job?.revision !== job.revision) {
        setJob(saved.job ?? blankJob);
        setItems(saved.files);
        say("The saved job changed in another tab. The latest checkpoint is open.");
        return;
      }
      if (authorizeAction && !await authorizeAction()) {
        say("This pass is unavailable. Your work stays in this browser.");
        return;
      }
      ctl.signal.throwIfAborted();
      await f(local, ctl.signal);
      if (!used.current && onFirstUse) { used.current = true; onFirstUse(); }
    }).catch((error) => {
      if (report.current) say(ctl.signal.aborted ? "Paused. Completed photos are saved here." :
        error instanceof Error && error.name === "QuotaExceededError"
          ? "This browser ran out of storage. Export completed groups or start smaller after clearing this job."
          : "Couldn’t complete that step. The last checkpoint is still available.");
    }).finally(() => {
      operation.current = null;
      if (report.current) setWorking(false);
    });
  }

  async function checkpoint(
    local: IDBDatabase, settings: Job, changed: Item[] = [], options?: Parameters<typeof writeBatch>[3],
  ) {
    // The revision lets another tab recognize that its copy is out of date.
    const version = { ...settings, revision: crypto.randomUUID() };
    await writeBatch(local, version, changed, options);
    if (!report.current) return;
    setJob(version);
    setItems((current) => {
      if (options?.clear) return changed;
      const byIndex = new Map(current.map((item) => [item.index, item]));
      for (const item of changed) byIndex.set(item.index, item);
      return [...byIndex.values()];
    });
  }

  const active = items.find((item) => item.index === focused);
  const pending = items.filter((item) => item.status === "waiting");
  const needsReview = items.filter((item) => item.status === "review" || item.status === "failed");
  const repaired = items.filter((item) => item.status === "ready");
  const placement = draftPlacement ?? job.placement;
  const unbranded = draftPlacement ? repaired : repaired.filter((item) => !item.branded);
  const first = repaired[0]?.index;
  useEffect(() => {
    const local = db.current;
    let live = true;
    showFirst(undefined);
    if (local && first !== undefined) readAsset(local, `${first}:out`).then((image) => {
      if (live) showFirst(image);
    }).catch(() => { if (live) say("Couldn’t open the repaired preview."); });
    return () => { live = false; };
  }, [first]);
  useEffect(() => {
    const local = db.current;
    let live = true;
    showDetail(undefined);
    if (local && active?.out) {
      const type = original ? "input" : active.branded ? "branded" : "out";
      readAsset(local, `${active.index}:${type}`).then((image) => {
        if (live) showDetail(image);
      }).catch(() => { if (live) say("Couldn’t open the photo preview."); });
    }
    return () => { live = false; };
  }, [active, original]);
  useEffect(() => {
    const local = db.current;
    const logo = job.logo;
    let live = true;
    showLogo(undefined);
    if (local && logo) readAsset(local, "logo").then((blob) => {
      if (live) showLogo({ ...logo, blob });
    }).catch(() => { if (live) say("Couldn’t open the saved logo."); });
    return () => { live = false; };
  }, [job.logo]);

  function pick(files: FileList | null, folder: boolean) {
    const incoming = Array.from(files ?? []);
    if (!incoming.length) return;
    const photos = folder ? incoming.filter((file) => photoTypes.test(file.name)) : incoming;
    if (!photos.length || photos.length > 100) {
      say(photos.length ? `${photos.length} files selected. Choose at most 100 photos.` : "No supported images were found in that folder.");
      return;
    }
    select(photos);
    say("");
  }

  function process(targets: Item[]) {
    task(async (local, signal) => {
      const template = job.templates.find((entry) => entry.name === job.selection);
      for (const item of targets) {
        signal.throwIfAborted();
        say(`Repairing photo ${item.index + 1} of ${items.length}…`);
        let result: Item = { index: item.index, name: item.name, status: "review" };
        let output: Blob | undefined;
        try {
          const input = await readAsset(local, `${item.index}:input`);
          const shot = await openFile(input, item.name);
          signal.throwIfAborted();
          let marks = template?.marks;
          if (!marks) {
            const canvas = await decode(input);
            try {
              const candidate = suggestText(canvas);
              marks = candidate ? [candidate] : [];
            } finally { release(canvas); }
          }
          if (marks.length) {
            const repairedShot = await runShot(shot, marks, signal, () => {});
            const risk = repairedShot.detail?.risk;
            output = repairedShot.out;
            result = { ...result, out: output?.size, status: risk || template ? "review" : "ready",
              note: risk ? "Check the repaired detail" : template ? "Confirm the template covered the old mark" : undefined };
          } else {
            result = { ...result, status: "review", note: "No corner text found. Try a saved selection." };
          }
        } catch (error) {
          signal.throwIfAborted();
          result = { ...result, status: "failed", note: errorText(error) };
        }
        signal.throwIfAborted();
        await checkpoint(local, job, [result], { asset: { key: `${item.index}:out`, blob: output } });
      }
      say("Group checkpoint saved.");
    });
  }

  function applyLogos(targets: Item[]) {
    const logo = logoImage;
    if (!logo || !confirmLogo) return;
    task(async (local, signal) => {
      const settings = { ...job, placement };
      if (draftPlacement) {
        const previous = items.filter((item) => item.branded);
        await checkpoint(local, settings, previous.map((item) => ({ ...item, branded: undefined })));
        setDraftPlacement(undefined);
      }
      for (const item of targets) {
        signal.throwIfAborted();
        const out = await readAsset(local, `${item.index}:out`);
        const branded = await addLogo(out, logo, placement, signal);
        await checkpoint(local, settings, [{ ...item, branded: branded.size }], {
          asset: { key: `${item.index}:branded`, blob: branded },
        });
      }
      say("Replacement logos saved as separate copies.");
    });
  }

  function exportGroup(group: Item[], branded: boolean) {
    task(async (local, signal) => {
      const entries: { name: string; blob: Blob }[] = [];
      for (const item of group) {
        signal.throwIfAborted();
        entries.push({
          name: `${String(item.index + 1).padStart(3, "0")}-${fileName(item.name, "png")}`,
          blob: await readAsset(local, branded ? `${item.index}:branded` : `${item.index}:out`),
        });
      }
      const result = await archive(entries);
      signal.throwIfAborted();
      saveBlob(result, branded ? "replacement-logos.zip" : "repaired-photos.zip");
      say("Download started.");
    });
  }

  const editorFiles = queued?.() ?? [];
  const title = expiry ? "Pro batch workspace" : "Local advanced batch test";
  return (
    <Modal label={title} close={leave} styleName="logo-modal advanced-batch">
      <h2>{title}</h2>
      {expiry && <p>Pass ends {expiry} in your local time.</p>}
      <p>Open up to 100 photos per queue. Groups of up to {groupSize} are processed one photo at a time. Export your results and clear the local job before starting the next queue.</p>
      <div className="advanced-status">
        {working && <button type="button" className="button subtle" onClick={() => operation.current?.abort()}>Pause</button>}
        {message && <p role="status">{message}</p>}
      </div>
      <label className="logo-permission">
        <input type="checkbox" checked={authorized} disabled={working} onChange={(e) => authorize(e.target.checked)} />
        I have permission to edit these photos and use any replacement logo.
      </label>
      <fieldset disabled={working || !initialized || !authorized}>
        <legend>Start a job</legend>
        <label className="logo-picker">Choose photos
          <input type="file" multiple accept="image/jpeg,image/png,image/webp,image/avif,.avif"
            onChange={(e) => { pick(e.target.files, false); e.target.value = ""; }} />
        </label>
        <label className="logo-picker">Choose a folder
          <input type="file" multiple {...{ webkitdirectory: "" }}
            onChange={(e) => { pick(e.target.files, true); e.target.value = ""; }} />
        </label>
        {editorFiles.length > 0 && <div className="dialog-actions">
          {Array.from({ length: Math.ceil(editorFiles.length / 100) }, (_, index) => {
            const files = editorFiles.slice(index * 100, index * 100 + 100);
            return <button key={index} type="button" className="button subtle" onClick={() => {
              if (files.length + items.length > 100) { say("Export your results and clear the current Pro job before importing these photos."); return; }
              select(files);
              say("");
            }}>{editorFiles.length <= 100 ? `Use ${files.length} editor photos` : `Use editor photos ${index * 100 + 1}–${index * 100 + files.length}`}</button>;
          })}
        </div>}
        <p>On a phone, use Choose photos and select multiple items from Files or Photos.</p>
        {selected.length > 0 && <button type="button" className="button subtle" disabled={items.length + selected.length > 100}
          onClick={() => task(async (local, signal) => {
            const start = items.length;
            for (const [offset, file] of selected.entries()) {
              signal.throwIfAborted();
              const index = start + offset;
              say(`Saving photo ${offset + 1} of ${selected.length} to this browser…`);
              await checkpoint(local, job, [{ index, name: file.name, status: "waiting" }], {
                asset: { key: `${index}:input`, blob: file },
              });
              select((remaining) => remaining.slice(1));
            }
            say("Local files saved.");
          })}>{items.length ? "Add" : "Start with"} {selected.length} photos</button>}
        {items.length + selected.length > 100 && <p>Keep up to 100 photos in one local job.</p>}
      </fieldset>
      {items.length > 0 && (
        <fieldset disabled={working || !authorized}>
          <legend>{items.length} photos · {pending.length} waiting · {needsReview.length} to check · {repaired.length} ready</legend>
          <div className="logo-controls">
            <label>Selection template
              <select value={job.selection} onChange={(e) => {
                const selection = e.target.value;
                task((local) => checkpoint(local, { ...job, selection }));
              }}>
                <option value="">Find corner text</option>
                {job.templates.map((template) => <option key={template.name}>{template.name}</option>)}
              </select>
            </label>
            <label>Name a template
              <input value={label} maxLength={32} data-clarity-mask="true" onChange={(e) => nameTemplate(e.target.value)} />
            </label>
          </div>
          <div className="dialog-actions">
            <button type="button" className="button subtle" disabled={!label.trim() || job.templates.length >= 8}
              onClick={() => {
                const name = label.trim();
                task(async (local) => {
                  const marks = readSelection();
                  if (!marks) { say("Save a selection in the free editor first, then give it a name here."); return; }
                  if (job.templates.some((template) => template.name === name)) { say("That template name is already in use."); return; }
                  await checkpoint(local, { ...job, templates: [...job.templates, { name, marks }], selection: name });
                  nameTemplate("");
                });
              }}>Keep editor selection as template</button>
            {job.selection && <button type="button" className="text-link" onClick={() => task((local) => checkpoint(local,
              { ...job, selection: "", templates: job.templates.filter((template) => template.name !== job.selection) }))}>Delete template</button>}
            {pending.length > 0 && <button type="button" className="button dark" onClick={() => process(pending.slice(0, groupSize))}>
              Process next {Math.min(pending.length, groupSize)}
            </button>}
          </div>
          <label>Show photos
            <select value={filter} onChange={(e) => setFilter(e.target.value === "review" ? "review" : "all")}>
              <option value="all">All photos</option>
              <option value="review">Needs review</option>
            </select>
          </label>
          <ol className="advanced-list" data-clarity-mask="true">
            {(filter === "review" ? needsReview : items).map((item) => (
              <li key={item.index}>
                <button type="button" className="text-link" aria-pressed={focused === item.index} onClick={() => {
                  showOriginal(false);
                  focus(item.index);
                }}>
                  {item.index + 1}. {item.name} · {item.note || item.status}
                </button>
              </li>
            ))}
          </ol>
          {active && active.status !== "waiting" && <div className="advanced-detail">
            <p>Photo {active.index + 1}</p>
            {active.out && <>
              <button type="button" className="text-link" aria-pressed={original}
                onClick={() => showOriginal(!original)}>{original ? "Show result" : "Compare original"}</button>
              {detailImage && <LogoScene base={detailImage} placement={job.placement}
                alt={original ? "Original photo" : undefined} />}
            </>}
            {active.out && active.status === "review" && (
              <button type="button" className="button subtle" onClick={() => task((local) =>
                checkpoint(local, job, [{ ...active, status: "ready", note: undefined }]))}>Approve repair</button>
            )}
            {(active.status === "review" || active.status === "failed") && (
              <button type="button" className="button subtle" onClick={() => process([active])}>Retry photo {active.index + 1}</button>
            )}
            {active.status === "failed" && <label className="logo-picker">Replace failed input
              <input type="file" accept="image/jpeg,image/png,image/webp,image/avif,.avif" onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) task((local) => checkpoint(local, job, [{ name: file.name, index: active.index, status: "waiting" }], {
                  asset: { key: `${active.index}:input`, blob: file },
                }));
              }} />
            </label>}
          </div>}
          {firstImage && (
            <fieldset>
              <legend>Replacement logo</legend>
              <LogoPicker selected={!!job.logo} pick={(file) => {
                  task(async (local) => {
                    const logo = await readLogo(file);
                    approveLogo(false);
                    setDraftPlacement(undefined);
                    const { blob, ratio } = logo;
                    await checkpoint(local, { ...job, logo: { ratio } },
                      items.filter((item) => item.branded).map((item) => ({ ...item, branded: undefined })),
                      { asset: { key: "logo", blob } });
                  });
              }} />
              {logoImage && <>
                <LogoScene base={firstImage} logo={logoImage} placement={placement} />
                <LogoControls placement={placement} setPlacement={(placement) => {
                  approveLogo(false);
                  setDraftPlacement(placement);
                }} />
                <label className="logo-permission"><input type="checkbox" checked={confirmLogo} onChange={(e) => approveLogo(e.target.checked)} />
                  I checked the replacement preview.
                </label>
                {unbranded.length > 0 && <button type="button" className="button dark" disabled={!confirmLogo}
                  onClick={() => applyLogos(unbranded.slice(0, groupSize))}>Add logo to next {Math.min(unbranded.length, groupSize)}</button>}
                <button type="button" className="button subtle" onClick={() => task((local) => {
                  approveLogo(false);
                  setDraftPlacement(undefined);
                  return checkpoint(local, { ...job, logo: undefined, placement: defaultPlacement },
                    items.filter((item) => item.branded).map((item) => ({ ...item, branded: undefined })),
                    { asset: { key: "logo" } });
                })}>Undo replacement logos</button>
              </>}
            </fieldset>
          )}
          {Array.from({ length: Math.ceil(items.length / groupSize) }, (_, index) => {
            const group = repaired.filter((item) => Math.floor(item.index / groupSize) === index);
            const maxBytes = (groupSize <= 3 ? 80 : 160) * 1024 * 1024;
            return group.length ? <div className="dialog-actions" key={index}>
              {(["out", "branded"] as const).map((kind) => {
                const parts = splitDownloads(group, kind, maxBytes);
                return parts.map((part, i) => (
                  <button key={`${kind}-${i}`} type="button" className="button subtle" onClick={() => exportGroup(part, kind === "branded")}>
                    Group {index + 1} {kind === "branded" ? "logo" : "repair"} ZIP{parts.length > 1 && ` · Part ${i + 1}`}
                  </button>
                ));
              })}
            </div> : null;
          })}
        </fieldset>
      )}
      <div className="dialog-actions">
        {items.length > 0 && <button type="button" className="button subtle" disabled={working} onClick={() => {
          if (window.confirm("Clear the files and results for this local job?")) task((local) => checkpoint(local, { ...job, logo: undefined }, [], { clear: true }));
        }}>Clear local job</button>}
        <button type="button" className="button dark" onClick={leave}>{expiry ? "Back to editor" : "Close local test"}</button>
      </div>
    </Modal>
  );
}
