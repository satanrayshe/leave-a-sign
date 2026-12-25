import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible_Next, Atkinson_Hyperlegible_Mono } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

// Atkinson Hyperlegible was drawn by the Braille Institute for readers who need
// letterforms that are hard to confuse. It is the only typeface in the product.
const sans = Atkinson_Hyperlegible_Next({ variable: "--font-sans", subsets: ["latin"], display: "swap" });
const mono = Atkinson_Hyperlegible_Mono({ variable: "--font-mono", subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: { default: "Leave a Sign", template: "%s · Leave a Sign" },
  description: "A message line for Deaf customers: sign a message in ASL, the desk reads it in English, and the reply comes back in ASL.",
};

export const viewport: Viewport = { themeColor: "#f6f3ec", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
          Skip to content
        </a>
        {children}
        <Toaster position="bottom-center" />
      </body>
    </html>
  );
}
