// Fixed Chrome benchmark. Update the CSV, captions and crops together.
export const trialSummary =
  "In 76 marked photos, the first selection covered an average of 94.2% of labeled watermark pixels. It covered at least 90% in 72 photos. No selection was made on 32 unmarked controls.";
export const trialQuality =
  "For 71 photos with a clean reference, the average drop in color error inside the mark was 75.8%. Only 14 of 71 improved by at least 90%. Selection coverage does not measure how clean a repair looks.";
export const trialLimits =
  "Dark lettering on leather and a bag, and pale text on light paper were missed. On six additional marked images held out of tuning, five reached 90% coverage. A dark stage photo reached just 75.6%. The three additional controls stayed unselected.";
export const crops = [
  {
    id: "lightonlight",
    title: "Faint copyright line",
    width: 638,
    height: 256,
    coverage: "99.7%",
    reduction: "91.7%",
    note: "Check the left edge of the copyright symbol and the light seam behind the letters.",
  },
  {
    id: "mxslash",
    title: "Diagonal text at sunset",
    width: 646,
    height: 422,
    coverage: "99.8%",
    reduction: "92.4%",
    note: "The word is gone at a glance. Fine lines remain across the sun and sky.",
  },
  {
    id: "linen",
    title: "Repeated text on leather",
    width: 536,
    height: 345,
    coverage: "92.6%",
    reduction: "69.0%",
    note: "Look along the stitching. Some faint outlines remain in the grain, even with most letters selected.",
  },
] as const;
