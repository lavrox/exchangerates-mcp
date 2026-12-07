// Local package: spawn dist/stdio.js and drive it with the official MCP client over stdio.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ApiClient, plainDecimal } from "../dist/api.js";
import { startMockApi, GOOD_KEY, OK_BODY } from "./mock-api.mjs";
import { OPERATIONS } from "./operations.mjs";

let api;
before(async () => { api = await startMockApi(); });
after(async () => { await api.close(); });

async function connect(key = GOOD_KEY) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/stdio.js"],
    env: { PATH: process.env.PATH, EXCHANGERATES_API_KEY: key, EXCHANGERATES_API_BASE: api.base },
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (d) => { stderr += d; });
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  return { client, stderr: () => stderr };
}

const text = (r) => r.content[0].text;
const pair = (base, quote) => ({ name: "get_pair_rate", arguments: { base, quote } });

test("local: exactly one tool per API operation, all read-only", async () => {
  const { client } = await connect();
  const { tools } = await client.listTools();
  assert.equal(OPERATIONS.length, 19);
  assert.deepEqual(tools.map((t) => t.name).sort(), OPERATIONS.map((o) => o.tool).sort());
  for (const t of tools) {
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.match(t.title, /^exchangerates\.dev: /);
    assert.ok(t.description.length > 20, t.name);
  }
  await client.close();
});

test("local: no tool text claims real-time or cheapest; live tools state the delay", async () => {
  const { client } = await connect();
  const { tools } = await client.listTools();
  const instructions = client.getInstructions();
  assert.match(instructions, /do not call any result real-time/);
  assert.match(instructions, /delayed 5 seconds/);
  for (const t of tools) assert.ok(!/real[- ]?time|cheapest/i.test(JSON.stringify(t)), t.name);
  for (const name of ["get_live_rates", "get_live_crypto_prices"]) {
    assert.match(tools.find((t) => t.name === name).description, /delayed 5 seconds/);
  }
  await client.close();
});

test("local: every tool produces the documented upstream request, key only in the header", async () => {
  const { client, stderr } = await connect();
  for (const o of OPERATIONS) {
    const r = await client.callTool({ name: o.tool, arguments: o.args });
    assert.ok(!r.isError, `${o.tool}: ${text(r)}`);
    const last = api.requests.at(-1);
    assert.equal(last.method, o.op.split(" ")[0], o.tool);
    assert.equal(last.url, o.url, o.tool);
    assert.equal(last.headers["x-api-key"], GOOD_KEY);
    assert.match(last.headers["user-agent"], /^exchangerates-mcp\//);
    if (o.body) assert.deepEqual(JSON.parse(last.body), o.body, o.tool);
    else assert.equal(last.body, "");
  }
  await client.close();
  assert.ok(!stderr().includes(GOOD_KEY));
});

test("local: the API body is passed through byte for byte, with one attribution line", async () => {
  const { client } = await connect();
  const r = await client.callTool(pair("USD", "EUR"));
  assert.equal(text(r), OK_BODY);
  assert.equal(r.content.length, 2);
  assert.equal(r.content[1].text, "Data source: exchangerates.dev (https://exchangerates.dev)");
  await client.close();
});

test("local: invalid input is rejected without calling the API", async () => {
  const { client } = await connect();
  const n = api.requests.length;
  const bad = [
    pair("US", "EUR"),
    pair("../..", "EUR"),
    pair("USD", "EUR?api_key=x"),
    { name: "get_crypto_pair", arguments: { asset: "..", quote: "USD" } },
    { name: "get_crypto_pair", arguments: { asset: "BTC/../x", quote: "USD" } },
    { name: "get_historical_rates", arguments: { base: "USD", date: "2020-1-2" } },
    { name: "convert_currency", arguments: { from: "USD", to: "EUR", amount: 0 } },
    { name: "convert_currency", arguments: { from: "USD", to: "EUR", amount: -5 } },
    { name: "get_rate_timeseries", arguments: { base: "USD", start_date: "2026-01-01", end_date: "2026-01-31" } },
    { name: "get_latest_rates", arguments: { base: "USD", decimal_places: 19 } },
    { name: "get_rate_fluctuation", arguments: { base: "USD", symbols: Array(11).fill("EUR"), start_date: "2026-01-01", end_date: "2026-01-31" } },
    { name: "convert_currency_bulk", arguments: { conversions: Array(101).fill({ from: "USD", to: "EUR", amount: 1 }) } },
    { name: "convert_crypto_bulk", arguments: { conversions: [] } },
  ];
  for (const call of bad) {
    const r = await client.callTool(call).catch((e) => ({ isError: true, content: [{ text: e.message }] }));
    assert.equal(r.isError, true, JSON.stringify(call).slice(0, 120));
  }
  assert.equal(api.requests.length, n);
  await client.close();
});

test("local: API errors are reported with their code and message, without attribution", async () => {
  const { client } = await connect();
  const limited = await client.callTool(pair("USD", "QQA"));
  assert.equal(limited.isError, true);
  assert.match(text(limited), /limit reached \(rate_limit_exceeded: Burst rate limit exceeded/);
  assert.equal(limited.content.length, 1);
  const unsupported = await client.callTool(pair("USD", "QQB"));
  assert.match(text(unsupported), /HTTP 400\) live_rate_not_supported/);
  const down = await client.callTool(pair("USD", "QQE"));
  assert.match(text(down), /server error \(HTTP 503\)/);
  const html = await client.callTool(pair("USD", "QQD"));
  assert.equal(html.isError, true);
  assert.match(text(html), /unexpected response/);
  await client.close();
});

test("local: a redirect is not followed (the key header must not travel)", async () => {
  const { client } = await connect();
  const r = await client.callTool(pair("USD", "QQC"));
  assert.equal(r.isError, true);
  assert.match(text(r), /HTTP 302/);
  await client.close();
});

test("local: a rejected key is reported without echoing it", async () => {
  const badKey = "xr.wrong-key-123456";
  const { client } = await connect(badKey);
  const r = await client.callTool(pair("USD", "EUR"));
  assert.equal(r.isError, true);
  assert.match(text(r), /rejected the API key \(invalid_api_key/);
  assert.ok(!text(r).includes(badKey), "the mock echoes the key; the server must redact it");
  await client.close();
});

test("local: never puts the key in a URL", async () => {
  const { client } = await connect();
  await client.callTool(pair("USD", "EUR"));
  await client.close();
  for (const r of api.requests) assert.ok(!/api_?key|xr\./i.test(r.url), r.url);
});

test("a key echoed across the message cut-off is removed whole", async () => {
  const key = "xr.secret-key-ABCDEFGH-0123456789";
  const echo = async () => new Response(JSON.stringify({ success: false, error: { code: "x", message: "a".repeat(280) + key } }), { status: 400 });
  const r = await new ApiClient({ apiKey: key, fetch: echo }).request({ path: ["v1", "assets"] });
  assert.equal(r.ok, false);
  assert.ok(!r.message.includes("xr.sec"), r.message);
});

test("amounts are sent as plain decimals", () => {
  assert.equal(plainDecimal(100), "100");
  assert.equal(plainDecimal(0.1), "0.1");
  assert.equal(plainDecimal(1e-8), "0.00000001");
  assert.equal(plainDecimal(1.5e-7), "0.00000015");
  assert.equal(plainDecimal(1e21), "1000000000000000000000");
  assert.equal(plainDecimal(2.5e22), "25000000000000000000000");
});

test("local: exits with a message when EXCHANGERATES_API_KEY is missing", () => {
  const r = spawnSync(process.execPath, ["dist/stdio.js"], { env: { PATH: process.env.PATH }, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /EXCHANGERATES_API_KEY/);
  assert.equal(r.stdout, "");
});
