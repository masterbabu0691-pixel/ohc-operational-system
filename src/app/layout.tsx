// src/app/layout.tsx
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "@/app/globals.css";
import { SessionChip } from "@/components/layout/SessionChip";
import { SaveQueueBar } from "@/components/layout/SaveQueueBar";
import { LabReadingProvider } from "@/components/lab/LabReadingProvider";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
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
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased bg-slate-50`}>
        {/* Upper bar removed - only your left sidebar is active */}
        {/* Lab report reading continues on every page (and resumes after reopening the app). */}
        <LabReadingProvider>
          {/* Phones: its own slim row above the page (never covers buttons); laptops: floating bottom-right. */}
          <SessionChip />
          {children}
          <SaveQueueBar />
        </LabReadingProvider>
      </body>
    </html>
  );
}