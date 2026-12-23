// Buys one answer from the terminal.
//   npm run buy                                        one account check, paid in test euros
//   npm run buy -- --spend XLM --iban "GB82 WEST ..."  another number, paid in lumens
//   npm run buy -- https://example.com/paid            any x402 seller on Stellar testnet (GET)
import { parseArgs } from "node:util";
import { createTender } from "../engine/index.mjs";
import { LIMITS, TEST_EURO, readAccounts } from "./accounts.mjs";
import { SHOP, openShop } from "./open-shop.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    spend: { type: "string", default: TEST_EURO },
    limit: { type: "string" },
    iban: { type: "string", default: "DE89 3704 0044 0532 0130 00" },
  },
});

const accounts = readAccounts();
if (!accounts) {
  console.error("No test wallet yet. Run `npm run setup` first.");
  process.exit(1);
}

const tender = createTender({
  secret: accounts.agent.secret(),
  network: "stellar:testnet",
  limits: LIMITS,
  currencies: { [TEST_EURO]: accounts.bank.publicKey() },
});

const [url] = positionals;
const close = url ? () => {} : await openShop();
const say = ({ step, state, ms, ...details }) => {
  if (state !== "start") console.log(`${(ms / 1000).toFixed(1).padStart(5)}s  ${step} ${state}  ${JSON.stringify(details)}`);
};

try {
  const request = url
    ? undefined
    : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ iban: values.iban }) };
  console.log("before", await tender.balances());
  const { response, receipt } = await tender.fetch(url ?? `${SHOP}/check`, request, { spend: values.spend, limit: values.limit, onStep: say });
  console.log("answer", await response.text());
  if (receipt?.payment.tx) console.log(`proof  https://stellar.expert/explorer/testnet/tx/${receipt.payment.tx}`);
} catch (error) {
  console.error(`declined (${error.code ?? "error"}): ${error.message}`);
  process.exitCode = 1;
} finally {
  console.log("after ", await tender.balances().catch(() => "could not be read"));
  close();
}
