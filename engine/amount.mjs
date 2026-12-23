// Stellar amounts have seven decimals. Money is text at the edges and BigInt in between, never a float.
const UNIT = 10_000_000n;

export function toUnits(text) {
  const match = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(String(text).trim());
  if (!match) throw new TypeError(`Not an amount with up to seven decimals: ${JSON.stringify(text)}`);
  return BigInt(match[1]) * UNIT + BigInt((match[2] ?? "").padEnd(7, "0"));
}

export function toText(units) {
  const fraction = String(units % UNIT).padStart(7, "0").replace(/0+$/, "");
  return `${units / UNIT}${fraction && `.${fraction}`}`;
}

export const min = (a, b) => (a < b ? a : b);
