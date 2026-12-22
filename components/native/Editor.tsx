"use client";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { conversion, rememberEditorUse, sizeBand, study } from "@/lib/conversion";
import { Images } from "lucide-react";
import { Hero, GuideHero, watchSectionPhotos, type GuideIntro } from "../studio/Hero";
import { copy as t } from "@/lib/ui-strings";
import { isSample, sampleUrl, track, type Sample } from "../studio/events";
import { ProJob, type LogoDraft } from "../studio/pro-access";
import type { SampleInput, Shot } from "../studio/photos";

const loadWorkbench = () => import("../studio/Workbench");
const LazyWorkbench = lazy(loadWorkbench);
const ProOffer = lazy(() => import("../studio/ProOffer"));
const ProWorkspace = process.env.NEXT_PUBLIC_PRO_CHECKOUT === "1" ? lazy(() => import("../studio/ProWorkspace")) : null;
const Checkout = process.env.NEXT_PUBLIC_PRO_CHECKOUT === "1" ? lazy(() => import("../studio/ProCheckout")) : null;
const ProModal = process.env.NEXT_PUBLIC_PRO_CHECKOUT === "1" ? lazy(() => import("../studio/Modal").then(({ Modal }) => ({ default: Modal }))) : null;
const freeLimit = 12;

type WorkbenchView = (typeof import("../studio/Workbench"))["default"];
type LabDemo = `lab-${Sample}`;
type Demo = Sample | "batch" | "date" | LabDemo;
const isLab = (s: unknown): s is LabDemo =>
  typeof s === "string" && s.startsWith("lab-") && isSample(s.slice(4));

type EarlyRequests = Map<string, Promise<Response | null>>;
type SampleBoot = HTMLScriptElement & { takeSample?: () => { id: Sample; requests: EarlyRequests } | undefined };

// Only an explicit sample choice starts these requests. Download the three
// batch inputs together, but keep their full-size decodes ordered and serial.
function sampleInputs(choice: Sample | "batch" | "date", early?: EarlyRequests): Promise<SampleInput[]> {
  async function download(path: string) {
    const response = await (early?.get(path) ?? fetch(path));
    if (!response?.ok) throw Error("offline");
    return response.blob();
  }
  const date = choice === "batch" || choice === "date";
  const ids: Sample[] = choice === "batch" ? ["van", "summit", "pet"] : [choice === "date" ? "summit" : choice];
  return Promise.all(
    ids.map(async (id) => {
      const [file, layer] = await Promise.all([
        download(sampleUrl(id)),
        choice === "van" ? download("/demo/marks.webp") : null,
      ]);
      return { id, file, layer, date };
    }),
  );
}

export default function Editor({ guide, sampleBoot, testControl }: { guide?: GuideIntro; sampleBoot?: ReactNode; testControl?: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const reuse = useRef(false);
  const [Workbench, setWorkbench] = useState<WorkbenchView | typeof LazyWorkbench>(() => LazyWorkbench);
  useEffect(watchSectionPhotos, []);
  const [session, setSession] = useState<{ photos: Shot[]; active: number }>({ photos: [], active: 0 });
  const [busy, loading] = useState(false),
    [error, say] = useState(""),
    [drop, setDrop] = useState(false);
  const started = useRef(false);
  const locked = useRef(false);
  const operating = useRef(false);
  const pending = useRef<File[]>([]);
  const [queue, setQueue] = useState({ selected: 0, remaining: 0 });
  const [limitOffer, setLimitOffer] = useState<number>();
  const offered = useRef(false);
  const finished = useRef(0);
  const logoDraft = useRef<LogoDraft>(undefined);
  const [proDialog, setProDialog] = useState(false);
  const [proWorkspace, setProWorkspace] = useState(false);
  const fileBatches = useRef(0);
  const { photos, active } = session;
  const count = photos.length;
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_PRO_CHECKOUT !== "1") return;
    if (location.hash === "#pro-access") setProDialog(true);
    try { if (!sessionStorage.getItem("wmrn.checkout-draft")) return; }
    catch { return; }
    const holder = { canceled: false };
    void import("../studio/checkoutDraft").then(({ restoreCheckoutDraft }) => restoreCheckoutDraft()).then((draft) => {
      if (!draft || holder.canceled || started.current || input.current?.files?.length) return;
      logoDraft.current = draft.logoDraft;
      setSession((current) => current.photos.length ? current : { photos: draft.photos, active: draft.active });
      pending.current = draft.pending;
      finished.current = Math.max(0, draft.selected - draft.photos.length - draft.pending.length);
      offered.current = draft.selected > freeLimit;
      setQueue({ selected: draft.selected, remaining: draft.pending.length });
    }).catch(() => say("This browser couldn’t restore the local checkout draft."));
    return () => { holder.canceled = true; };
  }, []);
  const enter = useCallback(
    async (
      files: File[] | Demo,
      method: "try_sample" | "open_drop" | "open_paste" | "choose_local",
      withSaved = false,
      early?: EarlyRequests,
      advance = false,
    ) => {
      if (locked.current || operating.current || !files.length) return;
      started.current = true;
      const base = advance ? 0 : count;
      if (typeof files === "string" && base + (files === "batch" ? 3 : 1) > freeLimit) {
        say(t.tooMany);
        return;
      }
      locked.current = true;
      loading(true);
      say("");
      try {
        let group = files;
        let selected = 0;
        const errors = new Set<string>();
        let ready: WorkbenchView | undefined;
        if (!base) void loadWorkbench().then((module) => { ready = module.default; }).catch(() => {});
        const [photoTools, inputs] = await Promise.all([
          import("../studio/photos"),
          typeof files === "string" && !isLab(files) ? sampleInputs(files, early) : [],
        ]);
        const { openFile, openSample, openLab, errorText, readSelection } = photoTools;
        if (typeof files === "string") {
          study("selection_size", "sample", { band: sizeBand(files === "batch" ? 3 : 1) });
        } else {
          if (!advance) study("selection_size", "file", { band: sizeBand(files.length) });
          let combined = advance ? files : [...pending.current, ...files];
          if (!advance && !offered.current && base + combined.length > freeLimit) {
            const { checkPhotoInput } = await import("@/lib/repair/input");
            const eligible: File[] = [];
            for (const file of combined) {
              try { await checkPhotoInput(file); eligible.push(file); }
              catch (error) { errors.add(errorText(error)); }
            }
            combined = eligible;
          }
          if (advance) finished.current += count;
          group = combined.slice(0, freeLimit - base);
          pending.current = combined.slice(freeLimit - base);
          selected = finished.current + base + combined.length;
          setQueue({ selected, remaining: pending.current.length });
        }
        const amount = typeof group === "string" ? (group === "batch" ? 3 : 1) : group.length;
        const next: Shot[] = [];
        if (typeof group === "string") {
          if (isLab(group)) {
            next.push(await openLab(group.slice(4) as Sample));
            track("lab_open");
          } else {
            for (const input of inputs) next.push(await openSample(input, !base && amount === 1));
          }
        } else {
          for (const file of group) {
            try {
              next.push(await openFile(file, file.name || "pasted.png", { keepView: !base && amount === 1, automatic: !withSaved && !base && amount === 1 && ["/", "/remove-date-stamp/"].includes(location.pathname), dateHint: !withSaved && !next.length && /^\/remove-date-stamp\/?$/.test(location.pathname) }));
            } catch (err) {
              errors.add(errorText(err));
            }
          }
        }
        if (withSaved && next.length) {
          try {
            const marks = readSelection();
            if (!marks) throw Error();
            next[0].marks = marks;
            next[0].past = [[]];
            track("mask_returned");
          } catch {
            errors.add(t.storageError);
          }
        }
        if (errors.size) {
          say([...errors].join(" "));
          if (typeof group !== "string" && next.length < amount) {
            setQueue({ selected: selected - (amount - next.length), remaining: pending.current.length });
          }
        }
        if (!advance && !errors.size && !offered.current && selected > freeLimit && pending.current.length) {
          offered.current = true;
          setLimitOffer(base + amount + pending.current.length);
        }
        if (next.length) {
          // Skip a second Suspense wait when the editor arrived first. Never
          // change component identity after mounting an editing session.
          const loaded = ready;
          if (!count && loaded) setWorkbench(() => loaded);
          setSession((prev) => advance
            ? { photos: next, active: 0 }
            : { photos: [...prev.photos, ...next], active: prev.photos.length });
          track(method);
          conversion("file_selected", {mode:typeof files === "string" ? "sample" : "file",count:next.length});
          if (typeof files !== "string") {
            rememberEditorUse();
            if (!base && ++fileBatches.current === 2) {
              study("free_second_batch", "file");
            }
          }
          window.scrollTo({ top: 0, behavior: "instant" });
        }
      } catch {
        say(typeof files === "string" ? t.offline : t.invalid);
      } finally {
        loading(false);
        locked.current = false;
      }
    },
    [count],
  );

  const openSelection = useCallback(
    (picker: HTMLInputElement) => {
      const files = Array.from(picker.files ?? []);
      if (!files.length) return;
      picker.value = "";
      void enter(files, "choose_local", reuse.current);
      reuse.current = false;
    },
    [enter],
  );
  useEffect(() => {
    const picker = input.current;
    if (!picker) return;
    // A native label can open the picker while the app scripts are still
    // downloading. Consume a selection made before React started listening.
    const boot = document.getElementById("sample-boot") as SampleBoot | null;
    const sample = boot?.takeSample?.();
    if (!picker.files?.length && sample) void enter(sample.id, "try_sample", false, sample.requests);
    else openSelection(picker);
    const cancel = () => {
      reuse.current = false;
    };
    picker.addEventListener("cancel", cancel);
    return () => picker.removeEventListener("cancel", cancel);
  }, [enter, openSelection]);

  useEffect(() => {
    const demo = () => {
      const id = new URLSearchParams(location.hash.slice(1)).get("demo");
      if (!isSample(id) && !isLab(id) && id !== "batch" && id !== "date") return;
      history.replaceState(null, "", location.pathname + location.search + "#editor");
      void enter(id, "try_sample");
    };
    demo();
    window.addEventListener("hashchange", demo);
    return () => window.removeEventListener("hashchange", demo);
  }, [enter]);
  useEffect(() => {
    const filesHere = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (!filesHere(e)) return;
      e.preventDefault();
      if (!locked.current && !operating.current && !document.querySelector("dialog[open]")) setDrop(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDrop(false);
    };
    const dropFile = (e: DragEvent) => {
      if (!filesHere(e)) return;
      e.preventDefault();
      setDrop(false);
      if (document.querySelector("dialog[open]")) return;
      void enter(Array.from(e.dataTransfer!.files), "open_drop");
    };
    const paste = (e: ClipboardEvent) => {
      if (
        document.querySelector("dialog[open]") ||
        (e.target as HTMLElement)?.closest?.("input:not([type=range]),textarea,[contenteditable]")
      )
        return;
      const files = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith("image/"));
      if (files.length) {
        e.preventDefault();
        void enter(files, "open_paste");
      }
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", dropFile);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", dropFile);
      window.removeEventListener("paste", paste);
    };
  }, [enter]);

  const choose = () => {
    reuse.current = false;
    input.current?.click();
  };
  const chooseSaved = () => {
    reuse.current = true;
    input.current?.click();
  };
  const tool = guide?.type === "batch" ? "batch-repair" : "single-repair";
  const nextBatch = () => void enter(pending.current, "choose_local", false, undefined, true);
  const batchQueue = queue.selected > freeLimit && (
    <div className="batch-queue">
      <span>{queue.selected} photos selected · {Math.ceil(queue.selected / freeLimit)} free batches{queue.remaining > 0 && ` · ${queue.remaining} waiting`}</span>
    </div>
  );
  const editor = (
    <section
      id="editor"
      className={count ? "editor-page" : "landing"}
      aria-label={t.editor}
      data-tool={tool}
      data-capability={tool}
    >
      <input
        className="visually-hidden"
        hidden={!!count}
        required={!count}
        disabled={busy}
        type="file"
        name="photo"
        id="photo"
        aria-label={t.choose}
        data-tool-input="photo"
        multiple
        accept="image/jpeg,image/png,image/webp,image/avif,.avif"
        ref={input}
        onClick={() => {
          // Overlap the small editor modules with a user-initiated file picker.
          if (!count) void loadWorkbench().catch(() => {});
        }}
        onChange={(e) => openSelection(e.currentTarget)}
      />
      {drop && (
        <div className="drop-zone">
          <div>
            <Images size={46} />
            <strong>Drop your photos here</strong>JPG, PNG, WebP or still AVIF
          </div>
        </div>
      )}
      {testControl}
      {count ? (
        <Suspense
          fallback={
            <div className="wrap loading-room" role="status">
              Opening editor…
            </div>
          }
        >
          <Workbench
            {...{ photos, active, choose, operating, busy, error }}
            queue={batchQueue}
            nextBatch={queue.remaining ? nextBatch : undefined}
            say={say}
            update={(photos, active) => {
              if (photos.length < count) {
                if (!photos.length && !pending.current.length) {
                  finished.current = 0;
                  offered.current = false;
                }
                setQueue({ selected: finished.current + photos.length + pending.current.length, remaining: pending.current.length });
              }
              setSession({ photos, active });
            }}
          />
        </Suspense>
      ) : guide ? (
        <GuideHero
          guide={guide}
          tryPhoto={() => void enter(guide.type, "try_sample")}
          error={error}
          busy={busy}
        />
      ) : (
        <Hero
          sampleBoot={sampleBoot}
          chooseSaved={chooseSaved}
          tryPhoto={(s) => void enter(s, "try_sample")}
          error={error}
          busy={busy}
        />
      )}
      {Checkout && ProModal && <div className="wrap" id="pro-access">
        <button className="button subtle" type="button" onClick={() => setProDialog(true)}>Pro batch and pass</button>
        {proDialog && <Suspense fallback={null}><ProModal label="Pro" close={() => setProDialog(false)}>
          <Checkout fallback={<p>Pro checkout is currently unavailable. You can keep using all free editing and export tools.</p>} close={() => setProDialog(false)} />
        </ProModal></Suspense>}
      </div>}
      {ProWorkspace && proWorkspace && <Suspense fallback={null}><ProWorkspace close={() => setProWorkspace(false)} queued={() => [...photos.filter((shot) => !shot.sample).map((shot) => new File([shot.file], shot.name, { type: shot.file.type })), ...pending.current]} /></Suspense>}
      {!count && queue.remaining > 0 && (
        <div className="wrap">
          {batchQueue}
          <button type="button" className="button subtle" disabled={busy} onClick={nextBatch}>Open next free batch</button>
        </div>
      )}
      {limitOffer && <Suspense fallback={null}><ProOffer source="over_limit" audience="file" selected={limitOffer} close={() => setLimitOffer(undefined)} /></Suspense>}
    </section>
  );
  if (process.env.NEXT_PUBLIC_PRO_CHECKOUT !== "1") return editor;
  return <ProJob.Provider value={{ openBatch: () => setProWorkspace(true), logoDraft: logoDraft.current,
    rememberLogo: (draft) => { logoDraft.current = draft; }, checkpoint: async () => {
    if (locked.current || operating.current) throw new Error("Editor is busy");
    const { saveCheckoutDraft } = await import("../studio/checkoutDraft");
    await saveCheckoutDraft({ photos, active, pending: pending.current, selected: queue.selected, logoDraft: logoDraft.current });
  } }}>{editor}</ProJob.Provider>;
}
