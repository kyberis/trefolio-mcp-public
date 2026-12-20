import { describe, it, expect } from "vitest";
import { parseBrokerCsv, parseCsv } from "../src/brokers.ts";
import { Trade } from "../src/trade.ts";

const DEGIRO = [
  "Date,Time,Product,ISIN,Reference exchange,Venue,Quantity,Price,,Local value,,Value,,Exchange rate,Transaction and/or third party fees,,Total,,Order ID",
  '10-01-2025,09:30,APPLE INC,US0378331005,NDQ,XNAS,10,"150,25",USD,"-1502,50",USD,"-1445,10",EUR,"1,0398","-2,00",EUR,"-1447,10",EUR,abc-1',
  '01-09-2025,15:10,APPLE INC,US0378331005,NDQ,XNAS,-4,"210,00",USD,"840,00",USD,"720,00",EUR,"1,1667","-2,00",EUR,"718,00",EUR,abc-2',
  '02-09-2025,10:00,VANGUARD FTSE ALL-WORLD,IE00BK5BQT80,EAM,XAMS,3,"120,10",EUR,"-360,30",EUR,"-360,30",EUR,,"-1,00",EUR,"-361,30",EUR,abc-3',
  "05-09-2025,10:00,CASH SWEEP,,,,,,,,,,,,,,,,",
].join("\n");

const IBKR = [
  "Statement,Header,Field Name,Field Value",
  "Statement,Data,Title,Activity Statement",
  "Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code",
  'Trades,Data,Order,Stocks,USD,MSFT,"2025-02-03, 10:15:00",5,400.5,401,-2002.5,-1,2003.5,0,5,O',
  'Trades,Data,Order,Stocks,USD,MSFT,"2025-10-01, 14:00:00",-5,500,499,2500,-1.2,-2003.5,495.3,5,C',
  "Trades,SubTotal,,Stocks,USD,MSFT,,0,,,497.5,-2.2,0,495.3,10,",
  'Trades,Data,Order,Forex,EUR,EUR.USD,"2025-02-03, 10:14:00",-2000,1.04,,2080,-2,,0,0,',
  "Dividends,Header,Currency,Date,Description,Amount",
].join("\n");

const T212 = [
  "Action,Time,ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),ID",
  "Deposit,2025-01-02 08:00:00,,,,,,,,,,1000,EUR,d1",
  "Market buy,2025-01-10 15:31:02,US0378331005,AAPL,Apple,2.5,150.00,USD,1.03,,EUR,364.08,EUR,t1",
  "Limit sell,2025-11-03 16:00:00,US0378331005,AAPL,Apple,1,220.00,USD,1.15,48.30,EUR,191.30,EUR,t2",
  "Dividend (Dividend),2025-05-15 10:00:00,US0378331005,AAPL,Apple,2.5,0.25,USD,,,EUR,0.55,EUR,dv",
].join("\n");

describe("parseCsv", () => {
  it("handles quotes, escaped quotes, commas and CRLF", () => {
    expect(parseCsv('a,"b,c","d ""e"""\r\n1,2,3')).toEqual([["a", "b,c", 'd "e"'], ["1", "2", "3"]]);
  });
});

describe("parseBrokerCsv", () => {
  it("Degiro Transactions: DD-MM-YYYY, decimal commas, sign = side, ISIN as asset, price currency column", () => {
    const r = parseBrokerCsv(DEGIRO);
    expect(r.broker).toBe("degiro");
    expect(r.trades).toEqual([
      { date: "2025-01-10", side: "buy", asset: "US0378331005", quantity: 10, price: 150.25, currency: "USD" },
      { date: "2025-09-01", side: "sell", asset: "US0378331005", quantity: 4, price: 210, currency: "USD" },
      { date: "2025-09-02", side: "buy", asset: "IE00BK5BQT80", quantity: 3, price: 120.1, currency: "EUR", fees: 1 },
    ]);
    expect(r.warnings.join(" ")).toMatch(/fees are in EUR.*not added/i);
    expect(r.unparsed_rows).toEqual([{ line: 5, reason: expect.stringMatching(/no quantity/i) }]);
    for (const t of r.trades) expect(Trade.safeParse(t).success).toBe(true);
  });
  it("IBKR Activity Statement: Trades/Data/Order rows of stocks only, fees as positive amounts", () => {
    const r = parseBrokerCsv(IBKR);
    expect(r.broker).toBe("ibkr");
    expect(r.trades).toEqual([
      { date: "2025-02-03", side: "buy", asset: "MSFT", quantity: 5, price: 400.5, currency: "USD", fees: 1 },
      { date: "2025-10-01", side: "sell", asset: "MSFT", quantity: 5, price: 500, currency: "USD", fees: 1.2 },
    ]);
    expect(r.unparsed_rows).toEqual([{ line: 7, reason: expect.stringMatching(/Forex/) }]);
  });
  it("Trading 212: buys and sells only; deposits and dividends are skipped, not errors", () => {
    const r = parseBrokerCsv(T212);
    expect(r.broker).toBe("trading212");
    expect(r.trades).toEqual([
      { date: "2025-01-10", side: "buy", asset: "US0378331005", quantity: 2.5, price: 150, currency: "USD" },
      { date: "2025-11-03", side: "sell", asset: "US0378331005", quantity: 1, price: 220, currency: "USD" },
    ]);
    expect(r.skipped).toBe(2);
    expect(r.unparsed_rows).toEqual([]);
  });
  it("unknown formats and ambiguous numbers are reported, never guessed", () => {
    expect(parseBrokerCsv("foo,bar\n1,2")).toMatchObject({ broker: null, trades: [], unparsed_rows: [{ line: 1, reason: expect.stringMatching(/not recognised/) }] });
    const amb = DEGIRO.split("\n").slice(0, 1).concat(['10-01-2025,09:30,X,US0000000001,NDQ,XNAS,10,"1,234",USD,,,,,,,,,,o']).join("\n");
    expect(parseBrokerCsv(amb).unparsed_rows[0].reason).toMatch(/ambiguous number/);
  });
  it("lists the assets whose kind ES/DE need", () => {
    expect(parseBrokerCsv(DEGIRO).needs_kind).toEqual(["US0378331005", "IE00BK5BQT80"]);
  });
});
