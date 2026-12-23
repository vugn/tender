// Directs the stage. Reading down the page explains what Tender does, and a real purchase then plays on the same stage.
import { AGENT, GONE, INSIDE, REST, SHOP, TOUCH, openScene } from "./scene.js";

const clamp = (t) => Math.min(1, Math.max(0, t));
const mix = (a, b, t) => a + (b - a) * t;
/** How far t has come from one moment to another, with a soft start and end. */
const between = (t, from, to) => {
  const done = clamp((t - from) / (to - from));
  return done * done * (3 - 2 * done);
};
const blend = (a, b, t) => Object.fromEntries(Object.keys(a).map((key) => [key, mix(a[key], b[key], t)]));

// Where the camera stands. `x` is the place on the path it looks at, `span` and `tall` say how much of the world it shows.
const OPENING = { x: 0, span: 3.2, tall: 3.05, yaw: 0.42, pitch: 0.12, roll: 0 };
const WIDE = { x: 0, span: 5.35, tall: 3.4, yaw: 0.1, pitch: 0.1, roll: 0.14 };
const AT_RING = { x: 0.1, span: 3.5, tall: 3, yaw: 0.36, pitch: 0.1, roll: 0.08 };
const AT_SHOP = { x: 1.3, span: 3.3, tall: 2.7, yaw: -0.22, pitch: 0.08, roll: 0.06 };

const IDLE = { bend: 0, flow: 0, lines: 0, slots: 1, ring: 1, note: REST, ink: 0, push: 0, accept: 0, refuse: 0, alarm: 0, slip: 0, spin: 0.05, work: 0, agent: 1 };

// Each act turns how far it has been read (0 to 1) into a camera and a state of the stage. `still` is the moment to show
// when nothing may move.
const ACTS = {
  opening: { still: 0, play: () => [OPENING, { ...IDLE, bend: 1, flow: 1, slots: 0 }] },
  without: {
    still: 0.7,
    play(t) {
      const refused = Number(t > 0.5);
      const near = between(t, 0.1, 0.5);
      return [blend(WIDE, AT_SHOP, near), { ...IDLE, ring: 0, note: mix(REST, TOUCH, near), push: refused, refuse: refused, agent: 1 - near * 2 }];
    },
  },
  with: {
    still: 0.37,
    play(t) {
      const near = between(t, 0.06, 0.24) - between(t, 0.5, 0.68);
      const note = mix(mix(REST, 0.5, between(t, 0.16, 0.5)), GONE, between(t, 0.5, 0.68));
      return [blend(WIDE, AT_RING, near), { ...IDLE, note, accept: Number(t > 0.6 && t < 0.92), slip: between(t, 0.72, 0.92), agent: 1 - near, lines: near }];
    },
  },
};
const LINES = [0.2, 0.56]; // when the second and the third line of the explanation have their turn

const TAGS = { agent: [AGENT, 1.02, -100], tender: [0, -1.5, 0], shop: [SHOP, 1.02, -100] };

/**
 * @param {object} page
 * @param {HTMLElement} page.stage        holds the canvas and the tags, and sticks while the acts scroll over it
 * @param {HTMLElement[]} page.sections   the acts, in reading order; the last one is the live purchase
 * @param {(calm: boolean) => void} page.onCalm
 */
export function openStory({ stage, sections, onCalm }) {
  const canvas = stage.querySelector("canvas");
  const tags = Object.keys(TAGS).map((name) => [stage.querySelector(`[data-tag=${name}]`), ...TAGS[name]]);
  const narrow = matchMedia("(max-width: 56rem)");
  const scene = openScene(canvas, { small: narrow.matches });
  const acts = sections.map((section) => ({ section, name: section.dataset.act, box: null }));
  const lines = [...document.querySelectorAll("[data-act=with] li")];

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let calm = reduced.matches;

  /* The live purchase */

  const trade = { ...IDLE };
  let creep = null; // while Stellar works, the note keeps inching towards this place
  let ink = "euro";
  let dealing = 0;
  let calming = 0;
  const live = () => [WIDE, trade];

  /** Puts away what lies in front of the agent and takes out a fresh note. */
  function deal() {
    clearTimeout(dealing);
    if (scene.now.note > SHOP) scene.now.note = INSIDE;
    Object.assign(trade, { note: INSIDE, slip: scene.now.slip > 0.5 ? 2 : 0, push: 0, refuse: 0, accept: 0, alarm: 0 });
    dealing = setTimeout(takeOut, calm ? 0 : 430);
    wake();
  }
  function takeOut() {
    clearTimeout(dealing);
    dealing = 0;
    scene.pay(ink);
    scene.now.slip = 0;
    Object.assign(trade, { note: REST, slip: 0, ink: 0 });
    wake();
  }
  function change(state, creepTo = null) {
    if (dealing) takeOut();
    Object.assign(trade, state);
    creep = creepTo;
    wake();
  }
  /** Lets a bright colour go again after a while: it marks a moment, not a state. */
  function relax(state, ms) {
    clearTimeout(calming);
    calming = setTimeout(() => change(state), ms);
  }

  const PLAY = {
    "price start": () => change({ accept: 0.4 }),
    "price done": () => change({ accept: 0 }),
    "rate start": () => change({ spin: 0.9 }),
    "rate done": () => change({ spin: 0.05 }),
    "convert start": () => change({ note: -0.75, work: 0.8, spin: 0.4, lines: 0.9 }, 0.12),
    "convert done": () => change({ note: TOUCH - 0.2, work: 0, spin: 0.05, lines: 0 }),
    "convert skipped": () => change({ note: TOUCH - 0.2, ink: 1 }),
    "pay start": () => change({ note: TOUCH + 0.25, accept: 0.5 }, TOUCH + 0.95),
    "pay done": () => change({ note: GONE, accept: 1 }),
  };

  /* Which act is on, and how far it has been read */

  function reading() {
    const box = stage.getBoundingClientRect();
    const line = narrow.matches ? box.bottom : box.top;
    let on = { act: acts[0], t: 0 };
    for (const act of acts) {
      const { top, height } = act.section.getBoundingClientRect();
      if (top > innerHeight * 0.55) break;
      on = { act, t: clamp((line - top) / Math.max(1, height - innerHeight + line)) };
    }
    return on;
  }

  function measure() {
    scene.resize();
    const { clientWidth: width, clientHeight: height } = canvas;
    for (const act of acts) {
      const from = act.section.getBoundingClientRect();
      const view = act.section.querySelector(".view").getBoundingClientRect();
      act.box = view.width
        ? { left: view.left - from.left, top: view.top - from.top, width: view.width, height: Math.min(view.height, height) }
        : { left: width * 0.06, top: height * 0.12, width: width * 0.88, height: height * 0.8 };
    }
    scene.quiet(narrow.matches ? 0 : 0.42);
    wake();
  }

  let raf = 0;
  let last = 0;
  let seen = true;
  let pace = 16;
  let shown = "";
  const wake = () => (raf ||= requestAnimationFrame(frame));

  function frame(now) {
    raf = 0;
    const passed = now - last;
    last = now;
    const seconds = Math.min(0.05, passed / 1000);
    // A graphics card that stays behind gets fewer pixels to fill. A pause between two frames says nothing about it.
    pace = passed < 250 && !calm ? pace + (passed - pace) * 0.03 : 16;
    if (pace > 30) {
      scene.coarser();
      pace = 16;
    }

    const { act, t } = reading();
    const { still, play } = ACTS[act.name] ?? { play: live };
    if (act.name !== shown) {
      // The explanation ends with the answer in front of the agent. The live purchase starts with a fresh note.
      if (act.name === "try" && scene.now.slip > 0.5) deal();
      shown = stage.dataset.act = act.name;
    }
    if (creep !== null) trade.note += (creep - trade.note) * (1 - Math.exp(-seconds * 0.16));
    const [camera, state] = play(calm ? still : t);
    Object.assign(scene.aim, state);
    scene.frame(act.box, camera);
    if (calm) scene.settle();
    scene.draw(seconds);

    lines.forEach((line, index) => line.toggleAttribute("data-on", calm || (t >= (LINES[index - 1] ?? -1) && t < (LINES[index] ?? 2))));
    stage.toggleAttribute("data-refused", state.refuse > 0);
    // Tags follow their things, but stay whole at the edge of the picture.
    const { clientWidth: width } = canvas;
    const halves = tags.map(([tag]) => tag.offsetWidth / 2 + 6);
    tags.forEach(([tag, at, height, lift], index) => {
      const { x, y } = scene.locate(at, height);
      const kept = Math.min(width - halves[index], Math.max(halves[index], x));
      tag.style.transform = `translate(${kept.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, ${lift}%)`;
      tag.toggleAttribute("data-off", x < act.box.left || x > width);
    });

    if (seen && !calm && !document.hidden) wake();
  }

  function settleDown(on) {
    calm = on;
    scene.freeze(on);
    onCalm(on);
    requestAnimationFrame(measure);
  }

  new ResizeObserver(measure).observe(stage);
  new IntersectionObserver(([entry]) => {
    seen = entry.isIntersecting;
    wake();
  }).observe(stage);
  document.addEventListener("visibilitychange", wake);
  addEventListener("scroll", wake, { passive: true });
  addEventListener("pointermove", ({ clientX, clientY, pointerType }) => {
    if (pointerType !== "mouse") return;
    const { left, top, width, height } = stage.getBoundingClientRect();
    const [x, y] = [((clientX - left) / width) * 2 - 1, ((clientY - top) / height) * 2 - 1];
    if (Math.abs(x) > 1 || Math.abs(y) > 1) scene.point();
    else scene.point(x, y);
  });
  reduced.addEventListener("change", ({ matches }) => settleDown(matches));

  // The first look: the ring is drawn in one go, then the money starts to run.
  scene.answer("Valid");
  measure();
  const [camera, state] = ACTS.opening.play(0);
  Object.assign(scene.aim, state);
  scene.frame(acts[0].box, camera);
  scene.settle();
  Object.assign(scene.now, { ring: 0, flow: 0 });
  settleDown(calm);

  return {
    /** Stops everything that moves, or lets it go on. */
    calm: settleDown,
    /** The amounts printed on the notes, before the ring and after it. */
    print(before, after) {
      scene.print(before, after);
      wake();
    },
    /** The money the agent holds: "euro" or "lumen". */
    spend(currency) {
      if (currency === ink) return;
      ink = currency;
      deal();
    },
    /** A purchase begins. */
    start() {
      clearTimeout(calming);
      creep = null;
      if (trade.note !== REST || trade.slip || trade.ink) deal();
      else change({ alarm: 0, refuse: 0, push: 0 });
    },
    step: (step, state) => PLAY[`${step} ${state}`]?.(),
    /** The shop delivered: the answer comes back to the agent on a slip of paper. */
    deliver(answer) {
      scene.answer(answer);
      change({ slip: 1 });
      relax({ accept: 0 }, 1800);
    },
    /** Stopped before the conversion, the note never enters the ring. After it, the dollars go back into the wallet. */
    refuse(converted) {
      change({ note: REST, work: 0, lines: 0, accept: 0, spin: 0.05, ink: Number(converted), refuse: Number(converted), alarm: Number(!converted) });
      relax({ alarm: 0, refuse: 0 }, 3200);
    },
  };
}
