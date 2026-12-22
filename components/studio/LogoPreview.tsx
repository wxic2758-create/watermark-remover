"use client";

import "@/app/logo-preview.css";
import { useEffect, useRef, useState } from "react";
import { Modal } from "./Modal";
import { box, defaultPlacement, readLogo, type Logo, type Placement } from "./logo";
import type { LogoDraft } from "./pro-access";
import { decodeOutput, release } from "./photos";

const sliders = [
  ["x", "Horizontal position", 0],
  ["y", "Vertical position", 0],
  ["size", "Logo width", 5],
  ["opacity", "Opacity", 0],
] as const;

export function LogoControls({ placement, setPlacement }: {
  placement: Placement;
  setPlacement: (placement: Placement) => void;
}) {
  return (
    <div className="logo-controls">
      {sliders.map(([key, label, min]) => (
        <label key={key}>
          <span>{label}</span><span>{placement[key]}%</span>
          <input type="range" min={min} max={key === "size" ? 90 : 100}
            value={placement[key]} onChange={(e) => setPlacement({ ...placement, [key]: e.target.valueAsNumber })} />
        </label>
      ))}
    </div>
  );
}

export function LogoPicker({ selected, disabled, pick }: {
  selected: boolean;
  disabled?: boolean;
  pick: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="logo-picker">
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/avif,.avif"
        aria-label="Choose a logo image" hidden disabled={disabled} data-clarity-mask="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) pick(file);
        }} />
      <button className="button subtle" type="button" disabled={disabled} onClick={() => input.current?.click()}>
        {selected ? "Change logo" : "Choose a logo image"}
      </button>
      {selected && <span role="status">Logo ready</span>}
    </div>
  );
}

function usePreview(blob?: Blob, bound = 900) {
  const [preview, setPreview] = useState<{ source: Blob; url: string; ratio: number }>();
  useEffect(() => {
    if (!blob) return;
    let live = true;
    let url: string | undefined;
    void decodeOutput(blob).then((canvas) => {
      try {
        if (!live) return;
        const image = document.createElement("canvas");
        const scale = Math.min(1, bound / Math.max(canvas.width, canvas.height));
        image.width = Math.max(1, Math.round(canvas.width * scale));
        image.height = Math.max(1, Math.round(canvas.height * scale));
        image.getContext("2d")!.drawImage(canvas, 0, 0, image.width, image.height);
        const ratio = canvas.width / canvas.height;
        image.toBlob((output) => {
          release(image);
          if (!live || !output) return;
          url = URL.createObjectURL(output);
          setPreview({ source: blob, url, ratio });
        }, "image/png");
      } finally {
        release(canvas);
      }
    }).catch(() => {
      if (live) setPreview({ source: blob, url: "", ratio: 1 });
    });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [blob, bound]);
  return preview?.source === blob ? preview : undefined;
}

export function LogoScene({ base, logo, placement, onPreview, alt = "Repaired photo" }: {
  base: Blob;
  logo?: Logo;
  placement: Placement;
  onPreview?: () => void;
  alt?: string;
}) {
  const photo = usePreview(base);
  const mark = usePreview(logo?.blob, 480);
  const rect = logo && photo ? box(logo.ratio, photo.ratio, placement) : null;
  if (!photo) return <p role="status">Opening preview…</p>;
  if (!photo.url || mark?.url === "") return <p role="alert">Couldn’t open the preview. Try a smaller file.</p>;
  return (
    <div className="logo-scene" data-clarity-mask="true" style={{ width: `min(100%, ${Math.min(760, 320 * photo.ratio)}px)` }}>
      <img src={photo.url} alt={alt} />
      {rect && mark?.url && <img src={mark.url} alt="New logo" onLoad={onPreview}
        style={{ width: rect.width + "%", height: rect.height + "%", left: rect.left + "%", top: rect.top + "%",
          opacity: placement.opacity / 100 }} />}
    </div>
  );
}

export default function LogoPreview({ base, close, batchLogo, onPreview, initial }: {
  base: Blob;
  close: () => void;
  initial?: LogoDraft;
  batchLogo: (draft: Omit<LogoDraft, "shotId">) => void;
  onPreview: () => void;
}) {
  const [logo, setLogo] = useState<Logo | undefined>(initial?.logo);
  const [placement, setPlacement] = useState(initial?.placement ?? defaultPlacement);
  const [error, setError] = useState("");
  const [busy, load] = useState(false);
  const [authorized, authorize] = useState(initial?.authorized ?? false);
  const latest = useRef(0);
  return (
    <Modal label="Preview a replacement logo" styleName="logo-modal" close={close}>
      <h2>Preview a replacement logo</h2>
      <p>Try your own logo on this repaired photo. Your original and existing download stay intact.</p>
      <label className="logo-permission"><input type="checkbox" checked={authorized} onChange={(e) => authorize(e.target.checked)} />
        I have permission to edit this photo and use the replacement logo.
      </label>
      <LogoPicker selected={!!logo} disabled={!authorized || busy} pick={async (picked) => {
            const version = ++latest.current;
            load(true);
            setError("");
            try {
              const next = await readLogo(picked);
              if (latest.current === version) setLogo(next);
            } catch {
              if (latest.current === version) setError("Choose a still image up to 4 megapixels.");
            } finally {
              if (latest.current === version) load(false);
            }
      }} />
      {error && <p role="alert">{error}</p>}
      <LogoScene {...{ base, placement, onPreview }} logo={authorized ? logo : undefined} />
      {authorized && logo && <>
        <LogoControls {...{ placement, setPlacement }} />
        <button className="text-link" type="button" onClick={() => { setLogo(undefined); setPlacement(defaultPlacement); }}>Remove new logo</button>
      </>}
      <div className="dialog-actions">
        <button className="button subtle" type="button" onClick={close}>Back to result</button>
        <button className="button dark" type="button" disabled={busy} onClick={() => batchLogo({ logo, placement, authorized })}>Interested in replacing logos in a batch?</button>
      </div>
    </Modal>
  );
}
