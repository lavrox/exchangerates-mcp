/**
 * Minimal exchangerates.dev API client shared by the local (stdio) and hosted (Worker) servers.
 *
 * Contract: https://exchangerates.dev/openapi.yaml and https://exchangerates.dev/docs/.
 * The API key is ALWAYS sent in the X-API-Key header, never in the URL, and is never logged or
 * echoed back in errors. Successful response bodies are passed through byte for byte (not
 * re-serialised), so rates keep the precision and formatting the API sent.
 */

export const DEFAULT_API_BASE = "https://api.exchangerates.dev";
export const VERSION = "0.1.0";
export const USER_AGENT = `exchangerates-mcp/${VERSION} (+https://github.com/lavrox/exchangerates-mcp)`;

export interface ClientOptions {
  apiKey: string;
  apiBase?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface ApiRequest {
  /** Path segments after the host, e.g. ["v1", "rates", "latest", "USD"]. Each one is URL-encoded. */
  path: string[];
  /** Query parameters. Undefined values are left out; arrays are sent comma-separated. */
  query?: Record<string, string | number | string[] | undefined>;
  /** JSON body. When present the request is a POST (the two bulk conversion operations). */
  body?: unknown;
}

export type ApiResult = { ok: true; status: number; text: string } | { ok: false; status: number; message: string };

export class ApiClient {
  private readonly apiKey: string;
  private readonly apiBase: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(opts: ClientOptions) {
    this.apiKey = opts.apiKey;
    this.apiBase = (opts.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, "");
    // Wrap the global fetch: calling it as a method of this class throws "Illegal invocation" on Workers.
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = opts.timeoutMs ?? 20_000;
  }

  async request(req: ApiRequest): Promise<ApiResult> {
    // The tool schemas already restrict every path value; this guards against dot segments,
    // which a URL parser would collapse even after encoding.
    if (req.path.some((s) => s === "" || s === "." || s === "..")) {
      return { ok: false, status: 400, message: "Invalid value in the request path." };
    }
    const url = `${this.apiBase}/${req.path.map(encodeURIComponent).join("/")}${queryString(req.query)}`;
    const headers: Record<string, string> = { "X-API-Key": this.apiKey, Accept: "application/json", "User-Agent": USER_AGENT };
    if (req.body !== undefined) headers["Content-Type"] = "application/json";

    let res: Response;
    let text: string;
    try {
      res = await this.fetchImpl(url, {
        method: req.body === undefined ? "GET" : "POST",
        headers,
        body: req.body === undefined ? undefined : JSON.stringify(req.body),
        // Never follow a redirect: fetch would carry the X-API-Key header to the new address.
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      text = await res.text();
    } catch (err) {
      const reason = err instanceof Error && err.name === "TimeoutError" ? "timed out" : "failed (network error)";
      return { ok: false, status: 0, message: `The request to the exchangerates.dev API ${reason}. Try again shortly.` };
    }

    const parsed = parseJson(text);
    if (res.ok && isObject(parsed) && parsed.success !== false) return { ok: true, status: res.status, text };
    return { ok: false, status: res.status, message: describeError(res.status, parsed, this.apiKey) };
  }
}

function queryString(query: ApiRequest["query"]): string {
  const parts: string[] = [];
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    const encoded = Array.isArray(value) ? value.map(encodeURIComponent).join(",") : encodeURIComponent(String(value));
    parts.push(`${name}=${encoded}`);
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

/** A positive number as a plain decimal string: 1e-8 -> "0.00000001", never exponent notation. */
export function plainDecimal(n: number): string {
  const s = String(n);
  const m = s.match(/^(\d)(?:\.(\d+))?e([+-]\d+)$/);
  if (!m) return s;
  const digits = m[1] + (m[2] ?? "");
  const exp = Number(m[3]);
  return exp < 0 ? `0.${"0".repeat(-exp - 1)}${digits}` : digits + "0".repeat(exp - (digits.length - 1));
}

function describeError(status: number, body: unknown, apiKey: string): string {
  const error = isObject(body) && isObject(body.error) ? body.error : undefined;
  // Remove the key BEFORE truncating, so a cut can never leave part of it behind.
  const safe = (v: unknown, max: number) => (typeof v === "string" ? clip(apiKey ? v.split(apiKey).join("[key]") : v, max) : "");
  const code = safe(error?.code, 60);
  const message = safe(error?.message, 300);
  const detail = [code, message].filter(Boolean).join(": ");

  if (status === 401) {
    return `exchangerates.dev rejected the API key${detail ? ` (${detail})` : ""}. Check the key in your account.`;
  }
  if (status === 429) {
    return `exchangerates.dev limit reached${detail ? ` (${detail})` : ""}. Wait and retry, or check your plan.`;
  }
  if (detail) return `exchangerates.dev API error (HTTP ${status}) ${detail}`;
  if (status >= 500) return `The exchangerates.dev API returned a server error (HTTP ${status}). Try again shortly.`;
  return `The exchangerates.dev API returned an unexpected response (HTTP ${status}).`;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Truncate API-supplied strings before echoing them. */
function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 3)}...` : s;
}
