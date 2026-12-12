"use client";
import { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import lab from "@/lib/repair-lab.json";
import { decode } from "@/lib/repair";
import { release } from "./photos";
import type { Pair } from "./postcards";
import type { Sample } from "./events";

// Only the supplied test crops have a known clean reference. Score the
// original stamp and shadow positions, regardless of the user's selection.
async function measure(
  id: Sample,
  original: HTMLCanvasElement,
  result: HTMLCanvasElement,
  signal: AbortSignal,
) {
  const file = await fetch("/lab/" + id + "-original.webp", { signal });
  if (!file.ok) throw Error("reference");
  const reference = await decode(await file.blob());
  try {
    signal.throwIfAborted();
    const [clean, before, after] = [reference, original, result].map((c) => {
      if (c.width !== lab.width || c.height !== lab.height) throw Error("dimensions");
      return c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    });
    let error = 0,
      count = 0;
    for (let i = 0; i < clean.length; i += 4) {
      if (clean[i] === before[i] && clean[i + 1] === before[i + 1] && clean[i + 2] === before[i + 2])
        continue;
      count++;
      for (let channel = i; channel < i + 3; channel++) error += Math.abs(clean[channel] - after[channel]);
    }
    if (count !== lab.stampPixels) throw Error("reference");
    return error / (3 * count);
  } finally {
    release(reference);
  }
}

export function LabScore({ sample, pair }: { sample: Sample; pair: Pair }) {
  const { original, result } = pair;
  const [score, update] = useState<number | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    update(null);
    measure(sample, original, result, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) update(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) update(-1);
      });
    return () => controller.abort();
  }, [sample, original, result]);
  const row = lab.rows.find((r) => r.id === sample)!;
  const baseline = row.rectangle.inkError / (3 * lab.stampPixels);
  const label =
    score === null
      ? "Measuring…"
      : score < 0
        ? "Score unavailable"
        : score.toFixed(2) === baseline.toFixed(2)
          ? "Matched the box"
          : score < baseline
            ? "Closer to the original"
            : "Try a tighter selection";
  return (
    <section className="lab-score" aria-label="Test crop result" role="status">
      <strong>
        <FlaskConical size={17} />
        {label}
      </strong>
      {score !== null && score >= 0 && (
        <>
          <div>
            <span>
              Your error <b data-lab-score="">{score.toFixed(2)}</b>
            </span>
            <span>
              Box <b>{baseline.toFixed(2)}</b>
            </span>
          </div>
          <p>
            Lower is closer. Only the date and shadow pixels are scored.{" "}
            <a href={"/repair-lab/#lab-" + sample} target="_blank" rel="noopener">
              See reference
            </a>
          </p>
        </>
      )}
    </section>
  );
}
