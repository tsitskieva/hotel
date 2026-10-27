import type { Metadata } from "next";
import { Manrope, Playfair_Display } from "next/font/google";
import { MotionConfig } from "motion/react";
import { siteConfig } from "@/config/site.config";
import "./globals.css";
import "./field-validation.css";

const playfairDisplay = Playfair_Display({
  variable: "--font-heading",
  subsets: ["latin", "cyrillic"],
});

const manrope = Manrope({
  variable: "--font-body",
  subsets: ["latin", "cyrillic"],
});

export const metadata: Metadata = {
  title: siteConfig.business.name,
  description: siteConfig.hero.subheadline,
  // Демо-витрина не индексируется. robots.txt только просит не обходить адрес —
  // запрет на индексацию даёт именно этот мета-тег. Снимается при сдаче реального сайта.
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ru"
      data-scroll-behavior="smooth"
      className={`${playfairDisplay.variable} ${manrope.variable}`}
    >
      <body
        className="min-h-screen antialiased bg-background text-foreground"
        style={
          {
            "--accent": siteConfig.theme.accentColor,
            "--accent-soft": siteConfig.theme.accentColorSoft,
          } as React.CSSProperties
        }
      >
        <MotionConfig reducedMotion="user">{children}</MotionConfig>
      </body>
    </html>
  );
}
