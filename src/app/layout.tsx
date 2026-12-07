import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
export const metadata: Metadata = {
  title: "Tract — Мессенджер",
  description:
    "Ваши люди. Ваши разговоры. Чаты, приватные сообщения и звонки в Tract.",
  applicationName: "Tract Messenger",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Tract",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
  formatDetection: { telephone: false },
};
export const viewport: Viewport = {
  themeColor: "#141a22",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "dark",
};
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
