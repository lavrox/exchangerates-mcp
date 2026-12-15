// One row per API operation in https://exchangerates.dev/openapi.yaml (19), with a sample tool call
// and the exact upstream request it must produce.
const d = "decimal_places";
export const OPERATIONS = [
  { op: "GET /v1/assets", tool: "list_assets", args: {}, url: "/v1/assets" },
  { op: "GET /v1/rates/assets", tool: "list_currencies", args: { status: "active" }, url: "/v1/rates/assets?status=active" },
  { op: "GET /v1/rates/latest/{base}", tool: "get_latest_rates", args: { base: "USD", symbols: ["EUR", "GBP"], [d]: 2 }, url: "/v1/rates/latest/USD?symbols=EUR,GBP&decimal_places=2" },
  { op: "GET /v1/rates/live/{base}", tool: "get_live_rates", args: { base: "USD", symbols: ["EUR"] }, url: "/v1/rates/live/USD?symbols=EUR" },
  { op: "GET /v1/rates/{base}/{quote}", tool: "get_pair_rate", args: { base: "USD", quote: "EUR" }, url: "/v1/rates/USD/EUR" },
  { op: "GET /v1/rates/historical/{base}/{date}", tool: "get_historical_rates", args: { base: "USD", date: "2020-01-02", symbols: ["EUR"] }, url: "/v1/rates/historical/USD/2020-01-02?symbols=EUR" },
  { op: "GET /v1/rates/timeseries/{base}", tool: "get_rate_timeseries", args: { base: "USD", symbols: ["EUR"], start_date: "2026-01-01", end_date: "2026-01-31" }, url: "/v1/rates/timeseries/USD?symbols=EUR&start_date=2026-01-01&end_date=2026-01-31" },
  { op: "GET /v1/rates/fluctuation", tool: "get_rate_fluctuation", args: { base: "USD", symbols: ["EUR", "JPY"], start_date: "2026-01-01", end_date: "2026-01-31" }, url: "/v1/rates/fluctuation?base=USD&symbols=EUR,JPY&start_date=2026-01-01&end_date=2026-01-31" },
  { op: "GET /v1/convert/{from}/{to}/{amount}", tool: "convert_currency", args: { from: "USD", to: "EUR", amount: 100.5, date: "2020-01-02" }, url: "/v1/convert/USD/EUR/100.5?date=2020-01-02" },
  { op: "POST /v1/convert/bulk", tool: "convert_currency_bulk", args: { conversions: [{ from: "USD", to: "EUR", amount: 5 }], date: "2020-01-02" }, url: "/v1/convert/bulk", body: { conversions: [{ from: "USD", to: "EUR", amount: 5 }], date: "2020-01-02" } },
  { op: "GET /v1/crypto/assets", tool: "list_crypto_assets", args: {}, url: "/v1/crypto/assets" },
  { op: "GET /v1/crypto/latest/{quote}", tool: "get_latest_crypto_prices", args: { quote: "USD", symbols: ["BTC", "ETH"] }, url: "/v1/crypto/latest/USD?symbols=BTC,ETH" },
  { op: "GET /v1/crypto/live/{quote}", tool: "get_live_crypto_prices", args: { quote: "USD", symbols: ["BTC"] }, url: "/v1/crypto/live/USD?symbols=BTC" },
  { op: "GET /v1/crypto/rates/{asset}/{quote}", tool: "get_crypto_pair", args: { asset: "BTC", quote: "USD" }, url: "/v1/crypto/rates/BTC/USD" },
  { op: "GET /v1/crypto/historical/{asset}/{quote}/{date}", tool: "get_historical_crypto_price", args: { asset: "BTC", quote: "USD", date: "2026-11-02" }, url: "/v1/crypto/historical/BTC/USD/2026-11-02" },
  { op: "GET /v1/crypto/timeseries/{asset}/{quote}", tool: "get_crypto_timeseries", args: { asset: "BTC", quote: "USD", start_date: "2026-11-02", end_date: "2026-11-04" }, url: "/v1/crypto/timeseries/BTC/USD?start_date=2026-11-02&end_date=2026-11-04" },
  { op: "GET /v1/crypto/fluctuation", tool: "get_crypto_fluctuation", args: { quote: "USD", symbols: ["BTC"], start_date: "2026-11-02", end_date: "2026-11-04" }, url: "/v1/crypto/fluctuation?quote=USD&symbols=BTC&start_date=2026-11-02&end_date=2026-11-04" },
  { op: "GET /v1/crypto/convert/{asset}/{quote}/{amount}", tool: "convert_crypto", args: { asset: "BTC", quote: "USD", amount: 0.00000001 }, url: "/v1/crypto/convert/BTC/USD/0.00000001" },
  { op: "POST /v1/crypto/convert/bulk", tool: "convert_crypto_bulk", args: { conversions: [{ asset: "BTC", quote: "USD", amount: 2 }] }, url: "/v1/crypto/convert/bulk", body: { conversions: [{ asset: "BTC", quote: "USD", amount: 2 }] } },
];
