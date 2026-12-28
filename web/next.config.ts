import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The PDF download runs a headless Chrome; its packed binary is read from disk at run time.
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  outputFileTracingIncludes: { "/api/live/[id]/pdf": ["./node_modules/@sparticuz/chromium/bin/**"] },
};

export default nextConfig;
