import { trialSummary, trialQuality, trialLimits } from "@/lib/watermark-tests";
import { absoluteSiteUrl, siteConfig } from "@/lib/site-config";
import { loadPageContent } from "@/lib/content-loader";
import lab from "@/lib/repair-lab.json";

export const dynamic = "force-static";

// Markdown and HTML share both the editorial content and the measured dataset.
export async function GET() {
  const routes = siteConfig.routes.filter((route) => route.index);
  const pages = await Promise.all(
    routes.map(async (route) => {
      const page = await loadPageContent(route.contentKey, route);
      const link = absoluteSiteUrl(route.path);
      const lines = ["## [" + page.h1 + "](" + link + ")", "", page.heroText, ""];
      for (const section of page.sections) {
        lines.push("### " + section.title, "");
        if (section.body) lines.push(section.body, "");
        for (const item of section.items ?? section.steps ?? [])
          lines.push("- **" + item.title + "** — " + item.body);
        if (section.table?.columns?.length) {
          lines.push("");
          lines.push("| " + section.table.columns.join(" | ") + " |");
          lines.push("| " + section.table.columns.map(() => "---").join(" | ") + " |");
          for (const row of section.table.rows) {
            lines.push("| " + row.cells.join(" | ") + " |");
          }
        }
        lines.push("");
      }
      if (route.contentKey === "lab") {
        lines.push(
          "### Watermark tests in desktop Chrome, December 22, 2026",
          trialSummary, trialQuality, trialLimits,
          "[Data and limitations](" + link + "#watermark-tests)",
          "",
          "### Date stamp measurements",
          "",
          "We added a date to four " +
            lab.width +
            " × " +
            lab.height +
            " pixel crops from AI-generated photos. Lower values mean less absolute RGB error on the " +
            lab.stampPixels.toLocaleString("en-US") +
            " date and shadow pixels, on a scale of 0 to 255. We used the same images for both selections. The tight trace is a computer-drawn mask, so hand-drawn results will vary.",
          "",
          "| Scene | Rectangle | Tight trace | Pixels changed outside the selection across both repairs |",
          "|---|---:|---:|---:|",
        );
        for (const row of lab.rows) {
          const mae = (error: number) => (error / (3 * lab.stampPixels)).toFixed(2);
          lines.push(
            "| [" +
              row.title +
              "](" +
              link +
              "#lab-" +
              row.id +
              ") | " +
              mae(row.rectangle.inkError) +
              " | " +
              mae(row.brush.inkError) +
              " | " +
              (row.rectangle.outsideChanges + row.brush.outsideChanges) +
              " |",
          );
        }
        lines.push(
          "",
          "These are four examples. JPEG and other lossy encoding can change pixels outside the repaired area.",
          "",
          "[Method](" +
            link +
            "#method) · [Results CSV](" +
            absoluteSiteUrl("/lab/metrics.csv") +
            ") · [Images and masks ZIP](" +
            absoluteSiteUrl("/lab/repair-test.zip") +
            ")",
          "",
        );
      }
      for (const entry of page.faq ?? []) lines.push("### " + entry.question, "", entry.answer, "");
      return lines.join("\n");
    }),
  );
  return new Response(
    ["# " + siteConfig.brandName, "", "> " + siteConfig.description, "", ...pages].join("\n"),
    { headers: { "content-type": "text/plain; charset=utf-8" } },
  );
}
