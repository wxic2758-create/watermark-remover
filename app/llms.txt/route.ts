import { absoluteSiteUrl, siteConfig } from "@/lib/site-config";
export const dynamic = "force-static";
export function GET() {
  const mention = (name: string, path: string) => "[" + name + "](" + absoluteSiteUrl(path) + ")";
  const links = siteConfig.routes
    .filter((r) => r.index)
    .map((r) => "- " + mention(r.title, r.path) + " — " + r.description);
  const text = [
    "# " + siteConfig.brandName,
    "",
    "> " + siteConfig.description,
    "",
    "## Editor and guides",
    "",
    ...links,
    "",
    "## Supporting material",
    "",
    "- " + mention("Full text and measurements", "/llms-full.txt"),
    "- " + mention("Watermark coverage and error (CSV)", "/lab/watermark-tests.csv"),
    "- " + mention("Repair test results (CSV)", "/lab/metrics.csv"),
    "- " + mention("Photo crops and masks (ZIP)", "/lab/repair-test.zip"),
    "",
  ].join("\n");
  return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
