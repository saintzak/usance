import type { Metadata } from "next";
import { DM_Sans, JetBrains_Mono, Newsreader } from "next/font/google";
import "./globals.css";
import { ShellHeader } from "@/components/ShellHeader";

const newsreader = Newsreader({
  subsets: ["latin"],
  variable: "--font-serif",
  display: "swap",
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Usance: Post-Dated Trade Bills & Factoring Desk on Aevum",
  description:
    "EIP-3009 post-dated bills of exchange, ERC-721 receivables factoring, permit-bounded AI desk mandates, and provable on-chain dishonor on QDay Aevum Testnet.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${newsreader.variable} ${dmSans.variable} ${jetbrainsMono.variable}`}>
      <body className="flex min-h-dvh flex-col overflow-x-hidden bg-canvas font-sans text-ink antialiased">
        <ShellHeader />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-20 pt-8 sm:px-6 lg:px-8">{children}</main>
        <footer className="border-t border-hairline bg-surface/60">
          <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
            <p>
              Usance Protocol · QDay Aevum Testnet (Chain ID 44005) · Settlement asset tUSD8 (EIP-3009 / EIP-2612)
            </p>
            <p className="font-mono">Testnet only · Unaudited · MIT License</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
