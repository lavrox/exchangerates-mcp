// Live test against the real API: all 19 tools, through the LOCAL (stdio) server, or through a
// hosted server when MCP_URL is set (e.g. MCP_URL=https://mcp.exchangerates.dev/mcp).
// Usage: EXCHANGERATES_API_KEY=<your key> npm run test:live
// Spends about 20 requests from that key's daily quota. Never prints the key or any rate.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const key = process.env.EXCHANGERATES_API_KEY?.trim();
if (!key) { console.error("Set EXCHANGERATES_API_KEY first."); process.exit(2); }
const url = process.env.MCP_URL?.trim();

async function connect(apiKey) {
  const client = new Client({ name: "live-test", version: "0" });
  await client.connect(
    url
      ? new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { "X-API-Key": apiKey } } })
      : new StdioClientTransport({ command: process.execPath, args: ["dist/stdio.js"], env: { PATH: process.env.PATH, EXCHANGERATES_API_KEY: apiKey } }),
  );
  return client;
}
const clean = (s) => String(s).replaceAll(key, "<key>").slice(0, 300);
const out = [];
const check = async (name, fn) => {
  try { out.push(`PASS ${name}${(await fn()) ?? ""}`); } catch (e) { out.push(`FAIL ${name}: ${clean(e.message)}`); }
};

const day = (offset) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
const start = day(10), end = day(3);
const CALLS = [
  ["list_assets", {}],
  ["list_currencies", { status: "active" }],
  ["get_latest_rates", { base: "USD", symbols: ["EUR", "GBP"] }],
  ["get_live_rates", { base: "USD", symbols: ["EUR"] }],
  ["get_pair_rate", { base: "USD", quote: "EUR" }],
  ["get_historical_rates", { base: "USD", date: "2020-01-02", symbols: ["EUR"] }],
  ["get_rate_timeseries", { base: "USD", symbols: ["EUR"], start_date: start, end_date: end }],
  ["get_rate_fluctuation", { base: "USD", symbols: ["EUR"], start_date: start, end_date: end }],
  ["convert_currency", { from: "USD", to: "EUR", amount: 100 }],
  ["convert_currency_bulk", { conversions: [{ from: "USD", to: "EUR", amount: 5 }, { from: "USD", to: "ZZZ", amount: 5 }] }],
  ["list_crypto_assets", {}],
  ["get_latest_crypto_prices", { quote: "USD", symbols: ["BTC"] }],
  ["get_live_crypto_prices", { quote: "USD", symbols: ["BTC"] }],
  ["get_crypto_pair", { asset: "BTC", quote: "USD" }],
  ["get_historical_crypto_price", { asset: "BTC", quote: "USD", date: end }],
  ["get_crypto_timeseries", { asset: "BTC", quote: "USD", start_date: start, end_date: end }],
  ["get_crypto_fluctuation", { quote: "USD", symbols: ["BTC"], start_date: start, end_date: end }],
  ["convert_crypto", { asset: "BTC", quote: "USD", amount: 0.00000001 }],
  ["convert_crypto_bulk", { conversions: [{ asset: "BTC", quote: "USD", amount: 1 }], date: end }],
];

const c = await connect(key);
await check("19 tools listed", async () => {
  const n = (await c.listTools()).tools.length;
  if (n !== 19) throw new Error(`${n} tools`);
});
for (const [name, args] of CALLS) {
  await check(name, async () => {
    const r = await c.callTool({ name, arguments: args });
    if (r.isError) throw new Error(r.content[0].text);
    const body = JSON.parse(r.content[0].text);
    if (body.success !== true || !body.data) throw new Error("unexpected shape");
    return ` (${r.content[0].text.length} characters)`;
  });
}
await check("an unsupported code gives the API's error code", async () => {
  const r = await c.callTool({ name: "get_pair_rate", arguments: { base: "USD", quote: "ZZZ" } });
  if (!r.isError) throw new Error("expected an error");
  return ` (${clean(r.content[0].text)})`;
});
await c.close();

const bad = await connect("invalid-key-for-testing");
await check("bad key -> clear error", async () => {
  const r = await bad.callTool({ name: "get_pair_rate", arguments: { base: "USD", quote: "EUR" } });
  if (!r.isError || !/rejected the API key/.test(r.content[0].text)) throw new Error(r.content[0].text);
  return ` (${r.content[0].text})`;
});
await bad.close();

console.log(out.join("\n"));
process.exit(out.some((l) => l.startsWith("FAIL")) ? 1 : 0);
