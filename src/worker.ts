/**
 * Hosted exchangerates.dev MCP server for mcp.exchangerates.dev (Cloudflare Worker, Streamable
 * HTTP, stateless).
 *
 * - No key, no service: every MCP request must carry the user's exchangerates.dev key in
 *   `X-API-Key: <key>` or `Authorization: Bearer <key>`. It is forwarded to api.exchangerates.dev
 *   in X-API-Key, so the user's normal plan limits apply.
 * - The key is never logged, stored, or put in a URL. The Worker holds no secrets of its own.
 * - Logging: one JSON line per request (logRequest below) with the HTTP method, path, status,
 *   duration and the MCP method/tool name. Never headers, the key, query strings, tool
 *   arguments or results.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createServer, SERVER_NAME, SERVER_VERSION, TOOL_NAMES } from "./server.js";

export interface Env {
  /** Optional override of the upstream API (local tests). Operator-set only; never taken from requests. */
  EXCHANGERATES_API_BASE?: string;
}

const MCP_PATH = "/mcp";
/** Far above the largest real request (a 100-item bulk conversion is under 10 KB). */
const MAX_BODY_BYTES = 64 * 1024;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, X-API-Key, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate",
  "Access-Control-Max-Age": "86400",
};

export function extractApiKey(headers: Headers): string | undefined {
  const direct = headers.get("x-api-key")?.trim();
  if (direct) return direct;
  const auth = headers.get("authorization")?.trim();
  const m = auth?.match(/^Bearer\s+(\S+)$/i);
  return m?.[1];
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const started = Date.now();
    let status = 500;
    let rpc: string[] | undefined;
    try {
      const res = await handle(request, env, (names) => (rpc = names));
      status = res.status;
      return res;
    } finally {
      logRequest({ method: request.method, path: new URL(request.url).pathname, status, ms: Date.now() - started, rpc });
    }
  },
};

/** One safe log line per request. Only these fields; never headers, keys, query strings or tool arguments. */
export function logRequest(entry: { method: string; path: string; status: number; ms: number; rpc?: string[] }): void {
  // Only the two paths this server serves are named: a key pasted into a URL path must not be logged.
  const path = entry.path === "/" || entry.path === MCP_PATH ? entry.path : "other";
  console.log(JSON.stringify({ event: "mcp_request", ...entry, path }));
}

/**
 * Known MCP method names, and the tool name for tools/call, from a request body. Anything else is
 * logged as "other", so text a caller typed can never reach the logs.
 */
function describeRpc(body: unknown): string[] {
  const m = body as { method?: unknown; params?: { name?: unknown } } | null;
  if (typeof m?.method !== "string") return ["response"];
  const method = KNOWN_METHODS.has(m.method) ? m.method : "other";
  if (method !== "tools/call") return [method];
  const name = m.params?.name;
  return [`${method}:${typeof name === "string" && TOOL_NAMES.includes(name) ? name : "other"}`];
}

const KNOWN_METHODS = new Set([
  "initialize",
  "ping",
  "tools/list",
  "tools/call",
  "resources/list",
  "prompts/list",
  "notifications/initialized",
  "notifications/cancelled",
]);

async function handle(request: Request, env: Env, sawRpc: (names: string[]) => void): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });

  if (url.pathname === "/" && request.method === "GET") {
    return json(200, {
      name: SERVER_NAME,
      version: SERVER_VERSION,
      mcp_endpoint: `${url.origin}${MCP_PATH}`,
      transport: "streamable-http",
      auth: "Send your exchangerates.dev API key in the X-API-Key header or as Authorization: Bearer <key>.",
      docs: "https://github.com/lavrox/exchangerates-mcp",
    });
  }

  if (url.pathname !== MCP_PATH) return json(404, { error: "not_found", mcp_endpoint: MCP_PATH });

  // Stateless server: no standalone SSE stream (GET) and no sessions to delete (DELETE).
  if (request.method !== "POST") {
    return json(405, rpcError(-32000, "Method not allowed. This stateless MCP endpoint accepts POST only."), { Allow: "POST, OPTIONS" });
  }

  if ([...url.searchParams.keys()].some((k) => /^api[_-]?key$/i.test(k))) {
    return json(400, rpcError(-32600, "Do not put your API key in the URL. Send it in the X-API-Key header or as Authorization: Bearer <key>."));
  }

  const apiKey = extractApiKey(request.headers);
  if (!apiKey) {
    return json(401, rpcError(-32001, "exchangerates.dev API key required. Send it in the X-API-Key header or as Authorization: Bearer <key>."), {
      "WWW-Authenticate": 'Bearer realm="exchangerates"',
    });
  }

  const raw = await readLimited(request, MAX_BODY_BYTES);
  if (raw === undefined) return json(413, rpcError(-32600, "Request body too large."));
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    sawRpc(["unparsed"]);
    return json(400, rpcError(-32700, "Parse error: the body is not valid JSON."));
  }
  // No JSON-RPC batches (removed from MCP in protocol 2025-06-18). One POST could otherwise carry
  // 100 tool calls, each sent upstream, with a key nobody has checked yet.
  if (Array.isArray(body)) {
    sawRpc(["batch"]);
    return json(400, rpcError(-32600, "Batch requests are not supported. Send one message per request."));
  }
  sawRpc(describeRpc(body));

  // Stateless: a fresh server + transport per request, so no key or state outlives the request.
  const server = createServer({ apiKey, apiBase: env.EXCHANGERATES_API_BASE || undefined });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    const res = await transport.handleRequest(request, { parsedBody: body });
    return withCors(res);
  } finally {
    // JSON-response mode has finished writing by now; release the per-request server.
    await server.close().catch(() => {});
  }
}

/** The body as text, or undefined once it passes the limit (also for chunked bodies with no length). */
async function readLimited(request: Request, limit: number): Promise<string | undefined> {
  if (Number(request.headers.get("content-length") ?? 0) > limit) return undefined;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

function rpcError(code: number, message: string) {
  return { jsonrpc: "2.0", error: { code, message }, id: null };
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS, ...extra },
  });
}

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
