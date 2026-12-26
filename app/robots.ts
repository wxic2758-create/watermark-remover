import type { MetadataRoute } from "next";
import { siteOrigin, isPreviewDeployment } from "@/lib/site-config";
export const dynamic = "force-static";
const CRAWLERS = [
  "*",
  "OAI-SearchBot",
  "GPTBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "PerplexityBot",
  "Google-Extended",
  "Applebot-Extended",
];

export default function robots(): MetadataRoute.Robots {
  if (isPreviewDeployment()) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: CRAWLERS.map((userAgent) => ({
      userAgent,
      allow: "/",
      disallow: ["/api/", "/__shipsite/"],
    })),
    sitemap: siteOrigin() + "/sitemap.xml",
  };
}
