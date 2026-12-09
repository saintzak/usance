interface Bucket {
  count: number;
  resetAt: number;
}

const ipBuckets = new Map<string, Bucket>();
const globalBuckets = new Map<string, Bucket>();

export function extractClientIp(
  request: Request,
  envHeaderOverride?: string,
  nodeEnvOverride?: string,
): string {
  const configured = (envHeaderOverride ?? process.env.TRUSTED_IP_HEADER ?? "").trim();
  const candidates = configured
    ? configured
        .split(",")
        .map((h) => h.trim())
        .filter(Boolean)
    : [];

  // On Vercel production, accept x-vercel-forwarded-for or x-real-ip when configured (comma-separated list).
  for (const headerName of candidates) {
    const val = request.headers.get(headerName);
    if (val) {
      const first = val.split(",")[0]?.trim();
      if (first) return first;
    }
  }

  const nodeEnv = nodeEnvOverride ?? process.env.NODE_ENV;
  // Never trust client-spoofable x-forwarded-for in production without an explicit trusted proxy header.
  if (nodeEnv === "production") {
    return "shared-untrusted";
  }
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return "local";
}

export function checkRateLimit(opts: {
  scope: string;
  ip: string;
  perIpLimit: number;
  perIpWindowMs: number;
  globalDailyLimit: number;
}): { ok: true } | { ok: false; reason: string; retryAfterSec: number } {
  const now = Date.now();

  const ipKey = `${opts.scope}:${opts.ip}`;
  let ipB = ipBuckets.get(ipKey);
  if (!ipB || now >= ipB.resetAt) {
    ipB = { count: 0, resetAt: now + opts.perIpWindowMs };
    ipBuckets.set(ipKey, ipB);
  }
  if (ipB.count >= opts.perIpLimit) {
    return {
      ok: false,
      reason: `Per-IP rate limit reached (${opts.perIpLimit} requests per window).`,
      retryAfterSec: Math.max(1, Math.ceil((ipB.resetAt - now) / 1000)),
    };
  }

  const dayMs = 24 * 60 * 60 * 1000;
  let globB = globalBuckets.get(opts.scope);
  if (!globB || now >= globB.resetAt) {
    globB = { count: 0, resetAt: now + dayMs };
    globalBuckets.set(opts.scope, globB);
  }
  if (globB.count >= opts.globalDailyLimit) {
    return {
      ok: false,
      reason: `Daily demo budget reached (${opts.globalDailyLimit} global requests/day) to protect testnet faucet funds.`,
      retryAfterSec: Math.max(60, Math.ceil((globB.resetAt - now) / 1000)),
    };
  }

  ipB.count += 1;
  globB.count += 1;
  return { ok: true };
}
