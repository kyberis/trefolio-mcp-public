import { DynamoDBClient, CreateTableCommand, DescribeTableCommand, UpdateTimeToLiveCommand, ResourceInUseException } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, QueryCommand,
  type QueryCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import type { CallBody, CallEvent, ClientRecord, CreditsState, DayStats, HitEvent, Outcome, PaymentEvent, Stores, TrafficDay } from "./types.ts";
import { newCreditsToken, PAID_OUTCOMES, TRAFFIC_UNIQUE_CAP } from "./types.ts";
import { byRequests } from "./memory.ts";
import type { Settings } from "../settings.ts";

export type DynamoOpts = { table: string; endpoint?: string; region?: string };

const CALL_TTL_SEC = 90 * 24 * 3600;
const CLIENT_CALL_TTL_SEC = 30 * 24 * 3600;

function makeClient(o: DynamoOpts) {
  const base = new DynamoDBClient({
    region: o.region ?? process.env.AWS_REGION ?? "eu-west-1",
    ...(o.endpoint ? { endpoint: o.endpoint, credentials: { accessKeyId: "local", secretAccessKey: "local" } } : {}),
  });
  return { base, doc: DynamoDBDocumentClient.from(base, { marshallOptions: { removeUndefinedValues: true } }) };
}

/** Creates the single table (provisioned, free-tier sized) if missing. Used by local init and tests. */
export async function ensureTable(o: DynamoOpts & { rcu?: number; wcu?: number }) {
  const { base } = makeClient(o);
  try {
    await base.send(new CreateTableCommand({
      TableName: o.table,
      AttributeDefinitions: [{ AttributeName: "pk", AttributeType: "S" }, { AttributeName: "sk", AttributeType: "S" }],
      KeySchema: [{ AttributeName: "pk", KeyType: "HASH" }, { AttributeName: "sk", KeyType: "RANGE" }],
      BillingMode: "PROVISIONED",
      ProvisionedThroughput: { ReadCapacityUnits: o.rcu ?? 20, WriteCapacityUnits: o.wcu ?? 20 },
    }));
  } catch (e) {
    if (!(e instanceof ResourceInUseException)) throw e;
  }
  for (let i = 0; i < 50; i++) {
    const d = await base.send(new DescribeTableCommand({ TableName: o.table }));
    if (d.Table?.TableStatus === "ACTIVE") break;
    await new Promise((r) => setTimeout(r, 200));
  }
  try {
    await base.send(new UpdateTimeToLiveCommand({ TableName: o.table, TimeToLiveSpecification: { AttributeName: "ttl", Enabled: true } }));
  } catch { /* already enabled */ }
}

const epoch = (sec: number) => Math.floor(Date.now() / 1000) + sec;
const isCondFail = (e: unknown) => e instanceof ConditionalCheckFailedException || (e as { name?: string })?.name === "ConditionalCheckFailedException";

export class DynamoStores implements Stores {
  private doc: DynamoDBDocumentClient;
  private table: string;
  constructor(o: DynamoOpts) {
    this.doc = makeClient(o).doc;
    this.table = o.table;
  }

  private async get(pk: string, sk = "_") {
    return (await this.doc.send(new GetCommand({ TableName: this.table, Key: { pk, sk }, ConsistentRead: true }))).Item;
  }
  private async queryAll(input: Omit<QueryCommandInput, "TableName">, limit = Infinity) {
    const out: Record<string, unknown>[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const r = await this.doc.send(new QueryCommand({ TableName: this.table, ...input, ExclusiveStartKey }));
      out.push(...((r.Items ?? []) as Record<string, unknown>[]));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey && out.length < limit);
    return out.slice(0, limit);
  }

  async claimPreimage(h: string, ttlSec: number) {
    try {
      await this.doc.send(new PutCommand({
        TableName: this.table, Item: { pk: `PRE#${h}`, sk: "_", ttl: epoch(ttlSec) },
        ConditionExpression: "attribute_not_exists(pk)",
      }));
      return true;
    } catch (e) {
      if (isCondFail(e)) return false;
      throw e;
    }
  }

  async createCredits(token: string, paymentHash: string, sats: number) {
    await this.doc.send(new PutCommand({
      TableName: this.table,
      Item: { pk: `CRED#${token}`, sk: "_", status: "pending", paymentHash, amount: sats, balance: 0, createdAt: new Date().toISOString() },
      ConditionExpression: "attribute_not_exists(pk)",
    }));
  }

  async activateCredits(token: string, isPaid: (h: string) => Promise<boolean>): Promise<CreditsState | null> {
    const it = await this.get(`CRED#${token}`);
    if (!it) return null;
    if (it.status === "pending" && (await isPaid(String(it.paymentHash)))) {
      try {
        const r = await this.doc.send(new UpdateCommand({
          TableName: this.table, Key: { pk: `CRED#${token}`, sk: "_" },
          UpdateExpression: "SET #s = :active, balance = balance + amount",
          ConditionExpression: "#s = :pending",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: { ":active": "active", ":pending": "pending" },
          ReturnValues: "ALL_NEW",
        }));
        return { status: "active", balance: Number(r.Attributes!.balance), activatedNow: true, paymentHash: String(it.paymentHash) };
      } catch (e) {
        if (!isCondFail(e)) throw e;
        const again = await this.get(`CRED#${token}`);
        return { status: again!.status as CreditsState["status"], balance: Number(again!.balance), activatedNow: false, paymentHash: String(it.paymentHash) };
      }
    }
    return { status: it.status as CreditsState["status"], balance: Number(it.balance), activatedNow: false, paymentHash: String(it.paymentHash) };
  }

  async balance(token: string) {
    const it = await this.get(`CRED#${token}`);
    if (!it) return null;
    return it.status === "active" ? Number(it.balance) : 0;
  }

  async debit(token: string, sats: number) {
    try {
      await this.doc.send(new UpdateCommand({
        TableName: this.table, Key: { pk: `CRED#${token}`, sk: "_" },
        UpdateExpression: "SET balance = balance - :n",
        ConditionExpression: "attribute_exists(pk) AND #s = :active AND balance >= :n",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":n": sats, ":active": "active" },
      }));
      return true;
    } catch (e) {
      if (isCondFail(e)) return false;
      throw e;
    }
  }

  async credit(token: string, sats: number) {
    await this.doc.send(new UpdateCommand({
      TableName: this.table, Key: { pk: `CRED#${token}`, sk: "_" },
      UpdateExpression: "SET balance = balance + :n",
      ConditionExpression: "attribute_exists(pk)",
      ExpressionAttributeValues: { ":n": sats },
    }));
  }

  async newRefundToken(sats: number) {
    const token = newCreditsToken();
    await this.doc.send(new PutCommand({
      TableName: this.table,
      Item: { pk: `CRED#${token}`, sk: "_", status: "active", paymentHash: "", amount: sats, balance: sats, createdAt: new Date().toISOString(), refund: true },
    }));
    return token;
  }

  async incrCounter(key: string, ttlSec: number) {
    const r = await this.doc.send(new UpdateCommand({
      TableName: this.table, Key: { pk: `CTR#${key}`, sk: "_" },
      UpdateExpression: "ADD n :one SET #ttl = if_not_exists(#ttl, :ttl)",
      ExpressionAttributeNames: { "#ttl": "ttl" },
      ExpressionAttributeValues: { ":one": 1, ":ttl": epoch(ttlSec) },
      ReturnValues: "UPDATED_NEW",
    }));
    return Number(r.Attributes!.n);
  }

  async recordCall(e: CallEvent) {
    const paid = PAID_OUTCOMES.includes(e.outcome) ? 1 : 0;
    const rand = Math.random().toString(36).slice(2, 8);
    const day = e.at.slice(0, 10);
    await Promise.all([
      this.doc.send(new PutCommand({ TableName: this.table, Item: { pk: `CALLS#${day}`, sk: `${e.at}#${rand}`, ...e, ttl: epoch(CALL_TTL_SEC) } })),
      this.doc.send(new PutCommand({ TableName: this.table, Item: { pk: `CC#${e.client}`, sk: `${e.at}#${rand}`, ...e, ttl: epoch(CLIENT_CALL_TTL_SEC) } })),
      this.doc.send(new UpdateCommand({
        TableName: this.table, Key: { pk: "CLIENTS", sk: e.client },
        UpdateExpression: "SET firstSeen = if_not_exists(firstSeen, :at), lastSeen = :at, lastUserAgent = :ua, lastTool = :tool ADD calls :one, paidCalls :paid, sats :sats",
        ExpressionAttributeValues: { ":at": e.at, ":ua": e.userAgent.slice(0, 200), ":tool": e.tool, ":one": 1, ":paid": paid, ":sats": e.sats },
      })),
      this.doc.send(new UpdateCommand({
        TableName: this.table, Key: { pk: "STATS", sk: day },
        UpdateExpression: "ADD calls :one, paidCalls :paid, sats :sats, latencyMsSum :lat, #o :one, #tc :one, #tp :paid, #ts :sats",
        ExpressionAttributeNames: { "#o": `o:${e.outcome}`, "#tc": `t:${e.tool}:calls`, "#tp": `t:${e.tool}:paidCalls`, "#ts": `t:${e.tool}:sats` },
        ExpressionAttributeValues: { ":one": 1, ":paid": paid, ":sats": e.sats, ":lat": e.latencyMs },
      })),
    ]);
  }

  async recordPayment(e: PaymentEvent) {
    await this.doc.send(new PutCommand({ TableName: this.table, Item: { pk: `PAYS#${e.at.slice(0, 7)}`, sk: `${e.at}#${e.paymentHash}`, ...e } }));
  }

  async recordCallBody(id: string, body: CallBody, ttlSec: number) {
    let data = JSON.stringify(body);
    if (data.length > 350_000) data = JSON.stringify({ truncated: true, preview: data.slice(0, 350_000) });
    await this.doc.send(new PutCommand({ TableName: this.table, Item: { pk: `BODY#${id}`, sk: "_", data, ttl: epoch(ttlSec) } }));
  }
  async getCallBody(id: string) {
    const it = await this.get(`BODY#${id}`);
    return it ? (JSON.parse(String(it.data)) as CallBody) : null;
  }

  async getSettings() {
    const it = await this.get("SETTINGS", "v1");
    return it ? (JSON.parse(String(it.data)) as Settings) : null;
  }
  async putSettings(s: Settings) {
    await this.doc.send(new PutCommand({ TableName: this.table, Item: { pk: "SETTINGS", sk: "v1", data: JSON.stringify(s), updatedAt: new Date().toISOString() } }));
  }

  private toClient(it: Record<string, unknown>): ClientRecord {
    return {
      id: String(it.sk), label: it.label as string | undefined, blocked: it.blocked === true,
      firstSeen: String(it.firstSeen ?? ""), lastSeen: String(it.lastSeen ?? ""),
      calls: Number(it.calls ?? 0), paidCalls: Number(it.paidCalls ?? 0), sats: Number(it.sats ?? 0),
      lastUserAgent: String(it.lastUserAgent ?? ""), lastTool: String(it.lastTool ?? ""),
    };
  }
  async listClients() {
    const items = await this.queryAll({ KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": "CLIENTS" } });
    return items.map((i) => this.toClient(i)).sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
  }
  async getClient(id: string) {
    const it = await this.get("CLIENTS", id);
    return it ? this.toClient(it) : null;
  }
  async setClientMeta(id: string, meta: { label?: string; blocked?: boolean }) {
    const sets: string[] = [];
    const vals: Record<string, unknown> = {};
    if (meta.label !== undefined) { sets.push("label = :l"); vals[":l"] = meta.label; }
    if (meta.blocked !== undefined) { sets.push("blocked = :b"); vals[":b"] = meta.blocked; }
    if (!sets.length) return;
    await this.doc.send(new UpdateCommand({ TableName: this.table, Key: { pk: "CLIENTS", sk: id }, UpdateExpression: `SET ${sets.join(", ")}`, ExpressionAttributeValues: vals }));
  }

  private toCall(i: Record<string, unknown>): CallEvent {
    return { ...(i.id ? { id: String(i.id) } : {}), at: String(i.at), tool: String(i.tool), client: String(i.client), outcome: i.outcome as Outcome, sats: Number(i.sats), latencyMs: Number(i.latencyMs), userAgent: String(i.userAgent) };
  }
  async listCalls(day: string, limit: number) {
    return (await this.queryAll({ KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": `CALLS#${day}` }, ScanIndexForward: false, Limit: limit }, limit)).map((i) => this.toCall(i));
  }
  async listClientCalls(client: string, limit: number) {
    return (await this.queryAll({ KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": `CC#${client}` }, ScanIndexForward: false, Limit: limit }, limit)).map((i) => this.toCall(i));
  }
  async listPayments(month: string, limit: number) {
    const items = await this.queryAll({ KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": `PAYS#${month}` }, ScanIndexForward: false, Limit: limit }, limit);
    return items.map((i) => ({ at: String(i.at), paymentHash: String(i.paymentHash), tool: String(i.tool), sats: Number(i.sats), method: i.method as PaymentEvent["method"], client: String(i.client) }));
  }
  async stats(from: string, to: string): Promise<DayStats[]> {
    const items = await this.queryAll({ KeyConditionExpression: "pk = :p AND sk BETWEEN :a AND :b", ExpressionAttributeValues: { ":p": "STATS", ":a": from, ":b": to } });
    return items.map((i) => {
      const d: DayStats = { day: String(i.sk), calls: Number(i.calls ?? 0), paidCalls: Number(i.paidCalls ?? 0), sats: Number(i.sats ?? 0), latencyMsSum: Number(i.latencyMsSum ?? 0), outcomes: {}, byTool: {} };
      for (const [k, v] of Object.entries(i)) {
        if (k.startsWith("o:")) d.outcomes[k.slice(2) as Outcome] = Number(v);
        else if (k.startsWith("t:")) {
          const field = k.slice(k.lastIndexOf(":") + 1) as "calls" | "paidCalls" | "sats";
          const tool = k.slice(2, k.lastIndexOf(":"));
          (d.byTool[tool] ??= { calls: 0, paidCalls: 0, sats: 0 })[field] = Number(v);
        }
      }
      return d;
    });
  }

  async recordHit(e: HitEvent) {
    const day = e.at.slice(0, 10);
    const ttl = epoch(CALL_TTL_SEC);
    const sc = `${Math.floor(e.status / 100)}xx`;
    const x = e.x402 ? ", x402 :one" : "";
    const counters = {
      UpdateExpression: `ADD requests :one, #r :one, #s :one${x} SET #ttl = if_not_exists(#ttl, :ttl)`,
      ExpressionAttributeNames: { "#r": `r:${e.route}`, "#s": `s:${sc}`, "#ttl": "ttl" } as Record<string, string>,
      ExpressionAttributeValues: { ":one": 1, ":ttl": ttl } as Record<string, unknown>,
    };
    const dayKey = { TableName: this.table, Key: { pk: "TRAFFIC", sk: day } };
    const withClient = async () => {
      try {
        await this.doc.send(new UpdateCommand({
          ...dayKey,
          UpdateExpression: `ADD clients :c, requests :one, #r :one, #s :one${x} SET #ttl = if_not_exists(#ttl, :ttl)`,
          ConditionExpression: "attribute_not_exists(clients) OR size(clients) < :cap",
          ExpressionAttributeNames: counters.ExpressionAttributeNames,
          ExpressionAttributeValues: { ...counters.ExpressionAttributeValues, ":c": new Set([e.client]), ":cap": TRAFFIC_UNIQUE_CAP },
        }));
      } catch (err) {
        if (!isCondFail(err)) throw err;
        await this.doc.send(new UpdateCommand({ ...dayKey, ...counters }));
      }
    };
    const ua = e.userAgent.slice(0, 200);
    await Promise.all([
      withClient(),
      this.doc.send(new UpdateCommand({
        TableName: this.table, Key: { pk: `TRAFFIC#${day}`, sk: ua },
        UpdateExpression: "ADD requests :one, routes :r SET firstSeen = if_not_exists(firstSeen, :at), lastSeen = :at, #ttl = if_not_exists(#ttl, :ttl)",
        ConditionExpression: "attribute_not_exists(lastSeen) OR lastSeen <= :at",
        ExpressionAttributeNames: { "#ttl": "ttl" },
        ExpressionAttributeValues: { ":one": 1, ":r": new Set([e.route]), ":at": e.at, ":ttl": ttl },
      })).catch(async (err) => {
        if (!isCondFail(err)) throw err;
        // An older hit arrived late: count it, keep the newer lastSeen, move firstSeen back if needed.
        await this.doc.send(new UpdateCommand({
          TableName: this.table, Key: { pk: `TRAFFIC#${day}`, sk: ua },
          UpdateExpression: "ADD requests :one, routes :r SET firstSeen = :at",
          ConditionExpression: "firstSeen > :at",
          ExpressionAttributeValues: { ":one": 1, ":r": new Set([e.route]), ":at": e.at },
        })).catch(async (err2) => {
          if (!isCondFail(err2)) throw err2;
          await this.doc.send(new UpdateCommand({
            TableName: this.table, Key: { pk: `TRAFFIC#${day}`, sk: ua },
            UpdateExpression: "ADD requests :one, routes :r",
            ExpressionAttributeValues: { ":one": 1, ":r": new Set([e.route]) },
          }));
        });
      }),
    ]);
  }
  async traffic(from: string, to: string): Promise<TrafficDay[]> {
    const items = await this.queryAll({ KeyConditionExpression: "pk = :p AND sk BETWEEN :a AND :b", ExpressionAttributeValues: { ":p": "TRAFFIC", ":a": from, ":b": to } });
    return items.map((i) => {
      const d: TrafficDay = { day: String(i.sk), requests: Number(i.requests ?? 0), uniqueClients: i.clients instanceof Set ? i.clients.size : 0, x402: Number(i.x402 ?? 0), routes: {}, statuses: {} };
      for (const [k, v] of Object.entries(i)) {
        if (k.startsWith("r:")) d.routes[k.slice(2)] = Number(v);
        else if (k.startsWith("s:")) d.statuses[k.slice(2)] = Number(v);
      }
      return d;
    });
  }
  async trafficAgents(day: string) {
    const items = await this.queryAll({ KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": `TRAFFIC#${day}` } });
    return items.map((i) => ({
      userAgent: String(i.sk), requests: Number(i.requests ?? 0), firstSeen: String(i.firstSeen ?? ""), lastSeen: String(i.lastSeen ?? ""),
      routes: i.routes instanceof Set ? [...i.routes].map(String) : [],
    })).sort(byRequests);
  }
}
