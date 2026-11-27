import type { Metadata, Viewport } from "next";
import "./tokens.css";
import "./globals.css";
import "./atlas.css";
import { publicPath } from "@/lib/deployment";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";
export const metadata: Metadata = {
  title: "Вместе — план вашей поездки",
  description: "Поездки, билеты, отели и любимые места — в одном плане.",
  icons: { icon: publicPath("/icon.svg") },
  manifest: publicPath("/manifest.webmanifest"),
  appleWebApp: { capable: true, title: "Вместе", statusBarStyle: "default" },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#faf8f5" },
    { media: "(prefers-color-scheme: dark)", color: "#131211" },
  ],
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <head>
        {/* Applies a saved theme before the first paint (no light flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
