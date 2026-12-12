import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  output: "export",
  distDir: "dist",
  serverExternalPackages: ["lightningcss"],
  // Route contracts and canonical URLs are normalized to a trailing slash by
  // the engine, so the exported file layout has to match them exactly.
  trailingSlash: true,
  turbopack: {
    root: process.cwd(),
  },
  experimental: {
    cpus: 2,
    // Let first-time visitors see the exported page with just the HTML response.
    inlineCss: true,
  },
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
