import { describe, it, expect } from "vitest";
import { makeApp, callTool } from "./helpers.ts";

async function buyAndPay(amount: number) {
  const m = makeApp({ settings: { credits: { minSats: 1000, maxSats: 1000000 } } });
  const buy = await callTool(m.app, "buy_credits", { amount_sats: amount });
  expect(buy.json.bonus_sats).toBe(amount >= 20000 ? amount * 0.2 : amount >= 5000 ? amount * 0.1 : 0);
  m.lightning.pay(m.stores.credits.get(buy.json.credits_token)!.paymentHash);
  const bal = await callTool(m.app, "get_balance", { credits_token: buy.json.credits_token });
  return { m, balance: bal.json.balance_sats };
}

describe("credits bonus tiers", () => {
  it("adds 10% from 5,000 sats and 20% from 20,000 sats; revenue records only what was paid", async () => {
    expect((await buyAndPay(1000)).balance).toBe(1000);
    expect((await buyAndPay(5000)).balance).toBe(5500);
    const big = await buyAndPay(20000);
    expect(big.balance).toBe(24000);
    const [p] = await big.m.stores.listPayments("2026-12", 5);
    expect(p).toMatchObject({ tool: "buy_credits", sats: 20000 });
    expect(big.m.notices[0].amount).toBe(20000);
  });
  it("the bonus is credited once, even if the balance is checked again", async () => {
    const { m } = await buyAndPay(5000);
    const token = [...m.stores.credits.keys()][0];
    expect((await callTool(m.app, "get_balance", { credits_token: token })).json.balance_sats).toBe(5500);
  });
  it("pricing.json publishes the tiers", async () => {
    const p = await (await makeApp().app.request("/pricing.json")).json() as any;
    expect(p.credits_bonus).toEqual([{ from_sats: 5000, bonus_pct: 10 }, { from_sats: 20000, bonus_pct: 20 }]);
  });
});
