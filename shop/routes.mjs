// The sample shop's routes: one free route (/health) and one paid route (POST /check). Kept apart from server.mjs so the
// tests can run them against a stand-in facilitator, without a network.
//
// A body that holds no account number gets 400. The payment middleware has verified the payment by then, and it does not
// settle it because the answer is 400 or above, so the buyer is not charged. wasit.config.json declares that request as its
// `reject` case, and Wasit's check X402-11 sends it to prove the point. A well-formed number that turns out to be wrong is a
// real answer and is charged.
// Note: @x402/express settles every answer below 400, redirects included. Refuse with 4xx or 5xx only.
import express from "express";
import { paymentMiddlewareFromConfig } from "@x402/express";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import { checkIban, readIban } from "./iban.mjs";

export const PRICE = "$0.01"; // keep it low: on mainnet the Wasit run pays it with your own funds
export const LIFETIME_SECONDS = 60; // how long a signed payment stays valid (maxTimeoutSeconds); X402-11 needs 30 to 300
export const ROUTE = "/check";

export function createRoutes({ facilitatorClient, network, payTo }) {
  const router = express.Router();

  // Free: Wasit and the demo wait for this address before they start (service.ready in wasit.config.json).
  router.get("/health", (_req, res) => res.json({ ok: true, network }));

  router.use(
    paymentMiddlewareFromConfig(
      {
        [`POST ${ROUTE}`]: {
          accepts: { scheme: "exact", price: PRICE, network, payTo, maxTimeoutSeconds: LIFETIME_SECONDS },
          description: "Checks an international bank account number (IBAN)",
        },
      },
      facilitatorClient,
      [{ network, server: new ExactStellarScheme() }],
    ),
  );

  router.post(ROUTE, express.json({ limit: "16kb" }), (req, res) => {
    const iban = readIban(req.body?.iban);
    if (!iban) return res.status(400).json({ error: "iban must be a bank account number, such as DE89 3704 0044 0532 0130 00" });
    return res.json(checkIban(iban));
  });

  // A body that is not JSON, or too large, gets a short JSON error (no stack trace). An error answer is never settled.
  router.use((error, _req, res, _next) => {
    const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
    res.status(status).json({ error: status === 500 ? "internal error" : "bad request" });
  });

  return router;
}
