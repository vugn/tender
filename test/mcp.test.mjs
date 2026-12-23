// What an agent sees over MCP, with a stand-in wallet and the real protocol over a pair of streams.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { StdioServerTransport, serveStdio } from "@modelcontextprotocol/server/stdio";
import { Declined } from "../engine/index.mjs";
import { createServer } from "../mcp/tools.mjs";

const limits = { TEUR: "0.05", XLM: "0.05" };
const receipt = {
  network: "stellar:testnet",
  price: { amount: "0.01", currency: "USDC" },
  converted: { spent: { amount: "0.0094", currency: "TEUR" }, tx: "one" },
  payment: { tx: "two", ledger: 42 },
};

async function connect(t, tender) {
  const [input, output] = [new PassThrough(), new PassThrough()];
  const options = { tender: { left: () => ({ TEUR: "0.4906" }), balances: async () => ({ TEUR: "25", USDC: "0" }), ...tender }, limits, example: "Try the shop." };
  const handle = serveStdio(() => createServer(options), { transport: new StdioServerTransport(input, output) });
  t.after(() => handle.close());
  const waiting = new Map();
  createInterface({ input: output }).on("line", (line) => {
    const { id, result, error } = JSON.parse(line);
    waiting.get(id)?.(result ?? { error });
  });
  let id = 0;
  const send = (message) => input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const ask = (method, params) => new Promise((resolve) => waiting.set(++id, resolve) && send({ id, method, params }));
  await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  send({ method: "notifications/initialized" });
  return { tools: async () => (await ask("tools/list", {})).tools, call: (name, args = {}) => ask("tools/call", { name, arguments: args }) };
}
const words = ({ content }) => content.map(({ text }) => text).join("\n");

test("the agent finds three tools, and only the one that spends money says so", async (t) => {
  const tools = await (await connect(t)).tools();
  assert.deepEqual(tools.map(({ name, annotations }) => [name, annotations.readOnlyHint]), [["get_wallet", true], ["get_price", true], ["buy", false]]);
  const buy = tools.at(-1);
  assert.match(buy.description, /Try the shop\.$/);
  const { enum: codes, description } = buy.inputSchema.properties.pay_with;
  assert.deepEqual(codes, ["TEUR", "XLM"]);
  assert.match(description, /\. TEUR is a test euro, XLM is lumens\.$/); // only the currencies the owner allows
  assert.deepEqual(buy.inputSchema.required, ["url"]);
});

test("a purchase returns the seller's answer, both links and what is left", async (t) => {
  const seen = [];
  const agent = await connect(t, {
    async fetch(url, init, { onStep, ...choice }) {
      seen.push({ url, init, choice });
      onStep({ step: "rate", state: "done", cost: { amount: "0.0094", currency: "TEUR" } });
      return { response: Response.json({ valid: true }), receipt };
    },
  });
  const result = await agent.call("buy", { url: "http://shop.test/check", body: { iban: "DE89" }, limit: "0.02" });
  assert.equal(result.isError, undefined);
  assert.match(words(result), /got 0\.01 USDC\. It cost 0\.0094 TEUR\./);
  assert.match(words(result), /testnet\/tx\/one[\s\S]*testnet\/tx\/two[\s\S]*Left to spend in this session: 0\.4906 TEUR/);
  assert.equal(result.content.at(-1).text, '{"valid":true}');
  assert.deepEqual(seen, [
    {
      url: "http://shop.test/check",
      init: { method: "POST", headers: { "content-type": "application/json" }, body: '{"iban":"DE89"}' },
      choice: { spend: "TEUR", limit: "0.02" },
    },
  ]);
});

test("a refusal comes back as something the agent can read", async (t) => {
  const agent = await connect(t, {
    fetch: async () => {
      throw new Declined("over_limit", "This costs too much. No money was converted or paid.");
    },
  });
  const result = await agent.call("buy", { url: "http://shop.test/" });
  assert.equal(result.isError, true);
  assert.match(words(result), /^Not bought \(over_limit\)\. This costs too much\. No money was converted or paid\.\nLeft to spend/);
});

test("nothing is bought when the order makes no sense", async (t) => {
  const agent = await connect(t, { fetch: async () => assert.fail("nothing may be bought") });
  for (const change of [{ url: "file:///etc/passwd" }, { url: "shop" }, { limit: "-1" }, { limit: "lots" }, { pay_with: "USDC" }]) {
    assert.equal((await agent.call("buy", { url: "http://shop.test/", ...change })).isError, true, JSON.stringify(change));
  }
});

test("pictures arrive as pictures, and a very long answer is cut", async (t) => {
  let response = new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png; q=1" } });
  const agent = await connect(t, { fetch: async () => ({ response, receipt: null }) });
  const picture = await agent.call("buy", { url: "http://shop.test/" });
  assert.match(words(picture), /asked for no payment/);
  assert.deepEqual(picture.content.at(-1), { type: "image", data: "AQID", mimeType: "image/png" });
  response = new Response("x".repeat(30_000));
  assert.match((await agent.call("buy", { url: "http://shop.test/" })).content.at(-1).text, /^x{20000}\n\(cut here, the answer has 30000 characters\)$/);
});

test("the page and the README tell people to install the package that exists", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const { name } = JSON.parse(read("package.json"));
  for (const file of ["app/public/index.html", "README.md"]) {
    for (const command of [`npx -y ${name}@latest`, `npm install ${name}`]) assert.ok(read(file).includes(command), `${file}: ${command}`);
  }
});

test("limits that make no sense stop the server before it starts", () => {
  const server = fileURLToPath(new URL("../mcp/server.mjs", import.meta.url));
  for (const wrong of ["0.05", "EURO=0.05", "TEUR=", "TEUR=five", "TEUR=-1"]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [server, "--limit", wrong], { encoding: "utf8", timeout: 20_000 });
    assert.equal(status, 1, wrong);
    assert.equal(stdout, "");
    assert.match(stderr, /^tender: /);
  }
});
