import "@fontsource-variable/dm-sans";
import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { readSession } from "../server/session";
import { themeBootstrap } from "./theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "Attendags",
  manifest: "/manifest.webmanifest",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const session = await readSession();

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeBootstrap(session?.account.id) }} />
      </head>
      <body>
        {children}
      </body>
    </html>
  );
}
