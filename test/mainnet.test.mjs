// The command that spends real money, with a stand-in wallet: what it asks first, and what a "no" stops. Offline.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openWallet } from "../mcp/wallet.mjs";
import { buyForReal } from "../scripts/mainnet.mjs";

function standIn(holds, answers) {
  const seen = { said: [], asked: [], bought: [], paid: [] };
  const money = (amount, currency) => ({ amount, currency });
  return {
    seen,
    options: {
      say: (line) => seen.said.push(line),
      sure: async (question) => seen.asked.push(question) && (answers.shift() ?? false),
      chain: {
        quote: async () => ({ cost: 4_720_000n, path: [] }),
        convert: async (order) => seen.bought.push(order) && { tx: "euros", spent: order.max },
      },
      tender: {
        address: "GAGENT",
        balances: async () => ({ XLM: "0", USDC: "0", EURC: "0", ...holds }),
        quote: async (url, init, { spend }) => ({ price: money("0.01", "USDC"), cost: money("0.1", spend) }),
        fetch: async (url, init, choice) => {
          seen.paid.push({ url, ...choice });
          const converted = { bought: money("0.01", "USDC"), spent: money("0.1", choice.spend), tx: "converted" };
          return { response: new Response("<html>"), receipt: { converted, payment: { tx: "payment" }, ms: 9_000 } };
        },
      },
    },
  };
}

test("the wallet is made once, and only its owner can read the key", (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "tender-"));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  const file = path.join(folder, "keys");
  const secret = openWallet(file);
  assert.match(secret, /^S[A-Z2-7]{55}$/);
  assert.equal(openWallet(file), secret);
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("an empty wallet is told where to send lumens", async () => {
  const { seen, options } = standIn({}, [true]);
  await buyForReal(options);
  assert.match(seen.said.join(), /GAGENT/);
  assert.deepEqual([seen.asked, seen.paid], [[], []]);
});

test("nothing is paid without a yes, and a yes covers the cost it was shown and five percent", async () => {
  const no = standIn({ XLM: "5" }, [false]);
  await buyForReal(no.options);
  assert.match(no.seen.asked[0], /0\.01 USDC.*0\.1 XLM/);
  assert.deepEqual(no.seen.paid, []);

  const yes = standIn({ XLM: "5" }, [true]);
  await buyForReal(yes.options);
  assert.deepEqual(yes.seen.paid, [{ url: "https://stellar.org/x402-demo/api/protected/mainnet", spend: "XLM", limit: "0.105" }]);
  assert.match(yes.seen.said.join(), /explorer\/public\/tx\/payment/);
});

test("euros are bought once, and only after their own yes", async () => {
  const no = standIn({ XLM: "5" }, [false]);
  await buyForReal({ ...no.options, spend: "EURC" });
  assert.deepEqual([no.seen.bought, no.seen.paid], [[], []]);

  const yes = standIn({ XLM: "5" }, [true, true]);
  await buyForReal({ ...yes.options, spend: "EURC" });
  assert.equal(yes.seen.bought.length, 1);
  assert.equal(yes.seen.paid[0].spend, "EURC");

  const already = standIn({ XLM: "5", EURC: "0.04" }, [true]);
  await buyForReal({ ...already.options, spend: "EURC" });
  assert.deepEqual([already.seen.bought.length, already.seen.paid.length], [0, 1]);
});
