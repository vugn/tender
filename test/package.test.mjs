// What goes to npm: only the library and the agent's server, never a key, and nothing that needs the demo to run.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

const root = path.resolve(import.meta.dirname, "..");
const cli = path.join(root, "mcp/cli.mjs");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

function home(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "tender-"));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  const { AGENT_SECRET, ...env } = process.env;
  return { folder, env: { ...env, HOME: folder, USERPROFILE: folder } };
}

test("the package holds the library and nothing else, and needs nothing it does not list", () => {
  const { stdout } = spawnSync("npm", ["pack", "--dry-run", "--json"], { cwd: root, encoding: "utf8", shell: process.platform === "win32" });
  const packed = JSON.parse(stdout);
  const files = (packed[0] ?? Object.values(packed)[0]).files.map((file) => file.path);
  for (const file of files) assert.match(file, /^(LICENSE|README\.md|package\.json|engine\/\w+\.mjs|mcp\/(cli|limits|tools|wallet)\.mjs)$/);
  for (const needed of ["engine/index.mjs", "mcp/cli.mjs"]) assert.ok(files.includes(needed), needed);
  for (const file of files.filter((name) => name.endsWith(".mjs"))) {
    for (const [, from] of fs.readFileSync(path.join(root, file), "utf8").matchAll(/^import .*? from "([^"]+)"/gm)) {
      if (from.startsWith(".")) assert.ok(files.includes(path.posix.join(path.posix.dirname(file), from)), `${file} needs ${from}`);
      else if (!from.startsWith("node:")) assert.ok(pkg.dependencies[from.split("/").slice(0, from[0] === "@" ? 2 : 1).join("/")], `${file} needs ${from}`);
    }
  }
});

test("real money needs a limit, and nonsense makes no wallet", (t) => {
  const { folder, env } = home(t);
  for (const args of [["--network", "mainnet"], ["--network", "moon"], ["--limit", "TEUR=1"], ["--limit", "XLM=lots"], ["--budget", "EURC=1"]]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8", input: "", timeout: 20_000 });
    assert.deepEqual([status, stdout], [1, ""], args.join(" "));
    assert.match(stderr, /^tender: /);
  }
  assert.deepEqual(fs.readdirSync(folder), []);
});

test("an agent's app starts it, gets the tools and never sees the key", { timeout: 20_000 }, async (t) => {
  const { folder, env } = home(t);
  const child = spawn(process.execPath, [cli, "--network", "mainnet", "--limit", "EURC=0.05"], { env });
  t.after(() => child.kill());
  let seen = "";
  child.stderr.on("data", (data) => (seen += data));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const ask = async (id, method, params) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    const { value } = await lines.next();
    seen += value;
    return JSON.parse(value).result;
  };
  const { serverInfo } = await ask(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(serverInfo.version, pkg.version);
  const { tools } = await ask(2, "tools/list", {});
  assert.deepEqual(tools.find(({ name }) => name === "buy").inputSchema.properties.pay_with.enum, ["EURC"]);
  const [, secret] = /AGENT_SECRET=(\S+)/.exec(fs.readFileSync(path.join(folder, ".tender/mainnet.env"), "utf8"));
  assert.ok(!seen.includes(secret));
});
