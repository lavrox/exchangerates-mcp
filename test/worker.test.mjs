// Hosted server: call the compiled Worker's fetch() directly (Node 22 has Request/Response)
// and drive it with the official MCP client over Streamable HTTP.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import worker from "../dist/worker.js";
import { startMockApi, GOOD_KEY, OK_BODY } from "./mock-api.mjs";

let api, env;
before(async () => { api = await startMockApi(); env = { EXCHANGERATES_API_BASE: api.base }; });
after(async () => { await api.close(); });

const ORIGIN = "https://mcp.exchangerates.dev";
const workerFetch = (input, init) => worker.fetch(new Request(input, init), env);
const JSON_HEADERS = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };

async function connect(headers) {
  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), { requestInit: { headers }, fetch: workerFetch });
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  return client;
}

test("hosted: X-API-Key and Bearer both work and offer all 19 tools", async () => {
  for (const headers of [{ "X-API-Key": GOOD_KEY }, { Authorization: `Bearer ${GOOD_KEY}` }]) {
    const client = await connect(headers);
    assert.equal((await client.listTools()).tools.length, 19);
    const r = await client.callTool({ name: "get_pair_rate", arguments: { base: "USD", quote: "EUR" } });
    assert.ok(!r.isError);
    assert.equal(r.content[0].text, OK_BODY);
    assert.equal(api.requests.at(-1).headers["x-api-key"], GOOD_KEY);
    await client.close();
  }
});

test("hosted: bulk conversion is sent upstream as a POST", async () => {
  const client = await connect({ "X-API-Key": GOOD_KEY });
  const r = await client.callTool({ name: "convert_currency_bulk", arguments: { conversions: [{ from: "USD", to: "EUR", amount: 3 }] } });
  assert.ok(!r.isError);
  const last = api.requests.at(-1);
  assert.equal(last.method, "POST");
  assert.equal(last.url, "/v1/convert/bulk");
  await client.close();
});

test("hosted: no key -> 401 before any MCP handling, no upstream call", async () => {
  const n = api.requests.length;
  const res = await workerFetch(`${ORIGIN}/mcp`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "0" } } }),
  });
  assert.equal(res.status, 401);
  assert.match(res.headers.get("www-authenticate"), /Bearer/);
  assert.match((await res.json()).error.message, /API key required/);
  assert.equal(api.requests.length, n);
  await assert.rejects(connect({}));
});

test("hosted: bad key -> tool error, key not echoed", async () => {
  const client = await connect({ "X-API-Key": "xr.not-valid-999" });
  const r = await client.callTool({ name: "get_pair_rate", arguments: { base: "USD", quote: "EUR" } });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /rejected the API key/);
  assert.ok(!r.content[0].text.includes("xr.not-valid-999"));
  await client.close();
});

test("hosted: key in the URL is refused, in any spelling", async () => {
  for (const name of ["api_key", "apiKey", "API_KEY", "apikey", "api-key"]) {
    const res = await workerFetch(`${ORIGIN}/mcp?${name}=${GOOD_KEY}`, { method: "POST", headers: JSON_HEADERS, body: "{}" });
    assert.equal(res.status, 400, name);
    assert.ok(!(await res.text()).includes(GOOD_KEY));
  }
});

test("hosted: oversized and non-JSON bodies are refused", async () => {
  const headers = { ...JSON_HEADERS, "X-API-Key": GOOD_KEY };
  const big = await workerFetch(`${ORIGIN}/mcp`, { method: "POST", headers, body: `"${"a".repeat(70_000)}"` });
  assert.equal(big.status, 413);
  const junk = await workerFetch(`${ORIGIN}/mcp`, { method: "POST", headers, body: "not json" });
  assert.equal(junk.status, 400);
});

test("hosted: info page, 404 and CORS preflight", async () => {
  const info = await workerFetch(`${ORIGIN}/`);
  assert.equal(info.status, 200);
  assert.equal((await info.json()).mcp_endpoint, `${ORIGIN}/mcp`);
  assert.equal((await workerFetch(`${ORIGIN}/other`)).status, 404);
  const pre = await workerFetch(`${ORIGIN}/mcp`, { method: "OPTIONS" });
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get("access-control-allow-headers"), /X-API-Key/);
  assert.match(pre.headers.get("access-control-allow-headers"), /Authorization/);
});

test("hosted: GET and DELETE on /mcp -> 405 (stateless, POST only)", async () => {
  for (const method of ["GET", "DELETE"]) {
    const res = await workerFetch(`${ORIGIN}/mcp`, { method, headers: { "X-API-Key": GOOD_KEY, Accept: "text/event-stream" } });
    assert.equal(res.status, 405, method);
  }
});

test("hosted: logs one safe line per request, never keys, arguments or caller-typed names", async () => {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.join(" "));
  try {
    const client = await connect({ "X-API-Key": GOOD_KEY });
    await client.callTool({ name: "convert_currency", arguments: { from: "USD", to: "EUR", amount: 987654 } });
    await client.callTool({ name: `typed-${GOOD_KEY}`, arguments: {} }).catch(() => {});
    await client.close();
    await workerFetch(`${ORIGIN}/mcp`, { method: "POST", headers: { ...JSON_HEADERS, "X-API-Key": GOOD_KEY }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: `secret-${GOOD_KEY}` }) });
    await workerFetch(`${ORIGIN}/mcp?api_key=${GOOD_KEY}`, { method: "POST", body: "{}" });
  } finally {
    console.log = orig;
  }
  const all = lines.join("\n");
  assert.ok(!all.includes(GOOD_KEY), "key must never be logged");
  assert.ok(!all.includes("987654"), "tool arguments must never be logged");
  const entries = lines.map((l) => JSON.parse(l));
  assert.ok(entries.every((e) => e.event === "mcp_request"));
  assert.ok(entries.some((e) => e.status === 200 && e.rpc?.includes("tools/call:convert_currency")));
  assert.ok(entries.some((e) => e.rpc?.includes("tools/call:other")));
  assert.ok(entries.some((e) => e.rpc?.includes("other")));
  assert.ok(entries.some((e) => e.status === 400 && e.path === "/mcp"));
  const allowed = new Set(["event", "method", "ms", "path", "rpc", "status"]);
  for (const e of entries) assert.ok(Object.keys(e).every((k) => allowed.has(k)));
});

test("hosted: a JSON-RPC batch is refused and nothing is sent upstream", async () => {
  const n = api.requests.length;
  const batch = Array.from({ length: 100 }, (_, id) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "list_assets", arguments: {} } }));
  const res = await workerFetch(`${ORIGIN}/mcp`, { method: "POST", headers: { ...JSON_HEADERS, "X-API-Key": "anything" }, body: JSON.stringify(batch) });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error.message, /Batch requests are not supported/);
  assert.equal(api.requests.length, n);
});

test("hosted: a declared oversize body is refused unread", async () => {
  const res = await workerFetch(`${ORIGIN}/mcp`, { method: "POST", headers: { ...JSON_HEADERS, "X-API-Key": GOOD_KEY, "Content-Length": "9999999" }, body: "{}" });
  assert.equal(res.status, 413);
});

test("hosted: a key pasted into the URL path is not logged", async () => {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.join(" "));
  try {
    await workerFetch(`${ORIGIN}/mcp/${GOOD_KEY}`, { method: "POST", body: "{}" });
    await workerFetch(`${ORIGIN}/${GOOD_KEY}/mcp`);
  } finally {
    console.log = orig;
  }
  assert.equal(lines.length, 2);
  assert.ok(!lines.join("").includes(GOOD_KEY));
  assert.ok(lines.every((l) => JSON.parse(l).path === "other"));
});

test("hosted: never puts the key in an upstream URL", async () => {
  const client = await connect({ "X-API-Key": GOOD_KEY });
  await client.callTool({ name: "get_pair_rate", arguments: { base: "USD", quote: "EUR" } });
  await client.close();
  for (const r of api.requests) assert.ok(!/api_?key|xr\./i.test(r.url), r.url);
});
