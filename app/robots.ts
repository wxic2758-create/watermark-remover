import type { MetadataRoute } from "next";
import { siteOrigin, isPreviewDeployment } from "@/lib/site-config";
export const dynamic = "force-static";
export default function robots(): MetadataRoute.Robots {
  if (isPreviewDeployment()) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: ["*", "OAI-SearchBot"].map((userAgent) => ({
      userAgent,
      allow: "/",
      disallow: ["/api/", "/__shipsite/"],
    })),
    sitemap: siteOrigin() + "/sitemap.xml",
  };
}
