"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ZoomIn, ZoomOut, ScanText, Layers3, LoaderCircle } from "lucide-react";
import { decode } from "@/lib/repair";
import { Modal } from "./Modal";
import { drawMask, release, suggestText, type Shot, type Stroke } from "./photos";
import { track } from "./events";

export type BatchPlan = (Stroke[] | null)[];
export function sameFrame(a: Shot, b: Shot) {
  return Math.abs((a.width * b.height) / (a.height * b.width) - 1) < 0.005;
}

function Preview({ shot, marks }: { shot: Shot; marks: Stroke[] | null }) {
  const c = useRef<HTMLCanvasElement>(null);
  const scale = Math.min(1, 640 / Math.max(shot.width, shot.height));
  useLayoutEffect(() => {
    drawMask(c.current!, marks ?? []);
  }, [marks]);
  return (
    <span className="batch-scene">
      <img data-clarity-mask="true" src={shot.thumb} alt="" />
      <canvas data-clarity-mask="true"
        aria-hidden="true"
        width={Math.max(1, Math.round(scale * shot.width))}
        height={Math.max(1, Math.round(scale * shot.height))}
        ref={c}
      />
    </span>
  );
}

export function BatchReview({
  photos,
  active,
  close,
  apply,
}: {
  photos: Shot[];
  active: number;
  close: () => void;
  apply: (plan: BatchPlan) => void;
}) {
  const reference = photos[active];
  const mixed = photos.some((p) => !sameFrame(p, reference));
  const [auto, setAuto] = useState(false);
  const [working, progress] = useState(0);
  const [found, results] = useState<BatchPlan | null>(null);
  const [excluded, skip] = useState<number[]>([]);
  const [enlarged, zoom] = useState<number | null>(null);
  const scanning = auto && !found;
  const suggested = photos.map((_, i) => (i === active || !auto ? reference.marks : (found?.[i] ?? null)));
  // Equal proportions alone say nothing about where a mark is.
  const initial = photos.map((p) => p === reference || (sameFrame(reference, p) && p.thumb === reference.thumb && !p.out));
  const [shared, choose] = useState(initial);
  const selected = suggested.map((m, i) => (m && (auto ? !excluded.includes(i) : shared[i]) ? m : null));
  const total = selected.filter(Boolean).length;
  useEffect(() => {
    if (!scanning) return;
    let cancelled = false;
    async function scan() {
      const next: BatchPlan = [];
      for (const [i, p] of photos.entries()) {
        if (cancelled) return;
        progress(i + 1);
        if (i === active) {
          next.push(reference.marks);
          continue;
        }
        let src: HTMLCanvasElement | undefined;
        try {
          src = await decode(p.file);
          if (cancelled) return;
          const trace = suggestText(src);
          next.push(trace ? [trace] : null);
        } catch {
          next.push(null);
        } finally {
          release(src);
        }
      }
      if (!cancelled) results(next);
    }
    void scan();
    return () => {
      cancelled = true;
    };
  }, [active, photos, reference, scanning]);
  const toggle = (i: number) => {
    if (i === active || !suggested[i]) return;
    if (auto) skip((v) => (v.includes(i) ? v.filter((n) => n !== i) : [...v, i]));
    else choose((v) => v.map((on, n) => (n === i ? !on : on)));
  };
  return (
    <Modal label="Review batch" styleName="batch-review" close={close}>
      <h2>Check the selections</h2>
      <div className="switcher">
        <button type="button" aria-pressed={!auto} onClick={() => setAuto(false)}>
          <Layers3 />
          Copy selection
        </button>
        <button
          type="button"
          aria-pressed={auto}
          onClick={() => {
            setAuto(true);
            track("batch_find");
          }}
        >
          <ScanText />
          Find per photo
        </button>
      </div>
      <p>
        {auto
          ? "Keep your selection on the current photo. Look for one line of corner text on each other photo. Check every orange area."
          : mixed
            ? "Check each orange area before selecting a photo. Different shapes can shift the mark. Use Find per photo for dates."
            : "Select photos only if the orange area covers the mark. If it moved, try Find per photo."}
      </p>
      {scanning ? (
        <p className="batch-scanning" role="status">
          <LoaderCircle size={21} className="spin" />
          Checking photo {Math.max(1, working)} of {photos.length}…
        </p>
      ) : (
        <div className="batch-grid">
          {photos.map((shot, i) => (
            <div
              key={shot.id}
              className={"batch-item" + (enlarged === i ? " enlarged" : "") + (selected[i] ? "" : " skipped")}
            >
              <button
                type="button"
                className="batch-zoom"
                aria-label={(enlarged === i ? "Shrink" : "Enlarge") + " photo " + (i + 1)}
                aria-pressed={enlarged === i}
                onClick={() => zoom(enlarged === i ? null : i)}
              >
                <Preview shot={shot} marks={suggested[i]} />
                {enlarged === i ? <ZoomOut /> : <ZoomIn />}
              </button>
              <label>
                <input
                  type="checkbox"
                  disabled={i === active || !suggested[i]}
                  checked={!!selected[i]}
                  onChange={() => toggle(i)}
                  aria-label={"Include photo " + (i + 1)}
                />
                <span>
                  {i + 1} ·{" "}
                  {i === active
                    ? "Current"
                    : !suggested[i]
                      ? "No match"
                      : !auto && !selected[i] && !sameFrame(shot, reference)
                        ? "Check fit"
                        : selected[i]
                          ? "Include"
                          : !auto ? "Check position" : "Skip"}
                </span>
              </label>
            </div>
          ))}
        </div>
      )}
      <p className="batch-disclaimer">
        Only checked photos will be repaired again from the originals. Other edits stay unchanged.
      </p>
      <div className="dialog-actions">
        <button type="button" className="button subtle" onClick={close}>
          Cancel
        </button>
        <button type="button" className="button dark" disabled={scanning || (total === 1 && !!reference.out)} onClick={() => apply(selected)}>
          Repair {total} {total === 1 ? "photo" : "photos"}
        </button>
      </div>
    </Modal>
  );
}
