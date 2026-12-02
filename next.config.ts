import type { NextConfig } from "next";

// Security headers on every page and file (owner 02-12-2026: "no one can copy our system"):
// our pages cannot be shown inside another website, browsers may not guess file types, links to other
// sites do not carry our addresses, and only our own site may use the camera / microphone.
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  // No "X-Powered-By: Next.js" header, and no source maps in the browser (the program's original code is not
  // handed out; server logic never reaches the browser anyway).
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // PDFs online (Vercel): the cloud Chromium and the browser driver stay real packages, and the Chromium
  // files are shipped with the PDF routes (they are read from disk at run time, not imported).
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  // All PDF downloads run in ONE function (the cloud Chrome is 64 MB – shipped once, not three times).
  outputFileTracingIncludes: {
    "/api/pdf/[...parts]": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/api/reports/employee-pdf", destination: "/api/pdf/employee" },
        { source: "/api/reports/camp-pdfs", destination: "/api/pdf/camp" },
        { source: "/api/public/report-link/:token/pdfs", destination: "/api/pdf/report-link/:token" },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
