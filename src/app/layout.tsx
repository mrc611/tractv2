import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { withBase } from "@/lib/base";
import { startupImages } from "@/lib/splash";
import { Splash } from "@/components/Splash";
import { NativeFeel } from "@/components/NativeFeel";
import "./globals.css";
import "./tg-ios-kit.css";
export const metadata: Metadata = {
  title: "Tract — Мессенджер",
  description:
    "Ваши люди. Ваши разговоры. Чаты, приватные сообщения и звонки в Tract.",
  applicationName: "Tract Messenger",
  manifest: withBase("/manifest.webmanifest?v=4"),
  appleWebApp: {
    capable: true,
    title: "Tract",
    statusBarStyle: "black-translucent",
    startupImage: startupImages(),
  },
  icons: {
    icon: [
      { url: withBase("/icon-v3.svg"), type: "image/svg+xml" },
      {
        url: withBase("/icon-192-v3.png"),
        sizes: "192x192",
        type: "image/png",
      },
    ],
    apple: withBase("/apple-touch-icon-v2.png"),
  },
  formatDetection: { telephone: false },
};
export const viewport: Viewport = {
  themeColor: "#131e2c",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  colorScheme: "light dark",
};
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru">
      <body>
        <Splash />
        <NativeFeel />
        {children}
      </body>
    </html>
  );
}
