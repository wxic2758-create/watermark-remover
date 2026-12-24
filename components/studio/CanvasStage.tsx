"use client";
import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  type PointerEvent as Pointer,
  type KeyboardEvent as Keys,
} from "react";
import { createPortal } from "react-dom";
import { Minus, Plus, Maximize2, LoaderCircle } from "lucide-react";
import { Compare } from "./Compare";
import { copy as t } from "@/lib/ui-strings";
import {
  drawMask,
  drawStroke,
  hasInk,
  clamp,
  changes,
  type Shot,
  type Stroke,
  type Tool,
  type Coords,
} from "./photos";

export type View = "paint" | "after" | "compare" | "changes";
const center = { zoom: 1, x: 0, y: 0 };
type Pose = typeof center;
type Gesture = { x: number; y: number; pose: Pose; span: number };
type Box = { width: number; height: number };
type PixelView = { original: HTMLCanvasElement; result?: HTMLCanvasElement };

function Layer({ canvas }: { canvas: HTMLCanvasElement }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = host.current!;
    el.replaceChildren(canvas);
    return () => {
      if (canvas.parentElement === el) canvas.remove();
    };
  }, [canvas]);
  return <div ref={host} className="image-layer" />;
}
function ChangeMap({
  original,
  result,
  stage,
}: {
  original: HTMLCanvasElement;
  result: HTMLCanvasElement;
  stage: HTMLDivElement | null;
}) {
  const el = useRef<HTMLCanvasElement>(null);
  const [total, count] = useState<number | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    let live = true;
    count(null);
    changes(original, result, el.current!, ctl.signal)
      .then((n) => {
        if (live) count(n);
      })
      .catch(() => {
        if (live) count(-1);
      });
    return () => {
      live = false;
      ctl.abort();
    };
  }, [original, result]);
  const percent = total !== null && total > 0 ? (100 * total) / (original.width * original.height) : 0;
  const text =
    percent > 0 && percent < 0.01
      ? "<0.01%"
      : percent.toLocaleString("en", { maximumFractionDigits: 2 }) + "%";
  return (
    <>
      <div className="dim">
        <Layer canvas={original} />
      </div>
      <canvas data-clarity-mask="true" ref={el} width={original.width} height={original.height} data-map="true" />
      {stage &&
        createPortal(
          <span className="map-caption" role="status">
            {total === null
              ? "Checking pixels…"
              : total < 0
                ? "Map unavailable"
                : t.changed.replace("{percent}", text)}
          </span>,
          stage,
        )}
    </>
  );
}

export function CanvasStage({
  shot,
  pixels,
  view,
  tool,
  size,
  disabled,
  detecting = false,
  detected = false,
  commit,
}: {
  shot: Shot;
  pixels: PixelView;
  view: View;
  tool: Tool;
  size: number;
  disabled: boolean;
  detecting?: boolean;
  detected?: boolean;
  commit: (m: Stroke | null) => void;
}) {
  const stage = useRef<HTMLDivElement>(null),
    mask = useRef<HTMLCanvasElement>(null),
    cursor = useRef<HTMLDivElement>(null);
  const { original, result } = pixels;
  const { width, height, marks } = shot;
  const [bounds, resize] = useState<Box>({ width: 1, height: 1 });
  const [pose, setPose] = useState(center);
  const poseRef = useRef(pose);
  const pointers = useRef(new Map<number, Coords>());
  const gesture = useRef<Gesture | null>(null);
  const stroke = useRef<Stroke | null>(null),
    keyCorner = useRef<Coords | null>(null);
  const keyPos = useRef<Coords>([0.5, 0.5]);
  const [keyboard, setKeyboard] = useState(false);
  const fit = Math.min(bounds.width / width, bounds.height / height);
  const unit = Math.min(width, height);
  const minimum = Math.min(1, 1 / fit);
  const range = Math.max(6, Math.min(24, 1 / fit));
  const limitPose = useCallback(
    (p: Pose) => {
      const z = clamp(p.zoom, minimum, range);
      const x = Math.max(0, (width * fit * z - bounds.width) / 2),
        y = Math.max(0, (height * fit * z - bounds.height) / 2);
      const value = { zoom: z, x: clamp(p.x, -x, x), y: clamp(p.y, -y, y) };
      poseRef.current = value;
      setPose(value);
    },
    [width, height, fit, bounds, range, minimum],
  );
  const clear = useCallback(() => {
    pointers.current.clear();
    gesture.current = null;
    stroke.current = null;
    keyCorner.current = null;
    if (mask.current) drawMask(mask.current, marks);
    if (cursor.current) cursor.current.hidden = true;
  }, [marks]);
  useLayoutEffect(() => {
    clear();
  }, [view, tool, clear, disabled]);
  useLayoutEffect(() => {
    const root = stage.current!;
    const update = () =>
      resize({ width: Math.max(1, root.clientWidth - 16), height: Math.max(1, root.clientHeight - 16) });
    const observer = new ResizeObserver(update);
    observer.observe(root);
    update();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    limitPose(poseRef.current);
  }, [limitPose]);
  const around = useCallback(
    (zoom: number, x = 0, y = 0) => {
      const p = poseRef.current,
        ratio = clamp(zoom, minimum, range) / p.zoom;
      limitPose({ zoom, x: x + (p.x - x) * ratio, y: y + (p.y - y) * ratio });
    },
    [limitPose, range, minimum],
  );
  useEffect(() => {
    const root = stage.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (disabled || stroke.current) return;
      const r = root.getBoundingClientRect();
      around(
        poseRef.current.zoom * Math.exp(-e.deltaY * 0.01),
        e.clientX - r.left - r.width / 2,
        e.clientY - r.top - r.height / 2,
      );
    };
    root.addEventListener("wheel", wheel, { passive: false });
    return () => root.removeEventListener("wheel", wheel);
  }, [around, disabled]);
  const point = (x: number, y: number): Coords => {
    const r = mask.current!.getBoundingClientRect();
    return [clamp((x - r.left) / r.width, 0, 1), clamp((y - r.top) / r.height, 0, 1)];
  };
  function showCursor([x, y]: Coords) {
    if (!cursor.current || tool === "move" || disabled) return;
    const tip = cursor.current;
    tip.style.left = x * 100 + "%";
    tip.style.top = y * 100 + "%";
    tip.hidden = false;
  }
  function measure() {
    const points = [...pointers.current.values()];
    const root = stage.current!.getBoundingClientRect();
    const [ax, ay] = points[0],
      [bx, by] = points[1] ?? points[0];
    return {
      x: (ax + bx) / 2 - root.x - root.width / 2,
      y: (ay + by) / 2 - root.y - root.height / 2,
      span: Math.max(1, Math.hypot(ax - bx, ay - by)),
      pose: poseRef.current,
    };
  }
  function start(e: Pointer<HTMLDivElement>) {
    if (disabled || view === "compare" || (e.button !== 0 && e.button !== 1)) return;
    const pts = pointers.current;
    if (pts.size >= 2) return;
    if (e.pointerType === "mouse" && e.button === 1) e.preventDefault();
    setKeyboard(false);
    e.currentTarget.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (
      pts.size === 2 ||
      tool === "move" ||
      view !== "paint" ||
      e.button === 1 ||
      e.altKey ||
      e.target !== mask.current
    ) {
      if (stroke.current && mask.current) drawMask(mask.current, marks);
      stroke.current = null;
      gesture.current = measure();
      return;
    }
    if (tool === "erase" && !marks.length) return;
    keyCorner.current = null;
    const p = point(e.clientX, e.clientY);
    if (e.pointerType !== "touch") showCursor(p);
    stroke.current = { kind: tool, size: size / unit, points: [p] };
    drawStroke(mask.current!, stroke.current);
  }
  function extend(p: Coords) {
    const s = stroke.current,
      c = mask.current;
    if (!s || !c) return;
    const prev = s.points[s.points.length - 1];
    if (p[0] === prev[0] && p[1] === prev[1]) return;
    if (s.kind === "rect") {
      s.points = [s.points[0], p];
      drawMask(c, marks);
      drawStroke(c, s);
    } else {
      s.points.push(p);
      drawStroke(c, { ...s, points: [prev, p] });
    }
  }
  function move(e: Pointer<HTMLDivElement>) {
    if (disabled) return;
    const pts = pointers.current;
    if (pts.has(e.pointerId)) {
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      const g = gesture.current;
      if (g) {
        const m = measure(),
          zoom = clamp((g.pose.zoom * m.span) / g.span, minimum, range);
        limitPose({
          zoom,
          x: m.x + ((g.pose.x - g.x) * zoom) / g.pose.zoom,
          y: m.y + ((g.pose.y - g.y) * zoom) / g.pose.zoom,
        });
        return;
      }
      if (stroke.current) extend(point(e.clientX, e.clientY));
    }
    if (mask.current && e.pointerType !== "touch") {
      if (stroke.current || e.target === mask.current) showCursor(point(e.clientX, e.clientY));
      else if (cursor.current) cursor.current.hidden = true;
    }
  }
  function stop(e: Pointer<HTMLDivElement>) {
    const pts = pointers.current;
    if (!pts.delete(e.pointerId)) return;
    if (e.type === "pointerup" && stroke.current && !disabled) {
      extend(point(e.clientX, e.clientY));
      commit(stroke.current.kind === "erase" && !hasInk(mask.current!) ? null : stroke.current);
    } else if (stroke.current && mask.current) drawMask(mask.current, marks);
    stroke.current = null;
    gesture.current = pts.size ? measure() : null;
    if (cursor.current) cursor.current.hidden = true;
  }
  function keys(e: Keys<HTMLCanvasElement>) {
    if (disabled || e.ctrlKey || e.metaKey || e.altKey) return;
    const p = keyPos.current;
    const d = e.shiftKey ? 12 : 1;
    setKeyboard(true);
    if (e.key === "Escape") {
      clear();
      return;
    }
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      const x = (Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft")) * d;
      const y = (Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp")) * d;
      if (tool === "move") {
        limitPose({ ...pose, x: pose.x + x * 10, y: pose.y + y * 10 });
        return;
      }
      keyPos.current = [clamp(p[0] + x / width, 0, 1), clamp(p[1] + y / height, 0, 1)];
      showCursor(keyPos.current);
      if (keyCorner.current)
        drawMask(mask.current!, [
          ...marks,
          { kind: "rect", size: 0.01, points: [keyCorner.current, keyPos.current] },
        ]);
    }
    if ((e.key === " " || e.key === "Enter") && tool !== "move") {
      e.preventDefault();
      if (tool === "rect" && !keyCorner.current) {
        keyCorner.current = p;
        return;
      }
      if (tool === "erase" && !marks.length) return;
      const action: Stroke = {
        kind: tool,
        size: size / unit,
        points: keyCorner.current ? [keyCorner.current, p] : [p],
      };
      if (tool === "erase") drawStroke(mask.current!, action);
      commit(tool === "erase" && !hasInk(mask.current!) ? null : action);
      keyCorner.current = null;
    }
  }
  const scale = fit * pose.zoom;
  const imageWidth = width * scale,
    imageHeight = height * scale;
  // Keep the slider inside the visible viewport even while inspecting a
  // zoomed edge. Translate each photo underneath the same clipping window.
  const comparing = view === "compare" && !!result;
  const layer = (canvas: HTMLCanvasElement) => (
    <div
      style={{
        position: "absolute",
        width: imageWidth,
        height: imageHeight,
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -50%) translate(" + pose.x + "px," + pose.y + "px)",
      }}
    >
      <Layer canvas={canvas} />
    </div>
  );
  return (
    <div className="stage-shell">
      <div
        ref={stage}
        className={
          "stage " + (view === "compare" ? "slide" : tool === "move" || view !== "paint" ? "pan" : "draw")
        }
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
        onPointerLeave={() => {
          if (cursor.current) cursor.current.hidden = true;
        }}
      >
        <div
          className="surface"
          style={
            comparing
              ? { width: Math.min(bounds.width, imageWidth), height: Math.min(bounds.height, imageHeight) }
              : {
                  width: imageWidth,
                  height: imageHeight,
                  transform: "translate3d(" + pose.x + "px," + pose.y + "px,0)",
                }
          }
        >
          {view === "paint" || !result ? (
            <>
              <Layer canvas={original} />
              <canvas data-clarity-mask="true"
                ref={mask}
                className={"mask" + (detected && marks.length ? " is-suggested" : "")}
                width={width}
                height={height}
                data-paint=""
                tabIndex={0}
                aria-label="Photo selection"
                aria-describedby="keyboard-help"
                onKeyDown={keys}
                onFocus={(e) => {
                  if (e.currentTarget.matches(":focus-visible")) {
                    setKeyboard(true);
                    showCursor(keyPos.current);
                  }
                }}
                onBlur={() => {
                  setKeyboard(false);
                  if (cursor.current) cursor.current.hidden = true;
                }}
              />
              <div
                ref={cursor}
                hidden
                className={"tip " + tool}
                style={{ width: tool === "rect" ? 14 : Math.max(4, size * scale) }}
              />
            </>
          ) : view === "after" ? (
            <Layer canvas={result} />
          ) : view === "compare" ? (
            <Compare label={t.drag} before={layer(original)} after={layer(result)} />
          ) : (
            <ChangeMap original={original} result={result} stage={stage.current} />
          )}
        </div>
        {detecting && view === "paint" && (
          <div className="detect-pill" role="status" aria-live="polite">
            <LoaderCircle className="spin" size={15} aria-hidden="true" />
            <span>Detecting watermark…</span>
          </div>
        )}
      </div>
      <div className="stage-foot">
        <span id="keyboard-help" className={keyboard ? "" : "visually-hidden"}>
          {t.keys}
        </span>
        {!keyboard && (
          <span>
            {view === "compare"
              ? t.drag
              : view === "changes"
                ? "Orange marks changed pixels"
                : view === "after"
                  ? "Original dimensions"
                  : detecting
                    ? "Detecting watermark…"
                    : detected && marks.length
                      ? "Watermark highlighted · adjust or click Remove watermark"
                      : tool === "move"
                        ? "Drag to pan"
                        : tool === "erase"
                          ? "Brush to unmark"
                          : tool === "rect"
                            ? "Drag to select"
                            : shot.dateHint && !shot.edited ? (marks.length ? "Check orange area" : "Brush over the date") : "Brush over the watermark"}
          </span>
        )}
        <div className="zoom-actions">
          <button
            aria-label={t.zoomOut}
            disabled={pose.zoom <= minimum || disabled}
            onClick={() => around(pose.zoom / 1.4)}
          >
            <Minus />
          </button>
          <button
            aria-label={Math.round(scale * 100) + "%, show actual size"}
            title="Actual size"
            disabled={disabled}
            onClick={() => around(1 / fit)}
          >
            {Math.round(scale * 100)}%
          </button>
          <button
            aria-label={t.zoomIn}
            disabled={pose.zoom >= range || disabled}
            onClick={() => around(pose.zoom * 1.4)}
          >
            <Plus />
          </button>
          <button aria-label={t.fit} title={t.fit} disabled={disabled} onClick={() => limitPose(center)}>
            <Maximize2 />
          </button>
        </div>
      </div>
    </div>
  );
}
