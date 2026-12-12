"use client";

import { useEffect, useState, useRef } from "react";
import {
  Share2,
  Link2,
  Check,
  LockKeyhole,
  Download,
  Timer,
  Sparkle,
  ArrowRight,
  RotateCcw,
  QrCode,
  ArrowLeft,
} from "lucide-react";
import { Modal } from "./Modal";
import { track, samples, type Sample, sampleUrl, isSample } from "./events";
import { copy as t } from "@/lib/ui-strings";
import type { Pair } from "./postcards";

export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement("a"),
    href = URL.createObjectURL(blob);
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}

type ShareMode = "link" | "challenge" | "comparison" | "invite";
const captions = [
  "A little cleanup.",
  "The view I remember.",
  "Ready for a new chapter.",
  "Look what I rescued!",
];

export function ShareDialog({
  close,
  pair,
  sample = "van",
  ms,
  spot,
}: {
  close: () => void;
  pair?: Pair;
  sample?: Sample;
  ms?: number;
  spot?: number;
}) {
  const [status, setStatus] = useState("");
  const [caption, chooseCaption] = useState(captions[0]);
  const [photo, setPhoto] = useState<{ url: string; file: File } | null>(null);
  const [manual, setManual] = useState(false);
  const [native, setNative] = useState(false);
  const [sampleId, choose] = useState(sample);
  const [pending, setPending] = useState(false);
  const [mode, setMode] = useState<ShareMode>(ms ? "challenge" : "link");
  const invite = mode === "invite";
  const card = mode === "comparison" || invite;
  const challenge = mode === "challenge" || invite;
  const url = new URL(challenge ? "/spot-the-stamp/" : "/", location.origin);
  // In a public build, invite people to the canonical site. Locally the link
  // stays on the preview so it can be opened before the production release.
  if (challenge)
    url.hash = "spot=" + sampleId + (ms ? "&ms=" + ms : "") + (spot === undefined ? "" : "&p=" + spot);
  const link = url.href;
  const message =
    mode === "link"
      ? "Clean up a photo, right in your browser."
      : ms
        ? "I spotted the stamp in " + seconds(ms) + ". Can you beat my time?"
        : "Can you spot the hidden stamp?";
  useEffect(() => {
    setNative(typeof navigator.share === "function");
  }, []);
  useEffect(() => {
    if (!card || (!invite && !pair)) return;
    let live = true,
      objectUrl = "";
    setPhoto(null);
    import("./postcards")
      .then(({ invitation, comparison }) => {
        if (!live) return null;
        return invite ? invitation(sampleId, link, ms ? seconds(ms) : undefined) : comparison(pair!, caption);
      })
      .then((file) => {
        if (!file) return;
        if (!live) return;
        objectUrl = URL.createObjectURL(file);
        setPhoto({ file, url: objectUrl });
      })
      .catch(() => {
        if (live) setStatus(t.exportError);
      });
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [card, invite, pair, sampleId, link, ms, caption]);
  const reset = () => {
    setStatus("");
    setManual(false);
  };
  function changeMode(next: ShareMode) {
    if (mode === next) return;
    reset();
    setPhoto(null);
    setMode(next);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setStatus(t.copied);
      setManual(false);
      track(challenge ? "sample_link_copied" : "tool_link_copied");
    } catch {
      setManual(true);
      setStatus("Select and copy this link.");
    }
  }
  async function send() {
    setPending(true);
    reset();
    try {
      if (card && photo) {
        await navigator.share({ files: [photo.file] });
        track(invite ? "invite_card_shared" : "card_shared");
      } else {
        await navigator.share({ title: "WatermarkRemoverNow", text: message, url: link });
        track(challenge ? "sample_link_shared" : "tool_link_shared");
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") setStatus(t.shareFailed);
    } finally {
      setPending(false);
    }
  }
  let canShareCard = false;
  try {
    canShareCard = !!photo && native && !!navigator.canShare?.({ files: [photo.file] });
  } catch {
    /* Keep the save button available. */
  }
  return (
    <Modal label="Share" close={close} styleName="share-dialog">
      <span className="dialog-mark">
        <Share2 />
      </span>
      <h2>
        {invite ? "Your invite card" : card ? t.card : mode === "challenge" ? t.challenge : "Share the tool"}
      </h2>
      {!ms && !invite && (
        <div className="switcher">
          <button aria-pressed={!card && mode === "link"} onClick={() => changeMode("link")}>
            Tool link
          </button>
          <button aria-pressed={!card && mode === "challenge"} onClick={() => changeMode("challenge")}>
            Challenge
          </button>
          {pair && (
            <button aria-pressed={card} onClick={() => changeMode("comparison")}>
              My card
            </button>
          )}
        </div>
      )}
      {card ? (
        <>
          <p>{invite ? "Scan to play with the same sample. No personal photo is included." : t.cardText}</p>
          {!invite && (
            <label className="caption-select">
              Caption
              <select
                value={caption}
                onChange={(e) => {
                  reset();
                  setPhoto(null);
                  chooseCaption(e.target.value);
                }}
              >
                {captions.map((label) => (
                  <option key={label}>{label}</option>
                ))}
              </select>
            </label>
          )}
          {photo ? (
            <img
              className="share-preview"
              src={photo.url}
              alt={invite ? "Public challenge card with a QR code" : "Your comparison card preview"}
            />
          ) : (
            !status && <p role="status">{t.working}</p>
          )}
          <div className="dialog-actions">
            <button
              className="button dark"
              disabled={!photo}
              onClick={() => {
                if (photo) {
                  saveBlob(photo.file, photo.file.name);
                  track(invite ? "invite_card_saved" : "card_saved");
                  setStatus(t.ready);
                }
              }}
            >
              <Download />
              {t.saveCard}
            </button>
            {canShareCard && (
              <button className="button primary" onClick={send} disabled={pending}>
                <Share2 />
                {t.shareCard}
              </button>
            )}
          </div>
          {invite && (
            <button type="button" className="text-link make-invite" onClick={() => changeMode("challenge")}>
              <ArrowLeft size={16} />
              Back to link
            </button>
          )}
        </>
      ) : (
        <>
          <p>{mode === "challenge" ? message : "Send a free, no-sign-up editor to someone who needs it."}</p>
          {mode === "challenge" && !ms && (
            <div className="challenge-pick">
              {samples.map((s) => (
                <button
                  key={s}
                  aria-label={t[s]}
                  aria-pressed={s === sampleId}
                  onClick={() => {
                    choose(s);
                    reset();
                  }}
                >
                  <img width="84" height="64" src={sampleUrl(s, true)} alt="" />
                </button>
              ))}
            </div>
          )}
          <p className="privacy-note">
            <LockKeyhole size={16} />
            {mode === "challenge" ? t.shared : "The link never includes your photos."}
          </p>
          <div className="dialog-actions">
            <button className="button primary" type="button" onClick={copy}>
              {status === t.copied ? <Check /> : <Link2 />}
              {status === t.copied ? "Copied" : t.link}
            </button>
            {native && (
              <button className="button subtle" type="button" onClick={send} disabled={pending}>
                <Share2 />
                {t.share}
              </button>
            )}
          </div>
          {challenge && (
            <button type="button" className="text-link make-invite" onClick={() => changeMode("invite")}>
              <QrCode size={17} />
              Make a QR invite card
            </button>
          )}
          {manual && (
            <input
              className="copy-field"
              autoFocus
              aria-label="Share link"
              readOnly
              value={link}
              onFocus={(e) => e.currentTarget.select()}
            />
          )}
        </>
      )}
      <div role="status" className="notice">
        {status}
      </div>
    </Modal>
  );
}

function seconds(ms: number) {
  return (ms / 1000).toLocaleString("en", { maximumFractionDigits: 2, minimumFractionDigits: 2 }) + "s";
}
const spots = {
  van: [
    [34, 74],
    [22, 24],
    [79, 51],
  ],
  pet: [
    [69, 75],
    [24, 31],
    [39, 68],
  ],
  summit: [
    [42, 36],
    [78, 78],
    [17, 43],
  ],
  studio: [
    [58, 64],
    [29, 38],
    [73, 24],
  ],
};
type Game = { sample: Sample; score?: number; spot?: number };
export function ChallengeLink({ standalone = false }: { standalone?: boolean }) {
  const [game, set] = useState<Game | null>(null);
  useEffect(() => {
    function route() {
      const params = new URLSearchParams(location.hash.slice(1));
      const id = params.get("spot"),
        time = Number(params.get("ms"));
      if (!isSample(id)) {
        set(null);
        return;
      }
      const pos = params.get("p");
      set({
        sample: id,
        score: Number.isInteger(time) && time >= 10 && time <= 3_600_000 ? time : undefined,
        spot: pos && /^[0-2]$/.test(pos) ? Number(pos) : undefined,
      });
      track("invite_visit");
    }
    route();
    window.addEventListener("hashchange", route);
    return () => window.removeEventListener("hashchange", route);
  }, []);
  const close = () => {
    set(null);
    if (location.hash.startsWith("#spot="))
      history.replaceState(null, "", location.pathname + location.search);
  };
  if (standalone) {
    const current = game ?? { sample: "van" };
    return (
      <GameModal
        key={current.sample + "-" + current.score + "-" + current.spot}
        {...current}
        standalone
        close={close}
      />
    );
  }
  return (
    <>
      <button
        type="button"
        className="button light"
        onClick={() => set({ sample: samples[Math.floor(Math.random() * samples.length)] })}
      >
        {t.play} <ArrowRight size={18} />
      </button>
      {game && <GameModal key={game.sample + "-" + game.score + "-" + game.spot} {...game} close={close} />}
    </>
  );
}

function GameModal({
  sample,
  score,
  spot,
  close,
  standalone,
}: Game & { close: () => void; standalone?: boolean }) {
  const [id, setSample] = useState(sample),
    [stage, setStage] = useState<"start" | "seek" | "win" | "share">("start");
  const [loaded, ready] = useState(false),
    [time, setTime] = useState(0),
    [fail, error] = useState(false);
  const start = useRef(0),
    [misses, miss] = useState(0);
  const target = useRef<HTMLButtonElement>(null);
  const photo = useRef<HTMLImageElement>(null);
  const [index, setIndex] = useState(0);
  const pos = spots[id][index];
  const targetTime = id === sample ? score : undefined;
  const won = stage === "win" || stage === "share";
  useEffect(() => {
    // The exported challenge image can finish before its event handlers attach.
    const image = photo.current;
    if (!image?.complete) return;
    ready(image.naturalWidth > 0);
    error(image.naturalWidth === 0);
  }, [id]);
  useEffect(() => {
    if (stage !== "seek") return;
    start.current = performance.now();
    const handle = setInterval(() => setTime(Math.round(performance.now() - start.current)), 80);
    return () => clearInterval(handle);
  }, [stage]);
  const win = () => {
    setTime(Math.max(10, Math.round(performance.now() - start.current)));
    setStage("win");
    track("challenge_won");
  };
  const begin = () => {
    setIndex(id === sample && spot !== undefined ? spot : Math.floor(Math.random() * spots[id].length));
    setTime(0);
    miss(0);
    setStage("seek");
    track("challenge_open");
  };
  const sharing = stage === "share" && (
    <ShareDialog sample={id} ms={time} spot={index} close={() => setStage("win")} />
  );
  const Heading = standalone ? "h1" : "h2";
  const body = (
    <>
      <div className="game-head">
        <Sparkle aria-hidden fill="var(--accent)" color="var(--accent)" />
        <Heading>{won ? t.found.replace("{time}", seconds(time)) : t.invite}</Heading>
      </div>
      <p aria-live="polite">
        {won
          ? targetTime
            ? time < targetTime
              ? "You beat the time!"
              : "Try again to beat " + seconds(targetTime) + "."
            : "The mark is gone. Pass it on to a friend."
          : stage === "start"
            ? targetTime
              ? t.beat.replace("{time}", seconds(targetTime)) + " Find the hidden four-point star."
              : "Find and tap the hidden four-point star."
            : misses >= 3
              ? "Look for the moving ring."
              : t.hint}
      </p>
      <div
        className="game-photo"
        onClick={() => {
          if (stage === "seek") miss((n) => n + 1);
        }}
      >
        <img
          key={id}
          ref={photo}
          src={sampleUrl(id)}
          alt={t[id]}
          width="1280"
          height="960"
          onLoad={() => ready(true)}
          onError={() => error(true)}
        />
        {stage === "seek" && (
          <button
            ref={target}
            aria-label="Remove hidden star"
            style={{ left: pos[0] + "%", top: pos[1] + "%" }}
            className={"game-star" + (misses >= 3 || time > 10000 ? " help" : "")}
            onClick={(e) => {
              e.stopPropagation();
              win();
            }}
          >
            <Sparkle fill="white" size={23} />
          </button>
        )}
        {won && (
          <div className="win-spark" style={{ left: pos[0] + "%", top: pos[1] + "%" }}>
            <Sparkle fill="white" color="white" />
          </div>
        )}
      </div>
      {fail ? (
        <p role="alert">{t.offline}</p>
      ) : (
        <div className="dialog-actions">
          {stage === "start" && (
            <button className="button primary" disabled={!loaded} onClick={begin}>
              <Timer />
              {loaded ? t.play : t.loading}
            </button>
          )}
          {stage === "seek" && (
            <>
              <span className="clock">
                <Timer size={18} />
                {seconds(time)}
              </span>
              <button
                className="button subtle"
                onClick={() => {
                  miss(3);
                  target.current?.focus();
                }}
              >
                Show hint
              </button>
            </>
          )}
          {won && (
            <>
              <button className="button primary" onClick={() => setStage("share")}>
                <Share2 />
                {t.challenge}
              </button>
              <button
                className="button subtle"
                onClick={() => {
                  setSample(samples[(samples.indexOf(id) + 1) % samples.length]);
                  ready(false);
                  setStage("start");
                }}
              >
                <RotateCcw />
                {t.again}
              </button>
            </>
          )}
        </div>
      )}
      <a
        className="text-link game-cta"
        href={"/#demo=" + id}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          track("challenge_to_editor");
          if (!standalone) close();
          location.assign("/#demo=" + id);
        }}
      >
        Edit this sample <ArrowRight size={16} />
      </a>
    </>
  );
  if (standalone)
    return (
      <section className="wrap invite-board">
        {body}
        {sharing}
      </section>
    );
  return (
    sharing || (
      <Modal label={t.invite} close={close} styleName="game-modal">
        {body}
      </Modal>
    )
  );
}
