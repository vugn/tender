import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@stellar/stellar-sdk";

/** The secret key in `file`. The first call makes a new wallet and writes the file, readable by its owner only. */
export function openWallet(file) {
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const text = `# A Stellar wallet made by Tender. Whoever has this key can spend its money. Do not commit, share or lose this file.\nAGENT_SECRET=${Keypair.random().secret()}\n`;
    fs.writeFileSync(file, text, { mode: 0o600, flag: "wx" });
  }
  const secret = /^AGENT_SECRET=(S[A-Z2-7]{55})$/m.exec(fs.readFileSync(file, "utf8"))?.[1];
  if (!secret) throw new Error(`${file} is there but holds no key Tender can read.`);
  return secret;
}
