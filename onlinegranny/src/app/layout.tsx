import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "HOLLOW HOUSE: SON ÇIKIŞ",
  description: "Dört kişilik, çevrimiçi, asimetrik 3D korku kaçış oyunu.",
};
export const viewport: Viewport = { themeColor: "#050608" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="tr">
      <body className="bg-black text-stone-100 antialiased">{children}</body>
    </html>
  );
}
