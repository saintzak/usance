"use client";

import { useEffect, useState } from "react";
import { SealCheck, ShieldWarning } from "@phosphor-icons/react";
import { addressUrl } from "@usance/sdk";
import { CHAIN_CONFIG } from "@/lib/config";

interface BytecodeProof {
  match: boolean;
  commit: string;
  codeBytes: number;
  immutablesValid: boolean;
  usanceAddress: string;
}

export function BytecodeBadge({ variant = "header" }: { variant?: "header" | "card" }) {
  const [proof, setProof] = useState<BytecodeProof | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/verify-bytecode")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: BytecodeProof | null) => {
        if (active && data) setProof(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const href = CHAIN_CONFIG.isConfigured ? addressUrl(CHAIN_CONFIG.usanceBills) : "#";

  if (!proof) {
    if (variant === "header") {
      return (
        <span className="hidden items-center gap-1.5 rounded-full border border-white/15 bg-[#062922] px-2.5 py-1 font-mono text-[11px] text-vault-muted xl:inline-flex">
          <span className="h-1.5 w-1.5 rounded-full bg-vault-mint/60" />
          Verifying bytecode...
        </span>
      );
    }
    return null;
  }

  const verified = proof.match && proof.immutablesValid;

  if (variant === "header") {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        title={
          verified
            ? `Live Aevum bytecode (${proof.codeBytes.toLocaleString()} bytes) and tUSD8/ERC-8004 immutables match git commit ${proof.commit}`
            : "Live contract bytecode verification mismatch"
        }
        className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] transition-colors xl:inline-flex ${
          verified
            ? "border-[#84eebf]/30 bg-[#08392f] text-[#b8f4d9] hover:border-[#84eebf]/60"
            : "border-[#e3b2ac]/40 bg-[#3a1613] text-[#fdd8d4]"
        }`}
      >
        {verified ? <SealCheck size={13} weight="duotone" className="text-vault-mint" /> : <ShieldWarning size={13} />}
        <span>{verified ? `Bytecode ${proof.commit}` : "Bytecode unverified"}</span>
      </a>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-medium transition-colors ${
        verified
          ? "border-[#b4decb] bg-[#e3f5ee] text-[#096144] hover:border-[#0f8a5f]"
          : "border-[#e3b2ac] bg-[#fceae8] text-[#a92616]"
      }`}
    >
      {verified ? <SealCheck size={14} weight="duotone" /> : <ShieldWarning size={14} weight="duotone" />}
      <span>
        {verified
          ? `Live bytecode matches ${proof.commit} (${proof.codeBytes.toLocaleString()} B)`
          : "Bytecode check failed"}
      </span>
    </a>
  );
}
