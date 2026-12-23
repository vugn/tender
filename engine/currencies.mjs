import { Asset } from "@stellar/stellar-sdk";
import { getNetworkPassphrase } from "@x402/stellar";

// Anyone can issue a token and call it USDC. These are the issuers Tender trusts, and a price in any other token is refused.
const CIRCLE = {
  "stellar:testnet": {
    USDC: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    EURC: "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO",
  },
  "stellar:pubnet": {
    USDC: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    EURC: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2",
  },
};

// `extra` adds your own trusted tokens as { CODE: issuer }.
export function currenciesFor(network, extra = {}) {
  const passphrase = getNetworkPassphrase(network);
  const assets = [
    Asset.native(),
    ...Object.entries({ ...CIRCLE[network], ...extra }).map(([code, issuer]) => new Asset(code, issuer)),
  ];
  return assets.map((asset) => ({ code: asset.getCode(), asset, contract: asset.contractId(passphrase) }));
}
