"use client";
import { conversion, sizeBand, study } from '../../lib/conversion';
import "@/app/editor.css";
import { lazy, Suspense, useState, useEffect, useRef, useContext, type ReactNode, type RefObject } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ImagePlus,
  Undo2,
  Redo2,
  Trash2,
  Brush,
  Eraser,
  SquareDashed,
  Hand,
  Layers3,
  BookmarkPlus,
  BookmarkCheck,
  X,
  Scan,
  ScanText,
  Download,
  FileArchive,
  Check,
  Image as Picture,
  SplitSquareHorizontal,
  Sparkles,
  Share2,
  LoaderCircle,
  ShieldCheck,
  CheckCircle2,
  Info,
} from "lucide-react";
import { archive, fileName, type Format } from "@/lib/repair";
import { copy as t } from "@/lib/ui-strings";
import { CanvasStage, type View } from "./CanvasStage";
import { Inspection } from "./Inspection";
import { Modal } from "./Modal";
import { ProJob } from "./pro-access";
import { BatchReview, type BatchPlan } from "./BatchReview";
import { LabScore } from "./LabScore";
import { ShareDialog, saveBlob } from "./Share";
import {
  readSelection,
  selectionKey,
  limit,
  cleanEdges,
  runShot,
  exportFile,
  errorText,
  release,
  openView,
  decodeOutput,
  clamp,
  refineSelection,
  suggestText,
  scanSelections,
  detectOverlay,
  recoverCaption,
  matchRepeats,
  reviewLayers,
  type Shot,
  type Stroke,
  type Tool,
} from "./photos";
import { track } from "./events";

const LogoPreview = lazy(() => import("./LogoPreview"));
const ProOffer = lazy(() => import("./ProOffer"));

type Props = {
  photos: Shot[];
  active: number;
  update: (shots: Shot[], i: number) => void;
  choose: () => void;
  queue?: ReactNode;
  nextBatch?: () => void;
  busy: boolean;
  error: string;
  say: (message: string) => void;
  operating: RefObject<boolean>;
};
type Popup = "inspect" | "share" | "discard" | "all" | "delete" | "save" | "load" | "saved" | "logo" | "batch-logo" | "next-batch" | null;
type Pixels = { original: HTMLCanvasElement; result?: HTMLCanvasElement };
interface Job {
  action: "batch" | "single" | "export" | "scan";
  progress: number;
  index: number;
  total: number;
}
const modes = [
  ["after", "Result", Picture],
  ["compare", t.compare, SplitSquareHorizontal],
  ["changes", "Changes", Scan],
] as const;
const tools = [
  ["brush", t.brush, Brush, "B"],
  ["rect", t.rect, SquareDashed, "R"],
  ["erase", t.erase, Eraser, "E"],
  ["move", t.move, Hand, "H"],
] as const;

function usePixels(shot: Shot) {
  const [src, load] = useState<{ id: number; canvas: HTMLCanvasElement }>();
  const [out, show] = useState<{ blob: Blob; canvas: HTMLCanvasElement }>();
  const [failed, error] = useState(false);
  useEffect(() => {
    let live = true,
      canvas: HTMLCanvasElement | undefined;
    error(false);
    openView(shot.file)
      .then((image) => {
        if (!live) {
          release(image);
          return;
        }
        canvas = image;
        load({ id: shot.id, canvas: image });
      })
      .catch(() => {
        if (live) error(true);
      });
    return () => {
      live = false;
      release(canvas);
    };
  }, [shot.file, shot.id]);
  useEffect(() => {
    const blob = shot.out;
    if (!blob) return;
    let live = true,
      canvas: HTMLCanvasElement | undefined;
    decodeOutput(blob)
      .then((image) => {
        if (!live) {
          release(image);
          return;
        }
        canvas = image;
        image.dataset.result = "";
        show({ blob, canvas: image });
      })
      .catch(() => {
        if (live) error(true);
      });
    return () => {
      live = false;
      release(canvas);
    };
  }, [shot.out]);
  const pixels: Pixels | undefined =
    src?.id === shot.id && (!shot.out || out?.blob === shot.out)
      ? { original: src.canvas, result: shot.out ? out?.canvas : undefined }
      : undefined;
  return { pixels, failed };
}

export default function Workbench({ photos, active, update, choose, queue, nextBatch, busy, error, say, operating }: Props) {
  const shot = photos[active];
  const proJob = useContext(ProJob);
  const { marks, past, redo, width, height } = shot;
  const last = marks.at(-1);
  const { pixels, failed } = usePixels(shot);
  const minSide = Math.min(width, height),
    maxBrush = Math.max(1, Math.round(0.22 * minSide));
  const [diameter, set] = useState(0.045);
  const size = clamp(Math.round(diameter * minSide), 1, maxBrush);
  const [tool, select] = useState<Tool>("brush");
  const [view, setView] = useState<View>(shot.out ? "after" : "paint");
  const [job, run] = useState<Job | null>(null),
    [popup, open] = useState<Popup>(null);
  const [format, formatAs] = useState<Format>("png"),
    [webp, allowWebP] = useState(false);
  const [stored, remember] = useState(false),
    [notice, note] = useState("");
  const [adjust, adjusting] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const autoScanCtl = useRef<AbortController | null>(null);
  const scannedShots = useRef(new Set<number>());
  const autoDetectedShots = useRef(new Set<number>());
  const photosRef = useRef(photos);
  const activeRef = useRef(active);
  photosRef.current = photos;
  activeRef.current = active;
  const [autoScan, setAutoScan] = useState<{ shotId: number; status: "scanning" | "found" | "empty"; progress: number } | null>(null);
  const film = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const previewed = useRef(new WeakSet<Blob>());
  const done = !!shot.out && !adjust;
  const blocked = busy || !!job;
  const batch = photos.length > 1;
  const ready = photos.filter((p) => p.out);
  const flagged = photos.flatMap((p,i) => p.out && p.detail?.risk && !p.beforeTouchUp ? [i] : []);
  const hasChanges = (p: Shot) =>
    !p.downloaded && (!!p.out || (!!p.edited && (p.marks.length > 0 || p.redo.length > 0)));
  const dirty = photos.some(hasChanges);
  const pair = pixels?.result ? { original: pixels.original, result: pixels.result } : undefined;
  const sessionKey = shot.id;
  useEffect(() => {
    const sync = () => {
      try {
        remember(!!readSelection());
      } catch {
        remember(false);
      }
    };
    sync();
    window.addEventListener("storage", sync);
    try {
      allowWebP(document.createElement("canvas").toDataURL("image/webp").startsWith("data:image/webp"));
    } catch {}
    editor.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("storage", sync);
      controller.current?.abort();
      autoScanCtl.current?.abort();
      operating.current = false;
    };
  }, [operating]);
  useEffect(() => {
    setView(shot.out ? "after" : "paint");
    adjusting(false);
    select("brush");
    note("");
    open(null);
    const tile = film.current?.querySelector<HTMLElement>("[aria-current=true]");
    if (tile && film.current)
      film.current.scrollLeft = tile.offsetLeft - film.current.clientWidth / 2 + tile.offsetWidth / 2;
  }, [sessionKey]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const stage = editor.current?.querySelector<HTMLElement>(".stage-shell");
      if (!stage) return;
      const box = stage.getBoundingClientRect();
      const mostlyHidden =
        box.top < -Math.min(100, box.height / 4) ||
        box.bottom < Math.min(150, box.height / 2) ||
        box.top > innerHeight - 120;
      if (mostlyHidden) {
        if (box.height + 155 <= innerHeight) window.scrollTo({ top: 0, behavior: "instant" });
        else stage.scrollIntoView({ block: "start", behavior: "instant" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [sessionKey, pixels?.original, pixels?.result, view, adjust]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => note(""), 4200);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (popup !== "saved") return;
    const timer = setTimeout(() => open(null), 9000);
    return () => clearTimeout(timer);
  }, [popup]);
  useEffect(() => {
    if (!dirty && !job) return;
    function leave(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty, job]);
  const reset = () => {
    note("");
    say("");
    if (popup === "saved") open(null);
  };
  const patch = (p: Partial<Shot>) =>
    update(
      photos.map((s, i) => (i === active ? { ...s, ...p } : s)),
      active,
    );
  const abortAutoScan = (nextStatus: "empty" | null = null) => {
    autoScanCtl.current?.abort();
    autoScanCtl.current = null;
    setAutoScan((current) =>
      nextStatus === "empty" && current?.shotId === shot.id
        ? { shotId: shot.id, status: "empty", progress: 1 }
        : null,
    );
  };
  const selectTool = (next: Tool) => {
    if (autoScan?.shotId === shot.id && autoScan.status === "scanning" && next !== "brush") {
      abortAutoScan(null);
    }
    select(next);
  };
  // Group compound operations (trace, restore and clear) into a single undo.
  // Prior states share their immutable strokes, never photo pixels.
  const change = (next: Stroke[], previous = [marks, ...past].slice(0, 100), future: Stroke[][] = []) => {
    if (blocked) return;
    autoScanCtl.current?.abort();
    autoScanCtl.current = null;
    setAutoScan((current) => {
      if (!current || current.shotId !== shot.id) return null;
      if (current.status === "found" && next.length > 0) return current;
      return null;
    });
    reset();
    setView("paint");
    adjusting(false);
    patch({ automatic: false, marks: next, past: previous, redo: future, out: undefined, detail: undefined, beforeTouchUp: undefined, downloaded: false, edited: true });
  };
  const undo = () => {
    if (past.length) change(past[0], past.slice(1), [marks, ...redo]);
  };
  const restore = () => {
    if (redo.length) change(redo[0], [marks, ...past], redo.slice(1));
  };
  // Shared multi-stage local watermark detector (text angles, overlay model,
  // repeated stock marks, caption recovery and neural layer refinement).
  async function detectWatermarks(
    source: HTMLCanvasElement,
    sourceFile: Blob,
    signal: AbortSignal,
    onProgress: (value: number) => void,
  ) {
    const [lines, extra] = await Promise.all([
      scanSelections(source, signal, (progress) => onProgress(progress * 0.75)),
      overlay.current ?? detectOverlay(source, signal),
    ]);
    if (signal.aborted) return [];
    onProgress(0.8);
    const repeated = await matchRepeats(source, extra, signal);
    // A verified repeating pattern replaces noisy single-instance proposals.
    // Short captions near the bottom often contain prices or labels.
    // Treat adjacent fragments as one line before deciding to abstain.
    const proposals = [...lines, ...extra.filter((mark) => !mark.repeatOnly)];
    const safe = proposals.filter(({ points: [a, b] }) => {
      const width = b[0] - a[0],
        height = b[1] - a[1];
      if (a[1] < 0.78 || height > 0.11 || width > 0.29 || width < height * 1.25) return true;
      return proposals.some(
        ({ points: [c, d] }) =>
          Math.abs(c[1] + d[1] - a[1] - b[1]) < height &&
          Math.max(a[0], c[0]) - Math.min(b[0], d[0]) < 0.04 &&
          Math.max(b[0], d[0]) - Math.min(a[0], c[0]) > 0.29,
      );
    });
    // A partial text trace must not hide a longer model prediction.
    let candidates = repeated.length
      ? repeated
      : safe.filter(
          (mark) =>
            !lines.includes(mark) ||
            !extra.some((other) => {
              if (!safe.includes(other)) return false;
              const [a, b] = mark.points,
                [c, d] = other.points;
              return a[0] < d[0] && a[1] < d[1] && b[0] > c[0] && b[1] > c[1] && d[0] - c[0] >= b[0] - a[0];
            }),
        );
    if (signal.aborted) return [];
    if (!repeated.length && (!proposals.length || (candidates.length === 1 && extra.includes(candidates[0])))) {
      const caption = await recoverCaption(source, sourceFile, candidates[0], signal);
      if (signal.aborted) return [];
      if (caption) candidates[0] = caption;
    }
    if (!repeated.length || (repeated.length >= 6 && source.width * source.height <= 1500000)) {
      onProgress(0.9);
      candidates = await reviewLayers(source, sourceFile, candidates, signal, repeated.length > 0);
      if (signal.aborted) return [];
    }
    return candidates;
  }

  // Analysis runs automatically on first open of a local photo without
  // blocking manual brush/box tools. Never mutate a selection once edited,
  // and never auto-erase ambiguous predictions without 1-click confirmation.
  const overlay = useRef<Promise<Stroke[]> | null>(null);
  const original = pixels?.original;
  useEffect(() => {
    if (
      !original ||
      batch ||
      !shot.detectOverlay ||
      shot.edited ||
      marks.length ||
      shot.out ||
      width < 144 ||
      height < 96 ||
      scannedShots.current.has(shot.id)
    )
      return;
    scannedShots.current.add(shot.id);
    const ctl = new AbortController();
    autoScanCtl.current = ctl;
    const shotId = shot.id;
    const shotFile = shot.file;
    setAutoScan({ shotId, status: "scanning", progress: 0.1 });
    const pendingOverlay = detectOverlay(original, ctl.signal);
    overlay.current = pendingOverlay;
    void detectWatermarks(original, shotFile, ctl.signal, (progress) => {
      if (!ctl.signal.aborted) {
        setAutoScan((current) =>
          current && current.shotId === shotId && current.status === "scanning"
            ? { ...current, progress }
            : current,
        );
      }
    })
      .then((candidates) => {
        if (ctl.signal.aborted) return;
        if (candidates.length) {
          const currentPhotos = photosRef.current;
          const currentActive = activeRef.current;
          if (currentPhotos[currentActive]?.id !== shotId || currentPhotos[currentActive]?.edited) return;
          update(
            currentPhotos.map((s, i) =>
              i === currentActive
                ? {
                    ...s,
                    automatic: false,
                    marks: candidates,
                    past: [[]],
                    redo: [],
                    out: undefined,
                    detail: undefined,
                    beforeTouchUp: undefined,
                    downloaded: false,
                    edited: false,
                  }
                : s,
            ),
            currentActive,
          );
          select("brush");
          setAutoScan({ shotId, status: "found", progress: 1 });
          if (!autoDetectedShots.current.has(shotId)) {
            autoDetectedShots.current.add(shotId);
            track("auto_detect_found");
          }
        } else {
          select("brush");
          setAutoScan({ shotId, status: "empty", progress: 1 });
        }
      })
      .catch(() => {
        if (ctl.signal.aborted) return;
        select("brush");
        setAutoScan({ shotId, status: "empty", progress: 1 });
      })
      .finally(() => {
        if (autoScanCtl.current === ctl) autoScanCtl.current = null;
      });
    return () => {
      ctl.abort();
      if (autoScanCtl.current === ctl) autoScanCtl.current = null;
      overlay.current = null;
    };
  }, [original, batch, shot.id, shot.file, shot.detectOverlay, shot.edited, shot.out, marks.length, width, height]);

  async function scan() {
    if (!pixels || blocked || marks.length) return;
    abortAutoScan(null);
    reset();
    if (operating.current) return;
    const ctl = new AbortController();
    controller.current = ctl;
    operating.current = true;
    track("text_scan");
    try {
      const candidates = await detectWatermarks(pixels.original, shot.file, ctl.signal, (progress) =>
        run({ action: "scan", progress, index: 0, total: 1 }),
      );
      if (ctl.signal.aborted) return;
      if (candidates.length) {
        change(candidates);
        select("brush");
        note("Check the orange areas. Use Eraser to protect anything you want to keep.");
        return;
      }
    } catch {
      if (ctl.signal.aborted) return;
    } finally {
      operating.current = false;
      controller.current = null;
      run(null);
    }
    select("rect");
    note("No clear watermark found. Draw a box around the mark or use the brush.");
  }
  function suggest() {
    if (!pixels || blocked || marks.length) return;
    abortAutoScan(null);
    reset();
    try {
      const trace = suggestText(pixels.original);
      if (trace) {
        change([trace]);
        select("brush");
        track("corner_suggested");
        note("Check the orange selection. Brush in missing edges or undo to start over.");
        return;
      }
    } catch {
      /* A denied canvas read should still leave manual selection usable. */
    }
    track("corner_manual");
    select("rect");
    note("No clear corner text found. Draw a box around a single line to trace it.");
  }
  function refine() {
    if (last?.kind !== "rect" || !pixels || blocked) return;
    reset();
    try {
      const traced = refineSelection(pixels.original, last);
      if (!traced) {
        say("No clear line of text found. Keep the box or try a closer fit with a small margin.");
        return;
      }
      change([...marks, traced]);
      track("trace_text");
      note("Check the highlighted letters. Undo restores your box.");
    } catch {
      say("Could not trace this area. Your selection is unchanged.");
    }
  }
  function jump(i: number) {
    if (blocked || i === active) return;
    reset();
    update(photos, i);
  }
  function drop(one: boolean) {
    reset();
    const left = one ? photos.filter((_, i) => i !== active) : [];
    update(left, Math.max(0, Math.min(active, left.length - 1)));
    open(null);
    if (!left.length) {
      window.scrollTo({ top: 0, behavior: "instant" });
      requestAnimationFrame(() =>
        document.getElementById("photo")?.focus({ preventScroll: true }),
      );
    }
  }
  function requestSave() {
    try {
      if (readSelection()) {
        remember(true);
        confirm("save");
        return;
      }
    } catch {
      /* show storage error when saving */
    }
    storeMask(false);
  }
  function storeMask(load: boolean) {
    open(null);
    try {
      if (load) {
        const saved = readSelection();
        if (!saved) {
          remember(false);
          say("The saved selection is no longer available.");
          return;
        }
        change(saved);
        track("mask_loaded");
      } else {
        const json = JSON.stringify(marks);
        if (json.length > 2000000) {
          say("This shape is too detailed to save. Try a simpler selection.");
          return;
        }
        localStorage.setItem(selectionKey, json);
        remember(true);
        note(t.maskSaved);
        track("mask_saved");
      }
    } catch {
      say(t.storageError);
    }
  }
  function deleteMask() {
    try {
      localStorage.removeItem(selectionKey);
      remember(false);
      note(t.maskDeleted);
    } catch {
      say(t.storageError);
    }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        blocked ||
        popup ||
        document.querySelector("dialog[open]") ||
        (e.target as Element)?.closest?.("textarea,select,input:not([type=range]),[contenteditable]")
      )
        return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (!done && k === "z") {
          e.preventDefault();
          e.shiftKey ? restore() : undo();
        }
        if (!done && k === "y") {
          e.preventDefault();
          restore();
        }
        return;
      }
      if (done || e.altKey) return;
      for (const [type, , , shortcut] of tools) if (k === shortcut.toLowerCase()) selectTool(type);
      if (k === "[" || k === "]") {
        e.preventDefault();
        set(
          clamp(size + (k === "[" ? -1 : 1) * Math.max(1, Math.round(minSide / 200)), 1, maxBrush) / minSide,
        );
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  // Run once, after the first decoded frame. Cancel, undo and manual edits
  // must never trigger a second automatic repair.
  const attempted = useRef<number | null>(null);
  useEffect(() => {
    if (!shot.automatic || blocked || batch || !pixels || !marks.length || shot.out ||
        attempted.current === shot.id || operating.current) return;
    attempted.current = shot.id;
    if (!autoDetectedShots.current.has(shot.id)) {
      autoDetectedShots.current.add(shot.id);
      track("auto_detect_found");
    }
    track("auto_preview");
    void apply();
  });

  async function apply(plan?: BatchPlan, touchUp = false) {
    if (operating.current || busy || !marks.length) return;
    abortAutoScan(null);
    reset();
    open(null);
    const ctl = new AbortController();
    operating.current = true;
    const mode = plan ? 'batch' : shot.sample ? 'sample' : 'local';
    if (!touchUp) conversion('task_start', {mode, count:plan ? plan.filter(Boolean).length : 1});
    controller.current = ctl;
    const tasks = plan
      ? plan.flatMap((selection, index) => (selection ? [{ selection, index }] : []))
      : [{ selection: marks, index: active }];
    const completed = [...photos];
    const action = plan ? "batch" : "single";
    try {
      for (const [i, p] of tasks.entries()) {
        const report = (n: number) =>
          run({ action, index: i, progress: (i + n) / tasks.length, total: tasks.length });
        report(0);
        completed[p.index] = touchUp ? await cleanEdges(photos[p.index],ctl.signal) : await runShot(photos[p.index], p.selection, ctl.signal, report);
      }
      ctl.signal.throwIfAborted();
      update(completed, active);
      setView("after");
      adjusting(false);
      if (touchUp) return;
      track(plan ? "batch_done" : "repair_done");
      conversion('task_complete', {mode, count:tasks.length});
    } catch (err) {
      if (ctl.signal.aborted) {
        track("repair_cancel");
        note("Cancelled. Your previous edits are safe.");
      } else { if (!touchUp) conversion("task_error", {mode}); say(errorText(err)); }
    } finally {
      operating.current = false;
      controller.current = null;
      run(null);
    }
  }
  async function save(zip: boolean) {
    if (blocked || operating.current) return;
    reset();
    operating.current = true;
    const ctl = new AbortController();
    controller.current = ctl;
    try {
      const entries: { name: string; blob: Blob }[] = [];
      const list = zip ? ready : [shot];
      for (const [i, p] of list.entries()) {
        run({ action: "export", index: i, progress: i / list.length, total: list.length });
        const blob = await exportFile(p, format);
        ctl.signal.throwIfAborted();
        entries.push({ name: fileName(p.name, format), blob });
      }
      const output = zip ? await archive(entries) : entries[0].blob;
      ctl.signal.throwIfAborted();
      saveBlob(output, zip ? "clean-photos.zip" : entries[0].name);
      update(
        photos.map((p) => (list.includes(p) ? { ...p, downloaded: true } : p)),
        active,
      );
      track(zip ? "zip_download" : "photo_download");
      conversion('export', {mode:zip?'batch':shot.sample?'sample':'local',count:list.length,total:photos.length,format:zip?'zip':format});
      study("study_export", list.some((photo) => photo.sample) ? "sample" : "file", {
        kind: zip ? "zip" : "single", band: sizeBand(list.length),
      });
      note(t.ready);
      open("saved");
    } catch {
      if (!ctl.signal.aborted) { conversion("task_error",{mode:"export"}); say(t.exportError); }
    } finally {
      operating.current = false;
      controller.current = null;
      run(null);
    }
  }
  const confirm = (type: Popup) => {
    reset();
    open(type);
  };
  const actionLabel =
    popup === "save" ? "Replace saved selection" : popup === "load" ? "Use saved selection" : t.discard;
  const currentView = done ? (view === "paint" ? "after" : view) : "paint";
  const isAutoScanning = !done && autoScan?.shotId === shot.id && autoScan.status === "scanning";
  const isAutoFound = !done && autoScan?.shotId === shot.id && autoScan.status === "found" && marks.length > 0;
  const isAutoEmpty = !done && autoScan?.shotId === shot.id && autoScan.status === "empty" && !marks.length;
  const showBatch = () => {
    if (!marks.length) return;
    track("batch_review");
    confirm("all");
  };
  return (
    <div
      className="workspace wrap"
      ref={editor}
      tabIndex={-1}
      data-repair=""
      data-batch=""
      data-state={job ? "working" : done && pair ? "success" : marks.length ? "marked" : "loaded"}
    >
      <h1 className="visually-hidden">Watermark remover</h1>
      <div className="room-bar">
        <button
          type="button"
          className="back-link"
          disabled={blocked}
          aria-label="Back to start"
          onClick={() => (dirty ? confirm("discard") : drop(false))}
        >
          <ArrowLeft size={18} /> <span>Back</span>
        </button>
        <div className="file-meta">
          <strong data-clarity-mask="true" title={shot.name}>
            {shot.name}
          </strong>
          <span>
            {width} × {height} px
          </span>
        </div>
        <button
          type="button"
          className="button small subtle"
          disabled={blocked}
          onClick={choose}
        >
          <ImagePlus size={17} />
          {t.add}
        </button>
      </div>
      {queue}
      {nextBatch && (
        <button className="button subtle batch-next" type="button" disabled={blocked} onClick={() => {
          if (dirty) open("next-batch");
          else { open(null); nextBatch(); }
        }}>
          Open next free batch <ArrowRight size={16} />
        </button>
      )}
      <div className="work-grid">
        <div className="canvas-area">
          {pixels ? (
            <CanvasStage
              key={sessionKey}
              {...{ shot, tool, pixels, size }}
              view={currentView}
              disabled={blocked}
              detecting={isAutoScanning}
              detected={isAutoFound}
              commit={(m) => change(m ? [...marks, m] : [])}
            />
          ) : (
            <div role="status" className="loading-room">
              {failed ? t.invalid : t.loading}
            </div>
          )}
          {batch && (
            <div className="tray">
              <div className="film" ref={film}>
                {photos.map((p, i) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={blocked}
                    aria-current={i === active}
                    aria-label={"Photo " + (i + 1) + (p.out ? ", repaired" : "")}
                    title={flagged.includes(i) ? "Check repair details" : undefined}
                    data-repaired-file={p.out ? "true" : undefined}
                    onClick={() => jump(i)}
                  >
                    <img data-clarity-mask="true" src={p.thumb} width="64" height="52" alt="" />
                    {p.out ? (
                      <i className={flagged.includes(i) ? "inspect-flag" : undefined}>
                        {flagged.includes(i) ? "!" : <Check size={13} strokeWidth={3} />}
                      </i>
                    ) : null}
                  </button>
                ))}
              </div>
              {flagged.length > 0 && (
                <button
                  type="button"
                  className="flag-count"
                  disabled={blocked || (!pair && flagged.includes(active))}
                  title="View photos to check"
                  onClick={() => {
                    const index = flagged.find((i) => i > active) ?? flagged[0];
                    if (index === active && pair) open("inspect");
                    else jump(index);
                  }}
                >
                  Check {flagged.length}
                </button>
              )}
              <span>
                {active + 1} / {photos.length}
              </span>
              <button
                type="button"
                className="icon-button"
                aria-label={t.removePhoto}
                title={t.removePhoto}
                disabled={blocked}
                onClick={() => (hasChanges(shot) ? confirm("delete") : drop(true))}
              >
                <Trash2 size={17} />
              </button>
            </div>
          )}
        </div>
        <div className="tools-panel">
          <div className="panel-name">
            <h2>
              {done
                ? shot.automatic
                  ? "Auto preview"
                  : "Review your photo"
                : isAutoFound
                  ? "Watermark detected"
                  : isAutoScanning
                    ? "Detecting watermark"
                    : shot.dateHint && !shot.edited
                      ? marks.length
                        ? "Check the date selection"
                        : "Mark the date manually"
                      : "Select the mark"}
            </h2>
            {done && (
              <button
                type="button"
                className="icon-button"
                aria-label="Share"
                title="Share"
                disabled={blocked || !pair}
                onClick={() => confirm("share")}
              >
                <Share2 size={18} />
              </button>
            )}
          </div>
          {!done ? (
            <div className="selection-tools">
              <div className="tool-options">
                {tools.map(([type, label, Icon, key]) => (
                  <button
                    type="button"
                    key={type}
                    title={label + " (" + key + ")"}
                    disabled={blocked}
                    aria-pressed={tool === type}
                    onClick={() => selectTool(type)}
                  >
                    <Icon size={20} />
                    {label}
                  </button>
                ))}
              </div>
              <label className={"size" + (tool === "rect" || tool === "move" ? " inactive" : "")}>
                <span>
                  {t.brushSize}
                  <output>{size} px</output>
                </span>
                <input
                  type="range"
                  min="1"
                  max={maxBrush}
                  value={size}
                  aria-label={t.brushSize}
                  style={
                    { "--fill": (100 * (size - 1)) / Math.max(1, maxBrush - 1) + "%" } as React.CSSProperties
                  }
                  disabled={blocked || tool === "rect" || tool === "move"}
                  onChange={(e) => set(Number(e.currentTarget.value) / minSide)}
                />
              </label>
              <div className="history-row">
                <button
                  disabled={blocked || !past.length}
                  onClick={undo}
                  title="Undo (Ctrl/⌘ Z)"
                  aria-label="Undo"
                >
                  <Undo2 />
                  Undo
                </button>
                <button
                  disabled={blocked || !redo.length}
                  onClick={restore}
                  title="Redo (Ctrl/⌘ Shift Z)"
                  aria-label="Redo"
                >
                  <Redo2 />
                  Redo
                </button>
                <button
                  className="icon-button"
                  disabled={blocked || !marks.length}
                  aria-label={t.clear}
                  title={t.clear}
                  onClick={() => change([])}
                >
                  <Trash2 />
                </button>
              </div>
              {adjust && shot.out && (
                <button
                  className="text-link"
                  onClick={() => {
                    adjusting(false);
                    setView("after");
                  }}
                  disabled={blocked}
                >
                  <ArrowLeft size={16} />
                  Back to result
                </button>
              )}
              {last?.kind === "rect" && (
                <button
                  className="text-link trace-text"
                  type="button"
                  disabled={blocked || !pixels}
                  onClick={refine}
                  title="Refine the latest box around a line of high-contrast text"
                >
                  <ScanText size={17} />
                  Trace text in box
                </button>
              )}
              {!last && width >= 144 && height >= 96 && (
                <div className="scan-links">
                  {!batch && (
                    <button
                      className="text-link trace-text"
                      type="button"
                      disabled={blocked || !pixels}
                      onClick={scan}
                      title="Look for faint text, repeated marks and logos"
                    >
                      <Scan size={17} /> Find watermark
                    </button>
                  )}
                  <button
                    className="text-link trace-text"
                    type="button"
                    disabled={blocked || !pixels}
                    onClick={suggest}
                    title="Look for a date or high-contrast text near the four corners"
                  >
                    <ScanText size={17} />
                    Find corner text
                  </button>
                </div>
              )}
              {isAutoScanning && (
                <div className="auto-detect-bar is-scanning" role="status" aria-live="polite">
                  <div className="auto-detect-row">
                    <LoaderCircle className="spin" size={16} aria-hidden="true" />
                    <span>Scanning for watermarks…</span>
                    <button
                      type="button"
                      className="auto-detect-skip"
                      onClick={() => abortAutoScan("empty")}
                    >
                      Manual
                    </button>
                  </div>
                  <progress max={1} value={Math.max(0.08, autoScan.progress)} />
                </div>
              )}
              {isAutoFound && !notice && (
                <div className="auto-detect-bar is-found" role="status" aria-live="polite">
                  <Sparkles size={16} aria-hidden="true" />
                  <span>Suggested watermark highlighted. Remove now or refine with Brush/Eraser.</span>
                </div>
              )}
              {isAutoEmpty && !notice && tool === "brush" && (
                <p className="help-tip auto-empty-tip" role="status" aria-live="polite">
                  <Brush size={16} aria-hidden="true" />
                  Brush over the watermark to select it.
                </p>
              )}
              {tool === "rect" && !last && !notice && (
                <p className="help-tip">
                  <Info size={16} />
                  Box one line of text to trace the letters.
                </p>
              )}
              {shot.lab && !shot.edited && (
                <p className="help-tip">
                  <Info size={16} />
                  The lab box is selected. Try Remove or trace the date to compare scores.
                </p>
              )}
              {shot.sample && !shot.lab && !shot.edited && marks.length === 1 && (
                <p className="help-tip">
                  <Info size={16} />
                  Sample mark selected. Try Remove.
                </p>
              )}
            </div>
          ) : (
            <div className="result-tools">
              <div className="tool-options result-options">
                {modes.map(([key, label, Icon]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={key === currentView}
                    disabled={blocked}
                    onClick={() => {
                      setView(key);
                      if (key === "changes") track("change_map");
                    }}
                  >
                    <Icon />
                    {label}
                  </button>
                ))}
              </div>
              {shot.automatic && (
                <button
                  className="text-link"
                  disabled={blocked}
                  onClick={() => {
                    track("auto_undo");
                    change([], [], [marks]);
                  }}
                >
                  <Undo2 size={17} /> Undo auto removal
                </button>
              )}
              {shot.lab && pair && <LabScore sample={shot.lab} pair={pair} />}
              <div className="detail-links">
                {shot.detail && (
                  <>
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => open("inspect")}
                      disabled={blocked || !pair}
                    >
                      <Scan size={16} />{" "}
                      {flagged.includes(active)
                        ? shot.detail.risk === "fringe"
                          ? "Check edges"
                          : "Check texture"
                        : "Inspect details"}
                    </button>
                    {shot.beforeTouchUp && (
                      <button
                        className="text-link"
                        disabled={blocked}
                        onClick={() => {
                          patch({ out: shot.beforeTouchUp, beforeTouchUp: undefined, downloaded: false });
                          setView("after");
                        }}
                      >
                        <Undo2 size={16} /> Undo touch-up
                      </button>
                    )}
                  </>
                )}
                <button
                  className="text-link"
                  onClick={() => {
                    reset();
                    if (shot.automatic) patch({ automatic: false });
                    adjusting(true);
                    setView("paint");
                  }}
                  disabled={blocked}
                >
                  <Brush size={17} />
                  Edit selection
                </button>
                <button className="text-link" type="button" disabled={blocked || !pair} onClick={() => open("logo")}>
                  <Picture size={17} /> Preview replacement logo
                </button>
              </div>
            </div>
          )}
          {(done || (batch && ready.length > 0)) && (
            <div className="result-tools">
              <label className="format">
                <span>{t.format}</span>
                <select
                  value={format}
                  disabled={blocked}
                  onChange={(e) => formatAs(e.target.value as Format)}
                >
                  <option value="png">PNG · Lossless</option>
                  <option value="jpeg">JPG · Smaller file</option>
                  {webp && <option value="webp">WebP</option>}
                </select>
              </label>
              {format === "jpeg" && <small>Transparency will be white.</small>}
            </div>
          )}
          <div
            className={
              "tool-actions" + (done && batch && ready.length < photos.length ? " partial-batch" : "")
            }
          >
            {job ? (
              <div className="processing" role="status">
                <div>
                  <LoaderCircle className="spin" size={18} />
                  {job.action === "scan"
                    ? "Finding watermarks…"
                    : job.action === "export"
                      ? t.working
                      : job.action === "batch"
                        ? "Repairing " + (job.index + 1) + " / " + job.total
                        : t.repairing}
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t.cancel}
                    onClick={() => controller.current?.abort()}
                  >
                    <X size={17} />
                  </button>
                </div>
                <progress max={1} value={job.progress} />
              </div>
            ) : (
              <>
                {done ? (
                  <button
                    type="button"
                    className="button primary"
                    disabled={blocked || !pair}
                    onClick={() => save(false)}
                  >
                    <Download />
                    {batch ? "Save photo" : t.download}
                  </button>
                ) : (
                  <button
                    type="button"
                    className={"button primary" + (isAutoFound ? " auto-ready" : "")}
                    disabled={blocked || !marks.length || !pixels}
                    onClick={() => apply()}
                    data-tool-primary
                  >
                    <Sparkles />
                    {isAutoFound ? "Remove watermark" : t.remove}
                  </button>
                )}
                {batch && marks.length > 0 && (!done || ready.length < photos.length) && (
                  <button type="button" className="button subtle" disabled={blocked} onClick={showBatch}>
                    <Layers3 />
                    {done ? "Review batch" : t.applyAll}
                  </button>
                )}
                {batch && ready.length > 0 && (
                  <button type="button" className="button dark" disabled={blocked} onClick={() => save(true)}>
                    <FileArchive />
                    {t.zip} ({ready.length}
                    {ready.length < photos.length ? "/" + photos.length : ""})
                  </button>
                )}
                {batch && ready.length > 0 && ready.length < photos.length && (
                  <small>Only repaired photos are included.</small>
                )}
                {batch && done && (
                  <button
                    className="text-link next-photo"
                    disabled={blocked}
                    onClick={() => jump((active + 1) % photos.length)}
                  >
                    {t.next}
                    <ArrowRight size={16} />
                  </button>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className="notice">
                {notice}
              </p>
            )}
          </div>
          <div className="keep-area">
            <button
              className="text-link"
              type="button"
              disabled={!marks.length || blocked}
              onClick={requestSave}
            >
              <BookmarkPlus size={16} />
              {t.saveMask}
            </button>
            {stored && (
              <div className="keep-saved">
                <button
                  className="text-link"
                  disabled={blocked}
                  onClick={() => (marks.length ? confirm("load") : storeMask(true))}
                >
                  <BookmarkCheck size={16} />
                  {t.loadMask}
                </button>
                <button
                  className="icon-button"
                  disabled={blocked}
                  title={t.deleteMask}
                  aria-label={t.deleteMask}
                  onClick={deleteMask}
                >
                  <X size={16} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      <p className="editor-privacy">
        <ShieldCheck size={16} />
        {t.localSub}. Only edit images you have permission to change.
      </p>
      {popup === "inspect" && pair && shot.detail && (
        <Inspection
          pair={pair}
          detail={shot.detail}
          close={() => open(null)}
          apply={
            !shot.beforeTouchUp && shot.detail.points.length ? () => void apply(undefined, true) : undefined
          }
        />
      )}
      {popup === "share" && <ShareDialog close={() => open(null)} pair={pair} sample={shot.sample} />}
      {(popup === "logo" || (proJob && popup === "batch-logo")) && shot.out && (
        <Suspense fallback={<p role="status">Opening logo preview…</p>}>
          <LogoPreview base={shot.out} close={() => open(null)}
            initial={proJob?.logoDraft?.shotId === shot.id ? proJob.logoDraft : undefined}
            batchLogo={(draft) => { proJob?.rememberLogo({ ...draft, shotId: shot.id }); open("batch-logo"); }} onPreview={() => {
            if (!previewed.current.has(shot.file)) {
              previewed.current.add(shot.file);
              study("logo_preview", shot.sample ? "sample" : "file");
            }
          }} />
        </Suspense>
      )}
      {popup === "batch-logo" && <Suspense fallback={null}>
        <ProOffer source="batch_logo" audience={shot.sample ? "sample" : "file"} close={() => open(proJob ? "logo" : null)} />
      </Suspense>}
      {popup === "next-batch" && (
        <Modal label="Open next free batch" close={() => open(null)}>
          <h2>Open the next batch?</h2>
          <p>Save any results you want to keep before opening the next batch. Unsaved edits in this batch will be cleared when the next batch opens.</p>
          <div className="dialog-actions">
            <button className="button subtle" type="button" onClick={() => open(null)}>Stay here</button>
            <button className="button dark" type="button" onClick={() => { open(null); nextBatch?.(); }}>Open next batch</button>
          </div>
        </Modal>
      )}
      {popup === "saved" && (
        <div className="save-note" role="status">
          <span className="celebrate">
            <CheckCircle2 size={24} />
          </span>
          <div>
            <strong>{t.done}</strong>
            <p>
              Download started.{" "}
              {pair ? "Make a before & after card or challenge a friend." : "Try a challenge with a friend."}
            </p>
          </div>
          <button className="button dark small" onClick={() => open("share")}>
            <Share2 size={16} />
            Share
          </button>
          <button className="icon-button" aria-label="Dismiss" onClick={() => open(null)}>
            <X size={16} />
          </button>
        </div>
      )}
      {popup === "all" && (
        <BatchReview
          photos={photos}
          active={active}
          close={() => open(null)}
          apply={(plan) => void apply(plan)}
        />
      )}
      {(popup === "discard" || popup === "delete" || popup === "save" || popup === "load") && (
        <Modal label={actionLabel} close={() => open(null)}>
          <h2>{popup === "discard" || popup === "delete" ? t.leave : actionLabel + "?"}</h2>
          <p>
            {popup === "save"
              ? "This replaces the shape saved in this browser. Photos are never stored."
              : popup === "load"
                ? "This replaces the current selection and result for this photo."
                : t.lost}
          </p>
          <div className="dialog-actions">
            <button className="button subtle" onClick={() => open(null)}>
              {t.cancel}
            </button>
            <button
              className="button dark"
              onClick={() => {
                if (popup === "save" || popup === "load") storeMask(popup === "load");
                else drop(popup === "delete");
              }}
            >
              {actionLabel}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
