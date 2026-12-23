import test from "node:test";
import assert from "node:assert/strict";
import { checkIban, readIban } from "../shop/iban.mjs";

const check = (text) => checkIban(readIban(text));

test("published example numbers are right", () => {
  // The examples countries publish for documentation. None is a real account.
  const examples = {
    "DE89 3704 0044 0532 0130 00": "Germany",
    "FR14 2004 1010 0505 0001 3M02 606": "France",
    "GB82 WEST 1234 5698 7654 32": "United Kingdom",
    "NL91 ABNA 0417 1643 00": "Netherlands",
    "ES91 2100 0418 4502 0005 1332": "Spain",
    "CH93 0076 2011 6238 5295 7": "Switzerland",
    "NO93 8601 1117 947": "Norway",
    "SA03 8000 0000 6080 1016 7519": "Saudi Arabia",
  };
  for (const [iban, country] of Object.entries(examples)) {
    const answer = check(iban);
    assert.equal(answer.valid, true, iban);
    assert.equal(answer.country, country);
    assert.equal(answer.iban, iban);
  }
});

test("one wrong or swapped character is caught", () => {
  assert.match(check("DE89 3704 0044 0532 0130 01").reason, /check digits/);
  assert.match(check("DE89 3704 0044 0523 0130 00").reason, /check digits/);
  assert.equal(check("DE89 3704 0044 0532 0130 0").reason, "An account number from Germany has 22 characters. This one has 21.");
  assert.deepEqual(check("ZZ89 3704 0044 0532"), {
    iban: "ZZ89 3704 0044 0532",
    valid: false,
    country: null,
    reason: "ZZ is not a country code used for bank accounts.",
  });
});

test("spaces, hyphens and small letters do not matter; text that is no account number is refused", () => {
  assert.equal(readIban(" de89-3704 0044 0532 0130 00 "), "DE89370400440532013000");
  for (const bad of [undefined, 5, "", "hello", "DE89", "DE89 3704 0044 0532 0130 0!", "1".repeat(80), { iban: "x" }]) assert.equal(readIban(bad), null);
});
