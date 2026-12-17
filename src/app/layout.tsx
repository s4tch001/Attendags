import "@fontsource-variable/dm-sans";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Script from "next/script";
import type { ReactNode } from "react";
import { themeBootstrap } from "./theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "Attendags",
  manifest: "/manifest.webmanifest",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <Script id="attendags-theme" strategy="beforeInteractive" nonce={nonce}>
          {themeBootstrap}
        </Script>
        {children}
      </body>
    </html>
  );
}
