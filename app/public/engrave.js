// What every engraving on the page shares: the inks, the petals and the rosette. Receipts are drawn here, the stage in scene.js.

const TAU = Math.PI * 2;

/** The inks, as [red, green, blue]: bright on dark paper, deep on the pale receipts. */
export const INKS = {
  bright: { euro: [138, 180, 255], dollar: [123, 227, 168], lumen: [242, 207, 99], stopped: [255, 155, 133] },
  deep: { euro: [32, 76, 158], dollar: [22, 102, 62], lumen: [128, 92, 10] },
};

// Twelve stars of Europe, thirteen stars on the dollar bill, seven decimals of a lumen.
export const PETALS = { euro: 12, dollar: 13, lumen: 7 };

const css = (ink, alpha) => `rgb(${ink.join(" ")} / ${alpha})`;

/**
 * Draws a rosette's strands. A ring has a radius, a push (how far the petals bend it), a depth (of the lace), a swell (how
 * much the petals widen the lace), a number of strands and of waves per petal. `reveal` is how much of it is drawn, 0 to 1.
 */
function drawRosette(context, { x, y, size, rings, petals, reveal, steps = 300 }) {
  for (const ring of rings) {
    context.beginPath();
    for (let strand = 0; strand < ring.strands; strand++) {
      const phase = (TAU * strand) / ring.strands;
      for (let step = 0; step <= steps * reveal; step++) {
        const angle = (TAU * step) / steps;
        const petal = Math.cos(petals * angle);
        const lace = ring.depth * (1 + ring.swell * petal) * Math.cos(petals * ring.waves * angle + phase);
        const reach = size * (ring.radius + ring.push * petal + lace);
        const at = [x + reach * Math.cos(angle), y + reach * Math.sin(angle)];
        if (step) context.lineTo(...at);
        else context.moveTo(...at);
      }
    }
    context.stroke();
  }
}

/** Sizes a canvas to its box, in device pixels, whenever the box changes. */
function fit(canvas, onSize) {
  const context = canvas.getContext("2d");
  new ResizeObserver(() => {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    onSize(width, height);
  }).observe(canvas);
  return context;
}

/** The engraving on a paper receipt. The payment's transaction hash decides the shape of its rosette. */
export function engraveReceipt(canvas, hash, currency, printing) {
  const byte = (index) => parseInt(hash.slice(index * 2, index * 2 + 2), 16) / 255 || 0;
  const petals = 5 + Math.round(byte(0) * 12);
  const rings = [
    { radius: 0.8, push: 0.03 + byte(1) * 0.05, depth: 0.08 + byte(2) * 0.04, swell: byte(3) - 0.5, strands: 16, waves: 1 + (byte(4) > 0.5) },
    { radius: 0.56, push: byte(5) * 0.12 - 0.06, depth: 0.06 + byte(6) * 0.06, swell: byte(7) - 0.5, strands: 12, waves: 1 + (byte(8) > 0.6) },
    { radius: 0.3, push: byte(9) * 0.1 - 0.05, depth: 0.05 + byte(10) * 0.07, swell: 0, strands: 8, waves: 1 },
  ];
  let reveal = printing ? 0 : 1;
  let box = [0, 0];
  const context = fit(canvas, (...size) => {
    box = size;
    draw();
  });
  function draw() {
    const [width, height] = box;
    const ink = context.createLinearGradient(0, 0, width, 0);
    ink.addColorStop(0, css(INKS.deep[currency], 0.9));
    ink.addColorStop(0.62, css(INKS.deep[currency], 0.9));
    ink.addColorStop(1, css(INKS.deep.dollar, 0.9));
    context.clearRect(0, 0, width, height);
    context.strokeStyle = ink;

    context.globalAlpha = 0.16;
    context.lineWidth = 0.8;
    context.beginPath();
    for (let line = 0; line * 7 < height + 14; line++) {
      for (let x = 0; x <= width; x += 6) {
        const y = line * 7 + 3.2 * Math.sin(x / 38 + line * (0.3 + byte(11) * 0.4)) * Math.cos(x / 150 + byte(12) * 6);
        if (x) context.lineTo(x, y);
        else context.moveTo(x, y);
      }
    }
    context.stroke();

    context.globalAlpha = 1;
    context.lineWidth = 0.6;
    // Beside the words where there is room, under them on a phone.
    const size = 92;
    const y = width < 480 ? height - size - 14 : height / 2;
    drawRosette(context, { x: width - size - 20, y, size, rings, petals, reveal });
  }
  if (!printing) return;
  const began = performance.now();
  requestAnimationFrame(function engrave(now) {
    reveal = Math.min(1, Math.max(0, now - began) / 1600);
    if (box[0]) draw();
    if (reveal < 1) requestAnimationFrame(engrave);
  });
}
