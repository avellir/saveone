import type { Metadata } from "next";
import { Cormorant_Garamond, Oswald } from "next/font/google";
import "./globals.css";

const displaySerif = Cormorant_Garamond({
  variable: "--font-display",
  subsets: ["latin", "cyrillic", "cyrillic-ext"],
  weight: ["500", "600", "700"],
  display: "swap",
});

const uiCondensed = Oswald({
  variable: "--font-ui",
  subsets: ["latin", "cyrillic", "cyrillic-ext"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Save One — SNG Music Edition (1990–2026)",
  description:
    "Save one iconic CIS / SNG hit from every year, 1990 to 2026. Listen to 20-second chorus previews, compare with global rankings, and battle your favorites in Deathmatch.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ru"
      className={`${displaySerif.variable} ${uiCondensed.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
