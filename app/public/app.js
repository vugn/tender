import { engraveReceipt } from "./engrave.js";

const $ = (id) => document.getElementById(id);
const EXPLORER = "https://stellar.expert/explorer/testnet";

const MONEY = {
  TEUR: { ink: "euro", plural: "euros", rate: "For 1 euro", show: (amount) => `€${amount}` },
  EURC: { ink: "euro", plural: "euros", rate: "For 1 euro", show: (amount) => `€${amount}` },
  XLM: { ink: "lumen", plural: "lumens", rate: "For 1 lumen", show: (amount) => `${amount} XLM` },
  USDC: { ink: "dollar", plural: "dollars", rate: "For 1 dollar", show: (amount) => `$${amount}` },
};
const show = ({ amount, currency }) => MONEY[currency].show(amount);
const round = (amount, decimals = 2) => (Math.floor(Number(amount) * 10 ** decimals) / 10 ** decimals).toFixed(decimals);
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const shorten = (text) => `${text.slice(0, 6)}…${text.slice(-6)}`;
// The engine speaks in currency codes, whole addresses and "seller". This page says €, a short address and "shop".
const plain = (message) =>
  message
    .replace(/([\d.]*\d) (TEUR|EURC|XLM|USDC)\b/g, (_all, amount, currency) => MONEY[currency].show(amount))
    .replace(/\b[CG][A-Z2-7]{55}\b/g, shorten)
    .replace(/\bseller\b/g, "shop");

const spending = () => document.querySelector("input[name=spend]:checked").value;

/* The stage. Without WebGL the page works the same, only without the picture. */

let story = null;
let printed = ["€0.0094", "$0.01"]; // the amounts on the notes
const page = document.documentElement;

/** "calm" and "flat" make the page shorter. What somebody is reading stays where it is. */
function relayout(name, on) {
  const sections = [...document.querySelectorAll("main section")];
  const here = sections.findLast((section) => section.getBoundingClientRect().top <= innerHeight / 2) ?? sections[0];
  const top = () => here.querySelector("h1, h2").getBoundingClientRect().top;
  const before = top();
  page.classList.toggle(name, on);
  const shift = top() - before;
  if (Math.abs(shift) >= 1) scrollBy({ top: shift, behavior: "instant" }); // even a shift of 0 would end a scroll that is under way
}

function onCalm(calm) {
  relayout("calm", calm);
  $("motion").textContent = calm ? "Start the motion" : "Stop the motion";
  $("motion").onclick = () => story.calm(!calm);
  $("replay").hidden = calm;
}

async function openStage() {
  try {
    const [{ openStory }] = await Promise.all([import("./story.js"), document.fonts.load('700 100px "Mona Sans"')]);
    story = openStory({ stage: $("stage"), sections: [...document.querySelectorAll(".act")], onCalm });
    story.print(...printed);
    story.spend(MONEY[spending()].ink);
    $("motion").hidden = matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (error) {
    console.warn(`The stage stays closed: ${error.message}`);
    relayout("flat", true);
  }
}

/** Shows a figure everywhere it appears. A digit that changes rolls to its new place, so a live rate looks alive. */
function figure(name, text) {
  const shape = text.replace(/\d/g, "0");
  for (const place of document.querySelectorAll(`[data-figure=${name}]`)) {
    if (place.dataset.shape !== shape) {
      place.dataset.shape = shape;
      const spoken = Object.assign(document.createElement("span"), { className: "hidden" });
      const wheels = Object.assign(document.createElement("span"), { className: "wheels", ariaHidden: "true" });
      wheels.append(
        ...[...shape].map((sign) => Object.assign(document.createElement("i"), sign === "0" ? { className: "wheel" } : { textContent: sign })),
      );
      place.replaceChildren(spoken, wheels);
      place.getBoundingClientRect(); // starts new wheels at zero, so the first figure rolls in as well
    }
    const [spoken, wheels] = place.children;
    spoken.textContent = text;
    [...text].forEach((sign, index) => wheels.children[index].style.setProperty("--digit", sign));
  }
}

/* What the wallet and the shop have */

function showWallet({ agent, shop }) {
  const { TEUR, XLM, USDC } = agent.balances;
  const dollars = Number(USDC) ? `$${USDC}` : "no dollars";
  $("purse").textContent = `In your wallet: €${round(TEUR)}, ${round(XLM)} XLM, ${dollars}.`;
  $("till").textContent = `The shop has received $${shop.received} so far.`;
  $("network").textContent = "Stellar testnet";
  $("accounts").replaceChildren("Look them up: ", outside("the agent", `account/${agent.address}`), " and ", outside("the shop", `account/${shop.address}`), ".");
}

function outside(text, path) {
  const link = document.createElement("a");
  link.href = `${EXPLORER}/${path}`;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = text;
  return link;
}

async function read(path) {
  const response = await fetch(path, { signal: AbortSignal.timeout(30_000) }).catch(() => {
    throw new Error("The demo server does not answer. Try again in a moment. If you run it yourself, start it with npm run demo.");
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message);
  return body;
}

async function loadWallet() {
  try {
    showWallet(await read("/api/wallet"));
  } catch (error) {
    $("network").textContent = "No connection";
    $("purse").textContent = "The wallet could not be read.";
    $("till").textContent = "";
    offerRetry(plain(error.message));
  }
}

function showQuote({ price, cost }) {
  figure("cost", show(cost));
  figure("price", show(price));
  figure("rate", `$${(Number(price.amount) / Number(cost.amount)).toFixed(4)}`);
  $("rate-unit").textContent = MONEY[cost.currency].rate;
  printed = [cost, price].map(({ amount, currency }) => MONEY[currency].show(currency === "USDC" ? amount : Number(amount).toFixed(4)));
  story?.print(...printed);
  if (cost.currency === "TEUR") $("drawn-price").textContent = `price ${printed[0]}`;
}

let asked = 0;
async function loadQuote() {
  const mine = ++asked;
  $("bill").setAttribute("aria-busy", "true");
  try {
    const quote = await read(`/api/quote?spend=${spending()}`);
    if (mine === asked) showQuote(quote);
  } catch (error) {
    if (mine !== asked) return;
    figure("cost", "Unknown");
    figure("rate", "No rate");
    offerRetry(plain(error.message));
  }
  if (mine === asked) $("bill").removeAttribute("aria-busy");
}

/** The one line under the order slip that always says where things stand. */
function say(words, tone = "", ...more) {
  $("outcome").dataset.tone = tone;
  $("outcome").replaceChildren(words, ...more);
}

const plainButton = (words, onclick) =>
  Object.assign(document.createElement("button"), { type: "button", className: "plain", textContent: words, onclick });

function offerRetry(reason) {
  const again = plainButton("Try again", () => {
    say($("outcome").dataset.idle);
    start();
  });
  say(`${reason} `, "stopped", again);
}

function start() {
  loadWallet();
  loadQuote();
}

/* Buying */

async function* events(response) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const lines = (rest + value).split("\n");
    rest = lines.pop();
    for (const line of lines) yield JSON.parse(line);
  }
}

/** Runs one purchase. Resolves with its last event, which is either "done" or "stopped". */
async function purchase(order, onStep = () => {}) {
  const lost = { type: "stopped", message: "The demo server stopped answering. Look at the wallet before you buy again." };
  try {
    const response = await fetch("/api/buy", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(order),
    });
    if (!response.ok) return { type: "stopped", message: (await response.json()).message };
    for await (const event of events(response)) {
      if (event.type === "step") onStep(event);
      else return event;
    }
    return lost;
  } catch {
    return lost;
  }
}

const steps = Object.fromEntries([...$("steps").children].map((item) => [item.dataset.step, item]));
let clock;

function setStep(name, state, words, ms, tx) {
  const item = steps[name];
  item.dataset.state = state;
  const text = item.querySelector("p");
  text.replaceChildren(words);
  if (tx) text.append(" ", outside("See it on the ledger", `tx/${tx}`));
  item.querySelector("time")?.remove();
  if (ms !== undefined) {
    const time = document.createElement("time");
    time.textContent = seconds(ms);
    item.append(time);
  }
}

function resetSteps() {
  for (const [name, item] of Object.entries(steps)) setStep(name, "waiting", item.querySelector("p").dataset.idle);
}

const WAITING = {
  price: "Asking the shop.",
  rate: "Asking Stellar's exchange.",
  convert: "Waiting for Stellar to confirm.",
  pay: "Waiting for the shop to take the payment.",
};
const NOW = {
  price: "Asking the shop for its price.",
  rate: "Finding the rate on Stellar's exchange.",
  convert: "Buying exactly the dollars the shop wants. Stellar confirms in a few seconds.",
  pay: "Paying the shop. It answers once the payment is on the ledger.",
};
const DONE = {
  price: ({ price }) => `The shop wants ${show(price)}.`,
  rate: ({ cost, limit }) => `${show(cost)} covers it. The limit is ${show(limit)}.`,
  convert: ({ spent, bought }) => `${show(spent)} became ${show(bought)}.`,
  pay: ({ ledger }) => (ledger ? `Paid in ledger ${ledger.toLocaleString("en")}.` : "Paid."),
};

/** Follows a purchase in the row of steps and on the stage. */
function follow() {
  let began = 0;
  let current = null;
  let converted = false;
  let price;
  return {
    step({ step, state, ms, ...details }) {
      clearInterval(clock);
      story?.step(step, state);
      if (state === "start") {
        current = step;
        began = ms;
        const since = performance.now();
        setStep(step, "active", WAITING[step], 0);
        say(NOW[step]);
        const time = steps[step].querySelector("time");
        clock = setInterval(() => (time.textContent = seconds(performance.now() - since)), 100);
        return;
      }
      if (state === "skipped") {
        setStep(step, "skipped", `Not needed. The wallet still has ${show(details.holding)} from before.`);
      } else {
        setStep(step, "done", DONE[step](details), ms - began, details.tx);
      }
      if (step === "price") price = details.price;
      if (step === "rate") showQuote({ price, cost: details.cost });
      if (step === "convert") converted = true;
    },
    finish(event) {
      clearInterval(clock);
      if (event.type === "done") {
        setStep("answer", "done", answerInWords(event.answer));
        story?.deliver(event.answer.valid ? "Valid" : "Not valid");
        for (const half of document.querySelector(".wordmark").getAnimations({ subtree: true })) half.play();
      } else {
        if (current) setStep(current, "stopped", "Stopped here.");
        story?.refuse(converted);
      }
    },
  };
}

const answerInWords = ({ valid, country }) =>
  valid ? `A valid account number from ${country}.` : `Not a valid account number${country ? ` from ${country}` : ""}.`;

/** The same account number the shop would accept, so nobody converts money for a typing accident. */
const readable = (iban) => /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(iban.replace(/[\s-]/g, "").toUpperCase());
const grouped = (iban) => iban.replace(/[\s-]/g, "").toUpperCase().replace(/(.{4})(?=.)/g, "$1 ");

function complain(field, problem) {
  $(`${field}-error`).textContent = problem;
  $(field).setAttribute("aria-invalid", "true");
  $(field).focus();
}
function forgive(field) {
  $(`${field}-error`).textContent = "";
  $(field).removeAttribute("aria-invalid");
}

$("order").addEventListener("submit", async (event) => {
  event.preventDefault();
  const order = { iban: $("iban").value, spend: spending(), limit: $("limit").value.trim().replace(",", ".") };
  forgive("iban");
  forgive("limit");
  if (!readable(order.iban)) return complain("iban", "Enter an account number, such as DE89 3704 0044 0532 0130 00.");
  if (!/^\d{1,12}(\.\d{1,7})?$/.test(order.limit) || !Number(order.limit)) return complain("limit", "Enter an amount, such as 0.05.");

  lock(true, "Buying the check");
  say("Asking the shop for its price.");
  resetSteps();
  story?.start();

  const run = follow();
  const last = await purchase(order, run.step);
  run.finish(last);
  if (last.wallet) showWallet(last.wallet);
  if (last.type === "done") {
    keep({ ...last.receipt, answer: last.answer });
    const link = document.createElement("a");
    link.href = "#receipts";
    link.textContent = "See the receipt";
    say(`Bought in ${seconds(last.receipt.ms)}. ${answerInWords(last.answer)} `, "done", link);
  } else {
    say(plain(last.message), "stopped");
  }
  lock(false);
});

function lock(locked, label = "Buy the check") {
  $("fields").disabled = locked;
  $("buy").textContent = label;
  for (const button of document.querySelectorAll(".attempt")) button.disabled = locked;
}

$("iban").addEventListener("blur", () => readable($("iban").value) && ($("iban").value = grouped($("iban").value)));
for (const field of ["iban", "limit"]) $(field).addEventListener("input", () => forgive(field));
for (const sample of document.querySelectorAll("[data-iban]")) {
  sample.addEventListener("click", () => {
    $("iban").value = sample.dataset.iban;
    forgive("iban");
  });
}
function chooseMoney() {
  const { ink, plural } = MONEY[spending()];
  $("limit-unit").textContent = plural;
  $("try").dataset.ink = ink;
  story?.spend(ink);
}
for (const radio of document.querySelectorAll("input[name=spend]")) {
  radio.addEventListener("change", () => {
    chooseMoney();
    loadQuote();
  });
}

/* What stops a purchase */

for (const item of document.querySelectorAll("[data-trial]")) {
  const verdict = item.querySelector(".verdict");
  item.querySelector(".attempt").addEventListener("click", async () => {
    lock(true);
    item.dataset.state = "running";
    verdict.textContent = "Trying it for real.";
    const began = performance.now();
    const last = await purchase({ iban: $("iban").value, spend: spending(), limit: "0.05", ...JSON.parse(item.dataset.trial) });
    if (last.wallet) showWallet(last.wallet);
    const result = document.createElement("strong");
    result.textContent = `${last.type === "stopped" ? "Stopped" : "Bought"} after ${seconds(performance.now() - began)}.`;
    item.dataset.state = last.type;
    verdict.replaceChildren(result, ` ${last.type === "stopped" ? plain(last.message) : answerInWords(last.answer)}`);
    lock(false);
  });
}

/* Receipts, kept in this browser */

const STORE = "tender.receipts";
const receipts = (() => {
  try {
    return JSON.parse(localStorage.getItem(STORE)) ?? [];
  } catch {
    return [];
  }
})();

function keep(receipt) {
  receipts.unshift(receipt);
  receipts.length = Math.min(receipts.length, 6);
  try {
    localStorage.setItem(STORE, JSON.stringify(receipts));
  } catch {
    // A full or blocked store only means the list is gone after a reload.
  }
  showReceipts(true);
}

function showReceipts(printing) {
  $("no-receipts").hidden = receipts.length > 0;
  $("clear").hidden = receipts.length === 0;
  $("papers").replaceChildren(...receipts.map((receipt, index) => paper(receipt, printing && index === 0)));
}

function paper({ answer, converted, price, payment, ms, at }, printing) {
  const item = $("paper").content.cloneNode(true).querySelector("li");
  const put = (name, ...content) => item.querySelector(`.${name}`).replaceChildren(...content);
  const when = new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  put("found", answer.valid ? `Valid, ${answer.country}` : "Not valid");
  put("checked", answer.iban);
  put("reason", answer.reason);
  put("spent", converted ? show(converted.spent) : "Dollars it already had");
  put("got", show(price));
  put("took", `${seconds(ms)}, ${when}`);
  put(
    "proof",
    ...(converted ? [outside("Conversion", `tx/${converted.tx}`), " "] : []),
    ...(payment.tx ? [outside(`Payment ${shorten(payment.tx)}`, `tx/${payment.tx}`)] : ["The shop sent no payment proof."]),
  );
  const moving = printing && !page.classList.contains("calm") && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  item.classList.toggle("printing", moving);
  engraveReceipt(item.querySelector("canvas"), payment.tx ?? "", converted ? MONEY[converted.spent.currency].ink : "dollar", moving);
  return item;
}

$("clear").addEventListener("click", () => {
  receipts.length = 0;
  localStorage.removeItem(STORE);
  showReceipts();
});

/* The same trade on mainnet */

async function loadMainnet() {
  try {
    const { at, EURC, XLM } = await read("/api/mainnet");
    const prices = Object.entries({ EURC, XLM }).filter(([, amount]) => amount);
    if (!prices.length) throw new Error("no route");
    const codes = prices.map(([code]) => code).join();
    if ($("mainnet").dataset.codes !== codes) {
      $("mainnet").dataset.codes = codes;
      const places = prices.map(([code]) => {
        const place = document.createElement("span");
        place.dataset.figure = `real-${code}`;
        return place;
      });
      $("mainnet").replaceChildren("Right now, $0.01 costs ", ...places.flatMap((place, index) => (index ? [" or ", place] : [place])));
    }
    for (const [currency, amount] of prices) figure(`real-${currency}`, show({ amount, currency }));
    const time = new Date(at).toLocaleTimeString("en-GB");
    $("mainnet-note").textContent = `Read from the exchange on Stellar's main network at ${time}. This page only reads that rate. Everything it buys is paid with test money.`;
    return true;
  } catch {
    // An earlier rate stays, the note under it says when it was read.
    if (!$("mainnet").dataset.codes) $("mainnet").textContent = "The rate on Stellar's main network could not be read just now";
  }
}
// The rate is read again while somebody looks at it.
let watching;
new IntersectionObserver(([{ isIntersecting }]) => {
  clearInterval(watching);
  if (isIntersecting) watching = setInterval(async () => (await loadMainnet()) && play($("lanes")), 21_000);
}).observe($("mainnet"));

/* Drawings that show what happened. They play once when they come into view, and again when somebody asks. */

const play = (drawing) => {
  drawing.classList.remove("waiting", "playing");
  drawing.getBoundingClientRect(); // lets the browser forget the last performance
  drawing.classList.add("playing");
};
const entrance = new IntersectionObserver(
  (entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      entrance.unobserve(target);
      play(target);
    }
  },
  { rootMargin: "0px 0px -25% 0px" },
);
for (const drawing of [$("talk"), ...document.querySelectorAll("[data-trial]")]) {
  drawing.classList.add("waiting");
  entrance.observe(drawing);
}
entrance.observe($("lanes"));
$("replay").addEventListener("click", () => play($("talk")));

// The lamp over the two dollars can be held: real ink answers it, the fake stays dark.
const lamp = document.querySelector(".lamp");
const table = lamp.closest("svg");
table.addEventListener("pointermove", ({ clientX, clientY }) => {
  const { left, top, width } = table.getBoundingClientRect();
  table.closest("[data-trial]").classList.remove("playing");
  lamp.style.transform = `translate(${((clientX - left) * 320) / width - 85}px, ${((clientY - top) * 320) / width - 60}px)`;
});
table.addEventListener("pointerleave", () => (lamp.style.transform = ""));

$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("snippet").textContent);
    $("copy").textContent = "Copied";
  } catch {
    getSelection().selectAllChildren($("snippet"));
    $("copy").textContent = "Selected. Press Ctrl or Cmd and C";
  }
  setTimeout(() => ($("copy").textContent = "Copy the code"), 2500);
});

$("outcome").dataset.idle = $("outcome").textContent;
resetSteps();
showReceipts();
start();
loadMainnet();
chooseMoney();
openStage();
