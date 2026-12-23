// Uses the sample shop that is already running, or starts it and stops it again with this process. Another process may have
// opened it and may close it again, so call this before every purchase there. It costs nothing when the shop is open.
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const SHOP = "http://127.0.0.1:4413";

const network = () =>
  fetch(`${SHOP}/health`, { signal: AbortSignal.timeout(2_000) })
    .then((response) => response.json())
    .then((health) => health.network)
    .catch(() => null);

let opening;
export const openShop = () => (opening ??= open().finally(() => (opening = undefined)));

async function open() {
  if ((await network()) === "stellar:testnet") return () => {};
  const shop = spawn(process.execPath, [fileURLToPath(new URL("../shop/server.mjs", import.meta.url))], {
    // The shop needs no key, so it does not get this process's environment.
    env: { PATH: process.env.PATH },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const close = () => shop.kill();
  process.once("exit", close);
  for (let tries = 0; tries < 60 && shop.exitCode === null; tries++) {
    if (await network()) return close;
    await sleep(250);
  }
  close();
  throw new Error("The sample shop did not start. Its own message is above.");
}
