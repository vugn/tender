// Tender pays any x402 price on Stellar with the money a wallet already holds.
import { setTimeout as sleep } from "node:timers/promises";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { min, toText, toUnits } from "./amount.mjs";
import { currenciesFor } from "./currencies.mjs";
import { Declined } from "./declined.mjs";
import { connect } from "./stellar.mjs";

export { Declined };

// The longest a signed payment may stay usable. A seller that asks for more is refused.
const LONGEST_PERMISSION_SECONDS = 600;
const PAY_ATTEMPTS = 5;

/**
 * @param {object} options
 * @param {string} options.secret   the wallet's secret key. One process per wallet: purchases queue up inside this object only.
 * @param {string} options.network  "stellar:testnet" or "stellar:pubnet"
 * @param {Record<string, string>} options.limits  the most one purchase may cost, per currency, for example { EURC: "0.05" }.
 *   Only these currencies are converted. The seller's currency is used first when the wallet already holds some, and counts
 *   against the same limit.
 * @param {Record<string, string>} [options.budget]  the most all purchases together may cost, per currency, for as long as
 *   this object lives. A currency that is left out has no such cap.
 * @param {Record<string, string>} [options.currencies]  more tokens to trust, as { CODE: issuer }
 * @param {number} [options.slippagePercent]  how far the rate may move between the quote and the conversion
 * @param {string} [options.rpcUrl]  required on mainnet
 */
export function createTender({ limits, budget = {}, currencies, slippagePercent = 1, timeoutMs = 30_000, retryMs = 1_500, chain, ...wallet }) {
  const { network } = wallet;
  chain ??= connect(wallet);
  const known = currenciesFor(network, currencies);
  const byCode = new Map(known.map((currency) => [currency.code, currency]));
  const byContract = new Map(known.map((currency) => [currency.contract, currency]));
  const money = (units, { code }) => ({ amount: toText(units), currency: code });

  const spent = new Map(); // code => units, over all purchases
  const count = ({ code }, units) => spent.set(code, (spent.get(code) ?? 0n) + units);
  const left = (code) => (budget[code] === undefined ? null : toUnits(budget[code]) - (spent.get(code) ?? 0n));

  function request(url, init) {
    const timeout = AbortSignal.timeout(timeoutMs);
    return fetch(url, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
  }

  // Asks the seller without paying. Returns only the response when there is nothing to pay.
  async function ask(url, init) {
    const response = await request(url, init).catch((cause) => {
      throw new Declined("no_answer", "The seller did not answer.", { cause });
    });
    if (response.status !== 402) return { response };
    await response.body?.cancel();
    let required;
    try {
      required = decodePaymentRequiredHeader(response.headers.get("payment-required"));
    } catch {
      // An unreadable price is handled with the empty list below.
    }
    const offers = (Array.isArray(required?.accepts) ? required.accepts : []).filter(
      ({ scheme, amount }) => scheme === "exact" && /^[1-9]\d{0,18}$/.test(amount),
    );
    if (!offers.length) throw new Declined("no_price", "The seller wants a payment but sent no price Tender can read.");
    const here = offers.filter((offer) => offer.network === network);
    if (!here.length) {
      throw new Declined("other_network", `The seller takes payments on ${offers[0].network} and this wallet is on ${network}.`);
    }
    const offer = here.find(({ asset }) => byContract.has(asset));
    if (!offer) throw new Declined("unknown_token", `The seller wants a token that is not on the trusted list: ${here[0].asset}.`);
    if (!(offer.maxTimeoutSeconds <= LONGEST_PERMISSION_SECONDS)) {
      throw new Declined(
        "open_too_long",
        `The seller wants a payment that stays open for ${offer.maxTimeoutSeconds} seconds. Tender allows ${LONGEST_PERMISSION_SECONDS}.`,
      );
    }
    return { offer, required, due: BigInt(offer.amount), currency: byContract.get(offer.asset) };
  }

  // Decides which currency to spend and how much of it to convert. Nothing moves here.
  async function plan({ due, currency }, { spend, limit }) {
    const held = await chain.balances(known.map(({ asset }) => asset));
    const balance = new Map(known.map(({ code }, index) => [code, held[index] ?? 0n]));
    let refusal = new Declined("no_limit", `${spend ?? "This wallet"} has no spending limit, so Tender will not spend from it.`);
    const choices = Object.keys(limits).filter((code) => byCode.has(code) && (!spend || spend === code));
    for (const code of choices) {
      try {
        const cap = limit === undefined ? toUnits(limits[code]) : min(toUnits(limits[code]), toUnits(limit));
        return await planWith(byCode.get(code), cap, left(code) ?? cap, { due, currency, balance });
      } catch (error) {
        if (!(error instanceof Declined)) throw error;
        if (refusal.code === "no_limit") refusal = error;
      }
    }
    throw refusal;
  }

  async function planWith(source, cap, rest, { due, currency, balance }) {
    const quote = async (units) => {
      if (source === currency) return { cost: units, path: [] };
      const route = await chain.quote({ sell: source.asset, buy: currency.asset, units });
      if (route) return route;
      throw new Declined("no_route", `Nobody on Stellar's exchange is selling ${currency.code} for ${source.code} right now.`);
    };
    const holding = balance.get(currency.code);
    const missing = due > holding ? due - holding : 0n;
    // The limit is about the price, so it holds even when the wallet already has the seller's currency.
    const whole = await quote(due);
    if (whole.cost > cap) {
      throw new Declined("over_limit", `This costs ${toText(whole.cost)} ${source.code} and the limit is ${toText(cap)} ${source.code}.`);
    }
    if (whole.cost > rest) {
      throw new Declined("over_budget", `This costs ${toText(whole.cost)} ${source.code} and ${toText(rest)} ${source.code} of the budget is left.`);
    }
    const decision = { source, currency, due, holding, cost: whole.cost, cap, convert: null };
    if (!missing) return decision;
    const part = missing === due ? whole : await quote(missing);
    const available = balance.get(source.code);
    if (source === currency || available < part.cost) {
      throw new Declined("insufficient_funds", `This needs ${toText(part.cost)} ${source.code} and the wallet has ${toText(available)}.`);
    }
    const slack = (part.cost * BigInt(Math.round(slippagePercent * 100)) + 9_999n) / 10_000n;
    const max = min(part.cost + slack, min(cap, rest));
    return { ...decision, convert: { sell: source.asset, buy: currency.asset, units: missing, max, path: part.path } };
  }

  // Sends the same signed payment until the seller takes it. The network accepts it once at most, so a repeat cannot charge
  // twice. Repeats are needed because the seller's node can be a ledger behind the one that converted the money.
  async function pay(url, init) {
    for (let attempt = 1; ; attempt++) {
      let refusal;
      try {
        const response = await request(url, init);
        const settled = settlementOf(response);
        if (response.ok) return { response, tx: settled?.transaction || null };
        const why = settled?.errorReason ?? (await reasonOf(response));
        const reason = why ? ` (${why})` : "";
        if (response.status !== 402) {
          throw new Declined("seller_refused", `The seller answered ${response.status}${reason} and did not deliver.`);
        }
        refusal = new Declined("payment_refused", `The seller did not accept the payment${reason}.`);
      } catch (error) {
        if (error instanceof Declined) throw error;
        refusal = new Declined("no_answer", "The seller stopped answering after the payment was sent.", { cause: error });
      }
      if (attempt === PAY_ATTEMPTS) throw refusal;
      await sleep(retryMs);
    }
  }

  async function purchase(url, init, { onStep = () => {}, ...choice } = {}) {
    const started = Date.now();
    const step = (name, state, details) => onStep({ step: name, state, ms: Date.now() - started, ...details });
    let converted = null;
    let sent = null; // set once a signed payment may have reached the seller
    let counted = null; // what this purchase took from the budget

    try {
      step("price", "start");
      const { response: free, offer, required, due, currency } = await ask(url, init);
      if (!offer) return { response: free, receipt: null };
      step("price", "done", { price: money(due, currency), seller: offer.payTo });

      step("rate", "start");
      const { source, holding, cost, cap, convert } = await plan({ due, currency }, choice);
      step("rate", "done", { cost: money(cost, source), limit: money(cap, source) });
      count(source, cost);
      counted = { source, cost };

      if (convert) {
        step("convert", "start");
        const { spent: sold, ...proof } = await chain.convert(convert);
        if (sold > cost) count(source, sold - cost);
        converted = { spent: money(sold, source), bought: money(convert.units, currency), ...proof };
        step("convert", "done", converted);
      } else {
        step("convert", "skipped", { holding: money(holding, currency) });
      }

      step("pay", "start");
      const headers = new Headers(init?.headers);
      headers.set("payment-signature", encodePaymentSignatureHeader(await chain.sign({ ...required, accepts: [offer] })));
      sent = { asset: currency.asset, before: holding + (convert?.units ?? 0n) };
      const { response, tx } = await pay(url, { ...init, headers });
      const payment = { tx, ledger: tx && (await chain.ledgerOf(tx).catch(() => null)) };
      step("pay", "done", payment);

      const receipt = {
        network,
        url: String(url),
        buyer: chain.address,
        seller: offer.payTo,
        price: money(due, currency),
        converted,
        payment,
        at: new Date().toISOString(),
        ms: Date.now() - started,
      };
      return { response, receipt };
    } catch (error) {
      const charged = sent ? await leftWallet(sent) : false;
      // Only a refusal that surely moved nothing gives its share of the budget back.
      if (counted && !converted && charged === false && error instanceof Declined) count(counted.source, -counted.cost);
      const what = error instanceof Declined ? error.message : `Tender could not finish: ${error.message}.`;
      throw new Declined(error instanceof Declined ? error.code : "failed", `${what} ${whereTheMoneyIs(converted, charged)}`, {
        converted,
        charged,
        cause: error,
      });
    }
  }

  // Asks the ledger instead of the seller. Undefined when the ledger cannot be read.
  async function leftWallet({ asset, before }) {
    try {
      const [now] = await chain.balances([asset]);
      return now < before;
    } catch {
      return undefined;
    }
  }

  let queue = Promise.resolve();
  return {
    address: chain.address,

    /** What the wallet holds, as { CODE: "amount" }. */
    async balances() {
      const held = await chain.balances(known.map(({ asset }) => asset));
      return Object.fromEntries(known.map(({ code }, index) => [code, toText(held[index] ?? 0n)]));
    },

    /** What is left of the budget, as { CODE: "amount" }. */
    left: () => Object.fromEntries(Object.keys(budget).map((code) => [code, toText(left(code))])),

    /** What a purchase would cost right now, without paying. Null when it is free. */
    async quote(url, init, choice = {}) {
      const { offer, due, currency } = await ask(url, init);
      if (!offer) return null;
      const { source, cost, cap } = await plan({ due, currency }, choice);
      return { price: money(due, currency), cost: money(cost, source), limit: money(cap, source), seller: offer.payTo };
    },

    /**
     * fetch() that pays. The body must be text or a buffer, because the request is sent more than once.
     * @param {{ spend?: string, limit?: string, onStep?: (step: object) => void }} [choice]
     * @returns {Promise<{ response: Response, receipt: object | null }>}  receipt is null when the seller asked for nothing
     * @throws {Declined}
     */
    fetch(url, init, choice) {
      const run = queue.then(() => purchase(url, init, choice));
      queue = run.catch(() => {});
      return run;
    },
  };
}

function whereTheMoneyIs(converted, charged) {
  if (charged) return "The payment did leave the wallet.";
  if (charged === undefined) return "Tender could not check whether the payment left the wallet.";
  if (!converted) return "No money was converted or paid.";
  const { amount, currency } = converted.bought;
  return `The seller was not paid. The wallet keeps the ${amount} ${currency} it bought and uses it for the next purchase.`;
}

function settlementOf(response) {
  try {
    return decodePaymentResponseHeader(response.headers.get("payment-response"));
  } catch {
    return undefined;
  }
}

// The seller's own words for a refusal, kept short because they end up in front of people.
async function reasonOf(response) {
  try {
    const header = response.headers.get("payment-required");
    const { error } = header ? decodePaymentRequiredHeader(header) : await response.json();
    return typeof error === "string" ? error.slice(0, 160) : undefined;
  } catch {
    return undefined;
  }
}
