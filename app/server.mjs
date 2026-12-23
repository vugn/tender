// npm run demo: prepares the test wallets and the euro market, opens the sample shop and serves the page.
import { Asset, Networks } from "@stellar/stellar-sdk";
import express from "express";
import { toText, toUnits } from "../engine/amount.mjs";
import { currenciesFor } from "../engine/currencies.mjs";
import { createTender } from "../engine/index.mjs";
import { connect, quote } from "../engine/stellar.mjs";
import { LIMITS, TEST_EURO, readAccounts } from "../scripts/accounts.mjs";
import { SHOP, openShop } from "../scripts/open-shop.mjs";
import { setup } from "../scripts/setup.mjs";
import { createRoutes } from "./routes.mjs";

const NETWORK = "stellar:testnet";
const PORT = Number(process.env.PORT) || 4420;
const local = `http://127.0.0.1:${PORT}`;
// On a server, PUBLIC_URL is the address visitors open. Without it nothing outside this computer can reach the page.
const origin = new URL(process.env.PUBLIC_URL || local).origin;
const PRICE = toUnits("0.01");

function stop(error) {
  console.error(`demo: ${error.message}`);
  process.exit(1);
}

// Every start tops up the wallets and sets the test euro to today's rate. If that fails, the last market still works.
const accounts = await setup().catch((error) => {
  const known = readAccounts();
  if (!known) stop(error);
  console.warn(`demo: using the accounts and the rate from last time (${error.message})`);
  return known;
});
await openShop().catch(stop);
// A page that stays open for days needs that again: test money runs low, the rate moves, and testnet is wiped now and then.
setInterval(() => setup(() => {}).catch((error) => console.warn(`demo: ${error.message}`)), 60 * 60_000);

const tender = createTender({
  secret: accounts.agent.secret(),
  network: NETWORK,
  limits: LIMITS,
  currencies: { [TEST_EURO]: accounts.bank.publicKey() },
});

const dollar = currenciesFor(NETWORK).find(({ code }) => code === "USDC").asset;
const till = connect({ secret: accounts.shop.secret(), network: NETWORK });
const readShop = async () => ({ address: till.address, received: toText((await till.balances([dollar]))[0] ?? 0n) });

// What the same $0.01 costs on mainnet at this moment. Only reads, and at most every 20 seconds.
const mainnet = Object.fromEntries(currenciesFor("stellar:pubnet").map(({ code, asset }) => [code, asset]));
let latest = { at: 0 };
async function readMainnet() {
  if (Date.now() - latest.at > 20_000) {
    const cost = async (code) => {
      const route = await quote({ horizonUrl: "https://horizon.stellar.org", sell: mainnet[code], buy: mainnet.USDC, units: PRICE });
      return route && toText(route.cost);
    };
    const [EURC, XLM] = await Promise.all([cost("EURC"), cost("XLM")]);
    latest = { at: Date.now(), EURC, XLM };
  }
  return latest;
}

const fakeDollar = {
  scheme: "exact",
  network: NETWORK,
  asset: new Asset("USDC", accounts.bank.publicKey()).contractId(Networks.TESTNET),
  amount: String(PRICE),
  payTo: till.address,
  maxTimeoutSeconds: 60,
  extra: { areFeesSponsored: true },
};

const app = express();
app.disable("x-powered-by");
app.use(createRoutes({ tender, origin, local, shopUrl: SHOP, limits: LIMITS, fakeDollar, readShop, readMainnet, openShop }));
app.listen(PORT, process.env.PUBLIC_URL ? "0.0.0.0" : "127.0.0.1", (error) => (error ? stop(error) : console.log(`Tender is ready: ${origin}`)));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(0));
