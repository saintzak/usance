"use client";

import { ArrowCounterClockwise, WarningCircle } from "@phosphor-icons/react";
import { Button, LinkButton } from "@/components/ui/Button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
      <div className="bezel-shell">
        <div className="bezel-core space-y-4 p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#fceae8] text-[#c2321f]">
            <WarningCircle size={26} weight="duotone" />
          </div>
          <h1 className="font-display text-2xl font-extrabold tracking-[-0.02em] text-ink">
            Unable to sync live Aevum state
          </h1>
          <p className="mx-auto max-w-md text-sm text-muted">
            {error.message || "A temporary RPC or network error occurred while reading Aevum Testnet."}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Button
              type="button"
              variant="primary-workspace"
              size="md"
              leadingIcon={<ArrowCounterClockwise size={14} weight="bold" />}
              onClick={reset}
            >
              Retry Sync
            </Button>
            <LinkButton href="/" variant="secondary-workspace" size="md">
              Back to Ledger
            </LinkButton>
          </div>
        </div>
      </div>
    </div>
  );
}
