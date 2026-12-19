// Idempotent regtest setup: mine coins, fund the test agent's LND, open agent→server channel with push so both sides have liquidity.
import { execFileSync } from "node:child_process";

const dc = (...a) => execFileSync("docker", ["compose", "-f", "docker/compose.yml", "exec", "-T", ...a], { encoding: "utf8" }).trim();
const bcli = (...a) => dc("bitcoind", "bitcoin-cli", "-regtest", "-rpcuser=polaruser", "-rpcpassword=polarpass", "-rpcport=18443", ...a);
const lncli = (node, ...a) => JSON.parse(dc(node, "lncli", "--network=regtest", "--lnddir=/home/lnd/.lnd", ...a));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(label, fn, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { if (await fn()) return; } catch { /* not ready yet */ }
    await sleep(2000);
  }
  throw new Error(`timeout waiting for ${label}`);
}

try { bcli("createwallet", "miner"); } catch { try { bcli("loadwallet", "miner"); } catch { /* loaded */ } }
const minerAddr = bcli("-rpcwallet=miner", "getnewaddress");
const mine = (n) => bcli("generatetoaddress", String(n), minerAddr);
if (Number(bcli("getblockcount")) < 101) mine(101);

await waitFor("lnd-server", () => lncli("lnd-server", "getinfo").synced_to_chain);
await waitFor("lnd-agent", () => lncli("lnd-agent", "getinfo").synced_to_chain);

const server = lncli("lnd-server", "getinfo").identity_pubkey;
const active = lncli("lnd-agent", "listchannels").channels.filter((c) => c.remote_pubkey === server && c.active);
if (active.length) {
  console.log(`channel already open: agent→server, local ${active[0].local_balance} / remote ${active[0].remote_balance} sats`);
  process.exit(0);
}

if (Number(lncli("lnd-agent", "walletbalance").confirmed_balance) < 2_000_000) {
  const addr = lncli("lnd-agent", "newaddress", "p2wkh").address;
  bcli("-rpcwallet=miner", "sendtoaddress", addr, "1");
  mine(6);
  await waitFor("agent funds", () => Number(lncli("lnd-agent", "walletbalance").confirmed_balance) > 0);
}

const peers = lncli("lnd-agent", "listpeers").peers.map((p) => p.pub_key);
if (!peers.includes(server)) dc("lnd-agent", "lncli", "--network=regtest", "--lnddir=/home/lnd/.lnd", "connect", `${server}@lnd-server:9735`);
const pending = lncli("lnd-agent", "pendingchannels").pending_open_channels.length;
if (!pending) lncli("lnd-agent", "openchannel", "--node_key", server, "--local_amt", "1000000", "--push_amt", "500000");
mine(6);
await waitFor("active channel", () => {
  mine(1);
  return lncli("lnd-agent", "listchannels").channels.some((c) => c.remote_pubkey === server && c.active);
});
console.log("channel open: agent→server 1,000,000 sats (500,000 pushed to server)");
