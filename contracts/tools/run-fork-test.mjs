#!/usr/bin/env node
// Runs Hardhat fork tests through a local HTTP/1.1 bridge to avoid EDR HTTP/2 transport retries against public RPCs.
import http from "node:http";
import { spawn } from "node:child_process";

const upstreamUrl = process.env.AEVUM_RPC_URL || "https://rpc-test.qday.info";

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", async () => {
    try {
      const upstream = await fetch(upstreamUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      const text = await upstream.text();
      res.writeHead(upstream.status, { "content-type": "application/json" });
      res.end(text);
    } catch (err) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    }
  });
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const proxyUrl = `http://127.0.0.1:${port}`;

const cmd = process.platform === "win32" ? "npx.cmd" : "npx";
const child = spawn(cmd, ["hardhat", "test", "test/fork/AevumFork.test.ts"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: {
    ...process.env,
    FORK: "1",
    AEVUM_RPC_URL: proxyUrl,
  },
});

child.on("exit", (code) => {
  server.close(() => process.exit(code ?? 1));
});
