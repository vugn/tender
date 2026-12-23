// The purchase rules, against the real sample shop with a stand-in facilitator, and against sellers that misbehave.
// The chain is a stand-in that keeps a wallet in memory. Offline: nothing is signed and nothing leaves this machine.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { Keypair } from "@stellar/stellar-sdk";
import { encodePaymentRequiredHeader, encodePaymentResponseHeader } from "@x402/core/http";
import express from "express";
import { toUnits } from "../engine/amount.mjs";
import { currenciesFor } from "../engine/currencies.mjs";
import { createTender } from "../engine/index.mjs";
import { createRoutes } from "../shop/routes.mjs";

const network = "stellar:testnet";
const USDC = currenciesFor(network).find(({ code }) => code === "USDC").contract;
const PAY_TO = Keypair.random().publicKey();
const DUE = toUnits("0.01");

function standInChain(held, rates = { EURC: "0.94", XLM: "0.45" }) {
  const wallet = new Map(Object.entries(held).map(([code, amount]) => [code, toUnits(amount)]));
  const calls = { convert: [], sign: 0 };
  const take = (code, units) => wallet.set(code, (wallet.get(code) ?? 0n) - units);
  return {
    address: Keypair.random().publicKey(),
    wallet,
    calls,
    settle: () => take("USDC", DUE),
    balances: async (assets) => assets.map((asset) => wallet.get(asset.getCode()) ?? null),
    quote: async ({ sell, units }) => {
      const rate = rates[sell.getCode()];
      return rate ? { cost: (units * toUnits(rate)) / toUnits("1"), path: [] } : null;
    },
    convert: async ({ sell, buy, units, max }) => {
      const spent = (units * toUnits(rates[sell.getCode()])) / toUnits("1");
      assert.ok(spent <= max);
      calls.convert.push({ sell: sell.getCode(), buy: buy.getCode(), units, max });
      take(sell.getCode(), spent);
      take(buy.getCode(), -units);
      return { tx: "converted", ledger: 41, spent };
    },
    sign: async (required) => {
      calls.sign += 1;
      return { x402Version: 2, accepted: required.accepts[0], resource: required.resource, payload: { transaction: `signed ${calls.sign}` } };
    },
    ledgerOf: async () => 42,
  };
}

const tenderWith = (chain, options) => createTender({ network, chain, limits: { EURC: "0.05" }, retryMs: 1, ...options });

async function listen(t, handler) {
  const server = http.createServer(handler).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.closeAllConnections() ?? server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

async function openShop(t, chain) {
  const facilitatorClient = {
    getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: "exact", network, extra: { areFeesSponsored: true } }], extensions: [], signers: {} }),
    verify: async () => ({ isValid: true, payer: chain.address }),
    settle: async () => {
      chain.settle();
      return { success: true, transaction: "paid", network, payer: chain.address };
    },
  };
  return listen(t, express().use(createRoutes({ facilitatorClient, network, payTo: PAY_TO })));
}

const offer = { scheme: "exact", network, asset: USDC, amount: String(DUE), payTo: PAY_TO, maxTimeoutSeconds: 60, extra: { areFeesSponsored: true } };

/** A seller that asks for `offer` and then does whatever `onPaid` says with the payment. */
function openSeller(t, change, onPaid) {
  const accepts = [{ ...offer, ...change }];
  const askForPayment = (response, error = "Payment required") =>
    response.writeHead(402, { "payment-required": encodePaymentRequiredHeader({ x402Version: 2, error, resource: { url: "/" }, accepts }) }).end("{}");
  return listen(t, (request, response) => {
    const payment = request.headers["payment-signature"];
    return payment ? onPaid(response, payment, askForPayment) : askForPayment(response);
  });
}

const check = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ iban: "DE89370400440532013000" }) };
const declined = (code, message) => (error) => {
  assert.equal(error.name, "Declined");
  assert.equal(error.code, code, error.message);
  if (message) assert.match(error.message, message);
  return true;
};
const untouched = (chain) => assert.deepEqual(chain.calls, { convert: [], sign: 0 });

test("a wallet with only euros buys from a shop that charges dollars", async (t) => {
  const chain = standInChain({ EURC: "25" });
  const steps = [];
  const onStep = ({ step, state }) => steps.push(`${step} ${state}`);
  const { response, receipt } = await tenderWith(chain).fetch(`${await openShop(t, chain)}/check`, check, { onStep });

  assert.equal((await response.json()).country, "Germany");
  assert.deepEqual(steps, ["price start", "price done", "rate start", "rate done", "convert start", "convert done", "pay start", "pay done"]);
  assert.deepEqual(chain.calls, { convert: [{ sell: "EURC", buy: "USDC", units: DUE, max: toUnits("0.009494") }], sign: 1 });
  assert.deepEqual(receipt.price, { amount: "0.01", currency: "USDC" });
  assert.deepEqual(receipt.converted.spent, { amount: "0.0094", currency: "EURC" });
  assert.deepEqual(receipt.payment, { tx: "paid", ledger: 42 });
  assert.equal(receipt.seller, PAY_TO);
  assert.equal(chain.wallet.get("USDC"), 0n, "it buys exactly the dollars it needs");
});

test("something free is passed on and costs nothing", async (t) => {
  const chain = standInChain({ EURC: "25" });
  const { response, receipt } = await tenderWith(chain).fetch(`${await openShop(t, chain)}/health`);
  assert.equal((await response.json()).ok, true);
  assert.equal(receipt, null);
  untouched(chain);
});

test("dollars already in the wallet go first, and only the missing part is bought", async (t) => {
  const some = standInChain({ EURC: "25", USDC: "0.004" });
  await tenderWith(some).fetch(`${await openShop(t, some)}/check`, check);
  assert.equal(some.calls.convert[0].units, toUnits("0.006"));

  const enough = standInChain({ EURC: "25", USDC: "0.01" });
  const { receipt } = await tenderWith(enough).fetch(`${await openShop(t, enough)}/check`, check);
  assert.deepEqual(enough.calls, { convert: [], sign: 1 });
  assert.equal(receipt.converted, null);
});

test("a price above the limit is refused before anything moves, also when the wallet already has the dollars", async (t) => {
  for (const held of [{ EURC: "25" }, { EURC: "25", USDC: "5" }]) {
    const chain = standInChain(held);
    const url = `${await openShop(t, chain)}/check`;
    await assert.rejects(tenderWith(chain, { limits: { EURC: "0.009" } }).fetch(url, check), declined("over_limit", /costs 0\.0094 EURC and the limit is 0\.009 EURC/));
    await assert.rejects(tenderWith(chain).fetch(url, check, { limit: "0.0001" }), declined("over_limit"));
    await assert.rejects(tenderWith(chain, { limits: { EURC: "0.009" } }).fetch(url, check, { limit: "5" }), declined("over_limit", /limit is 0\.009/));
    untouched(chain);
  }
});

test("a budget caps what all purchases cost together, also when they are asked for at once", async (t) => {
  const chain = standInChain({ EURC: "25" });
  const url = `${await openShop(t, chain)}/check`;
  const tender = tenderWith(chain, { budget: { EURC: "0.02" }, slippagePercent: 50 });
  const results = await Promise.allSettled([tender.fetch(url, check), tender.fetch(url, check), tender.fetch(url, check)]);
  assert.deepEqual(results.map(({ status }) => status), ["fulfilled", "fulfilled", "rejected"]);
  declined("over_budget", /costs 0\.0094 EURC and 0\.0012 EURC of the budget is left\. No money was converted/)(results[2].reason);
  assert.deepEqual(tender.left(), { EURC: "0.0012" });
  assert.deepEqual(chain.calls.convert.map(({ max }) => max), [toUnits("0.0141"), toUnits("0.0106")], "the slippage stays inside the budget");
});

test("a purchase that moved nothing does not use up the budget, one that converted money does", async (t) => {
  const chain = standInChain({ EURC: "25", USDC: "0.01" });
  const url = `${await openShop(t, chain)}/check`;
  const tender = tenderWith(chain, { budget: { EURC: "0.5" } });
  const refused = { ...check, body: "{}" };
  await assert.rejects(tender.fetch(url, refused), declined("seller_refused"));
  assert.deepEqual(tender.left(), { EURC: "0.5" });
  await tender.fetch(url, check);
  assert.deepEqual(tender.left(), { EURC: "0.4906" }, "dollars the wallet already had count too");
  await assert.rejects(tender.fetch(url, refused), declined("seller_refused"));
  assert.deepEqual(tender.left(), { EURC: "0.4812" });
});

test("the conversion can never cost more than the limit, whatever the slippage", async (t) => {
  const chain = standInChain({ EURC: "25" });
  await tenderWith(chain, { limits: { EURC: "0.0094" }, slippagePercent: 5 }).fetch(`${await openShop(t, chain)}/check`, check);
  assert.equal(chain.calls.convert[0].max, toUnits("0.0094"));
});

test("it spends the first currency that can pay, and never one without a limit", async (t) => {
  const chain = standInChain({ XLM: "20", EURC: "0.001" });
  const url = `${await openShop(t, chain)}/check`;
  await assert.rejects(tenderWith(chain).fetch(url, check), declined("insufficient_funds", /needs 0\.0094 EURC and the wallet has 0\.001/));
  await assert.rejects(tenderWith(chain).fetch(url, check, { spend: "XLM" }), declined("no_limit", /XLM has no spending limit/));
  untouched(chain);
  const { receipt } = await tenderWith(chain, { limits: { EURC: "0.05", XLM: "0.05" } }).fetch(url, check);
  assert.deepEqual(receipt.converted.spent, { amount: "0.0045", currency: "XLM" });
});

const badPrices = [
  ["a token that only calls itself a dollar", { asset: currenciesFor(network, { USDC: PAY_TO }).at(1).contract }, "unknown_token"],
  ["another network", { network: "stellar:pubnet" }, "other_network"],
  ["a payment that stays open for a day", { maxTimeoutSeconds: 86_400 }, "open_too_long"],
  ["a negative price", { amount: "-5" }, "no_price"],
  ["another payment scheme", { scheme: "upto" }, "no_price"],
];
for (const [what, change, code] of badPrices) {
  test(`${what} is refused before anything moves`, async (t) => {
    const chain = standInChain({ EURC: "25" });
    const url = await openSeller(t, change, () => assert.fail("nothing may be sent"));
    await assert.rejects(tenderWith(chain).fetch(url), declined(code, /No money was converted or paid\.$/));
    untouched(chain);
  });
}

test("a seller that is not there is refused before anything moves", async () => {
  const chain = standInChain({ EURC: "25" });
  await assert.rejects(tenderWith(chain).fetch("http://127.0.0.1:1/"), declined("no_answer", /^The seller did not answer\. No money was converted or paid\.$/));
  untouched(chain);
});

test("no market for the currency means no purchase", async (t) => {
  const chain = standInChain({ EURC: "25" }, {});
  await assert.rejects(tenderWith(chain).fetch(`${await openShop(t, chain)}/check`, check), declined("no_route"));
  untouched(chain);
});

test("a seller that is a moment behind gets the same payment again, not a second one", async (t) => {
  const chain = standInChain({ EURC: "25" });
  const seen = [];
  const url = await openSeller(t, {}, (response, payment, askAgain) => {
    seen.push(payment);
    if (seen.length < 3) return askAgain(response, "insufficient balance");
    chain.settle();
    return response.writeHead(200, { "payment-response": encodePaymentResponseHeader({ success: true, transaction: "paid", network }) }).end("done");
  });
  const { response } = await tenderWith(chain).fetch(url);
  assert.equal(await response.text(), "done");
  assert.equal(seen.length, 3);
  assert.equal(new Set(seen).size, 1);
  assert.equal(chain.calls.sign, 1);
});

test("a refused request is not charged, and the message says where the money is", async (t) => {
  const chain = standInChain({ EURC: "25" });
  const url = `${await openShop(t, chain)}/check`;
  await assert.rejects(tenderWith(chain).fetch(url, { ...check, body: "{}" }), (error) => {
    assert.equal(error.charged, false);
    assert.deepEqual(error.converted.bought, { amount: "0.01", currency: "USDC" });
    return declined("seller_refused", /answered 400 .* The seller was not paid\. The wallet keeps the 0\.01 USDC/)(error);
  });
  await tenderWith(chain).fetch(url, check);
  assert.equal(chain.calls.convert.length, 1, "the next purchase uses the dollars that were kept");
});

test("a seller that never accepts the payment ends in a refusal", async (t) => {
  const chain = standInChain({ EURC: "25" });
  const url = await openSeller(t, {}, (response, _payment, askAgain) => askAgain(response, "no thanks"));
  await assert.rejects(tenderWith(chain).fetch(url), declined("payment_refused", /\(no thanks\).*The seller was not paid/));
  assert.equal(chain.calls.sign, 1);
});

test("a seller that takes the money and hangs up is reported as charged, and is not paid again", async (t) => {
  const chain = standInChain({ EURC: "25" });
  let settled = false;
  const url = await openSeller(t, {}, (response) => {
    if (!settled) chain.settle();
    settled = true;
    response.destroy();
  });
  await assert.rejects(tenderWith(chain).fetch(url), (error) => {
    assert.equal(error.charged, true);
    return declined("no_answer", /The payment did leave the wallet\.$/)(error);
  });
  assert.equal(chain.calls.sign, 1);
});

test("two purchases at once wait for each other", async (t) => {
  const chain = standInChain({ EURC: "25" });
  const url = `${await openShop(t, chain)}/check`;
  const tender = tenderWith(chain);
  const order = [];
  const buy = (name) => tender.fetch(url, check, { onStep: ({ step, state }) => order.push(`${name} ${step} ${state}`) });
  await Promise.all([buy("first"), buy("second")]);
  assert.deepEqual(order.map((line) => line.split(" ")[0]), [...Array(8).fill("first"), ...Array(8).fill("second")]);
  assert.equal(chain.wallet.get("USDC"), 0n);
});

test("a quote says the price and pays nothing", async (t) => {
  const chain = standInChain({ EURC: "25" });
  const tender = tenderWith(chain);
  const url = await openShop(t, chain);
  assert.deepEqual(await tender.quote(`${url}/check`, check), {
    price: { amount: "0.01", currency: "USDC" },
    cost: { amount: "0.0094", currency: "EURC" },
    limit: { amount: "0.05", currency: "EURC" },
    seller: PAY_TO,
  });
  assert.equal(await tender.quote(`${url}/health`), null);
  untouched(chain);
});
