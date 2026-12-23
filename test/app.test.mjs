// The demo page's API with a stand-in Tender. Offline.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import { decodePaymentRequiredHeader } from "@x402/core/http";
import express from "express";
import { createRoutes } from "../app/routes.mjs";
import { Declined } from "../engine/index.mjs";

const wallet = { address: "GAGENT", balances: { TEUR: "25", XLM: "20", USDC: "0" } };

async function openPage(t, tender, publicUrl) {
  const app = express();
  const server = http.createServer(app).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.closeAllConnections() ?? server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  app.use(
    createRoutes({
      tender: { address: wallet.address, balances: async () => wallet.balances, ...tender },
      origin: publicUrl ?? origin,
      local: origin,
      shopUrl: "http://shop.test",
      limits: { TEUR: "0.05", XLM: "0.05" },
      fakeDollar: { scheme: "exact", network: "stellar:testnet", asset: "CFAKE", amount: "100000", payTo: "GSHOP", maxTimeoutSeconds: 60, extra: {} },
      readShop: async () => ({ address: "GSHOP", received: "0.01" }),
      readMainnet: async () => ({ at: 1, EURC: "0.0094", XLM: null }),
    }),
  );
  return origin;
}

const order = { shop: "check", iban: "DE89370400440532013000", spend: "TEUR", limit: "0.05" };
const buy = (origin, body = order, headers = { "content-type": "application/json" }) =>
  fetch(`${origin}/api/buy`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
const askAs = (origin, host) =>
  new Promise((resolve) => http.get(`${origin}/api/wallet`, { headers: { host } }, (response) => resolve(response.resume().statusCode)));
const lines = async (response) => (await response.text()).trim().split("\n").map((line) => JSON.parse(line));

test("a purchase is told step by step, and ends with the answer and the new balances", async (t) => {
  const origin = await openPage(t, {
    async fetch(url, init, { spend, limit, onStep }) {
      assert.equal(url, "http://shop.test/check");
      assert.deepEqual([JSON.parse(init.body).iban, spend, limit], [order.iban, "TEUR", "0.05"]);
      onStep({ step: "price", state: "done", ms: 1 });
      return { response: Response.json({ valid: true }), receipt: { ms: 2 } };
    },
  });
  const [step, last] = await lines(await buy(origin));
  assert.deepEqual(step, { type: "step", step: "price", state: "done", ms: 1 });
  assert.equal(last.type, "done");
  assert.deepEqual(last.answer, { valid: true });
  assert.deepEqual(last.wallet.agent, wallet);
});

test("a stopped purchase says why and where the money is", async (t) => {
  const origin = await openPage(t, {
    fetch: async () => {
      throw new Declined("over_limit", "Too much.", { charged: false });
    },
  });
  const [last] = await lines(await buy(origin));
  assert.deepEqual([last.type, last.code, last.message, last.charged], ["stopped", "over_limit", "Too much.", false]);
});

test("one purchase at a time", async (t) => {
  let finish;
  const running = new Promise((resolve) => (finish = resolve));
  const origin = await openPage(t, { fetch: () => running.then(() => ({ response: Response.json({}), receipt: null })) });
  const first = buy(origin);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal((await buy(origin)).status, 409);
  finish();
  assert.equal((await first).status, 200);
  assert.equal((await buy(origin)).status, 200);
});

test("other sites cannot spend the wallet, and the page cannot send it anywhere else", async (t) => {
  const origin = await openPage(t, { fetch: async () => assert.fail("nothing may be bought") });
  // What a form on another site can send without the browser asking first.
  assert.equal((await buy(origin, JSON.stringify(order), { "content-type": "text/plain" })).status, 400);
  // Another name pointed at this machine.
  assert.equal(await askAs(origin, "evil.example"), 421);
  for (const change of [{ shop: "http://evil.example" }, { shop: "constructor" }, { spend: "USDC" }, { limit: "-1" }, { limit: "0" }, { limit: 5e20 }, { iban: 5 }, { iban: "D".repeat(65) }]) {
    assert.equal((await buy(origin, { ...order, ...change })).status, 400, JSON.stringify(change));
  }
  assert.equal((await buy(origin, "{not json")).status, 400);
});

test("on a server the page answers to its public name, and still visits its own shop from inside", async (t) => {
  let visited;
  const origin = await openPage(t, { fetch: async (url) => ((visited = url), { response: Response.json({}), receipt: null }) }, "https://tender.example");
  assert.equal(await askAs(origin, "tender.example"), 200);
  assert.equal(await askAs(origin, "evil.example"), 421);
  await lines(await buy(origin, { ...order, shop: "fake-dollar" }));
  assert.equal(visited, `${origin}/fake-dollar-shop`);
});

test("when Stellar does not answer, the page gets a message it can show and no details", async (t) => {
  t.mock.method(console, "error", () => {});
  const origin = await openPage(t, {
    balances: async () => {
      throw new Error("connect ECONNREFUSED 10.0.0.1");
    },
  });
  const response = await fetch(`${origin}/api/wallet`);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { code: "network", message: "Stellar did not answer. Try again in a moment." });
});

test("the shop to stay away from asks for the fake dollar", async (t) => {
  const response = await fetch(`${await openPage(t)}/fake-dollar-shop`, { method: "POST" });
  assert.equal(response.status, 402);
  assert.equal(decodePaymentRequiredHeader(response.headers.get("payment-required")).accepts[0].asset, "CFAKE");
});

test("the page is served with everything it needs, and loads nothing from elsewhere", async (t) => {
  const origin = await openPage(t);
  const response = await fetch(origin);
  const page = await response.text();
  assert.match(response.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal(response.headers.get("cache-control"), "private, no-cache, no-transform");
  assert.equal((await fetch(`${origin}/app.js`)).headers.get("cache-control"), "private, no-cache");
  const files = [...page.matchAll(/(?:src|href)="([^"#:]+)"/g)].map(([, file]) => file);
  assert.ok(files.includes("app.js") && files.includes("styles.css"));
  const later = ["engrave.js", "story.js", "scene.js", "three/three.module.js", "three/three.core.js", "fonts/martian-mono.woff2"];
  for (const file of [...files, ...later]) assert.equal((await fetch(`${origin}/${file}`)).status, 200, file);
  for (const [, id] of page.matchAll(/href="#([^"]+)"/g)) assert.match(page, new RegExp(`id="${id}"`), `#${id} exists`);
});

test("the code on the page names real exports and options", () => {
  const page = fs.readFileSync(new URL("../app/public/index.html", import.meta.url), "utf8");
  const snippet = /<code id="snippet">([\s\S]*?)<\/code>/.exec(page)[1];
  assert.match(snippet, /import \{ createTender \} from "\.\/engine\/index\.mjs"/);
  for (const word of ["secret:", "network:", "limits:", "tender.fetch(", "receipt.payment.tx"]) assert.ok(snippet.includes(word), word);
});

test("no em dash in anything people read", () => {
  const page = ["index.html", "app.js", "story.js", "scene.js", "engrave.js"].map((file) => `app/public/${file}`);
  for (const file of ["README.md", "DESIGN.md", ...page, "engine/index.mjs", "engine/stellar.mjs", "mcp/server.mjs", "mcp/tools.mjs", "shop/iban.mjs"]) {
    assert.doesNotMatch(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), /\u2014/, file);
  }
});
