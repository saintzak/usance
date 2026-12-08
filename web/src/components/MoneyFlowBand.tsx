"use client";

import { ArrowRight, Bank, CheckCircle, FileText, Vault } from "@phosphor-icons/react";

const STAGES = [
  {
    num: "1",
    title: "Buyer Signs Once",
    detail: "100% tUSD8 stays liquid in wallet",
    Icon: FileText,
    iconBg: "bg-[#e3f5ee] text-[#0b6b4f] border-[#c2e4d6]",
  },
  {
    num: "2",
    title: "ERC-721 Minted",
    detail: "Gasless relayer mints to supplier",
    Icon: CheckCircle,
    iconBg: "bg-[#e3f5ee] text-[#0f8a5f] border-[#c2e4d6]",
  },
  {
    num: "3",
    title: "Factored at 97%",
    detail: "Desk buys under EIP-2612 cap",
    Icon: Vault,
    iconBg: "bg-[#e8eefd] text-[#2443b8] border-[#ccd7f7]",
  },
  {
    num: "4",
    title: "Settled at Due Date",
    detail: "100% pulled to current holder",
    Icon: Bank,
    iconBg: "bg-[#fdf3df] text-[#9a6b19] border-[#ebd7ad]",
  },
];

export function MoneyFlowBand() {
  return (
    <section
      aria-label="How Usance trade bills work"
      className="rounded-2xl border border-hairline bg-surface px-4 py-4 shadow-[var(--shadow-card)] sm:px-6"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:flex lg:items-center lg:justify-between lg:gap-2">
        {STAGES.map((stage, idx) => {
          const Icon = stage.Icon;
          return (
            <div key={stage.num} className="flex items-center gap-3 lg:flex-1">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${stage.iconBg}`}
                >
                  <Icon size={18} weight="duotone" />
                </span>
                <div className="min-w-0">
                  <p className="truncate font-display text-[13px] font-bold tracking-[-0.01em] text-ink">
                    {stage.num}. {stage.title}
                  </p>
                  <p className="truncate text-[11.5px] text-muted">{stage.detail}</p>
                </div>
              </div>
              {idx < STAGES.length - 1 && (
                <ArrowRight size={15} weight="bold" className="hidden shrink-0 text-[#7d948b] lg:block" />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
