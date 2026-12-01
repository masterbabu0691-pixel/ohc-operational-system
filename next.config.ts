import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  // PDFs online (Vercel): the cloud Chromium and the browser driver stay real packages, and the Chromium
  // files are shipped with the PDF routes (they are read from disk at run time, not imported).
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  outputFileTracingIncludes: {
    "/api/reports/employee-pdf": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/api/reports/camp-pdfs": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/api/public/report-link/[token]/pdfs": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
};

export default nextConfig;
