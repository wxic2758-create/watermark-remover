import { WatermarkTests } from "./WatermarkTests";
import { ArrowUpRight, Download, Scan, ZoomIn } from "lucide-react";
import lab from "@/lib/repair-lab.json";

const observations: Record<string, string> = {
  van: "Both repairs follow the sky’s gentle gradient. A rectangle is a good first choice here.",
  summit:
    "Look along the waterline. Even with a tight trace, the repair leaves a visible break among the rocks.",
  pet: "Look at the edge of the red scarf. A tight selection keeps more of the surrounding strands of fur.",
  studio:
    "The rectangle cuts into the middle lace. Trace each digit to keep more of the lace’s outline.",
};

type Row = (typeof lab.rows)[number];
const methods = ["rectangle", "brush"] as const;
const views = ["before", "original", ...methods] as const;
const labels = {
  before: "Date added",
  original: "Original",
  rectangle: "Rectangle",
  brush: "Tight trace",
};

function digits(n: number) {
  return n.toLocaleString("en-US");
}

function score(
  row: Row,
  method: (typeof methods)[number],
  region: "stamp" | "mask",
) {
  const { inkError, maskError } = row[method];
  return (
    region === "stamp"
      ? inkError / (3 * lab.stampPixels)
      : maskError / (3 * lab.maskPixels[method])
  ).toFixed(2);
}

function Scene({ row, index }: { row: Row; index: number }) {
  return (
    <section className="lab-scene" aria-labelledby={"lab-" + row.id}>
      <div className="lab-scene-head">
        <h3 id={"lab-" + row.id}>
          <span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
          {row.title}
        </h3>
        <label className="lab-zoom">
          <input
            type="checkbox"
            aria-label={"Zoom in 2× on " + row.title.toLowerCase()}
          />
          <ZoomIn aria-hidden="true" size={16} />
          2×
        </label>
      </div>
      <div className="lab-strip">
        {views.map((view) => {
          const error =
            view === "brush" || view === "rectangle"
              ? score(row, view, "stamp")
              : null;
          return (
            <figure key={view}>
              <div className="lab-picture">
                <img
                  loading={index === 0 ? "eager" : "lazy"}
                  decoding="async"
                  src={"/lab/" + row.id + "-" + view + ".webp"}
                  width={lab.width}
                  height={lab.height}
                  alt={row.title + " — " + labels[view].toLowerCase()}
                />
              </div>
              <figcaption>
                {labels[view]}{" "}
                {error !== null && (
                  <strong>
                    <span className="lab-reader">Mean error </span>
                    {error}
                  </strong>
                )}
              </figcaption>
            </figure>
          );
        })}
      </div>
      <p>{observations[row.id]}</p>
      <a href={'/#demo=lab-'+row.id} className="text-link lab-try">Try this repair<span className="lab-reader"> on {row.title.toLowerCase()}</span> <ArrowUpRight size={16}/></a>
    </section>
  );
}

export default function RepairLab() {
  const bestTrace = lab.rows.filter(
    (row) => row.brush.inkError < row.rectangle.inkError,
  ).length;
  const trials = lab.rows.length * methods.length;
  const outside = lab.rows.reduce(
    (n, row) => n + row.brush.outsideChanges + row.rectangle.outsideChanges,
    0,
  );
  return (
    <div className="lab-report">
      <WatermarkTests />
      <h2>Two ways to remove a date stamp</h2>
      <div className="lab-finding">
        <Scan size={24} aria-hidden="true" />
        <p>
          <strong>
            {bestTrace === 4 && lab.rows.length === 4
              ? "Tracing the digits reduced color error in all four scenes."
              : `Tracing the digits reduced color error in ${bestTrace} of ${lab.rows.length} scenes.`}
          </strong>{" "}
          {outside === 0
            ? "No pixels changed outside the selection"
            : digits(outside) + " pixels changed outside the selection"}{" "}
          across {trials} repairs before export.
        </p>
      </div>
      <h2>Compare the date repairs</h2>
      <p>
        The numbers show the average color error under the date and shadow.
        Lower scores mean a closer match to the original, from 0 to 255. Use 2×
        to check each repair up close.
      </p>
      {lab.rows.map((row, i) => (
        <Scene key={row.id} row={row} index={i} />
      ))}
      <div className="lab-method">
        <h2 id="method">How we measured the difference</h2>
        <p>
          We took one {lab.width} × {lab.height} pixel crop from each of four
          AI-generated sample photos. We added the date {lab.date} and its
          shadow to each crop, then repaired each stamped image twice with the
          editor’s local algorithm.
        </p>
        <div className="lab-masks">
          {methods.map((method) => (
            <figure key={method}>
              <div>
                <img
                  src={"/lab/" + method + ".webp"}
                  width={lab.width}
                  height={lab.height}
                  alt={
                    method === "rectangle"
                      ? "A white box covers the date."
                      : "White lines follow each digit and its shadow."
                  }
                  loading="eager"
                />
              </div>
              <figcaption>
                <strong>{labels[method]}</strong>
                {digits(lab.maskPixels[method])} pixels
              </figcaption>
            </figure>
          ))}
        </div>
        <p>
          The white areas show what we selected. We used a {lab.box.width} ×{" "}
          {lab.box.height} rectangle and a computer-drawn trace with a one-pixel
          margin. These four examples show how the same mark behaves on
          different surfaces. A hand-drawn selection will differ.
        </p>
        <p>
          For each of the {digits(lab.stampPixels)} pixels under the date and
          shadow, we measured the absolute difference from the original in red,
          green and blue. The mean of these {digits(lab.stampPixels * 3)}{" "}
          differences is the score above. A plausible texture can still score
          poorly if its details move.
        </p>
        <details className="lab-values">
          <summary>Error across the entire selection</summary>
          <p>
            These scores include the margin around the date. The two selections
            cover different areas, so use the identical date pixels above to
            compare methods.
          </p>
          <table>
            <caption className="lab-reader">
              Mean absolute RGB error within each selection
            </caption>
            <thead>
              <tr>
                <th scope="col">Scene</th>
                <th scope="col">Rectangle</th>
                <th scope="col">Tight trace</th>
              </tr>
            </thead>
            <tbody>
              {lab.rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row">{row.title}</th>
                  {methods.map((method) => (
                    <td key={method}>{score(row, method, "mask")}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        <p>
          We also checked every color and alpha value outside each selection.
          The ZIP contains lossless WebP files. Lossy compression can change
          pixels beyond the selection.
        </p>
        <div className="lab-links">
          <a href="/lab/repair-test.zip" download>
            <Download size={16} aria-hidden="true" />
            Images and masks (ZIP)
          </a>
          <a href="/lab/metrics.csv" download>
            <Download size={16} aria-hidden="true" />
            Results (CSV)
          </a>
        </div>
      </div>
      <div className="lab-next">
        <a href="/remove-date-stamp/">
          Remove a date stamp <ArrowUpRight size={18} aria-hidden="true" />
        </a>
        <a href="/batch-watermark-remover/">
          Reuse a selection across photos{" "}
          <ArrowUpRight size={18} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
