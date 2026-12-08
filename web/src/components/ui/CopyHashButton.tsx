"use client";

import { useState } from "react";
import { Check, Copy } from "@phosphor-icons/react";
import { useToast } from "./ToastProvider";

interface CopyHashButtonProps {
  value: string;
  label?: string;
  displayText?: string;
  className?: string;
  tone?: "light" | "dark";
}

export function CopyHashButton({
  value,
  label = "Copied to clipboard",
  displayText,
  className = "",
  tone = "light",
}: CopyHashButtonProps) {
  const [copied, setCopied] = useState(false);
  const { pushToast } = useToast();

  async function handleCopy(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      pushToast(label, "success");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      pushToast("Clipboard blocked by browser.", "error");
    }
  }

  const toneClasses =
    tone === "dark"
      ? "text-vault-muted hover:text-white hover:bg-white/10"
      : "text-muted hover:text-ink hover:bg-[#e7efeb]";

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={`Copy ${value}`}
      aria-label={`Copy ${value}`}
      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-cobalt ${toneClasses} ${className}`}
    >
      {displayText && <span>{displayText}</span>}
      {copied ? (
        <Check size={13} weight="bold" className={tone === "dark" ? "text-vault-mint" : "text-brand-emerald"} />
      ) : (
        <Copy size={13} weight="regular" />
      )}
    </button>
  );
}
