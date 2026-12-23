import { toUnits } from "../engine/amount.mjs";

/** Reads amounts from the command line, each as CODE=amount: ["EURC=0.05"] becomes { EURC: "0.05" }. */
export function amounts(pairs = [], codes) {
  return Object.fromEntries(
    pairs.map((pair) => {
      const [code, amount] = pair.split("=");
      if (!codes.includes(code) || !amount) throw new Error(`"${pair}" is not a currency and an amount, such as ${codes[0]}=0.05`);
      toUnits(amount);
      return [code, amount];
    }),
  );
}
