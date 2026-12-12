"use client";
import { useState, type CSSProperties, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { copy as t } from "@/lib/ui-strings";

export function Compare({
  before,
  after,
  label,
  initial = 47,
  showLabels = true,
  onChange,
}: {
  before: ReactNode;
  after: ReactNode;
  label: string;
  initial?: number;
  showLabels?: boolean;
  onChange?: () => void;
}) {
  const [split, setSplit] = useState(initial);
  return (
    <div className="compare" style={{ "--split": split + "%" } as CSSProperties}>
      <div className="compare-layer">{after}</div>
      <div className="compare-layer original">{before}</div>
      {showLabels && (
        <div className="compare-labels" aria-hidden>
          <span style={{ opacity: split < 19 ? 0 : 1 }}>{t.before}</span>
          <span style={{ opacity: split > 81 ? 0 : 1 }}>{t.after}</span>
        </div>
      )}
      <div className="compare-divider">
        <span>
          <ChevronLeft />
          <ChevronRight />
        </span>
      </div>
      <input
        aria-label={label}
        type="range"
        min="0"
        max="100"
        value={split}
        aria-valuetext={split + "% " + t.before + ", " + (100 - split) + "% " + t.after}
        onChange={(e) => {
          setSplit(Number(e.currentTarget.value));
          onChange?.();
        }}
      />
    </div>
  );
}
