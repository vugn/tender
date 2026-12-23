// Prepares the demo on Stellar testnet: four accounts, a test euro, and an offer that sells dollars for it at the rate
// mainnet has right now. Safe to run again: it adds what is missing, tops up what ran low and refreshes the rate.
import fs from "node:fs";
import { Asset, Horizon, Networks, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { toText, toUnits } from "../engine/amount.mjs";
import { currenciesFor } from "../engine/currencies.mjs";
import { connect, quote, submit } from "../engine/stellar.mjs";
import { createAccounts, readAccounts, testEuro } from "./accounts.mjs";

const TESTNET = "stellar:testnet";
const HORIZON = "https://horizon-testnet.stellar.org";
const CONFIG = new URL("../wasit.config.json", import.meta.url);
const DOLLARS_FOR_SALE = toUnits("100");

/** Dollars cost this many euros on mainnet's exchange at this moment. Read only. */
async function euroRate() {
  const mainnet = Object.fromEntries(currenciesFor("stellar:pubnet").map(({ code, asset }) => [code, asset]));
  const route = await quote({
    horizonUrl: "https://horizon.stellar.org",
    sell: mainnet.EURC,
    buy: mainnet.USDC,
    units: DOLLARS_FOR_SALE,
  });
  if (!route) throw new Error("Mainnet has no euro to dollar route right now. Try again in a minute.");
  return toText((route.cost * toUnits("1")) / DOLLARS_FOR_SALE);
}

export async function setup(say = console.log) {
  const accounts = readAccounts() ?? createAccounts();
  const server = new rpc.Server("https://soroban-testnet.stellar.org", { timeout: 15_000 });
  const euro = testEuro(accounts);
  const dollar = currenciesFor(TESTNET).find(({ code }) => code === "USDC").asset;
  const lumen = Asset.native();

  const holdings = async (role) => {
    const wallet = connect({ secret: accounts[role].secret(), network: TESTNET });
    const [xlm, usd, eur] = await wallet.balances([lumen, dollar, euro]);
    return { xlm, usd, eur };
  };

  say("Reading today's euro rate from Stellar mainnet");
  const [rate, bank, agent, shop, wasit] = await Promise.all([euroRate(), ...["bank", "agent", "shop", "wasit"].map(holdings)]);

  const address = (role) => accounts[role].publicKey();
  if (bank.xlm === null) {
    say("Asking Friendbot for test lumens");
    await server.fundAddress(address("bank"));
  }

  const operations = [];
  const signers = new Set(["bank"]);
  const open = (role, holding, lumens) => {
    if (holding.xlm === null) operations.push(Operation.createAccount({ destination: address(role), startingBalance: lumens }));
    else if (holding.xlm < toUnits(lumens) / 2n) operations.push(Operation.payment({ destination: address(role), asset: lumen, amount: lumens }));
  };
  const trust = (role, held, asset) => {
    if (held !== null) return;
    operations.push(Operation.changeTrust({ source: address(role), asset }));
    signers.add(role);
  };
  open("agent", agent, "20");
  open("shop", shop, "5");
  open("wasit", wasit, "20");
  trust("agent", agent.eur, euro);
  trust("bank", bank.usd, dollar);
  trust("shop", shop.usd, dollar);
  trust("wasit", wasit.usd, dollar);

  // The bank buys real test USDC on testnet's own exchange with Friendbot lumens.
  if ((bank.usd ?? 0n) < DOLLARS_FOR_SALE + toUnits("10")) {
    const need = { sell: lumen, buy: dollar, units: DOLLARS_FOR_SALE + toUnits("20") };
    const route = await quote({ horizonUrl: HORIZON, ...need });
    if (!route) throw new Error("Nobody on testnet's exchange is selling USDC right now. Try again in a minute.");
    operations.push(
      Operation.pathPaymentStrictReceive({
        sendAsset: lumen,
        sendMax: toText((route.cost * 105n) / 100n),
        destination: address("bank"),
        destAsset: dollar,
        destAmount: toText(need.units),
        path: route.path,
      }),
    );
  }
  if ((wasit.usd ?? 0n) < toUnits("1")) operations.push(Operation.payment({ destination: address("wasit"), asset: dollar, amount: "2" }));
  if ((agent.eur ?? 0n) < toUnits("5")) operations.push(Operation.payment({ destination: address("agent"), asset: euro, amount: "25" }));

  const offers = bank.xlm === null ? [] : (await new Horizon.Server(HORIZON).offers().forAccount(address("bank")).call()).records;
  operations.push(
    Operation.manageSellOffer({ selling: dollar, buying: euro, amount: toText(DOLLARS_FOR_SALE), price: rate, offerId: offers[0]?.id ?? "0" }),
  );

  say(`Setting up four accounts and a market where 1 dollar costs ${rate} test euros`);
  const builder = new TransactionBuilder(await server.getAccount(address("bank")), { fee: "10000", networkPassphrase: Networks.TESTNET });
  for (const operation of operations) builder.addOperation(operation);
  const transaction = builder.setTimeout(60).build();
  for (const role of signers) transaction.sign(accounts[role]);
  await submit(server, transaction);

  const config = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
  config.environments.testnet.pinned.payTo = address("shop");
  fs.writeFileSync(CONFIG, `${JSON.stringify(config, null, 2)}\n`);

  say(`Ready. Agent ${address("agent")}, shop ${address("shop")} (written to wasit.config.json)`);
  return accounts;
}

if (import.meta.filename === process.argv[1]) {
  await setup().catch((error) => {
    console.error(`setup: ${error.message}`);
    process.exitCode = 1;
  });
}
