// src/app/layout.tsx
import type { Metadata, Viewport } from "next";
// Fonts bundled in src/app/fonts (04-12-2026): a camp laptop builds with zero internet (next/font/google downloads).
import localFont from "next/font/local";
import "@/app/globals.css";
import { SessionChip } from "@/components/layout/SessionChip";
import { SaveQueueBar } from "@/components/layout/SaveQueueBar";
import { LivePausedBanner } from "@/components/layout/LivePausedBanner";
import { LabReadingProvider } from "@/components/lab/LabReadingProvider";

const geistSans = localFont({
  src: "./fonts/Geist-Latin.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
  display: "swap",
});

const geistMono = localFont({
  src: "./fonts/GeistMono-Latin.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Vyora Healthcare — OHC Camp Management",
  description: "Vyora Healthcare — Cares that never stops. Occupational health camp management.",
  // Installable as an app (owner 02-12-2026): opens full screen from its own icon, without Chrome's address bar.
  manifest: "/manifest.webmanifest",
  applicationName: "Vyora",
  appleWebApp: { capable: true, title: "Vyora", statusBarStyle: "default" },
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#001e38",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // owner 19-12-2026: pages served by the camp laptop are marked – their live lists never pause (no cloud cost)
    <html lang="en" data-camp-server={process.env.CAMP_SERVER === "1" ? "1" : undefined}>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased bg-slate-50`}>
        {/* Upper bar removed - only your left sidebar is active */}
        {/* Lab report reading continues on every page (and resumes after reopening the app). */}
        <LabReadingProvider>
          {/* Phones: its own slim row above the page (never covers buttons); laptops: floating bottom-right. */}
          <SessionChip />
          {children}
          <SaveQueueBar />
          <LivePausedBanner />
        </LabReadingProvider>
      </body>
    </html>
  );
}