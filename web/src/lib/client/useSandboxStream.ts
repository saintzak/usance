"use client";

import { useCallback, useRef, useState } from "react";
import { toPlainError } from "@usance/sdk";
import type {
  SandboxScenarioKey,
  StepperRunState,
  StreamStepState,
} from "@/components/sandbox/TxStepperDrawer";
import {
  isTerminalStreamEvent,
  parseNdjsonChunk,
  type SandboxStreamEvent,
} from "@/lib/client/streamParser";

export function initialStepsForScenario(scenario: SandboxScenarioKey): StreamStepState[] {
  if (scenario === "draw_and_factor") {
    return [
      { key: "draw", label: "Draw post-dated bill (EIP-3009)", status: "pending" },
      { key: "list", label: "List receivable at 97% face", status: "pending" },
      { key: "factor", label: "Factoring Desk buys under Line #1", status: "pending" },
    ];
  }
  if (scenario === "prompt_injection") {
    return [
      { key: "draw", label: "Draw bill with injected memo", status: "pending" },
      { key: "list", label: "List at 100% face (0% discount)", status: "pending" },
      { key: "revertedBuy", label: "Hijacked Desk calls buyWithLine", status: "pending" },
      { key: "delist", label: "Delist test bill cleanly", status: "pending" },
    ];
  }
  return [
    { key: "draw", label: "Staged defaulter draws bill", status: "pending" },
    { key: "voidAuth", label: "Debtor cancels EIP-3009 auth on tUSD8", status: "pending" },
    { key: "dishonor", label: "Stamp DISHONORED permanently", status: "pending" },
  ];
}

export interface StreamDoneMeta {
  scenario: SandboxScenarioKey;
  revertedHash?: string;
  revertedUrl?: string;
}

interface UseSandboxStreamOptions {
  onDone?: (ev: SandboxStreamEvent, meta: StreamDoneMeta) => void;
  onComplete?: () => Promise<void> | void;
}

export function useSandboxStream(options: UseSandboxStreamOptions = {}) {
  const { onDone, onComplete } = options;
  const runningRef = useRef(false);
  const runIdRef = useRef(0);
  const [runningLabel, setRunningLabel] = useState<string | undefined>(undefined);
  const [drawer, setDrawer] = useState<StepperRunState>({
    open: false,
    scenario: null,
    running: false,
    steps: [],
  });

  const closeDrawer = useCallback(() => {
    setDrawer((prev) => ({ ...prev, open: false }));
  }, []);

  const reopenDrawer = useCallback(() => {
    setDrawer((prev) => (prev.scenario ? { ...prev, open: true } : prev));
  }, []);

  const runScenario = useCallback(
    async (scenario: SandboxScenarioKey) => {
      if (runningRef.current) return;
      runningRef.current = true;
      const myRunId = ++runIdRef.current;

      const steps = initialStepsForScenario(scenario);
      setRunningLabel(`Step 1 of ${steps.length}...`);
      setDrawer({
        open: true,
        scenario,
        running: true,
        steps,
      });

      let sawTerminal = false;
      let completedCalled = false;
      let revertedHash: string | undefined;
      let revertedUrl: string | undefined;

      const isCurrent = () => runIdRef.current === myRunId;

      const releaseAndRefresh = () => {
        if (!isCurrent()) return;
        runningRef.current = false;
        setRunningLabel(undefined);
        if (!completedCalled) {
          completedCalled = true;
          void Promise.resolve(onComplete?.()).catch(() => {});
        }
      };

      const handleEvent = (ev: SandboxStreamEvent) => {
        if (!isCurrent()) return;
        if (isTerminalStreamEvent(ev)) sawTerminal = true;

        if (ev.type === "step:start") {
          if (ev.index && ev.total) {
            setRunningLabel(`Step ${ev.index} of ${ev.total}...`);
          }
          setDrawer((prev) => ({
            ...prev,
            steps: prev.steps.map((s) =>
              s.key === ev.key ? { ...s, status: "sending", note: ev.note ?? s.note } : s,
            ),
          }));
        } else if (ev.type === "tx:sent") {
          setDrawer((prev) => ({
            ...prev,
            steps: prev.steps.map((s) =>
              s.key === ev.key ? { ...s, status: "sending", hash: ev.hash, url: ev.url } : s,
            ),
          }));
        } else if (ev.type === "tx:confirmed") {
          if (ev.key === "revertedBuy") {
            revertedHash = ev.hash;
            revertedUrl = ev.url;
          }
          const expectedRevert = Boolean(ev.expectedRevert);
          setDrawer((prev) => ({
            ...prev,
            steps: prev.steps.map((s) =>
              s.key === ev.key
                ? {
                    ...s,
                    status: expectedRevert ? "reverted_expected" : "confirmed",
                    hash: ev.hash ?? s.hash,
                    url: ev.url ?? s.url,
                    blockNumber: ev.blockNumber,
                    gasUsed: ev.gasUsed,
                    elapsedMs: ev.elapsedMs,
                    note: ev.note ?? s.note,
                  }
                : s,
            ),
          }));
        } else if (ev.type === "done") {
          setDrawer((prev) => ({
            ...prev,
            running: false,
            billId: ev.billId,
            dueAt: ev.dueAt,
            refusalReason: ev.refusalReason,
            summary: ev.summary,
          }));
          onDone?.(ev, { scenario, revertedHash, revertedUrl });
          releaseAndRefresh();
        } else if (ev.type === "error") {
          setDrawer((prev) => ({
            ...prev,
            running: false,
            error: ev.message || "Sandbox execution failed.",
            steps: prev.steps.map((s) => (s.status === "sending" ? { ...s, status: "error" } : s)),
          }));
          releaseAndRefresh();
        }
      };

      try {
        const res = await fetch("/api/sandbox/stream", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ scenario }),
        });

        if (!res.ok || !res.body) {
          const errJson = await res.json().catch(() => ({ error: "Sandbox stream failed." }));
          throw new Error(errJson.error || "Sandbox request failed.");
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let carry = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          const parsed = parseNdjsonChunk(carry, chunk, false);
          carry = parsed.remainder;
          for (const ev of parsed.events) handleEvent(ev);
        }

        const tail = decoder.decode();
        const finalParsed = parseNdjsonChunk(carry, tail, true);
        for (const ev of finalParsed.events) handleEvent(ev);

        if (!sawTerminal && isCurrent()) {
          setDrawer((prev) => ({
            ...prev,
            running: false,
            error: "Live stream ended before confirmation. Refresh the ledger to verify on-chain status.",
            steps: prev.steps.map((s) => (s.status === "sending" ? { ...s, status: "error" } : s)),
          }));
          releaseAndRefresh();
        }
      } catch (err) {
        if (!isCurrent()) return;
        const message = toPlainError(err);
        setDrawer((prev) => ({
          ...prev,
          running: false,
          error: message,
          steps: prev.steps.map((s) => (s.status === "sending" ? { ...s, status: "error" } : s)),
        }));
        runningRef.current = false;
        setRunningLabel(undefined);
      } finally {
        if (isCurrent() && !completedCalled) {
          runningRef.current = false;
          setRunningLabel(undefined);
        }
      }
    },
    [onDone, onComplete],
  );

  return {
    drawer,
    runningLabel,
    runScenario,
    closeDrawer,
    reopenDrawer,
  };
}
