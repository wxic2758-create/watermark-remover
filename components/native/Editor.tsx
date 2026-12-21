"use client";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { conversion } from "@/lib/conversion";
import { Images } from "lucide-react";
import { Hero, GuideHero, watchSectionPhotos, type GuideIntro } from "../studio/Hero";
import { copy as t } from "@/lib/ui-strings";
import { isSample, sampleUrl, track, type Sample } from "../studio/events";
import type { SampleInput, Shot } from "../studio/photos";

const loadWorkbench = () => import("../studio/Workbench");
const LazyWorkbench = lazy(loadWorkbench);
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

export default function Editor({ guide, sampleBoot }: { guide?: GuideIntro; sampleBoot?: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const reuse = useRef(false);
  const [Workbench, setWorkbench] = useState<WorkbenchView | typeof LazyWorkbench>(() => LazyWorkbench);
  useEffect(watchSectionPhotos, []);
  const [session, setSession] = useState<{ photos: Shot[]; active: number }>({ photos: [], active: 0 });
  const [busy, loading] = useState(false),
    [error, say] = useState(""),
    [drop, setDrop] = useState(false);
  const locked = useRef(false);
  const operating = useRef(false);
  const { photos, active } = session;
  const count = photos.length;
  const enter = useCallback(
    async (
      files: File[] | Demo,
      method: "try_sample" | "open_drop" | "open_paste" | "choose_local",
      withSaved = false,
      early?: EarlyRequests,
    ) => {
      if (locked.current || operating.current || !files.length) return;
      const amount = typeof files === "string" ? (files === "batch" ? 3 : 1) : files.length;
      if (amount + count > 12) {
        say(t.tooMany);
        return;
      }
      locked.current = true;
      loading(true);
      say("");
      try {
        // Fetch the editor alongside the selected photo, never on a landing-only visit.
        let ready: WorkbenchView | undefined;
        if (!count) {
          void loadWorkbench()
            .then((module) => {
              ready = module.default;
            })
            .catch(() => {}); // The lazy component can retry if still needed.
        }
        const [{ openFile, openSample, openLab, errorText, readSelection }, inputs] = await Promise.all([
          import("../studio/photos"),
          typeof files === "string" && !isLab(files) ? sampleInputs(files, early) : [],
        ]);
        const next: Shot[] = [];
        const errors = new Set<string>();
        if (typeof files === "string") {
          if (isLab(files)) {
            next.push(await openLab(files.slice(4) as Sample));
            track("lab_open");
          } else {
            for (const input of inputs) next.push(await openSample(input, !count && amount === 1));
          }
        } else {
          for (const file of files) {
            try {
              next.push(await openFile(file, file.name || "pasted.png", { keepView: !count && amount === 1, automatic: !withSaved && !count && amount === 1 && ["/", "/remove-date-stamp/"].includes(location.pathname), dateHint: !withSaved && !next.length && /^\/remove-date-stamp\/?$/.test(location.pathname) }));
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
        if (errors.size) say([...errors].join(" "));
        if (next.length) {
          // Skip a second Suspense wait when the editor arrived first. Never
          // change component identity after mounting an editing session.
          const loaded = ready;
          if (loaded) setWorkbench(() => loaded);
          setSession((prev) => ({ photos: [...prev.photos, ...next], active: prev.photos.length }));
          track(method);
          conversion("file_selected", {mode:typeof files === "string" ? "sample" : "file",count:next.length});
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
  return (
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
            say={say}
            update={(photos, active) => setSession({ photos, active })}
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
    </section>
  );
}
