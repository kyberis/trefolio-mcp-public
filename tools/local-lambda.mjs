// Local stand-in for an AWS Lambda Function URL: turns each HTTP request into a
// payload-format-2.0 event and calls the same bundled handler that runs in prod.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [, , entry, portArg] = process.argv;
const { handler } = await import(pathToFileURL(resolve(entry)).href);
const port = Number(portArg ?? 3000);

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const url = new URL(req.url, "http://local");
  const headers = {};
  let cookies;
  for (const [k, v] of Object.entries(req.headers)) {
    if (k === "cookie") cookies = String(v).split(/;\s*/);
    else headers[k] = Array.isArray(v) ? v.join(",") : String(v);
  }
  const xff = headers["x-forwarded-for"]?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  const sourceIp = xff.at(-1) ?? req.socket.remoteAddress ?? "127.0.0.1";
  const host = headers["x-forwarded-host"] ?? headers.host ?? "localhost";
  const event = {
    version: "2.0",
    routeKey: "$default",
    rawPath: url.pathname,
    rawQueryString: url.search.slice(1),
    cookies,
    headers: { ...headers, host, "x-forwarded-proto": headers["x-forwarded-proto"] ?? "https" },
    queryStringParameters: url.search ? Object.fromEntries(url.searchParams) : undefined,
    requestContext: {
      accountId: "anonymous", apiId: "local", domainName: host, domainPrefix: host.split(".")[0],
      http: { method: req.method, path: url.pathname, protocol: "HTTP/1.1", sourceIp, userAgent: headers["user-agent"] ?? "" },
      requestId: randomUUID(), routeKey: "$default", stage: "$default", time: new Date().toUTCString(), timeEpoch: Date.now(),
    },
    body: body.length ? body.toString("base64") : undefined,
    isBase64Encoded: body.length > 0,
  };
  try {
    const out = await handler(event, { awsRequestId: event.requestContext.requestId, functionName: "local", getRemainingTimeInMillis: () => 30000 });
    const h = { ...(out.headers ?? {}) };
    for (const [k, vs] of Object.entries(out.multiValueHeaders ?? {})) h[k] = vs;
    if (out.cookies?.length) h["set-cookie"] = out.cookies;
    res.writeHead(out.statusCode ?? 200, h);
    res.end(out.body ? Buffer.from(out.body, out.isBase64Encoded ? "base64" : "utf8") : undefined);
  } catch (e) {
    console.error(e);
    res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "lambda_error", message: String(e?.message ?? e) }));
  }
}).listen(port, () => console.log(`local lambda ${entry} on :${port}`));
