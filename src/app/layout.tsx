import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { getEnv } from "@/lib/env";
import "./globals.css";

const appName = getEnv().NEXT_PUBLIC_APP_NAME;

/*
 * One family for everything. next/font downloads it at build time and serves it
 * from the application: no request to Google at run time (the CSP allows
 * `font-src 'self'` only).
 */
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin", "latin-ext"],
  variable: "--font-jakarta",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: appName,
    template: `%s, ${appName}`,
  },
  description:
    "Gestion des bénévoles de l'unité locale de Versailles de la Croix-Rouge française. Outil interne.",
  applicationName: appName,
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Android: the page shrinks above the on-screen keyboard, so the buttons at
  // the bottom of a sheet stay in reach. Zoom is not restricted.
  interactiveWidget: "resizes-content",
  themeColor: "#d6f2e5",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fr" className={jakarta.variable}>
      <body>{children}</body>
    </html>
  );
}
