// The demo page and its API: read the wallet, get a quote, buy. It spends from the agent's testnet wallet, so it answers
// only the page it serves itself.
import { fileURLToPath } from "node:url";
import { encodePaymentRequiredHeader } from "@x402/core/http";
import express from "express";
import { toUnits } from "../engine/amount.mjs";
import { Declined } from "../engine/index.mjs";

const PUBLIC = fileURLToPath(new URL("./public", import.meta.url));
// shortcut: three.js as it is published, 2 MB of readable code. Cloudflare sends it as 0.4 MB. Without a proxy, compress it here.
const THREE = fileURLToPath(new URL(".", import.meta.resolve("three")));
const POLICY = "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
// Browsers check each file again before they reuse it, so a new release never meets an old script. Cloudflare turns a plain
// "no-cache" into four hours, but leaves "private" alone. "no-transform" stops it from adding a script of its own to the page.
const setHeaders = (res, file) => res.set("Cache-Control", `private, no-cache${file.endsWith(".html") ? ", no-transform" : ""}`);

/**
 * @param {object} options
 * @param {string} options.origin       where visitors open this page, for example http://127.0.0.1:4420
 * @param {string} [options.local]      where this server reaches itself, when visitors use another address
 * @param {string} options.shopUrl      the sample shop
 * @param {object} options.fakeDollar   an x402 price in a token that calls itself USDC and is not
 * @param {() => Promise<void>} [options.openShop]   makes sure the sample shop is open, before every visit
 */
export function createRoutes({ tender, origin, local = origin, shopUrl, limits, fakeDollar, readShop, readMainnet, openShop = async () => {} }) {
  const router = express.Router();
  const shops = { check: `${shopUrl}/check`, "fake-dollar": `${local}/fake-dollar-shop` };
  const hosts = [origin, local].map((url) => new URL(url).host);
  const request = (iban) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ iban }) });

  router.use((req, res, next) => {
    res.set({ "Content-Security-Policy": POLICY, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
    // Another site can point its own name at this address. It cannot fake the Host header its visitors send.
    if (!hosts.includes(req.headers.host)) return res.status(421).json({ message: `Open the demo at ${origin}.` });
    next();
  });

  const readWallet = async () => {
    const [balances, shop] = await Promise.all([tender.balances(), readShop()]);
    return { agent: { address: tender.address, balances }, shop, limits };
  };

  const answer = (work) => async (req, res) => {
    try {
      res.json(await work(req));
    } catch (error) {
      if (error instanceof Declined) return res.status(409).json({ code: error.code, message: error.message });
      console.error(`demo: ${error.message}`);
      res.status(502).json({ code: "network", message: "Stellar did not answer. Try again in a moment." });
    }
  };

  router.get("/api/wallet", answer(readWallet));
  router.get("/api/mainnet", answer(readMainnet));
  router.get(
    "/api/quote",
    answer(async (req) => {
      await openShop().catch(() => {}); // the visit itself reports a shop that stays closed
      return tender.quote(shops.check, request(""), { spend: String(req.query.spend) });
    }),
  );

  let busy = false;
  // Asks for JSON on purpose: another site cannot send that here without the browser asking this server first.
  router.post("/api/buy", express.json({ limit: "4kb" }), async (req, res) => {
    const { shop = "check", iban, spend, limit } = req.body ?? {};
    const valid = Object.hasOwn(shops, shop) && Object.hasOwn(limits, String(spend)) && typeof iban === "string" && iban.length <= 64 && isAmount(limit);
    if (!valid) return res.status(400).json({ code: "bad_request", message: "The page sent something this demo does not understand." });
    if (busy) return res.status(409).json({ code: "busy", message: "Another purchase is running. Try again when it is done." });

    busy = true;
    res.set({ "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
    // A page that was closed does not stop a purchase that is under way.
    const tell = (event) => res.destroyed || res.write(`${JSON.stringify(event)}\n`);
    let last;
    try {
      await openShop().catch(() => {}); // the visit itself reports a shop that stays closed
      const { response, receipt } = await tender.fetch(shops[shop], request(iban), { spend, limit, onStep: (step) => tell({ type: "step", ...step }) });
      last = { type: "done", receipt, answer: await response.json() };
    } catch (error) {
      const { code = "failed", message, converted = null, charged } = error;
      if (!(error instanceof Declined)) console.error(`demo: ${error.stack}`);
      last = { type: "stopped", code, message, converted, charged };
    }
    busy = false;
    tell({ ...last, wallet: await readWallet().catch(() => null) });
    res.end();
  });

  // A shop to stay away from: it asks for "USDC" from an issuer nobody trusts.
  router.post("/fake-dollar-shop", (_req, res) => {
    const required = { x402Version: 2, error: "Payment required", resource: { url: shops["fake-dollar"] }, accepts: [fakeDollar] };
    res.status(402).set("PAYMENT-REQUIRED", encodePaymentRequiredHeader(required)).json({});
  });

  router.use("/three", express.static(THREE));
  router.use(express.static(PUBLIC, { setHeaders }));
  router.use((_req, res) => res.status(404).json({ message: "Nothing here." }));
  router.use((error, _req, res, _next) => {
    res.status(error.status === 413 ? 413 : 400).json({ code: "bad_request", message: "The page sent something this demo does not understand." });
  });
  return router;
}

function isAmount(text) {
  try {
    return toUnits(text) > 0n;
  } catch {
    return false;
  }
}
