import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The PDF download runs a headless Chrome; its packed binary is read from disk at run time.
  // (The route is written with a star: "[id]" in the key is read as a pattern and matches nothing.)
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  outputFileTracingIncludes: { "/api/live/*/pdf": ["./node_modules/@sparticuz/chromium/bin/**", "./assets/fonts/**"] },
};

export default nextConfig;
