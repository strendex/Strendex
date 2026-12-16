import "./globals.css";
import { Archivo, Geist } from "next/font/google";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { cn } from "@/lib/utils";

// Headings. Variable weight, plus the width axis: headings are set at 125%
// (Archivo Expanded) by the type-* utilities in globals.css.
const archivo = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  display: "swap",
  variable: "--font-archivo",
});

// Body and interface text, everywhere, the Blueprint report included.
const geist = Geist({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-geist",
});

export const metadata = {
  title: "STRENDEX",
  description: "Hybrid athlete benchmarking and scoring.",
  metadataBase: new URL("https://www.strendex.fit"),
  manifest: "/manifest.json",
  openGraph: {
    siteName: "Strendex",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={cn("dark", archivo.variable, geist.variable, "font-sans")}
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-canvas text-ink antialiased">
        {/* Flat base — no vignette or glow */}
        <div className="pointer-events-none fixed inset-0 -z-10 bg-canvas" />

        <div className="flex min-h-screen flex-col">
          <Header />

          {/* Main shell */}
          <main className="flex-1">
            <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
              {/* consistent vertical rhythm */}
              <div className="py-8 sm:py-10 lg:py-12">{children}</div>
            </div>
          </main>

          <Footer />
        </div>
      </body>
    </html>
  );
}