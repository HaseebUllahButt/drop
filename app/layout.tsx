import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Clipdrop — Save a video from a link",
  description: "Paste a public video link, choose an available quality, and download it to your device. Support varies by platform.",
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en"><body>{children}</body></html>; }
