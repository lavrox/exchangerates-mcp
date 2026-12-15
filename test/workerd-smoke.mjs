// Runs the Worker in the real Cloudflare runtime (workerd, via `wrangler dev --local`)
// against the local mock API, then drives it with the official MCP client.
// Usage: npm run test:workerd   (no Cloudflare account needed; nothing is deployed)
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startMockApi, GOOD_KEY, OK_BODY } from "./mock-api.mjs";
import { OPERATIONS } from "./operations.mjs";

const PORT = 8798;
try {
  await fetch(`http://127.0.0.1:${PORT}/`);
  console.error(`Port ${PORT} is already in use (a stale wrangler dev?). Stop it and retry.`);
  process.exit(1);
} catch { /* port free */ }
const api = await startMockApi();
const dev = spawn("npx", ["wrangler", "dev", "--local", "--port", String(PORT), "--ip", "127.0.0.1", "--var", `EXCHANGERATES_API_BASE:${api.base}`], {
  env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  stdio: ["ignore", "pipe", "pipe"],
  detached: true, // own process group, so cleanup kills npx, wrangler AND workerd
});
const stopDev = () => { try { process.kill(-dev.pid, "SIGTERM"); } catch {} };
process.on("exit", stopDev);
let log = "";
dev.stdout.on("data", (d) => (log += d));
dev.stderr.on("data", (d) => (log += d));

const base = `http://127.0.0.1:${PORT}`;
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`PASS ${name}`); } catch (e) { results.push(`FAIL ${name}: ${e.message}`); }
};

try {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${base}/`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }

  // wrangler dev rewrites the host to the configured route, so check the path only.
  await check("info page", async () => assert.match((await (await fetch(`${base}/`)).json()).mcp_endpoint, /\/mcp$/));
  await check("no key -> 401", async () => {
    const r = await fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{}" });
    assert.equal(r.status, 401);
  });
  for (const [label, headers] of [["X-API-Key", { "X-API-Key": GOOD_KEY }], ["Bearer", { Authorization: `Bearer ${GOOD_KEY}` }]]) {
    await check(`${label}: initialize, list 19 tools, call every one`, async () => {
      const client = new Client({ name: "smoke", version: "0" });
      await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers } }));
      assert.equal((await client.listTools()).tools.length, 19);
      for (const o of OPERATIONS) {
        const r = await client.callTool({ name: o.tool, arguments: o.args });
        assert.ok(!r.isError, `${o.tool}: ${r.content?.[0]?.text}`);
        assert.equal(r.content[0].text, OK_BODY, o.tool);
        assert.equal(api.requests.at(-1).url, o.url, o.tool);
      }
      await client.close();
    });
  }
  await check("bad key -> tool error", async () => {
    const client = new Client({ name: "smoke", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { "X-API-Key": "xr.bad" } } }));
    const r = await client.callTool({ name: "list_assets", arguments: {} });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /rejected the API key/);
    await client.close();
  });
  await check("redirect not followed", async () => {
    const client = new Client({ name: "smoke", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { "X-API-Key": GOOD_KEY } } }));
    const r = await client.callTool({ name: "get_pair_rate", arguments: { base: "USD", quote: "QQC" } });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /HTTP 302/);
    await client.close();
  });
  await check("key never in an upstream URL, always in X-API-Key", async () => {
    assert.ok(api.requests.length > 0);
    for (const r of api.requests) {
      assert.ok(!/api_?key|xr\./i.test(r.url), r.url);
      assert.ok(r.headers["x-api-key"]);
    }
  });
  await check("key never in wrangler's console output", async () => assert.ok(!log.includes(GOOD_KEY)));
} finally {
  stopDev();
  await api.close();
}
console.log(results.join("\n"));
if (results.some((r) => r.startsWith("FAIL"))) { console.log(log.slice(-3000)); process.exit(1); }
