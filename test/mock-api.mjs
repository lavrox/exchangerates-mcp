// Local stand-in for api.exchangerates.dev. Records every request; returns canned bodies.
import http from "node:http";

export const GOOD_KEY = "xr.test-good-key-0000";

/** Sent as raw text so the tests can prove the body is passed through byte for byte. */
export const OK_BODY = '{"success":true,"data":{"base":"USD","quote":"EUR","rate":0.912200,"as_of":"2026-11-24T00:00:00Z"}}';

export async function startMockApi() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      requests.push({ method: req.method, url: req.url, headers: { ...req.headers }, body });
      const send = (status, text, headers = {}) => {
        res.writeHead(status, { "Content-Type": "application/json", ...headers });
        res.end(text);
      };
      const fail = (status, code, message) => send(status, JSON.stringify({ success: false, error: { code, message } }));
      const key = req.headers["x-api-key"];
      if (!key) return fail(401, "missing_api_key", "API key is required");
      if (key !== GOOD_KEY) return fail(401, "invalid_api_key", `API key is invalid or revoked: ${key}`);

      // Magic currency codes trigger error cases.
      const path = new URL(req.url, "http://mock").pathname;
      if (path.endsWith("/QQA")) return fail(429, "rate_limit_exceeded", "Burst rate limit exceeded. Slow down and retry in a minute.");
      if (path.endsWith("/QQB")) return fail(400, "live_rate_not_supported", "Live rates are not available for QQB.");
      if (path.endsWith("/QQC")) return send(302, "", { Location: "http://127.0.0.1:9/elsewhere" });
      if (path.endsWith("/QQD")) return send(200, "<html>challenge</html>", { "Content-Type": "text/html" });
      if (path.endsWith("/QQE")) return send(503, "upstream down", { "Content-Type": "text/plain" });
      send(200, OK_BODY);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, requests, close: () => new Promise((r) => server.close(r)) };
}
