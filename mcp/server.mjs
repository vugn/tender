#!/usr/bin/env node
// Gives an AI agent the demo's test wallet over MCP, inside limits that only its owner can set, here on the command line.
//   node mcp/server.mjs                                        0.05 per purchase, 0.50 in total, in test euros or lumens
//   node mcp/server.mjs --limit TEUR=0.02 --budget TEUR=0.10   test euros only, and less of them
// For a wallet of your own, or real money, see cli.mjs.
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createTender } from "../engine/index.mjs";
import { LIMITS, TEST_EURO, readAccounts } from "../scripts/accounts.mjs";
import { SHOP, openShop } from "../scripts/open-shop.mjs";
import { amounts } from "./limits.mjs";
import { createServer } from "./tools.mjs";

// Standard output belongs to the protocol. Everything for people goes to standard error.
function stop(message) {
  console.error(`tender: ${message}`);
  process.exit(1);
}

let limits, budget;
try {
  const { values } = parseArgs({ options: { limit: { type: "string", multiple: true }, budget: { type: "string", multiple: true } } });
  limits = values.limit ? amounts(values.limit, Object.keys(LIMITS)) : LIMITS;
  budget = { ...Object.fromEntries(Object.keys(limits).map((code) => [code, "0.50"])), ...amounts(values.budget, Object.keys(LIMITS)) };
} catch (error) {
  stop(error.message);
}
const accounts = readAccounts() ?? stop("there is no test wallet yet. Run `npm run setup` first.");

const tender = createTender({
  secret: accounts.agent.secret(),
  network: "stellar:testnet",
  limits,
  budget,
  currencies: { [TEST_EURO]: accounts.bank.publicKey() },
});
const example =
  `To try it, there is a sample shop: ${SHOP}/check says for $0.01 whether an international bank account number (IBAN) was typed ` +
  'correctly. Send it {"iban": "<the number>"}.';

serveStdio(() => {
  const server = createServer({ tender, limits, example, ready: (url) => url?.startsWith(SHOP) && openShop() });
  server.server.onclose = () => process.exit(0); // also closes the sample shop, if this process opened it
  return server;
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(0));
