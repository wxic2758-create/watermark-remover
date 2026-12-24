"use client";
import { useState, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { preload } from "react-dom";
import {
  Upload,
  ArrowUpRight,
  Layers3,
  ShieldCheck,
  Scan,
  BadgeCheck,
  BookmarkCheck,
  FileArchive,
  ArrowRight,
  CalendarDays,
} from "lucide-react";
import { samples, sampleUrl, selectionKey, track, type Sample } from "./events";
import { Compare } from "./Compare";
import { copy as t } from "@/lib/ui-strings";
import preview from "@/lib/previews.json";
import placeholders from "@/lib/placeholders.json";

import { avifSet, heroSizes, responsive } from "@/lib/preview-images";

function Camper({ kind, alt }: { kind: "before" | "after"; alt: string }) {
  const fallback = responsive(kind, "/demo/" + kind + ".webp");
  return (
    <picture style={{ backgroundImage: `url(${placeholders[kind]})` }}>
      <source type="image/avif" sizes={fallback.sizes} srcSet={avifSet(kind)} />
      <img {...fallback} width="1280" height="960" alt={alt} fetchPriority="high" draggable={false} />
    </picture>
  );
}

export function Bursts() {
  return (
    <svg className="bursts" aria-hidden="true" viewBox="0 0 70 64" fill="none">
      <path
        d="M7 34Q8 21 14 5M24 40Q34 24 49 14M33 54Q48 49 62 50"
        stroke="currentColor"
        strokeWidth="6.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function LoopArrow() {
  return (
    <svg
      className="loop-arrow"
      aria-hidden="true"
      viewBox="0 0 90 59"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path strokeWidth="2.4" d="M4 44c23 7 43 0 50-13 7-14-5-19-10-10-9 18 36 19 37-16M68 14L81 4l6 16" />
    </svg>
  );
}

export function PhotoDemo() {
  const tried = useRef(false);
  // The slider needs both layers. Let the browser pick one width per layer
  // before it starts fetching the four small optional demo buttons.
  for (const kind of ["after", "before"] as const) {
    preload((kind === "after" ? preview.afterAvif : preview.beforeAvif)[704], {
      as: "image",
      type: "image/avif",
      imageSrcSet: avifSet(kind),
      imageSizes: heroSizes,
      fetchPriority: "high",
    });
  }
  return (
    <figure className="demo">
      <div className="demo-photo">
        <Compare
          label="Drag to compare the marked sample and the actual repair"
          initial={48}
          onChange={() => {
            if (!tried.current) {
              tried.current = true;
              track("demo_compare");
            }
          }}
          before={<Camper kind="before" alt="Camper van with repeated sample watermarks" />}
          after={<Camper kind="after" alt="Yellow camper van by the sea after local repair" />}
        />
      </div>
      <figcaption>
        <span>{t.drag}</span>
        <LoopArrow />
      </figcaption>
    </figure>
  );
}

// Native lazy loading can start several screens ahead. Reuse the four sample
// thumbnails until each illustration is close enough to need a larger image.
export function watchSectionPhotos() {
  const images = document.querySelectorAll<HTMLImageElement>(".below-editor img[data-preview]");
  if (!images.length) return;
  const upgrade = (image: HTMLImageElement) => {
    if (image.dataset.preview) image.src = image.dataset.preview;
  };
  if (typeof IntersectionObserver === "undefined") {
    images.forEach(upgrade);
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        upgrade(entry.target as HTMLImageElement);
      }
    },
    { rootMargin: "240px 0px" },
  );
  images.forEach((image) => observer.observe(image));
  return () => observer.disconnect();
}

export function SectionPhoto({ sample, wide = false }: { sample: Sample; wide?: boolean }) {
  const large = wide && sample === "summit";
  const source = large ? preview.summit[704] : preview[sample][416];
  return (
    <img
      data-preview={source}
      src={sampleUrl(sample, true)}
      width={large ? 704 : 416}
      height={large ? 528 : 312}
      loading="lazy"
      decoding="async"
      fetchPriority="low"
      alt=""
    />
  );
}

export function StackPreview({ eager = false }: { eager?: boolean }) {
  return (
    <div className="stack-preview" aria-hidden="true">
      {(["summit", "pet", "van"] as const).map((s) => (
        <div key={s}>
          {eager ? (
            <img src={preview[s][416]} width="416" height="312" alt="" />
          ) : (
            <SectionPhoto sample={s} />
          )}
          <span>08.16.2024</span>
        </div>
      ))}
      <span className="zip-illustration">
        <FileArchive size={23} />
        ZIP
      </span>
    </div>
  );
}

function PhotoPicker({ busy, hero = false }: { busy: boolean; hero?: boolean }) {
  return (
    <label htmlFor="photo" className={"button primary photo-picker" + (hero ? " hero-action" : "")}>
      <span className="picker-prompt">{busy ? t.loading : t.choose}</span>
      <span className="picker-pending">{t.loading}</span>
      <Upload />
    </label>
  );
}

function PendingSelection() {
  return (
    <p className="picker-wait" role="status">
      Your photos stay on this device while the editor loads. If it stalls,{" "}
      <a href="./?retry=1">reload and choose again</a>.
    </p>
  );
}

export type GuideIntro = { type: "batch" | "date"; title: string; lead: string };
export function GuideHero({
  guide,
  tryPhoto,
  busy,
  error,
}: {
  guide: GuideIntro;
  tryPhoto: () => void;
  busy: boolean;
  error: string;
}) {
  const batch = guide.type === "batch";
  return (
    <div className="wrap guide-hero">
      <div>
        <span className="guide-tag">
          {batch ? <Layers3 /> : <CalendarDays />}
          {batch ? "Batch editor" : "Camera dates"}
        </span>
        <h1>{guide.title}</h1>
        <p className="doc-lead">{guide.lead}</p>
        <div className="doc-actions">
          <PhotoPicker busy={busy} />
          <button type="button" className="text-link" onClick={tryPhoto} disabled={busy}>
            {batch ? "Try a sample batch" : "Try a date stamp"}
            <ArrowRight size={17} />
          </button>
        </div>
        <PendingSelection />
        <span className="guide-local">
          <ShieldCheck size={16} />
          Free full-size downloads. Photos stay on your device.
        </span>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
      {batch ? (
        <StackPreview eager />
      ) : (
        <figure className="date-shot">
          <img
            width="1280"
            height="960"
            fetchPriority="high"
            {...responsive("summit", sampleUrl("summit"))}
            alt="Mountain lake with a sample camera date in the lower right"
          />
          <span>08.16.2024</span>
        </figure>
      )}
    </div>
  );
}

export function Hero({
  sampleBoot,
  chooseSaved,
  tryPhoto,
  error,
  busy,
}: {
  sampleBoot?: ReactNode;
  chooseSaved: () => void;
  tryPhoto: (s: Sample) => void;
  error: string;
  busy: boolean;
}) {
  const [mac, setMac] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
    const check = () => {
      try {
        setSaved(!!localStorage.getItem(selectionKey));
      } catch {}
    };
    check();
    window.addEventListener("storage", check);
    return () => window.removeEventListener("storage", check);
  }, []);
  return (
    <>
      <div className="hero wrap" style={{ "--initial-photo": `url(${placeholders.van})` } as CSSProperties}>
        <div className="hero-copy">
          <h1>
            <span>
              Free Watermark
              <Bursts />
            </span>{" "}
            <em>Remover</em>
          </h1>
          <p className="intro">{t.intro}</p>
          <p className="free-terms">No uploads <span>·</span> No sign-up <span>·</span> No daily limit</p>
          <div className="picker">
            <PhotoPicker busy={busy} hero />
            <div className="drop-copy">
              <button
                type="button"
                className="drop-trigger"
                disabled={busy}
                onClick={() => document.getElementById("photo")?.click()}
              >
                {t.drop}
              </button>
              <span className="paste">
                or paste <kbd className="platform-key">{mac ? "⌘" : "Ctrl"}</kbd>
                <kbd>V</kbd>
              </span>
            </div>
          </div>
          <PendingSelection />
          <div className="mobile-formats">JPG, PNG, WebP, AVIF · Up to 12 photos</div>
          {saved && (
            <button className="text-link return-mask" type="button" disabled={busy} onClick={chooseSaved}>
              <BookmarkCheck size={17} />
              Open a photo with my saved selection
            </button>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {sampleBoot}
          <div className="sample-strip">
            <span>{t.try}</span>
            {samples.map((s) => (
              <button
                key={s}
                type="button"
                className="thumb"
                style={{ backgroundImage: `url(${placeholders[s]})` }}
                data-sample={s}
                disabled={busy}
                onClick={(event) => {
                  // A hydrated button always owns its click, even just before
                  // the startup listener is detached by the editor effect.
                  event.preventDefault();
                  tryPhoto(s);
                }}
                aria-label={"Try sample — " + t[s]}
                title={t[s]}
              >
                <img
                  width="62"
                  height="49"
                  src={sampleUrl(s, true)}
                  alt=""
                  loading="eager"
                  fetchPriority="low"
                />
                <ArrowUpRight size={16} />
              </button>
            ))}
          </div>
        </div>
        <PhotoDemo />
      </div>
      <ul className="trust wrap">
        {(
          [
            [ShieldCheck, t.local, t.localSub],
            [Scan, t.size, t.sizeSub],
            [Layers3, t.multi, t.multiSub],
            [BadgeCheck, t.free, t.freeSub],
          ] as const
        ).map(([Icon, title, sub]) => (
          <li key={title}>
            <span>
              <Icon aria-hidden size={27} strokeWidth={1.8} />
            </span>
            <div>
              <strong>{title}</strong>
              <p>{sub}</p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
