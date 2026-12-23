import test from "node:test";
import assert from "node:assert/strict";
import { toText, toUnits } from "../engine/amount.mjs";

test("amounts survive the trip from text to units and back", () => {
  for (const [text, units] of [["0", 0n], ["0.0000001", 1n], ["0.01", 100_000n], ["25", 250_000_000n], ["1234567.0093879", 12_345_670_093_879n]]) {
    assert.equal(toUnits(text), units);
    assert.equal(toText(units), text);
  }
  assert.equal(toText(toUnits("0.0500000")), "0.05");
});

test("text that is not an exact amount is refused", () => {
  for (const bad of ["", "-1", "1e3", "0.00000001", ".5", "1,5", "NaN", null, undefined]) assert.throws(() => toUnits(bad), TypeError);
});
