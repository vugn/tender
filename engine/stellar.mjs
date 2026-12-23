// Everything Tender asks of the Stellar network. The purchase rules live in index.mjs.
import { setTimeout as sleep } from "node:timers/promises";
import { Asset, Keypair, Operation, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { x402Client } from "@x402/core/client";
import { createEd25519Signer, getNetworkPassphrase } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import { toText } from "./amount.mjs";
import { Declined } from "./declined.mjs";

const TESTNET = "stellar:testnet";
const HORIZON = { [TESTNET]: "https://horizon-testnet.stellar.org", "stellar:pubnet": "https://horizon.stellar.org" };
const TIMEOUT_MS = 15_000;
const VALID_SECONDS = 60;
// The most Tender offers per operation, in stroops (0.001 XLM). Stellar charges the going rate, usually 100.
const FEE_BID = "10000";

const FAILURES = {
  pathPaymentStrictReceiveOverSendmax: ["price_moved", "The rate moved past what was quoted."],
  pathPaymentStrictReceiveTooFewOffers: ["no_route", "There were not enough offers on the exchange to convert the money."],
  pathPaymentStrictReceiveUnderfunded: ["insufficient_funds", "The wallet does not hold enough to convert."],
  changeTrustLowReserve: ["low_reserve", "The wallet needs about 0.5 XLM more, the deposit Stellar asks to hold a new currency."],
  txInsufficientBalance: ["low_reserve", "The wallet has too little XLM for the network fee."],
};

// The cheapest way to get exactly `units` of `buy`, paying in `sell`. Null when nobody is selling.
export async function quote({ horizonUrl, sell, buy, units }) {
  const url = new URL("/paths/strict-receive", horizonUrl);
  const name = (asset) => (asset.isNative() ? "native" : `${asset.getCode()}:${asset.getIssuer()}`);
  url.searchParams.set("source_assets", name(sell));
  url.searchParams.set("destination_amount", toText(units));
  url.searchParams.set("destination_asset_type", buy.getAssetType());
  if (!buy.isNative()) {
    url.searchParams.set("destination_asset_code", buy.getCode());
    url.searchParams.set("destination_asset_issuer", buy.getIssuer());
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Horizon answered ${response.status} to a price request`);
  const routes = (await response.json())._embedded.records.map((route) => ({
    cost: BigInt(route.source_amount.replace(".", "")),
    path: route.path.map((hop) => (hop.asset_type === "native" ? Asset.native() : new Asset(hop.asset_code, hop.asset_issuer))),
  }));
  return routes.reduce((best, route) => (best && best.cost <= route.cost ? best : route), null);
}

export function connect({ secret, network, rpcUrl, horizonUrl = HORIZON[network] }) {
  const keypair = Keypair.fromSecret(secret);
  const address = keypair.publicKey();
  const networkPassphrase = getNetworkPassphrase(network);
  if (!rpcUrl && network !== TESTNET) throw new TypeError("Mainnet needs an rpcUrl");
  rpcUrl ??= "https://soroban-testnet.stellar.org";
  const server = new rpc.Server(rpcUrl, { timeout: TIMEOUT_MS, allowHttp: network === TESTNET });

  // One read for every asset, so the numbers belong to the same moment. Null means the wallet has no line for that asset.
  async function balances(assets) {
    const accountId = keypair.xdrPublicKey();
    const keys = assets.map((asset) =>
      asset.isNative()
        ? xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId }))
        : xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId, asset: asset.toTrustLineXDRObject() })),
    );
    const { entries } = await server.getLedgerEntries(...keys);
    const found = new Map(entries.map(({ key, val }) => [key.toXDR("base64"), val]));
    return keys.map((key) => {
      const entry = found.get(key.toXDR("base64"));
      return entry ? BigInt((entry.switch().name === "account" ? entry.account() : entry.trustLine()).balance().toString()) : null;
    });
  }

  // Buys exactly `units` of `buy` in one transaction, opening the line for it first when the wallet has none.
  // The network carries out all of it or none of it, and never spends more than `max`.
  async function convert({ sell, buy, units, max, path }) {
    const [account, [line]] = await Promise.all([server.getAccount(address), balances([buy])]);
    const builder = new TransactionBuilder(account, { fee: FEE_BID, networkPassphrase }).setTimeout(VALID_SECONDS);
    if (line === null) builder.addOperation(Operation.changeTrust({ asset: buy }));
    const transaction = builder
      .addOperation(
        Operation.pathPaymentStrictReceive({
          sendAsset: sell,
          sendMax: toText(max),
          destination: address,
          destAsset: buy,
          destAmount: toText(units),
          path,
        }),
      )
      .build();
    transaction.sign(keypair);
    const result = await submit(server, transaction);
    return { tx: result.txHash, ledger: result.ledger, spent: amountSold(result.resultXdr, sell) };
  }

  // Signs permission for one transfer of this amount to this seller. It cannot be used twice or for more.
  function sign(required) {
    const [{ asset, amount }] = required.accepts;
    const scheme = new ExactStellarScheme(createEd25519Signer(secret, network), { url: rpcUrl });
    const client = new x402Client()
      .register(network, scheme)
      .setSpendControls({ allowedAssets: [{ network, asset, maxAmountPerPayment: amount }] });
    return within(TIMEOUT_MS * 2, client.createPaymentPayload(required), "Signing the payment");
  }

  // The ledger that holds a transaction, or null when this node cannot confirm it.
  async function ledgerOf(tx) {
    const found = await server.pollTransaction(tx, { attempts: 5 });
    return found.status === "SUCCESS" ? found.ledger : null;
  }

  return { address, balances, quote: (request) => quote({ horizonUrl, ...request }), convert, sign, ledgerOf };
}

export async function submit(server, transaction) {
  let sent = await server.sendTransaction(transaction);
  for (let tries = 1; sent.status === "TRY_AGAIN_LATER" && tries < 5; tries++) {
    await sleep(1_000);
    sent = await server.sendTransaction(transaction);
  }
  if (sent.status === "ERROR") throw failure(sent.errorResult);
  // Polls past the moment the transaction expires, so "not found" means it can no longer happen.
  const result = await server.pollTransaction(sent.hash, { attempts: VALID_SECONDS + 10, sleepStrategy: () => 1_000 });
  if (result.status === "SUCCESS") return result;
  if (result.status === "FAILED") throw failure(result.resultXdr);
  throw new Declined("not_confirmed", "Stellar did not confirm the conversion in time, and it has expired.");
}

function failure(transactionResult) {
  const result = transactionResult.result();
  const codes = [result.switch().name];
  if (codes[0] === "txFailed") {
    for (const operation of result.results()) {
      codes.push(operation.switch().name === "opInner" ? operation.tr().value().switch().name : operation.switch().name);
    }
  }
  const known = codes.find((code) => FAILURES[code]);
  return known ? new Declined(...FAILURES[known]) : new Error(`Stellar refused the transaction (${codes.join(", ")})`);
}

// What a path payment really cost, added up from the trades it made.
function amountSold(transactionResult, sold) {
  const trades = transactionResult.result().results().at(-1).tr().pathPaymentStrictReceiveResult().success().offers();
  return trades
    .map((trade) => trade.value())
    .filter((trade) => Asset.fromOperation(trade.assetBought()).equals(sold))
    .reduce((total, trade) => total + BigInt(trade.amountBought().toString()), 0n);
}

async function within(ms, promise, what) {
  const timer = new AbortController();
  try {
    return await Promise.race([
      promise,
      sleep(ms, undefined, { signal: timer.signal }).then(() => {
        throw new Error(`${what} took longer than ${ms / 1000} seconds`);
      }),
    ]);
  } finally {
    timer.abort();
  }
}
