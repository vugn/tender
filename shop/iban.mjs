// Checks an international bank account number: known country, right length, check digits that add up (ISO 13616, mod 97).
// It proves the number was typed correctly. It cannot say whether the account is open or who owns it.

// Characters per country, from the SWIFT IBAN registry.
const LENGTHS = Object.fromEntries(
  (
    "AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BR29 BY28 CH21 CR22 CY28 CZ24 DE22 DJ27 DK18 DO28 EE20 EG29 ES24 FI18 " +
    "FK18 FO18 FR27 GB22 GE22 GI23 GL18 GR27 GT28 HN28 HR21 HU28 IE22 IL23 IQ23 IS26 IT27 JO30 KW30 KZ20 LB28 LC32 LI21 " +
    "LT20 LU20 LV21 LY25 MC27 MD24 ME22 MK19 MN20 MR27 MT31 MU30 NI28 NL18 NO15 OM23 PK24 PL28 PS29 PT25 QA29 RO24 RS22 " +
    "RU33 SA24 SC31 SD18 SE24 SI19 SK24 SM27 SO23 ST25 SV28 TL23 TN24 TR26 UA29 VA22 VG24 XK20 YE30"
  )
    .split(" ")
    .map((entry) => [entry.slice(0, 2), Number(entry.slice(2))]),
);
const countryName = new Intl.DisplayNames(["en"], { type: "region" });

/** The number without spaces, or null when the text cannot be an account number at all. */
export function readIban(text) {
  if (typeof text !== "string" || text.length > 64) return null;
  const iban = text.replace(/[\s-]/g, "").toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(iban) ? iban : null;
}

export function checkIban(iban) {
  const code = iban.slice(0, 2);
  const length = LENGTHS[code];
  const grouped = iban.match(/.{1,4}/g).join(" ");
  if (!length) return { iban: grouped, valid: false, country: null, reason: `${code} is not a country code used for bank accounts.` };
  const country = countryName.of(code);
  const answer = (valid, reason) => ({ iban: grouped, valid, country, reason });
  if (iban.length !== length) {
    return answer(false, `An account number from ${country} has ${length} characters. This one has ${iban.length}.`);
  }
  return remainder(iban) === 1
    ? answer(true, "The length and the check digits are right.")
    : answer(false, "The check digits do not add up, so at least one character is wrong.");
}

// Moves the first four characters to the end, turns letters into numbers (A is 10) and divides by 97.
function remainder(iban) {
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (letter) => letter.charCodeAt(0) - 55);
  return Number(BigInt(digits) % 97n);
}
