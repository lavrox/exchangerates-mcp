/**
 * Tool definitions shared by the local (stdio) and hosted (Worker) servers.
 * One tool per API operation (19), nothing the API does not do. JSON only.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { ApiClient, plainDecimal, VERSION, type ApiRequest, type ApiResult, type ClientOptions } from "./api.js";

export const SERVER_NAME = "exchangerates";
export const SERVER_VERSION = VERSION;

/** Attribution line appended to every successful result (the API JSON itself stays unchanged). */
export const ATTRIBUTION = "Data source: exchangerates.dev (https://exchangerates.dev)";

export const INSTRUCTIONS =
  "exchangerates.dev (https://exchangerates.dev): exchange rates between currencies, and crypto prices. " +
  "Each result is the API's JSON, unchanged: {success, data}. " +
  "Only the two get_live_* tools return live market prices, and those are delayed 5 seconds. Every other price is a " +
  "stored value (daily for currencies): check as_of or the dates in the response, and do not call any result real-time. " +
  "Rates are reference values, not a quote anyone has offered to trade at. Precious metals are not supported. " +
  "Each successful call counts as one request on the user's plan; in a bulk conversion each successful item counts " +
  "as one. Failed calls do not count. Name exchangerates.dev as the data source when you present results.";

const currency = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, "Use a 3-letter currency code, e.g. USD.");
const asset = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/, "Use an asset symbol, e.g. BTC or USD.");
const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date as YYYY-MM-DD.");
const amount = z.number().positive().describe("The amount to convert. Must be greater than zero.");
const decimalPlaces = z
  .number()
  .int()
  .min(0)
  .max(18)
  .optional()
  .describe("Decimal places for rates and results (0 to 18, default 6).");

const currencies = (max: number) => z.array(currency).min(1).max(max);
const assets = (max: number) => z.array(asset).min(1).max(max);

const base = currency.describe('Base currency, e.g. "USD". Rates are the value of 1 unit of it.');
const cryptoAsset = asset.describe('Crypto asset symbol, e.g. "BTC".');
const quote = asset.describe('What to price in: a currency or crypto symbol, e.g. "USD" or "BTC".');
const startDate = isoDate.describe("First date, YYYY-MM-DD (UTC).");
const endDate = isoDate.describe("Last date, YYYY-MM-DD (UTC). The range is inclusive.");
const optionalDate = isoDate.optional().describe("Optional past date, YYYY-MM-DD (UTC). Omit for the latest stored value.");

const status = z
  .enum(["active", "retired"])
  .optional()
  .describe('"active" = in use today; "retired" = historical only. Omit for both.');

interface Tool<S extends z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  input: S;
  request: (args: z.infer<z.ZodObject<S>>) => ApiRequest;
}

type Register = (client: ApiClient, server: McpServer) => void;

/** Keeps each tool's argument types tied to its own input schema. */
function tool<S extends z.ZodRawShape>(def: Tool<S>): Register & { toolName: string } {
  const register = (client: ApiClient, server: McpServer) => {
    server.registerTool(
      def.name,
      {
        title: `exchangerates.dev: ${def.title}`,
        description: def.description,
        inputSchema: def.input as z.ZodRawShape,
        annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
      },
      async (args: unknown) => toToolResult(await client.request(def.request(args as z.infer<z.ZodObject<S>>))),
    );
  };
  return Object.assign(register, { toolName: def.name });
}

const TOOLS = [
  tool({
    name: "list_assets",
    title: "List every supported asset",
    description:
      "Every supported currency and crypto asset with its metadata, in one call. No prices. The metals list is empty. " +
      "This is a large response: use list_currencies or list_crypto_assets if you only need one kind.",
    input: {},
    request: () => ({ path: ["v1", "assets"] }),
  }),
  tool({
    name: "list_currencies",
    title: "List currencies",
    description:
      "The currency catalogue: codes, names, status (active or retired) and history dates. No prices. " +
      'A large response; status "active" narrows it to currencies in use today.',
    input: { status },
    request: ({ status }) => ({ path: ["v1", "rates", "assets"], query: { status } }),
  }),
  tool({
    name: "get_latest_rates",
    title: "Latest currency rates",
    description:
      "Latest daily reference rates for one base currency. These are stored daily values, not live market prices; " +
      "as_of dates the response, and individual currencies can have been observed at different times. " +
      "Use symbols to return only the currencies you need.",
    input: {
      base,
      symbols: currencies(100).optional().describe("Currencies to return (up to 100). Omit for all active currencies."),
      decimal_places: decimalPlaces,
    },
    request: ({ base, symbols, decimal_places }) => ({
      path: ["v1", "rates", "latest", base],
      query: { symbols, decimal_places },
    }),
  }),
  tool({
    name: "get_live_rates",
    title: "Live currency rates",
    description:
      "Live exchange rates for one base currency: bid/ask midpoints, updated every second and delayed 5 seconds. " +
      "Only some currencies have live rates; asking for another returns live_rate_not_supported (use get_latest_rates). " +
      'freshness is "current", or "delayed" when the last complete snapshot is being served: check as_of.',
    input: {
      base,
      symbols: currencies(100).optional().describe("Currencies to return (up to 100). Omit for all with live rates."),
      decimal_places: decimalPlaces,
    },
    request: ({ base, symbols, decimal_places }) => ({
      path: ["v1", "rates", "live", base],
      query: { symbols, decimal_places },
    }),
  }),
  tool({
    name: "get_pair_rate",
    title: "Rate for one currency pair",
    description: "Latest daily reference rate for one currency pair (a stored daily value, not a live price).",
    input: {
      base,
      quote: currency.describe('Currency to price in, e.g. "EUR".'),
      decimal_places: decimalPlaces,
    },
    request: ({ base, quote, decimal_places }) => ({ path: ["v1", "rates", base, quote], query: { decimal_places } }),
  }),
  tool({
    name: "get_historical_rates",
    title: "Currency rates on a past date",
    description:
      "Rates for one past date (UTC). On weekends, holidays and other days without a value, the most recent earlier " +
      "value is returned and fallback_dates lists those currencies. History starts on 1980-01-02, later for many currencies.",
    input: {
      base,
      date: isoDate.describe("The date, YYYY-MM-DD (UTC)."),
      symbols: currencies(100).optional().describe("Currencies to return (up to 100). Omit for all available."),
      decimal_places: decimalPlaces,
    },
    request: ({ base, date, symbols, decimal_places }) => ({
      path: ["v1", "rates", "historical", base, date],
      query: { symbols, decimal_places },
    }),
  }),
  tool({
    name: "get_rate_timeseries",
    title: "Daily currency rates over a date range",
    description:
      "Daily rates between two dates, at most 366 days and 10 currencies per call. " +
      "Days with no observation are left out rather than filled in.",
    input: {
      base,
      // The spec marks symbols optional, but the live API refuses a time series without one (checked 7 Dec 2026).
      symbols: currencies(10).describe("Currencies to return (1 to 10)."),
      start_date: startDate,
      end_date: endDate,
      decimal_places: decimalPlaces,
    },
    request: ({ base, symbols, start_date, end_date, decimal_places }) => ({
      path: ["v1", "rates", "timeseries", base],
      query: { symbols, start_date, end_date, decimal_places },
    }),
  }),
  tool({
    name: "get_rate_fluctuation",
    title: "Currency change between two dates",
    description:
      "Start rate, end rate, absolute change and percentage change between two dates for up to 10 currencies. " +
      "The response shows which observation dates were actually used.",
    input: {
      base,
      symbols: currencies(10).describe("Currencies to compare (1 to 10)."),
      start_date: startDate,
      end_date: endDate,
      decimal_places: decimalPlaces,
    },
    request: ({ base, symbols, start_date, end_date, decimal_places }) => ({
      path: ["v1", "rates", "fluctuation"],
      query: { base, symbols, start_date, end_date, decimal_places },
    }),
  }),
  tool({
    name: "convert_currency",
    title: "Convert a currency amount",
    description:
      "Convert an amount at the latest daily reference rate, or at a past date's rate when date is given. " +
      "No fee or spread is applied, so a bank or card provider will give a different figure.",
    input: {
      from: currency.describe('Currency to convert from, e.g. "USD".'),
      to: currency.describe('Currency to convert to, e.g. "EUR".'),
      amount,
      date: optionalDate,
      decimal_places: decimalPlaces,
    },
    request: ({ from, to, amount, date, decimal_places }) => ({
      path: ["v1", "convert", from, to, plainDecimal(amount)],
      query: { date, decimal_places },
    }),
  }),
  tool({
    name: "convert_currency_bulk",
    title: "Convert many currency amounts",
    description:
      "1 to 100 currency conversions in one call, all at the latest stored rates or all on one past date. " +
      "Each item succeeds or fails on its own and results keep your order. Each successful item counts as one request.",
    input: {
      conversions: z
        .array(
          z.object({
            from: z.string().trim().max(20).describe('Currency to convert from, e.g. "USD".'),
            to: z.string().trim().max(20).describe('Currency to convert to, e.g. "EUR".'),
            amount: z.number().describe("Amount greater than zero."),
          }),
        )
        .min(1)
        .max(100),
      date: optionalDate,
      decimal_places: decimalPlaces,
    },
    request: ({ conversions, date, decimal_places }) => ({
      path: ["v1", "convert", "bulk"],
      query: { decimal_places },
      body: { conversions, ...(date ? { date } : {}) },
    }),
  }),
  tool({
    name: "list_crypto_assets",
    title: "List crypto assets",
    description: "The supported crypto assets: symbols and names. No prices.",
    input: {},
    request: () => ({ path: ["v1", "crypto", "assets"] }),
  }),
  tool({
    name: "get_latest_crypto_prices",
    title: "Latest crypto prices",
    description:
      "Latest stored price of crypto assets in a chosen quote (not a live price; a quiet asset can keep an older value). " +
      "Use symbols to return only the assets you need.",
    input: {
      quote,
      symbols: assets(100).optional().describe("Crypto symbols to return (up to 100). Omit for all."),
      decimal_places: decimalPlaces,
    },
    request: ({ quote, symbols, decimal_places }) => ({
      path: ["v1", "crypto", "latest", quote],
      query: { symbols, decimal_places },
    }),
  }),
  tool({
    name: "get_live_crypto_prices",
    title: "Live crypto prices",
    description:
      "Live crypto prices (completed trades) in a chosen quote, updated every second and delayed 5 seconds. " +
      "Only some assets have live prices; asking for another returns live_rate_not_supported (use get_latest_crypto_prices). " +
      'freshness is "current", or "delayed" when the last complete snapshot is being served: check as_of.',
    input: {
      quote,
      symbols: assets(100).optional().describe("Crypto symbols to return (up to 100). Omit for all with live prices."),
      decimal_places: decimalPlaces,
    },
    request: ({ quote, symbols, decimal_places }) => ({
      path: ["v1", "crypto", "live", quote],
      query: { symbols, decimal_places },
    }),
  }),
  tool({
    name: "get_crypto_pair",
    title: "Price for one crypto pair",
    description: "Latest stored price of one crypto asset in one quote (not a live price).",
    input: { asset: cryptoAsset, quote, decimal_places: decimalPlaces },
    request: ({ asset, quote, decimal_places }) => ({
      path: ["v1", "crypto", "rates", asset, quote],
      query: { decimal_places },
    }),
  }),
  tool({
    name: "get_historical_crypto_price",
    title: "Crypto price on a past date",
    description:
      "One crypto asset's daily value on a date, or the most recent one before it (rate_date shows which was used). " +
      "No candles (OHLCV). Each asset's history starts when it was first listed.",
    input: { asset: cryptoAsset, quote, date: isoDate.describe("The date, YYYY-MM-DD (UTC)."), decimal_places: decimalPlaces },
    request: ({ asset, quote, date, decimal_places }) => ({
      path: ["v1", "crypto", "historical", asset, quote, date],
      query: { decimal_places },
    }),
  }),
  tool({
    name: "get_crypto_timeseries",
    title: "Daily crypto prices over a date range",
    description: "Daily values for one crypto asset between two dates, at most 366 days. No candles (OHLCV).",
    input: { asset: cryptoAsset, quote, start_date: startDate, end_date: endDate, decimal_places: decimalPlaces },
    request: ({ asset, quote, start_date, end_date, decimal_places }) => ({
      path: ["v1", "crypto", "timeseries", asset, quote],
      query: { start_date, end_date, decimal_places },
    }),
  }),
  tool({
    name: "get_crypto_fluctuation",
    title: "Crypto change between two dates",
    description:
      "Start price, end price, absolute change and percentage change between two dates for up to 10 crypto assets. " +
      "The response shows which observation dates were actually used.",
    input: {
      quote,
      symbols: assets(10).describe("Crypto symbols to compare (1 to 10)."),
      start_date: startDate,
      end_date: endDate,
      decimal_places: decimalPlaces,
    },
    request: ({ quote, symbols, start_date, end_date, decimal_places }) => ({
      path: ["v1", "crypto", "fluctuation"],
      query: { quote, symbols, start_date, end_date, decimal_places },
    }),
  }),
  tool({
    name: "convert_crypto",
    title: "Convert a crypto amount",
    description:
      "Convert an amount of a crypto asset at the latest stored value, or at a past date's value when date is given. " +
      "No fee or spread is applied, so an exchange will give a different figure.",
    input: { asset: cryptoAsset, quote, amount, date: optionalDate, decimal_places: decimalPlaces },
    request: ({ asset, quote, amount, date, decimal_places }) => ({
      path: ["v1", "crypto", "convert", asset, quote, plainDecimal(amount)],
      query: { date, decimal_places },
    }),
  }),
  tool({
    name: "convert_crypto_bulk",
    title: "Convert many crypto amounts",
    description:
      "1 to 100 crypto conversions in one call, all at the latest stored values or all on one past date. " +
      "Each item succeeds or fails on its own and results keep your order. Each successful item counts as one request.",
    input: {
      conversions: z
        .array(
          z.object({
            asset: z.string().trim().max(20).describe('Crypto asset to convert, e.g. "BTC".'),
            quote: z.string().trim().max(20).describe('What to convert into, e.g. "USD".'),
            amount: z.number().describe("Amount greater than zero."),
          }),
        )
        .min(1)
        .max(100),
      date: optionalDate,
      decimal_places: decimalPlaces,
    },
    request: ({ conversions, date, decimal_places }) => ({
      path: ["v1", "crypto", "convert", "bulk"],
      query: { decimal_places },
      body: { conversions, ...(date ? { date } : {}) },
    }),
  }),
];

export const TOOL_NAMES = TOOLS.map((t) => t.toolName);

export function createServer(opts: ClientOptions): McpServer {
  const client = new ApiClient(opts);
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  for (const register of TOOLS) register(client, server);
  return server;
}

function toToolResult(result: ApiResult): CallToolResult {
  if (!result.ok) return { isError: true, content: [{ type: "text", text: result.message }] };
  return {
    content: [
      { type: "text", text: result.text },
      { type: "text", text: ATTRIBUTION },
    ],
  };
}
