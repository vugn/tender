<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-on-dark.svg">
    <img src="docs/logo-on-light.svg" alt="Tender" width="300">
  </picture>
</h1>

[![Wasit](https://github.com/vugn/tender/actions/workflows/wasit.yml/badge.svg?branch=main)](https://github.com/vugn/tender/actions/workflows/wasit.yml)

Pay any price with the money your agent already holds.

![The demo page: a euro note passes through an engraved ring and comes out as a dollar note](docs/tender.webp)

Shops that sell to agents over [x402](https://www.x402.org) on Stellar name one price in one currency, and that is almost always dollars. An agent that holds euros cannot buy there. Tender reads the price, buys exactly the missing dollars on Stellar's built-in exchange, pays the shop and hands the answer to the agent. The shop changes nothing: it charges dollars and gets dollars. It has done so [with real euros, at a shop on stellar.org](#with-real-money).

Tender is for people who build or run agents that hold euros or lumens and want to buy from sellers that charge dollars.

[Watch the demo](https://youtu.be/DCBL9deSk78) (3 minutes). Every purchase in it happened on Stellar. The runs are replayed with the waiting cut, and the voice is an AI clone of the author's own.

## Try it

Open **https://tender.randa.my.id** and buy something. You do not need an account, a key or money: everything runs on Stellar testnet.

## How to run

You need Node 22 or newer and an internet connection. There are no environment variables to set and no keys to fetch.

```sh
npm ci
npm run demo
```

Open http://127.0.0.1:4420. The page shows how Tender works and lets you buy an account check yourself. Each start takes about fifteen seconds, because it tops up the test wallets and sets the test euro to today's rate. The keys it makes are for testnet only. They stay in `.env`, which git ignores.

The same purchase from the terminal:

```sh
npm run buy
npm run buy -- --spend XLM --limit 0.02
npm run buy -- https://shop.example/paid   # any x402 seller on Stellar testnet
```

```
  0.0s  price done    {"price":{"amount":"0.01","currency":"USDC"}, ...}
  1.5s  rate done     {"cost":{"amount":"0.0093879","currency":"TEUR"}, ...}
  4.3s  convert done  {"spent":{"amount":"0.0093879","currency":"TEUR"},"bought":{"amount":"0.01","currency":"USDC"}, ...}
 10.4s  pay done      {"tx":"6150ad47...","ledger":6397252}
answer {"iban":"DE89 3704 0044 0532 0130 00","valid":true,"country":"Germany", ...}
```

### On a server

The `Dockerfile` holds the page and its sample shop. `PUBLIC_URL` is the address visitors open, and `/data` keeps the test wallets from one release to the next.

```sh
docker build -t tender .
docker run -p 4420:4420 -v tender-data:/data -e PUBLIC_URL=https://tender.example tender
```

Leave `PUBLIC_URL` out to open it at http://127.0.0.1:4420.

### With real money

`npm run mainnet` buys one page from [Stellar's own x402 demo shop](https://stellar.org/x402-demo) for $0.01 of real USDC. The first run makes a wallet for this alone and shows its address. Send it 5 XLM and run the command again: it says what the purchase costs and pays only after you type `yes`.

```sh
npm run mainnet                    # pays in lumens
npm run mainnet -- --spend EURC    # pays in real euros, and offers to buy 0.05 first when the wallet has none
```

One purchase may cost at most 0.20 XLM or 0.02 EURC. The key stays in `.env.mainnet` on your computer. Do not delete that file while the wallet still holds money.

On 23 December 2026 it bought that page twice. The wallet held no dollars before either purchase, and Tender's authors do not run the shop.

| Paid with | $0.01 cost | Conversion | Payment |
| --- | --- | --- | --- |
| Euros, Circle's EURC | 0.009401 EURC | [2c55bf…](https://stellar.expert/explorer/public/tx/2c55bfc0b3c7b8979d58db5b25b719299ac88784d721640d188598ddf7c309d9) | [cd52a3…](https://stellar.expert/explorer/public/tx/cd52a311230ac16dad6655f49d99835dc3a9ed23145356ed4264deaab7f02447) |
| Lumens | 0.0885855 XLM | [053de0…](https://stellar.expert/explorer/public/tx/053de04191f6bea859f41d634b4ca9c91730b9da2a33c90664da546f575f0ad6) | [6dc4db…](https://stellar.expert/explorer/public/tx/6dc4dbb0d0783f40898f8afa2b29de2831daa3e3c6abb762003e6083d1a0cef9) |

## Give it to your AI agent

Tender is also an [MCP](https://modelcontextprotocol.io) server, so Claude and other apps can buy with it from a normal sentence. There is no account, email or password: the agent's wallet is the account.

```sh
claude mcp add tender -- npx -y @tenderlabs/tender@latest
```
The first use makes a test wallet for the agent and fills it with free test lumens. Then ask, for example: "What does https://stellar.org/x402-demo/api/protected/testnet cost? Buy it if it is under 2 cents."

Other apps that speak MCP take the same thing as JSON:

```json
{
  "mcpServers": {
    "tender": { "command": "npx", "args": ["-y", "@tenderlabs/tender@latest"] }
  }
}
```
For real money you choose the network and the limits yourself:

```sh
npx -y @tenderlabs/tender@latest --network mainnet --limit EURC=0.05 --budget EURC=0.50
```
Run in a terminal, this shows the wallet's address, so you can send it money, and the command that connects your agent. The key is made on your computer and stays in `~/.tender`. Nobody has audited this code, so keep only what you can afford to lose in that wallet. To use a wallet you already have, set `AGENT_SECRET`. With real money, name a version instead of `latest`, so the code only changes when you decide.

| Tool | What it does |
| --- | --- |
| `get_wallet` | Says what the wallet holds, the limits and what is left of the budget. |
| `get_price` | Asks an address for its price and says what that costs in the wallet's money. Pays nothing. |
| `buy` | Converts, pays, and returns the seller's answer with links to both transactions. |

You set the limits when you start the server, and nothing the agent says can raise them. `--limit` is the most one purchase may cost and `--budget` the most all purchases may cost until the server stops. Without `--budget` it is ten times the limit. On testnet the limit is 0.05 XLM unless you set one. Only the currencies you name in `--limit` can be spent.

The agent chooses the address, so these tools can open any web address your computer can reach, including services on the computer itself. Connect one app at a time to a wallet.

### With the demo's test euros

In a copy of this repository, `npm ci`, `npm run setup` and `claude` are enough: Claude Code finds the demo's own server in `.mcp.json`. It spends test euros and knows the sample shop. On 23 December 2026 it was asked "Is DE89 3704 0044 0532 0130 01 a correct account number? Spend at most 2 euro cents to find out." and answered in 21 seconds with a real testnet purchase. The conversation is on the demo page, unedited, with links to [its conversion](https://stellar.expert/explorer/testnet/tx/a6cefe052e4f2867f404f55595b682ccc1ea3205d8743220ab79194c33d5a6bd) and [its payment](https://stellar.expert/explorer/testnet/tx/cb4b71047b250780584917cede7db86b0ff4a67876ece659ca8d83b39a606a90). It uses the same wallet as the demo page, so buy with one of them at a time.

## Use it in your own code

```sh
npm install @tenderlabs/tender
```

```js
import { createTender } from "@tenderlabs/tender";

const tender = createTender({
  secret: process.env.AGENT_SECRET,
  network: "stellar:testnet",
  limits: { XLM: "0.10", EURC: "0.05" },
});

const { response, receipt } = await tender.fetch("http://127.0.0.1:4413/check", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ iban: "DE89 3704 0044 0532 0130 00" }),
});
```

While the demo is open, `node --env-file=.env your-agent.mjs` runs this with its test wallet.

| Option | What it does |
| --- | --- |
| `limits` | The most one purchase may cost, per currency. Only these currencies are converted, and the first one that covers the price is used. |
| `budget` | The most all purchases together may cost, per currency, for as long as this `tender` lives. Optional. |
| `currencies` | More tokens to trust, as `{ CODE: issuer }`. Lumens and Circle's USDC and EURC are trusted already. |
| `slippagePercent` | How far the rate may move between the quote and the conversion. The default is 1. |
| `rpcUrl` | The Stellar RPC to use. Required on mainnet. |

`tender.fetch(url, init, { spend, limit, onStep })` returns the seller's `response` and a `receipt`. The receipt is `null` when the seller asked for nothing. `spend` picks one currency, `limit` lowers the limit for this purchase, and `onStep` is told about every step. `tender.quote(url, init)` says what a purchase would cost and pays nothing.

## How a purchase works

1. **Ask the price.** The seller answers `402 Payment Required` with its price, its token and its address.
2. **Find the rate.** Stellar's exchange says what that price costs in the agent's currency. This is compared with the limit before anything moves.
3. **Buy the dollars.** One transaction opens a dollar line in the wallet if it has none and buys the exact amount that is missing. The network carries out all of it or none of it.
4. **Pay the seller.** The agent signs permission for one transfer, of this amount, to this address. The seller's facilitator puts it on the ledger and pays that fee.
5. **Get the answer.** The seller delivers and the agent gets a receipt with both transactions.

If the wallet already holds some of the seller's currency, that goes first and only the rest is bought.

## What stops a purchase

Every refusal is an error with a `code`, a sentence for people, and `converted` and `charged`, which say where the money is.

| Code | When |
| --- | --- |
| `over_limit` | The price costs more than the limit. |
| `over_budget` | The price costs more than what is left of the budget. |
| `no_limit` | The chosen currency has no limit, so it may not be spent. |
| `unknown_token` | The seller wants a token whose issuer is not trusted, even if it is called USDC. |
| `other_network`, `no_price`, `open_too_long` | The seller is on another network, sent no usable price, or wants a payment that stays valid longer than ten minutes. |
| `no_route`, `price_moved` | Nobody sells the seller's currency, or the rate moved past the allowed slippage. |
| `insufficient_funds`, `low_reserve` | The wallet has too little of the currency, or too few lumens for Stellar's deposit and fees. |
| `seller_refused`, `payment_refused`, `no_answer` | The seller answered with an error, did not accept the payment, or went silent. |

A signed payment is sent again when the seller is a moment behind, but never signed twice. Stellar accepts it once at most, so a repeat cannot charge twice. After a failure Tender reads the wallet on the ledger to see whether the money left, and does not take the seller's word for it.

## What is real here and what is a stand-in

- **Real:** every conversion and payment is a transaction on Stellar testnet that you can look up. Lumens are exchanged in a testnet pool that other people funded. Payments go through the public x402.org facilitator.
- **No contract of its own:** Tender deploys nothing. It uses Stellar's built-in exchange (a strict-receive path payment) and Circle's USDC contract, [`CCW67T…`](https://stellar.expert/explorer/public/contract/CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75) on mainnet and [`CBIELT…`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) on testnet.
- **Stand-in:** the test euro, `TEUR`. Circle's EURC exists on testnet but has no working market there: when this was built, one pool held 0.0025 EURC against 44,332 USDC and quoted nonsense. So the demo issues its own euro and sells dollars for it at the rate Stellar's mainnet exchange shows, read again every hour.
- **Stand-in:** on the demo page you play the agent. With the MCP server the buyer is a real language model.
- **Live shop:** the sample shop also sells for real money, at `POST https://tender-shop.randa.my.id/check`: $0.01 of USDC on Stellar mainnet per account number checked. On 26 December 2026 Wasit's paid run passed 11 of 11 checks against this shop's code on a local address, and its read-only checks pass on the live one ([both results](https://github.com/wasit-labs/wasit/issues/116)).
- **Real money, two cents so far:** the two purchases [above](#with-real-money) are all Tender has bought on mainnet. Nothing larger has been tried and nobody has audited the code.

Know these limits before you use it: run one process per wallet, because purchases only queue up inside one `createTender`. The wallet needs a few lumens: Stellar asks for a deposit of 0.5 XLM per currency and a small fee per conversion.

## The sample shop

`npm start` runs a small shop with one paid route, `POST /check`, at $0.01. It says whether an international bank account number (IBAN) was typed correctly, which a bookkeeping agent wants to know before it pays an invoice. It checks the country, the length and the check digits. It cannot tell whether the account is open.

A request without an account number gets `400` and is not charged.

## Check the shop with Wasit

[Wasit](https://github.com/wasit-labs/wasit) tests x402 services on Stellar. `wasit.config.json` describes the shop, and `.github/workflows/wasit.yml` runs the checks on every pull request and on `main`.

Free, signs nothing:

```sh
npx -y @wasit-dev/cli@0.8.0 run --read-only --start
```

With payments in test USDC, about two minutes. `npm run setup` prepares the payer and keeps its key in `.env`:

```sh
STELLAR_PRIVATE_KEY="$(sed -n 's/^WASIT_TESTNET_PAYER=//p' .env)" npx -y @wasit-dev/cli@0.8.0 run --start
```

On 23 December 2026 the full run passed X402-01 to X402-11: [its output](docs/wasit-testnet.txt).

In GitHub Actions, the full testnet run needs the repository secret `WASIT_TESTNET_PAYER` (the same key), and the read-only mainnet run needs `OZ_MAINNET_API_KEY` and your own mainnet address in `wasit.config.json`. Stop the demo before a local run, because both use port 4413.

## In this repository

| Folder | What it is |
| --- | --- |
| `engine/` | Tender itself. It knows nothing about the shop, the page or Wasit. |
| `mcp/` | The MCP server that gives Tender to an AI agent. |
| `shop/` | The sample seller that Wasit tests. |
| `app/` | The demo page and its small server. The picture is three.js with hand-written shaders, in `app/public/scene.js`. |
| `scripts/` | Testnet setup, the terminal buyer, and the one that spends real money. |
| `test/` | `npm test`. Runs offline in about two seconds. |

The reasons behind the page's look, and what each movement tells, are in [DESIGN.md](DESIGN.md).

## Licence

MIT. The shop, its tests and the workflow started from [wasit-starter](https://github.com/wasit-labs/wasit-starter), also MIT. [three.js](https://threejs.org), installed from npm, is MIT as well. The fonts, Mona Sans and Martian Mono, are under the SIL Open Font License, and their licences sit next to them.
