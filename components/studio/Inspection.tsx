"use client";
import { useEffect, useRef, useState } from "react";
import { Modal } from "./Modal";
import { paintTouchUp, type Detail } from "./inspect";

export function Inspection({
  detail,
  pair,
  close,
  apply,
}: {
  detail: Detail;
  pair: { original: HTMLCanvasElement; result: HTMLCanvasElement };
  close: () => void;
  apply?: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<"Original" | "Result" | "Preview">("Result");
  const { x, y, width, height } = detail;
  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(
      mode === "Original" ? pair.original : pair.result,
      x,
      y,
      width,
      height,
      0,
      0,
      width,
      height,
    );
    if (mode === "Preview") paintTouchUp(ctx, detail, true);
  }, [mode, detail, pair, x, y, width, height]);

  return (
    <Modal label="Inspect details" close={close} styleName="inspect-modal">
      <h2>Inspect details</h2>
      <p>
        {apply
          ? "Possible thin edges. Compare the touch-up with your result before saving."
          : detail.risk === "texture"
            ? "Check the texture here. If a line looks broken, edit the selection."
            : "Compare the same area before and after repair."}
      </p>
      <canvas
        ref={canvas}
        width={width}
        height={height}
        data-clarity-mask="true"
        aria-label={mode + " detail"}
      />
      <div className="inspect-tabs">
        {(["Original", "Result", "Preview"] as const).map((key) =>
          key !== "Preview" || apply ? (
            <button
              key={key}
              type="button"
              aria-pressed={key === mode}
              onClick={() => setMode(key)}
            >
              {key}
            </button>
          ) : null,
        )}
      </div>
      {apply && mode === "Preview" ? (
        <button className="button primary" onClick={apply}>
          Apply touch-up
        </button>
      ) : (
        <button className="button subtle" onClick={close}>
          Back to photo
        </button>
      )}
    </Modal>
  );
}
