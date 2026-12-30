# exchangerates.dev MCP server

An [MCP](https://modelcontextprotocol.io) server for the [exchangerates.dev](https://exchangerates.dev) API. It lets AI agents (Claude, Cursor, VS Code and other MCP clients) get currency exchange rates and crypto prices, and convert amounts.

You need an exchangerates.dev API key ([free plan](https://exchangerates.dev/free-plan)). Each successful call counts as one request on your plan, the same as calling the API directly; in a bulk conversion each successful item counts as one.

## Tools

One tool per API operation. Full parameter details are in the [API docs](https://exchangerates.dev/docs/).

| Currencies | Crypto | What it does |
|---|---|---|
| `list_currencies` | `list_crypto_assets` | Supported codes (no prices) |
| `get_latest_rates` | `get_latest_crypto_prices` | Latest stored values for one base or quote |
| `get_live_rates` | `get_live_crypto_prices` | Live values, delayed 5 seconds |
| `get_pair_rate` | `get_crypto_pair` | One pair |
| `get_historical_rates` | `get_historical_crypto_price` | A past date |
| `get_rate_timeseries` | `get_crypto_timeseries` | Daily values over up to 366 days |
| `get_rate_fluctuation` | `get_crypto_fluctuation` | Change between two dates |
| `convert_currency` | `convert_crypto` | Convert one amount |
| `convert_currency_bulk` | `convert_crypto_bulk` | 1 to 100 conversions in one call |

Plus `list_assets`: every supported asset in one call.

**What you get back:** two parts. First, the API's JSON, unchanged: `{ "success": true, "data": { … } }`. Second, a one-line attribution: `Data source: exchangerates.dev (https://exchangerates.dev)`.

**Limits to know** (the tool descriptions tell the agent these too):

- Only the two `get_live_*` tools return live market prices, delayed 5 seconds, and only some currencies and crypto assets have them. Everything else is a stored value (daily for currencies): check `as_of`.
- Rates are reference values, not a quote anyone has offered to trade at. No fee or spread is applied to conversions.
- Precious metals are not supported.
- `list_assets` and `list_currencies` return large responses, which use a lot of an agent's context.
- Only JSON is returned. The API's XML and CSV formats aren't exposed.

## Hosted setup: `https://mcp.exchangerates.dev/mcp`

Nothing to install. The server uses Streamable HTTP. Send your key in a header on every request, either `X-API-Key: YOUR_KEY` or `Authorization: Bearer YOUR_KEY`. Without a key it returns `401`. A key in the URL is refused.

**Claude (claude.ai):** add a custom connector with the URL above (on Team and Enterprise plans an Owner does this, in Organization settings > Connectors). Choose **API key**, even if another option is marked Detected, and send your key as `x-api-key` or **Authorization: Bearer**. If there is no **API key** option, choose **No sign-in** and add a request header named `x-api-key` (open **Advanced** if you don't see **Request headers**). Select **Add**, then **Connect** if it shows ([Claude's instructions](https://claude.com/docs/connectors/custom/remote-mcp)). On Team and Enterprise plans, everyone who uses the connector shares that key.

**Claude Code:**

```bash
claude mcp add --transport http exchangerates https://mcp.exchangerates.dev/mcp --header "X-API-Key: YOUR_KEY"
```

Or install it as a plugin from this repository (Claude Code asks for your key once and keeps it in its credential store):

```
/plugin install exchangerates --marketplace lavrox/exchangerates-mcp
```

**Gemini CLI** (extension; it asks for your key and keeps it in the system keychain):

```bash
gemini extensions install https://github.com/lavrox/exchangerates-mcp
```

**Antigravity** (plugin; it asks for your key in its setup dialog):

```bash
agy plugin install https://github.com/lavrox/exchangerates-mcp
```

**Cursor** (`~/.cursor/mcp.json`):

```json
{ "mcpServers": { "exchangerates": { "url": "https://mcp.exchangerates.dev/mcp", "headers": { "X-API-Key": "YOUR_KEY" } } } }
```

The repository is also a Cursor plugin: `.cursor-plugin/plugin.json` and `mcp.json` point at the hosted server at `https://mcp.exchangerates.dev/mcp` and ask for your API key once, which is sent in the `X-API-Key` header. `.mcp.json` is the same hosted setup for tools that read that file, with the key taken from the `EXCHANGERATES_API_KEY` environment variable.

**VS Code** (`.vscode/mcp.json`; it asks for the key once and stores it):

```json
{
  "inputs": [
    { "type": "promptString", "id": "exchangerates-key", "description": "exchangerates.dev API key", "password": true }
  ],
  "servers": {
    "exchangerates": { "type": "http", "url": "https://mcp.exchangerates.dev/mcp", "headers": { "X-API-Key": "${input:exchangerates-key}" } }
  }
}
```

**Zed:** add the hosted server to Zed's `settings.json` (open it with `zed: open settings`). The `headers` entry sends your key on every request:

```json
{
  "context_servers": {
    "exchangerates": {
      "url": "https://mcp.exchangerates.dev/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}
```

You can also use Settings > AI > MCP Servers > Add Server > Add Remote Server. Zed lists the server's tools in the Agent panel once it connects. Zed's own extension list is not taking new MCP servers at the moment (it points to the official MCP registry, where this server is listed), so this settings entry is the way to add it.

**goose:** open this address in your browser to add the hosted server in goose Desktop:

```
goose://extension?type=streamable_http&url=https%3A%2F%2Fmcp.exchangerates.dev%2Fmcp&id=exchangerates&name=exchangerates.dev&description=Currency%20exchange%20rates%2C%20conversion%20and%20history&header=X-API-Key%3DYOUR_KEY
```

It carries a placeholder key: replace `YOUR_KEY` with yours in the extension's request headers. Or add it by hand to `~/.config/goose/config.yaml`:

```yaml
extensions:
  exchangerates:
    name: exchangerates.dev
    type: streamable_http
    uri: https://mcp.exchangerates.dev/mcp
    headers:
      X-API-Key: YOUR_KEY
    enabled: true
    timeout: 300
```

With this URL and header the server answers the MCP handshake and lists its tools; without the header it returns `401`.

**ChatGPT** isn't supported yet: its custom servers sign in with OAuth, which this server doesn't offer.

## Local setup (runs on your machine)

The local server reads your key from the `EXCHANGERATES_API_KEY` environment variable. Node.js 18 or later is required.

The npm package is [`@exchangerates/mcp-server`](https://www.npmjs.com/package/@exchangerates/mcp-server). Add it to your MCP client:

```json
{
  "mcpServers": {
    "exchangerates": {
      "command": "npx",
      "args": ["-y", "@exchangerates/mcp-server"],
      "env": { "EXCHANGERATES_API_KEY": "YOUR_KEY" }
    }
  }
}
```

### Run from source

You can also build the server yourself:

```bash
git clone https://github.com/lavrox/exchangerates-mcp
cd exchangerates-mcp && npm install && npm run build
```

Then point your MCP client at the built file:

```json
{
  "mcpServers": {
    "exchangerates": {
      "command": "node",
      "args": ["/full/path/to/exchangerates-mcp/dist/stdio.js"],
      "env": { "EXCHANGERATES_API_KEY": "YOUR_KEY" }
    }
  }
}
```

## Your key

- It's sent to `api.exchangerates.dev` only, in the `X-API-Key` header, and never in a URL.
- It's never logged or echoed back in error messages.
- The hosted server is stateless: it keeps no sessions and stores nothing. Each request carries its own key, which is used for that request only.
- The hosted server logs one line per request for operations: the HTTP method, path, status, duration and the MCP method or tool name. It never logs headers, your key, tool arguments or results. Cloudflare's automatic request logs and traces are switched off.

## Development

```bash
npm install
npm run typecheck      # Node (stdio) and Cloudflare Workers types
npm test               # tests against a local mock API, local and hosted
npm run test:workerd   # the Worker in Cloudflare's local runtime, against the mock
EXCHANGERATES_API_KEY=... npm run test:live   # live API, all 19 tools (about 20 requests)
```

**Deploying the hosted server:** merging to `main` runs `.github/workflows/deploy.yml`. It runs the tests, then `wrangler deploy`, then checks mcp.exchangerates.dev. It needs the repo secrets `CF_API_TOKEN` (a Cloudflare "Edit Cloudflare Workers" token that also has Zone → Workers Routes → Edit on exchangerates.dev) and `CF_ACCOUNT_ID`. The deploy attaches the custom domain itself (`routes` in `wrangler.jsonc`).

Layout: `src/api.ts` (API client) · `src/server.ts` (tool definitions, shared) · `src/stdio.ts` (local entry) · `src/worker.ts` (hosted entry) · `wrangler.jsonc` (Worker config; no secrets).

## License

MIT
