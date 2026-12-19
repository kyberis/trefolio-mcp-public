import { describe, it, expect } from "vitest";
import { makeApp, rest, capitalGainsArgs, callTool } from "./helpers.ts";

describe("local body capture", () => {
  it("is off by default: nothing of the request is stored", async () => {
    const { app, stores } = makeApp();
    await rest(app, "pt_capital_gains", capitalGainsArgs);
    expect(stores.calls[0].id).toBeUndefined();
    expect(stores.bodies.size).toBe(0);
  });
  it("when enabled, stores request and response of every call with a 24 h TTL", async () => {
    const { app, stores } = makeApp({ captureBodies: true });
    const r = await rest(app, "pt_capital_gains", capitalGainsArgs, { "user-agent": "agent/9" });
    const call = stores.calls[0];
    expect(call.id).toMatch(/^[0-9a-f-]{36}$/);
    const body = (await stores.getCallBody(call.id!)) as any;
    expect(body.request).toMatchObject({ transport: "rest", tool: "pt_capital_gains", args: capitalGainsArgs, user_agent: "agent/9" });
    expect(body.response).toEqual({ status: 402, body: r.body });
    expect(stores.bodyTtl.get(call.id!)).toBe(86400);
  });
  it("captures MCP calls and masks payment secrets", async () => {
    const { app, stores, lightning } = makeApp({ captureBodies: true });
    const first = await callTool(app, "pt_crypto_gains", capitalGainsArgs);
    const hash = JSON.parse(Buffer.from(first.json.macaroon, "base64url").toString()).id;
    const pre = lightning.pay(hash);
    await callTool(app, "pt_crypto_gains", { ...capitalGainsArgs, l402: `${first.json.macaroon}:${pre}` });
    const paid = stores.calls.find((c) => c.outcome === "paid")!;
    const body = (await stores.getCallBody(paid.id!)) as any;
    expect(body.request.transport).toBe("mcp");
    expect(body.request.l402).toMatch(/^…:[0-9a-f]{6}…$/);
    expect(JSON.stringify(body)).not.toContain(pre);
    expect(body.response.body.rules_version).toBe("PT-2026.1");
  });
});
