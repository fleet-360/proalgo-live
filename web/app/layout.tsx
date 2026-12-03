import type { Metadata, Viewport } from "next";
import { Assistant, Frank_Ruhl_Libre, Heebo, Rubik } from "next/font/google";
import "./globals.css";
import "./forms.css";

const rubik = Rubik({
  subsets: ["hebrew", "latin"],
  weight: ["400", "500", "600", "700", "800", "900"],
  variable: "--font-rubik",
});

// Fonts an organization can pick for its form's page (see FONTS in lib/form-types.ts). Loaded on demand by the browser.
const heebo = Heebo({ subsets: ["hebrew", "latin"], weight: ["300", "400", "500", "700", "800"], variable: "--font-heebo", preload: false });
const assistant = Assistant({ subsets: ["hebrew", "latin"], weight: ["300", "400", "600", "700", "800"], variable: "--font-assistant", preload: false });
const frank = Frank_Ruhl_Libre({ subsets: ["hebrew", "latin"], weight: ["400", "500", "700", "900"], variable: "--font-frank", preload: false });

export const metadata: Metadata = {
  title: "תוכנית עבודה | Pro Algorithm",
  description: "תוכנית עבודה שנבנית בזמן אמת במהלך השיחה",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#9ED9C3",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="he" dir="rtl" className={`${rubik.variable} ${heebo.variable} ${assistant.variable} ${frank.variable}`}>
      <body>{children}</body>
    </html>
  );
}
