#!/usr/bin/env node
/**
 * Local exchangerates.dev MCP server (stdio). Runs on the user's machine with their own key:
 *   EXCHANGERATES_API_KEY=... npx -y @exchangerates/mcp-server
 * Nothing is written to stdout except MCP protocol messages; the key is never logged.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

const apiKey = process.env.EXCHANGERATES_API_KEY?.trim();
if (!apiKey) {
  console.error("exchangerates-mcp: set the EXCHANGERATES_API_KEY environment variable to your exchangerates.dev API key (https://exchangerates.dev).");
  process.exit(1);
}

const server = createServer({
  apiKey,
  apiBase: process.env.EXCHANGERATES_API_BASE || undefined,
});

await server.connect(new StdioServerTransport());
