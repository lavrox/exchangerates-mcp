# exchangerates-mcp

This package only reserves the plain name. The official MCP server for the [exchangerates.dev](https://exchangerates.dev) API is **`@exchangerates/mcp-server`**; this package depends on it and runs the same server, so `npx -y exchangerates-mcp` behaves like `npx -y @exchangerates/mcp-server`.

Please install `@exchangerates/mcp-server` directly. Setup, the hosted endpoint at `https://mcp.exchangerates.dev/mcp` and the limits are documented in the [repository](https://github.com/lavrox/exchangerates-mcp).

You need an exchangerates.dev API key in `EXCHANGERATES_API_KEY` ([free plan](https://exchangerates.dev/free-plan)). MIT licence.
