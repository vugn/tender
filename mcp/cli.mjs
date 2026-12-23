#!/usr/bin/env node
// Gives an AI agent a wallet of its own over MCP, inside limits that only its owner can set, here on the command line.
//   npx -y @tenderlabs/tender@latest                                      test money on Stellar testnet
//   npx -y @tenderlabs/tender@latest --network mainnet --limit EURC=0.05  real money, and only euros
// In a terminal it shows the wallet and how to connect an agent. Started by an agent's app it speaks MCP.
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { toText, toUnits } from "../engine/amount.mjs";
import { currenciesFor } from "../engine/currencies.mjs";
import { createTender } from "../engine/index.mjs";
import { amounts } from "./limits.mjs";
import { createServer } from "./tools.mjs";
import { openWallet } from "./wallet.mjs";

const NETWORKS = {
  testnet: { network: "stellar:testnet" },
  mainnet: { network: "stellar:pubnet", rpcUrl: "https://mainnet.sorobanrpc.com" },
};

// Standard output belongs to the protocol. Everything for people goes to standard error.
function stop(message) {
  console.error(`tender: ${message}`);
  process.exit(1);
}

let tender, limits, budget, name, keyFile;
try {
  const { values } = parseArgs({
    options: {
      network: { type: "string", default: "testnet" },
      "rpc-url": { type: "string" },
      limit: { type: "string", multiple: true },
      budget: { type: "string", multiple: true },
    },
  });
  name = values.network;
  if (!Object.hasOwn(NETWORKS, name)) throw new Error(`--network is testnet or mainnet, not "${name}"`);
  if (name === "mainnet" && !values.limit) throw new Error("real money needs a limit per purchase, for example --limit XLM=0.20");
  const { network, rpcUrl } = NETWORKS[name];
  limits = amounts(values.limit ?? ["XLM=0.05"], currenciesFor(network).map(({ code }) => code));
  const tenfold = Object.fromEntries(Object.entries(limits).map(([code, amount]) => [code, toText(toUnits(amount) * 10n)]));
  budget = { ...tenfold, ...amounts(values.budget, Object.keys(limits)) };
  keyFile = process.env.AGENT_SECRET ? null : path.join(os.homedir(), ".tender", `${name}.env`);
  const secret = process.env.AGENT_SECRET || openWallet(keyFile);
  tender = createTender({ secret, network, rpcUrl: values["rpc-url"] ?? rpcUrl, limits, budget });
} catch (error) {
  stop(error.message);
}

// Test lumens are free, so an empty wallet on testnet fills itself.
async function fill() {
  if (name !== "testnet" || (await tender.balances()).XLM !== "0") return;
  const answer = await fetch(`https://friendbot.stellar.org/?addr=${tender.address}`, { signal: AbortSignal.timeout(30_000) });
  if (!answer.ok) throw new Error("Stellar's test faucet gave no lumens. Try again in a minute.");
  for (let tries = 0; tries < 10 && (await tender.balances()).XLM === "0"; tries++) await sleep(1_000);
}
let filled;
const ready = () => (filled ??= fill().catch((error) => ((filled = undefined), Promise.reject(error))));

if (process.stdin.isTTY) {
  await ready().catch((error) => stop(error.message));
  const holds = await tender.balances().catch((error) => stop(error.message));
  const list = (money) => Object.entries(money).map(([code, amount]) => `${amount} ${code}`).join(", ");
  // Without "@latest", npx looks no further than this folder when it is run in a copy of the repository.
  const args = ["-y", "@tenderlabs/tender@latest", ...process.argv.slice(2)];
  console.log(`Tender on Stellar ${name}, ${name === "mainnet" ? "with real money" : "with test money"}

Wallet  ${tender.address}
Holds   ${list(holds)}
Key     ${keyFile ?? "from AGENT_SECRET"}
Limits  ${list(limits)} per purchase, ${list(budget)} until the agent's app restarts
${holds.XLM === "0" ? "\nThis wallet is empty. Send it 5 XLM on the Stellar network, without a memo.\n" : ""}
Give it to Claude Code:

  claude mcp add tender -- npx ${args.join(" ")}

Other apps take it as JSON:

  ${JSON.stringify({ mcpServers: { tender: { command: "npx", args } } })}`);
} else {
  const shop = `https://stellar.org/x402-demo/api/protected/${name}`;
  serveStdio(() => {
    const server = createServer({ tender, limits, ready, example: `To try it, ${shop} sells one page for $0.01.` });
    server.server.onclose = () => process.exit(0);
    return server;
  });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(0));
}
