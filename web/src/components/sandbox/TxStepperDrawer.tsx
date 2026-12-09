"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import {
  ArrowCounterClockwise,
  ArrowRight,
  ArrowUpRight,
  CheckCircle,
  CircleNotch,
  Clock,
  ShieldWarning,
  X,
} from "@phosphor-icons/react";
import { formatCountdown } from "@usance/sdk";
import { CopyHashButton } from "@/components/ui/CopyHashButton";
import { Button, LinkButton } from "@/components/ui/Button";

export type SandboxScenarioKey = "draw_and_factor" | "prompt_injection" | "void_and_dishonor";

export interface StreamStepState {
  key: string;
  label: string;
  status: "pending" | "sending" | "confirmed" | "reverted_expected" | "error";
  hash?: string;
  url?: string;
  blockNumber?: number;
  gasUsed?: string;
  elapsedMs?: number;
  note?: string;
}

export interface StepperRunState {
  open: boolean;
  scenario: SandboxScenarioKey | null;
  running: boolean;
  steps: StreamStepState[];
  summary?: string;
  billId?: string;
  dueAt?: number;
  refusalReason?: string;
  error?: string;
}

const SCENARIO_TITLES: Record<SandboxScenarioKey, { title: string; subtitle: string }> = {
  draw_and_factor: {
    title: "Happy Path · Draw & Factor 0.02 tUSD8",
    subtitle: "Gasless EIP-3009 draw, list at 97%, and Desk purchase under Credit Line #1.",
  },
  prompt_injection: {
    title: "Hijacked-Key Mandate Defense",
    subtitle: "Compromised Desk key attempts a 0% discount buy; EVM reverts with DiscountBelowFloor.",
  },
  void_and_dishonor: {
    title: "Void Auth & Prove Dishonor",
    subtitle: "Staged defaulter cancels EIP-3009 authorization on tUSD8; Usance stamps DISHONORED forever.",
  },
};

interface TxStepperDrawerProps {
  state: StepperRunState;
  nowSec: number;
  onClose: () => void;
  onRunAgain: (scenario: SandboxScenarioKey) => void;
}

export function TxStepperDrawer({ state, nowSec, onClose, onRunAgain }: TxStepperDrawerProps) {
  const asideRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!state.open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "Tab" && asideRef.current) {
        const focusable = asideRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previousFocusRef.current?.focus();
    };
  }, [state.open, onClose]);

  if (!state.open || !state.scenario) return null;

  const meta = SCENARIO_TITLES[state.scenario];
  const countdown = state.dueAt ? state.dueAt - nowSec : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={meta.title}>
      {/* Dim backdrop */}
      <button
        type="button"
        aria-label="Close live transaction drawer"
        onClick={onClose}
        className="fixed inset-0 bg-[#031a15]/60 transition-opacity"
      />

      {/* Sovereign Vault Emerald Drawer */}
      <aside
        ref={asideRef}
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-[#e6c77e]/30 bg-[#062C24] text-vault-text shadow-[-24px_0_60px_rgba(2,16,12,0.7)]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.1em] text-vault-mint">
              <span
                className={`h-2 w-2 rounded-full ${
                  state.running ? "animate-pulse bg-vault-mint" : state.error ? "bg-[#f28b82]" : "bg-vault-mint"
                }`}
              />
              <span>{state.running ? "Live on Aevum 44005" : state.error ? "Execution Interrupted" : "Confirmed On-Chain"}</span>
            </div>
            <h2 className="mt-1 font-display text-lg font-bold leading-snug text-white">{meta.title}</h2>
            <p className="mt-1 text-xs leading-relaxed text-vault-muted">{meta.subtitle}</p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="rounded-lg border border-white/15 bg-white/5 p-1.5 text-vault-muted transition-colors hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-vault-mint"
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        {/* Live Step Feed */}
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-5">
          {state.steps.map((step, index) => {
            const isConfirmed = step.status === "confirmed";
            const isExpectedRevert = step.status === "reverted_expected";
            const isSending = step.status === "sending";
            const isError = step.status === "error";

            const cardBorder = isExpectedRevert
              ? "border-[#e6c77e]/45 bg-[#1b2922]"
              : isError
                ? "border-[#c2321f]/55 bg-[#2a1210]"
                : isConfirmed
                  ? "border-[#84eebf]/30 bg-[#08382e]"
                  : isSending
                    ? "border-white/30 bg-[#0a4337]"
                    : "border-white/10 bg-[#05231d]/70";

            return (
              <div key={step.key} className={`rounded-xl border p-3.5 transition-colors ${cardBorder}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <span className="mt-0.5 shrink-0">
                      {isSending ? (
                        <CircleNotch size={17} weight="bold" className="animate-spin text-vault-mint" />
                      ) : isConfirmed ? (
                        <CheckCircle size={17} weight="duotone" className="text-vault-mint" />
                      ) : isExpectedRevert ? (
                        <ShieldWarning size={17} weight="duotone" className="text-[#f5c26b]" />
                      ) : isError ? (
                        <ShieldWarning size={17} weight="duotone" className="text-[#f28b82]" />
                      ) : (
                        <Clock size={17} weight="regular" className="text-vault-muted/60" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-vault-muted">
                        Step {index + 1} of {state.steps.length}
                      </p>
                      <p className="mt-0.5 text-sm font-semibold text-white">{step.label}</p>
                      {step.note && (
                        <p
                          className={`mt-1 text-xs leading-relaxed ${
                            isExpectedRevert ? "text-[#f5d799]" : isError ? "text-[#f8b4ac]" : "text-vault-muted"
                          }`}
                        >
                          {step.note}
                        </p>
                      )}
                    </div>
                  </div>
                  {step.elapsedMs !== undefined && (
                    <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] tabular-nums text-vault-muted">
                      {(step.elapsedMs / 1000).toFixed(1)}s
                    </span>
                  )}
                </div>

                {step.hash && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 font-mono text-[11px]">
                    <div className="flex items-center gap-1.5 text-[#c7e6d9]">
                      <span>{step.hash.slice(0, 10)}...{step.hash.slice(-6)}</span>
                      <CopyHashButton value={step.hash} label="Transaction hash copied" tone="dark" />
                    </div>
                    {step.url && (
                      <a
                        href={step.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-vault-mint hover:underline"
                      >
                        Explorer
                        <ArrowUpRight size={12} weight="bold" />
                      </a>
                    )}
                  </div>
                )}

                {(step.blockNumber || step.gasUsed) && (
                  <div className="mt-1.5 flex items-center gap-3 font-mono text-[10.5px] text-vault-muted">
                    {step.blockNumber && <span>Block #{step.blockNumber}</span>}
                    {step.gasUsed && <span>Gas {Number(step.gasUsed).toLocaleString()}</span>}
                  </div>
                )}
              </div>
            );
          })}

          {state.error && (
            <div role="alert" className="rounded-xl border border-[#c2321f]/50 bg-[#2d1310] p-3.5 text-xs text-[#fcd7d2]">
              {state.error}
            </div>
          )}

          {!state.running && !state.error && state.summary && (
            <div className="rounded-xl border border-[#84eebf]/35 bg-[#093e33] p-4 text-xs leading-relaxed text-[#e6f7ef]">
              <p className="font-semibold text-white">{state.summary}</p>
              {state.refusalReason && (
                <p className="mt-1.5 font-mono text-[11px] text-[#f5d799]">
                  EVM revert proof: {state.refusalReason}
                </p>
              )}
              {countdown !== null && (
                <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[#84eebf]/30 bg-[#062b23] px-2.5 py-1 font-mono text-[11px] tabular-nums text-vault-mint">
                  {countdown > 0 ? `Matures in ${formatCountdown(countdown)}` : "Ready to settle on-chain"}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="border-t border-white/10 bg-[#05231d] px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {state.billId ? (
              <LinkButton
                href={`/bill/${state.billId}`}
                variant="primary-hero"
                size="md"
                trailingIcon={<ArrowRight size={14} weight="bold" />}
                trailingCircle
                className="flex-1"
              >
                Open Bill Dossier
              </LinkButton>
            ) : (
              <Link
                href="/desk"
                onClick={onClose}
                className="text-xs font-semibold text-vault-mint underline underline-offset-4 hover:text-white"
              >
                Inspect Factoring Desk &rarr;
              </Link>
            )}

            <Button
              type="button"
              variant="secondary-hero"
              size="md"
              disabled={state.running}
              leadingIcon={<ArrowCounterClockwise size={14} weight="bold" />}
              onClick={() => state.scenario && onRunAgain(state.scenario)}
            >
              Run Again
            </Button>
          </div>
          <p className="mt-2.5 font-mono text-[10.5px] text-vault-muted">
            Every transaction appears here as it lands on Aevum 44005.
          </p>
        </div>
      </aside>
    </div>
  );
}
