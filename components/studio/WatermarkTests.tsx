import { Download } from "lucide-react";
import {
  crops,
  trialSummary,
  trialQuality,
  trialLimits,
} from "@/lib/watermark-tests";

export function WatermarkTests() {
  return (
    <section className="wm-tests" aria-labelledby="watermark-tests">
      <h2 id="watermark-tests">How much of a watermark comes off?</h2>
      <p>{trialSummary}</p>
      <p>{trialQuality}</p>
      <p>
        These are matching crops of the input and the first result. Scores refer
        to the whole watermark in each photo.
      </p>
      {crops.map((c) => (
        <details
          className="test-example"
          key={c.id}
          open={c.id === "lightonlight"}
        >
          <summary>{c.title}</summary>
          <div className="wm-pair">
            {(["input", "result"] as const).map((version) => (
              <figure key={version}>
                <img
                  loading="lazy"
                  decoding="async"
                  width={c.width}
                  height={c.height}
                  src={"/lab/" + c.id + "-" + version + ".webp"}
                  alt={
                    c.title +
                    (version === "input"
                      ? " before cleanup"
                      : " after the first repair")
                  }
                />
                <figcaption>
                  {version === "input" ? "Input" : "Result"}
                </figcaption>
              </figure>
            ))}
          </div>
          <p>
            <strong>
              {c.coverage} coverage · {c.reduction} less color error
            </strong>
            <br />
            {c.note}
          </p>
        </details>
      ))}
      <h3>What the editor missed</h3>
      <p>{trialLimits}</p>
      <details className="lab-values">
        <summary>How we tested watermark removal</summary>
        <p>
          December 22, 2026 · Desktop Chrome. We used our test images with known
          masks, including synthetic overlays. The 108-image set informed
          development. The nine additional images were tested separately. These
          are lab results, not customer success rates.
        </p>
        <p>
          We used the first automatic selection or ran Find watermark or Review
          marks once, then removed the selection without brushing or extra
          passes. Labeled pixels have mask opacity above 22 out of 255. Coverage
          is the fraction selected. Precision is the labeled fraction of the
          selection, which can include a margin.
        </p>
        <p>
          For each image we compared the mean absolute RGB error against its
          clean reference before and after repair, inside the labeled mark. A
          miss counts as zero improvement. We averaged per image. Five lacked a
          clean reference. A PNG preserves pixel dimensions but cannot guarantee
          recovery of hidden detail.
        </p>
      </details>
      <div className="lab-links">
        <a href="/lab/watermark-tests.csv" download>
          <Download size={16} aria-hidden="true" />
          Watermark test results (CSV)
        </a>
        <a href="/">Try your photo</a>
      </div>
    </section>
  );
}
