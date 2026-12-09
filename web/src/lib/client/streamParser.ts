export interface SandboxStreamEvent {
  type: "step:start" | "tx:sent" | "tx:confirmed" | "done" | "error";
  key?: string;
  index?: number;
  total?: number;
  label?: string;
  note?: string;
  hash?: string;
  url?: string;
  blockNumber?: number;
  gasUsed?: string;
  elapsedMs?: number;
  expectedRevert?: boolean;
  billId?: string;
  dueAt?: number;
  refusalReason?: string;
  summary?: string;
  message?: string;
}

export interface NdjsonParseResult {
  events: SandboxStreamEvent[];
  remainder: string;
  malformedLines: number;
}

export function parseNdjsonLine(raw: string): SandboxStreamEvent | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as Partial<SandboxStreamEvent>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") {
      return null;
    }
    return parsed as SandboxStreamEvent;
  } catch {
    return null;
  }
}

export function parseNdjsonChunk(
  carry: string,
  chunk: string,
  flushFinal = false,
): NdjsonParseResult {
  const combined = carry + chunk;
  const parts = combined.split("\n");
  const remainder = flushFinal ? "" : (parts.pop() ?? "");
  const events: SandboxStreamEvent[] = [];
  let malformedLines = 0;

  for (const raw of parts) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const ev = parseNdjsonLine(trimmed);
    if (ev) {
      events.push(ev);
    } else {
      malformedLines++;
    }
  }

  return { events, remainder, malformedLines };
}

export function isTerminalStreamEvent(ev: SandboxStreamEvent): boolean {
  return ev.type === "done" || ev.type === "error";
}
