import type { Metadata } from "next";
import "./globals.css";
import { schibstedGrotesk, hankenGrotesk, redHatMono } from "./fonts";
import { ShellHeader } from "@/components/ShellHeader";
import { ToastProvider } from "@/components/ui/ToastProvider";
import { WalletProvider } from "@/lib/client/WalletProvider";

export const metadata: Metadata = {
  title: "Usance: Post-Dated Trade Bills & Factoring Desk on Aevum",
  description:
    "EIP-3009 post-dated bills of exchange, ERC-721 receivables factoring, permit-bounded autonomous desk mandates, and provable on-chain dishonor on QDay Aevum Testnet.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="vault"
      className={`${schibstedGrotesk.variable} ${hankenGrotesk.variable} ${redHatMono.variable}`}
    >
      <body className="flex min-h-dvh flex-col overflow-x-hidden bg-canvas font-sans text-ink antialiased">
        <ToastProvider>
          <WalletProvider>
            <ShellHeader />
            <main className="w-full flex-1">{children}</main>
            <footer className="mt-16 border-t border-hairline bg-[#e4ece8]">
              <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
                <p>
                  Usance Protocol · QDay Aevum Testnet (Chain ID 44005) · Settlement asset tUSD8 (EIP-3009 / EIP-2612)
                </p>
                <p className="font-mono text-[11px]">Testnet only · Unaudited · MIT License</p>
              </div>
            </footer>
          </WalletProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
