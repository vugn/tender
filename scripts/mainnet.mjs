// Buys one answer with real money on Stellar mainnet, from a wallet that is made for this alone. Keep a few lumens in it, no more.
//   npm run mainnet                    the first run makes the wallet and says where to send lumens, the next one buys
//   npm run mainnet -- --spend EURC    pays in real euros, and offers to buy a few first when the wallet has none
//   npm run mainnet -- https://...     any other x402 seller on Stellar mainnet (GET)
import fs from "node:fs";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { Keypair } from "@stellar/stellar-sdk";
import { toText, toUnits } from "../engine/amount.mjs";
import { currenciesFor } from "../engine/currencies.mjs";
import { createTender } from "../engine/index.mjs";
import { connect } from "../engine/stellar.mjs";

const MAINNET = { network: "stellar:pubnet", rpcUrl: "https://mainnet.sorobanrpc.com" };
const KEY_FILE = new URL("../.env.mainnet", import.meta.url);
const LEDGER = "https://stellar.expert/explorer/public/tx/";
/** Stellar's own demo shop. It sells one page for $0.01 of real USDC. */
const SHOP = "https://stellar.org/x402-demo/api/protected/mainnet";
/** The most one purchase may cost: about two cents. */
const LIMITS = { XLM: "0.20", EURC: "0.02" };
/** Bought at once when the wallet has no euros. Enough for five purchases of a cent. */
const EUROS = "0.05";

/** The wallet's key, made on the first run and kept in a file that git ignores. */
export function openWallet(file = KEY_FILE) {
  if (!fs.existsSync(file)) {
    const text = `# Real money on Stellar mainnet, written by \`npm run mainnet\`. Do not commit, share or lose this file.\nAGENT_SECRET=${Keypair.random().secret()}\n`;
    fs.writeFileSync(file, text, { mode: 0o600, flag: "wx" });
  }
  const secret = /^AGENT_SECRET=(S[A-Z2-7]{55})$/m.exec(fs.readFileSync(file, "utf8"))?.[1];
  if (!secret) throw new Error(".env.mainnet is there but holds no key Tender can read.");
  return secret;
}

/** One purchase. Nothing is converted or paid before `sure` answers true. */
export async function buyForReal({ tender, chain, url = SHOP, spend = "XLM", say, sure }) {
  const holds = await tender.balances();
  if (holds.XLM === "0") {
    say(`This wallet is empty. Send it 5 XLM on the Stellar network, without a memo, and run the same command again:\n\n  ${tender.address}\n`);
    return;
  }
  say(`The wallet holds ${holds.XLM} XLM, ${holds.EURC} EURC and ${holds.USDC} USDC.`);
  if (spend === "EURC" && holds.EURC === "0" && !(await buyEuros({ chain, say, sure }))) return;

  const quote = await tender.quote(url, undefined, { spend });
  if (!quote) {
    say("This page is free, so there is nothing to pay.");
    return;
  }
  const { price, cost } = quote;
  if (!(await sure(`The shop wants ${price.amount} ${price.currency}. That costs ${cost.amount} ${cost.currency} of real money.`))) {
    say("Nothing was paid.");
    return;
  }
  // The rate may move a little after the yes, but not further than this.
  const limit = toText((toUnits(cost.amount) * 105n) / 100n);
  const { response, receipt } = await tender.fetch(url, undefined, { spend, limit });
  const { converted, payment, ms } = receipt;
  if (converted) {
    const { bought, spent, tx } = converted;
    say(`Bought ${bought.amount} ${bought.currency} for ${spent.amount} ${spent.currency}\n  ${LEDGER}${tx}`);
  }
  say(`Paid the shop ${price.amount} ${price.currency}${payment.tx ? `\n  ${LEDGER}${payment.tx}` : ""}`);
  const answer = await response.text();
  say(/^\s*</.test(answer) ? `The shop delivered its page after ${(ms / 1000).toFixed(1)} s.` : answer);
}

async function buyEuros({ chain, say, sure }) {
  const [sell, buy] = ["XLM", "EURC"].map((code) => currenciesFor(MAINNET.network).find((currency) => currency.code === code).asset);
  const units = toUnits(EUROS);
  const route = await chain.quote({ sell, buy, units });
  if (!route) throw new Error("Nobody on Stellar's exchange is selling euros for lumens right now.");
  if (!(await sure(`The wallet has no euros. Buying ${EUROS} EURC costs ${toText(route.cost)} XLM of real money.`))) {
    say("No euros were bought.");
    return false;
  }
  const { tx, spent } = await chain.convert({ sell, buy, units, max: (route.cost * 101n) / 100n, path: route.path });
  say(`Bought ${EUROS} EURC for ${toText(spent)} XLM\n  ${LEDGER}${tx}`);
  return true;
}

if (import.meta.filename === process.argv[1]) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { spend: { type: "string" } } });
    const chain = connect({ secret: openWallet(), ...MAINNET });
    await buyForReal({
      tender: createTender({ ...MAINNET, limits: LIMITS, chain }),
      chain,
      url: positionals[0],
      spend: values.spend,
      say: console.log,
      sure: async (question) => (await terminal.question(`${question}\nType yes to go on: `)).trim().toLowerCase() === "yes",
    });
  } catch (error) {
    console.error(`Stopped: ${error.message}`);
    process.exitCode = 1;
  } finally {
    terminal.close();
  }
}
