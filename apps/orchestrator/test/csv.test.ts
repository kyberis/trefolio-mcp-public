import { describe, it, expect, vi } from "vitest";
import { makeApp, callTool, rest } from "./helpers.ts";

const T212 = "Action,Time,ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share)\nMarket buy,2025-01-10 15:31:02,US0378331005,AAPL,Apple,2,150.00,USD\nMarket sell,2025-11-03 16:00:00,US0378331005,AAPL,Apple,1,220.00,USD";

describe("parse_broker_csv (free)", () => {
  it("returns trades ready for the paid tools and never logs the file", async () => {
    const { app } = makeApp();
    const log = vi.spyOn(console, "log");
    const r = await callTool(app, "parse_broker_csv", { csv: T212 });
    expect(r.isError).toBe(false);
    expect(r.json).toMatchObject({ broker: "trading212", trades: [{ side: "buy", quantity: 2 }, { side: "sell", quantity: 1 }], unparsed_rows: [], needs_kind: ["US0378331005"] });
    expect(r.json.next_step).toMatch(/validate_trades/);
    expect(JSON.stringify(log.mock.calls)).not.toContain("US0378331005");
    log.mockRestore();
  });
  it("REST works and an unknown file is a clean answer, not an error", async () => {
    const { app } = makeApp();
    const r = await rest(app, "parse_broker_csv", { csv: "x,y\n1,2" });
    expect(r.res.status).toBe(200);
    expect(r.body.broker).toBeNull();
    expect((await rest(app, "parse_broker_csv", { csv: "" })).res.status).toBe(400);
  });
});
