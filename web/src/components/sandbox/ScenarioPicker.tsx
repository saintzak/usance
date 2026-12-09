"use client";

import { useRef, useState } from "react";
import { Check, PaperPlaneTilt, Play, ShieldCheck, Stamp } from "@phosphor-icons/react";
import { Button } from "@/components/ui/Button";
import type { SandboxScenarioKey } from "./TxStepperDrawer";

interface ScenarioMeta {
  key: SandboxScenarioKey;
  title: string;
  description: string;
  footerMeta: string;
  ctaLabel: string;
  accent: "emerald" | "cobalt" | "vermilion";
  Icon: typeof PaperPlaneTilt;
}

const SCENARIOS: ScenarioMeta[] = [
  {
    key: "draw_and_factor",
    title: "Happy Path",
    description: "Gasless EIP-3009 draw, list at 97%, Desk buys into Treasury.",
    footerMeta: "3 live txs · 0.02 tUSD8",
    ctaLabel: "Run Happy Path",
    accent: "emerald",
    Icon: PaperPlaneTilt,
  },
  {
    key: "prompt_injection",
    title: "Hijacked Key",
    description: "Compromised Desk tries 0% discount; EVM reverts on Explorer.",
    footerMeta: "Reverts DiscountBelowFloor",
    ctaLabel: "Run Mandate Test",
    accent: "cobalt",
    Icon: ShieldCheck,
  },
  {
    key: "void_and_dishonor",
    title: "Dishonor Proof",
    description: "Debtor voids EIP-3009 auth on tUSD8; stamped forever.",
    footerMeta: "3 live txs · tUSD8 cancel",
    ctaLabel: "Run Dishonor Proof",
    accent: "vermilion",
    Icon: Stamp,
  },
];

interface ScenarioPickerProps {
  sandboxEnabled: boolean;
  defaulterEnabled: boolean;
  running: boolean;
  runningLabel?: string;
  onRun: (scenario: SandboxScenarioKey) => void;
}

export function ScenarioPicker({
  sandboxEnabled,
  defaulterEnabled,
  running,
  runningLabel,
  onRun,
}: ScenarioPickerProps) {
  const [selected, setSelected] = useState<SandboxScenarioKey>("draw_and_factor");
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeScenario = SCENARIOS.find((s) => s.key === selected) ?? SCENARIOS[0];
  const isAvailable = selected === "void_and_dishonor" ? defaulterEnabled : sandboxEnabled;

  function moveSelection(nextIdx: number) {
    const next = SCENARIOS[nextIdx];
    setSelected(next.key);
    radioRefs.current[nextIdx]?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const idx = SCENARIOS.findIndex((s) => s.key === selected);
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      moveSelection((idx + 1) % SCENARIOS.length);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      moveSelection((idx - 1 + SCENARIOS.length) % SCENARIOS.length);
    } else if (e.key === "Enter" && !running && isAvailable) {
      e.preventDefault();
      onRun(selected);
    }
  }

  return (
    <div className="bezel-shell flex h-full flex-col">
      <div className="bezel-core flex flex-1 flex-col justify-between p-5 sm:p-6">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold tracking-[-0.02em] text-ink">
                Live Testnet Sandbox · Zero Wallet
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Choose a live Aevum 44005 protocol test. No faucet needed.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-elevated px-2.5 py-1 font-mono text-[11px] font-medium text-ink">
              <span
                className={`h-2 w-2 rounded-full ${sandboxEnabled ? "bg-[#0f8a5f]" : "bg-[#b76914]"}`}
              />
              {sandboxEnabled ? "Relayer ready" : "Deployment pending"}
            </span>
          </div>

          {/* 3-Card Radio Group */}
          <div
            role="radiogroup"
            aria-label="Live Testnet Sandbox Scenarios"
            onKeyDown={handleKeyDown}
            className="mt-4 grid gap-3 sm:grid-cols-3"
          >
            {SCENARIOS.map((item, idx) => {
              const isSelected = item.key === selected;
              const disabled = item.key === "void_and_dishonor" ? !defaulterEnabled : !sandboxEnabled;
              const Icon = item.Icon;

              const borderClass = isSelected
                ? item.accent === "vermilion"
                  ? "border-[#c2321f] bg-[#fffaf9] ring-1 ring-[#c2321f]/25"
                  : item.accent === "cobalt"
                    ? "border-[#2443b8] bg-[#f8faff] ring-1 ring-[#2443b8]/25"
                    : "border-[#0b6b4f] bg-[#f4fbf8] ring-1 ring-[#0b6b4f]/25"
                : item.accent === "vermilion"
                  ? "border-hairline bg-surface hover:border-[#dfb2ab]"
                  : "border-hairline bg-surface hover:border-[#9eb7ad]";

              const iconMedallion = isSelected
                ? item.accent === "vermilion"
                  ? "bg-[#c2321f] text-white"
                  : item.accent === "cobalt"
                    ? "bg-[#2443b8] text-white"
                    : "bg-[#0b6b4f] text-white"
                : item.accent === "vermilion"
                  ? "bg-[#fceae8] text-[#c2321f]"
                  : item.accent === "cobalt"
                    ? "bg-[#e8eefd] text-[#2443b8]"
                    : "bg-[#e3f5ee] text-[#0b6b4f]";

              const radioCheckClass = isSelected
                ? item.accent === "vermilion"
                  ? "border-[#c2321f] bg-[#c2321f] text-white"
                  : item.accent === "cobalt"
                    ? "border-[#2443b8] bg-[#2443b8] text-white"
                    : "border-[#0b6b4f] bg-[#0b6b4f] text-white"
                : "border-[#b9c9c2] bg-white text-transparent";

              return (
                <button
                  key={item.key}
                  ref={(el) => {
                    radioRefs.current[idx] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  disabled={disabled}
                  onClick={() => setSelected(item.key)}
                  className={`flex min-w-0 flex-col justify-between rounded-2xl border-[1.5px] p-3.5 text-left transition-all duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-cobalt disabled:cursor-not-allowed disabled:opacity-50 ${borderClass}`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors ${iconMedallion}`}
                      >
                        <Icon size={20} weight="duotone" />
                      </span>
                      <span
                        aria-hidden="true"
                        className={`flex h-5 w-5 items-center justify-center rounded-full border transition-colors ${radioCheckClass}`}
                      >
                        <Check size={11} weight="bold" />
                      </span>
                    </div>

                    <h3 className="mt-3 flex items-center gap-1.5 font-display text-[14px] font-bold text-ink">
                      {item.accent === "vermilion" && (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#c2321f]" aria-hidden="true" />
                      )}
                      <span className="truncate">{item.title}</span>
                    </h3>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{item.description}</p>
                  </div>

                  <p className="mt-3 border-t border-hairline/70 pt-2 font-mono text-[10px] text-[#5c7068]">
                    {item.footerMeta}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* 90-Second Protocol Walkthrough Strip (eliminates empty vertical space & guides judges) */}
        <div className="mt-4 rounded-xl border border-hairline bg-elevated px-4 py-3 text-[11.5px]">
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-muted">
            90-Second Judge Walkthrough · Closed 0.02 tUSD8 Loop
          </p>
          <ol className="mt-1.5 space-y-1 text-muted">
            <li>
              <strong className="font-semibold text-ink">1. Happy Path:</strong> draws gasless EIP-3009 bill, lists at
              97%, and Desk factors live (settles at 65s maturity).
            </li>
            <li>
              <strong className="font-semibold text-ink">2. Hijacked Key:</strong> broadcasts a real reverted{" "}
              <code className="font-mono text-[10.5px] text-ink">buyWithLine()</code> tx proving{" "}
              <code className="font-mono text-[10.5px] text-ink">DiscountBelowFloor</code>.
            </li>
            <li>
              <strong className="font-semibold text-ink">3. Dishonor Proof:</strong> staged defaulter cancels on tUSD8;
              contract stamps <span className="font-mono font-semibold text-[#c2321f]">DISHONORED</span> permanently.
            </li>
          </ol>
        </div>

        {/* Single Machined Run Bar */}
        <div className="mt-5 flex flex-col gap-3 border-t border-hairline pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-ink">
              {activeScenario.title} selected
            </p>
            <p className="text-[11.5px] text-muted">
              Every transaction appears live as it lands on Aevum 44005.
            </p>
          </div>

          <Button
            type="button"
            variant="primary-workspace"
            size="lg"
            disabled={!isAvailable}
            loading={running}
            loadingLabel={runningLabel || "Broadcasting..."}
            trailingIcon={<Play size={13} weight="fill" />}
            trailingCircle
            onClick={() => onRun(selected)}
            className="min-w-[196px]"
          >
            {isAvailable ? "Run on Aevum" : "Awaiting Deploy"}
          </Button>
        </div>
      </div>
    </div>
  );
}
