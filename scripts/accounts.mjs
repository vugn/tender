// The four testnet accounts of the demo and where their keys live. Testnet money has no value, and .env is never committed.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { Asset, Keypair } from "@stellar/stellar-sdk";

// In a container, KEYS_FILE points at a folder that outlives it.
const ENV_FILE = process.env.KEYS_FILE || fileURLToPath(new URL("../.env", import.meta.url));

/** The demo's own euro on testnet. Circle's EURC has no working market there (see README), so the demo issues a stand-in. */
export const TEST_EURO = "TEUR";
/** The most one purchase may cost, whatever the page asks for. */
export const LIMITS = { [TEST_EURO]: "0.05", XLM: "0.05" };

const NAMES = {
  bank: "BANK_SECRET", // issues the test euro and sells dollars for it
  agent: "AGENT_SECRET", // the buyer: holds euros and a few lumens, no dollars
  shop: "SHOP_SECRET", // where the sample shop is paid; the shop itself only knows the address
  wasit: "WASIT_TESTNET_PAYER", // pays the shop during Wasit's paid checks
};

/** The keys in .env, or null when the setup has not run. */
export function readAccounts() {
  if (!fs.existsSync(ENV_FILE)) return null;
  const text = fs.readFileSync(ENV_FILE, "utf8");
  const found = Object.entries(NAMES).map(([role, name]) => [role, new RegExp(`^${name}=(S[A-Z2-7]{55})$`, "m").exec(text)?.[1]]);
  return found.every(([, secret]) => secret) ? Object.fromEntries(found.map(([role, secret]) => [role, Keypair.fromSecret(secret)])) : null;
}

export function createAccounts() {
  const accounts = Object.fromEntries(Object.keys(NAMES).map((role) => [role, Keypair.random()]));
  const lines = Object.entries(NAMES).map(([role, name]) => `${name}=${accounts[role].secret()}`);
  // "wx" refuses to replace an .env that is already there.
  fs.writeFileSync(ENV_FILE, `# Stellar testnet keys, written by \`npm run setup\`. Do not commit or share this file.\n${lines.join("\n")}\n`, {
    mode: 0o600,
    flag: "wx",
  });
  return accounts;
}

export const testEuro = (accounts) => new Asset(TEST_EURO, accounts.bank.publicKey());
