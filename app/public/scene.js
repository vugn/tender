// The stage. Banknotes of light run through a ring of engraved lines and change currency exactly where they cross it.
// Every line is drawn by the shaders below from the same formula as the rosettes in engrave.js; there are no models.
import { INKS, PETALS } from "./engrave.js";
import * as THREE from "./three/three.module.js";

const colour = (name) => new THREE.Vector3(...INKS.bright[name].map((channel) => channel / 255));

const NOTE = { width: 1.62, height: 0.76 };
const AGENT = -2.2; // where the money comes from, along the path
const SHOP = 2.2; // where it goes
const TURN = 0.66; // how far the ring and the slots are turned towards the viewer, in radians
const REST = AGENT + 0.42; // a note that sticks out of the agent's slot
const TOUCH = SHOP - NOTE.width / 2; // a note that touches the shop's slot
const GONE = SHOP + NOTE.width / 2 + 0.1; // a note that is all the way in
const INSIDE = AGENT - NOTE.width / 2 - 0.1; // a note that is still in the agent's slot

const COMMON = /* glsl */ `
  precision highp float;
  #define TAU 6.28318530718
  uniform float uTime, uBend;
  uniform vec2 uPixels;
  uniform vec3 uLamp, uFrom, uTo;
  const vec3 GROUND = vec3(7., 23., 28.) / 255.;
  const vec3 AXIS = vec3(${Math.cos(TURN).toFixed(6)}, 0., ${Math.sin(TURN).toFixed(6)});
  const vec3 ACROSS = vec3(${(-Math.sin(TURN)).toFixed(6)}, 0., ${Math.cos(TURN).toFixed(6)});

  // The way the money takes: straight on the stage, a rising curve in the opening picture.
  vec3 path(float s) {
    float far = s * abs(s);
    return vec3(s, uBend * far * (s < 0. ? .3 : .06), uBend * far * -.05);
  }
  // Under a UV lamp the inks light up and the paper stays dark. The pointer holds the lamp.
  float lamp(vec3 at) {
    vec3 away = at - uLamp;
    return exp(-dot(away, away) * .55);
  }
`;

// Turns a curve into a thin ribbon that always faces the viewer. Widths are in device pixels.
const RIBBON = /* glsl */ `
  vec4 ribbon(vec3 here, vec3 next, float side, float width) {
    vec4 a = projectionMatrix * viewMatrix * vec4(here, 1.);
    vec4 b = projectionMatrix * viewMatrix * vec4(next, 1.);
    vec2 along = normalize((b.xy / b.w - a.xy / a.w) * uPixels + 1e-5);
    a.xy += vec2(-along.y, along.x) * side * width / uPixels * a.w;
    return a;
  }
`;

const RING_VERTEX = /* glsl */ `
  ${COMMON} ${RIBBON}
  in float aPhase;
  in vec4 aBundle; // radius, push of the petals, depth of the lace, how much the petals swell it
  in vec3 aLace;   // waves per petal, direction, weight
  uniform vec4 uPetals; // before, after, how far between them, turn
  uniform float uSize, uDrawn;
  out float vSide, vDepth, vDrawn, vWeight;
  out vec3 vWorld;

  vec3 coil(float t, out float deep) {
    float a = TAU * t;
    float petal = mix(cos(uPetals.x * a), cos(uPetals.y * a), uPetals.z);
    float one = uPetals.x * aLace.x * a + aPhase, two = uPetals.y * aLace.x * a + aPhase;
    float lace = aBundle.z * (1. + aBundle.w * petal);
    float reach = aBundle.x + aBundle.y * petal + lace * mix(cos(one), cos(two), uPetals.z);
    deep = lace * mix(sin(one), sin(two), uPetals.z) * 1.7;
    float b = a + uPetals.w * aLace.y;
    return uSize * (reach * (ACROSS * cos(b) + vec3(0., sin(b), 0.)) + AXIS * deep);
  }
  void main() {
    float deep, ignore;
    vec3 here = coil(position.x, deep), next = coil(position.x + .0012, ignore);
    vWorld = here;
    vSide = deep;
    vWeight = aLace.z;
    vDrawn = uDrawn * 1.35 - fract(aPhase / TAU + aBundle.x) * .35 - position.x;
    vDepth = -(viewMatrix * vec4(here, 1.)).z;
    gl_Position = ribbon(here, next, position.y, max(1.3, uPixels.y * .00135));
  }
`;
const RING_FRAGMENT = /* glsl */ `
  ${COMMON}
  uniform float uNear, uGlow, uAlarm, uDrawn;
  uniform vec3 uStopped;
  in float vSide, vDepth, vDrawn, vWeight;
  in vec3 vWorld;
  out vec4 ink;
  void main() {
    if (vDrawn < 0.) discard;
    // Blue on the side the euros arrive, green on the side the dollars leave.
    vec3 tint = mix(mix(uFrom, uTo, smoothstep(-.05, .05, vSide)), uStopped, uAlarm);
    float behind = clamp((vDepth - uNear) * .38 + .5, 0., 1.);
    float light = mix(.95, .16, behind) * vWeight * (.62 + .9 * lamp(vWorld) + uGlow);
    light += smoothstep(.03, 0., vDrawn) * .9; // the tip of the pen, while the ring is being drawn
    light *= smoothstep(0., .2, uDrawn);
    ink = vec4(tint * light, 1.);
  }
`;

const STREAM_VERTEX = /* glsl */ `
  ${COMMON} ${RIBBON}
  in vec4 aLine; // angle, distance from the middle, seed, weight
  uniform float uReach;
  out float vAlong, vSeed, vDepth, vWeight;
  out vec3 vWorld;
  vec3 stream(float t) {
    float s = mix(-uReach, uReach, t);
    float open = sqrt(.16 + s * s * .12); // narrow where the ring is
    float a = aLine.x + .9 * atan(s * .7) + .12 * sin(s * 1.1 + aLine.x * 2.);
    return path(s) + vec3(0., cos(a), sin(a)) * aLine.y * open;
  }
  void main() {
    vec3 here = stream(position.x);
    vWorld = here;
    vAlong = mix(-uReach, uReach, position.x);
    vSeed = aLine.z;
    vWeight = aLine.w;
    vDepth = -(viewMatrix * vec4(here, 1.)).z;
    gl_Position = ribbon(here, stream(position.x + .004), position.y, max(1.1, uPixels.y * .0011));
  }
`;
const STREAM_FRAGMENT = /* glsl */ `
  ${COMMON}
  uniform float uFlow, uReach, uQuiet;
  in float vAlong, vSeed, vDepth, vWeight;
  in vec3 vWorld;
  out vec4 ink;
  void main() {
    vec3 tint = mix(uFrom, uTo, smoothstep(-.12, .12, dot(vWorld, AXIS)));
    float pulse = pow(.5 + .5 * sin(vAlong * 1.1 - uTime * 1.4 + vSeed), 5.);
    float ends = smoothstep(uReach, uReach * .5, abs(vAlong));
    float light = (.16 + .5 * pulse) * vWeight * ends * uFlow * (.7 + lamp(vWorld)) * smoothstep(.6, 2.4, vDepth);
    light *= mix(1., smoothstep(uQuiet - .2, uQuiet + .15, gl_FragCoord.x / uPixels.x), step(.01, uQuiet) * .85);
    ink = vec4(tint * light, 1.);
  }
`;

const NOTE_VERTEX = /* glsl */ `
  ${COMMON}
  uniform vec2 uNote;
  uniform float uAt, uSeed, uPush, uLift;
  out vec2 vAt;
  out vec3 vWorld, vFace;
  out float vDepth;
  vec3 sheet(vec2 p) {
    float crumple = uPush * smoothstep(-.35, .5, p.x / uNote.x);
    float s = uAt + p.x * (1. - .22 * crumple);
    vec3 along = normalize(path(s + .02) - path(s - .02));
    float roll = uBend * .5 * sin(s * .5 + uSeed * 5.) + .1 * sin(s * .8 + uSeed);
    vec3 up = vec3(0., cos(roll), sin(roll));
    up = normalize(up - along * dot(up, along));
    vec3 face = cross(along, up);
    float wave = (.022 + .05 * uBend) * sin(s * 2.7 - uTime * 1.5 + p.y * 1.4 + uSeed * 9.);
    wave += crumple * .085 * sin(p.x * 21. + p.y * 3.);
    return path(s) + vec3(0., uLift, 0.) + up * p.y + face * wave;
  }
  void main() {
    vec2 p = position.xy * uNote;
    vec3 here = sheet(p);
    vAt = p;
    vWorld = here;
    vFace = normalize(cross(sheet(p + vec2(.01, 0.)) - here, sheet(p + vec2(0., .01)) - here));
    vec4 view = viewMatrix * vec4(here, 1.);
    vDepth = -view.z;
    gl_Position = projectionMatrix * view;
  }
`;
const NOTE_FRAGMENT = /* glsl */ `
  ${COMMON}
  uniform vec2 uNote;
  uniform vec4 uPetals;
  uniform float uInk, uRing, uAlpha, uWork, uSlots;
  uniform sampler2D uWords;
  uniform vec3 uAgent, uShop;
  in vec2 vAt;
  in vec3 vWorld, vFace;
  in float vDepth;
  out vec4 ink;

  // An engraved line wherever the phase is a whole number. The share of ink is "tone". Lines too fine to draw become grey.
  float engrave(float phase, float tone, float change) {
    float away = abs(fract(phase - .5) - .5);
    float line = smoothstep(change, 0., away - tone * .5);
    return mix(line, tone, smoothstep(.3, .8, change));
  }
  // One bundle of a rosette: which of its strands passes through this point?
  float bundle(float r, float a, float da, float petals, vec4 shape, float strands, float waves) {
    float petal = cos(petals * a);
    float at = (r - shape.x - shape.y * petal) / (shape.z * (1. + shape.w * petal));
    if (abs(at) > 1.) return 0.;
    float strand = acos(clamp(at, -1., 1.)), turn = petals * waves * a;
    float change = (fwidth(strand) + petals * waves * da) * strands / TAU;
    float tone = .2;
    return max(engrave((strand - turn) * strands / TAU, tone, change), engrave((-strand - turn) * strands / TAU, tone, change));
  }
  float rosette(vec2 p, float petals) {
    float r = length(p), a = atan(p.y, p.x), b = atan(-p.y, -p.x);
    float da = min(fwidth(a), fwidth(b)); // one of the two has no seam here
    float lines = bundle(r, a, da, petals, vec4(.83, .05, .115, .4), 13., 1.);
    lines = max(lines, bundle(r, a, da, petals, vec4(.58, -.04, .1, -.38), 9., 1.));
    return max(lines, bundle(r, a, da, petals, vec4(.31, .03, .1, .3), 6., 1.));
  }
  // The background of the note: level lines that part around the rosette like water around a stone.
  float waves(vec2 p, vec2 middle, float size, float beat) {
    vec2 q = p - middle;
    float stone = size * size * 1.12, reach = dot(q, q);
    float level = q.y * (1. - stone / max(reach, stone)) + .012 * sin(p.x * 13. + beat) * smoothstep(stone, stone * 2.5, reach);
    float phase = level * 46.;
    float tone = .3 + .16 * sin(p.x * 4.2 + p.y * 6. + beat);
    return reach < stone ? 0. : engrave(phase, tone, fwidth(phase));
  }

  void main() {
    if (uSlots > .5 && (dot(vWorld - uAgent, AXIS) < 0. || dot(vWorld - uShop, AXIS * vec3(-1., 1., 1.)) < 0.)) discard;

    // Where this point is on its way through the ring. It is a euro before and a dollar after.
    float side = dot(vWorld, AXIS);
    float changed = smoothstep(-.018, .018, side + .012 * sin(vAt.y * 60. + uTime * 7.) * uWork);
    changed = mix(uInk > .5 ? 1. : 0., changed, uInk < .5 ? uRing : 0.);

    vec2 middle = vec2(-uNote.x * .245, 0.);
    float size = uNote.y * .47;
    vec2 q = (vAt - middle) / size;
    float before = changed < 1. ? rosette(q, uPetals.x) : 0.;
    float after = changed > 0. ? rosette(q, uPetals.y) : 0.;
    float lace = mix(before, after, changed);
    float ground = waves(vAt, middle, size, mix(0., 2.4, changed));

    vec2 words = texture(uWords, vAt / uNote + .5).rg;
    float word = mix(words.r, words.g, changed);
    vec2 edge = uNote * .5 - abs(vAt);
    float border = min(edge.x, edge.y), step1 = fwidth(border);
    float frame = smoothstep(step1, 0., abs(border - .006) - .003) + .6 * smoothstep(step1, 0., abs(border - .034) - .0012);

    vec3 tint = mix(uFrom, uTo, changed);
    float facing = abs(dot(normalize(vFace), normalize(cameraPosition - vWorld)));
    float uv = lamp(vWorld);
    float light = lace * .92 + ground * .24 * (1. - smoothstep(.0, .5, word)) + frame * .8;
    vec3 paper = mix(vec3(.035, .105, .125), vec3(.075, .19, .215), pow(facing, 3.)) + tint * .035;
    vec3 lit = paper + tint * light * (.55 + .45 * facing + .75 * uv);
    lit = mix(lit, tint * .35 + vec3(.72), word * .94);

    // The crossing itself: the one place where two inks meet.
    float crossing = uRing * step(uInk, .5) * exp(-side * side * 2600.);
    lit += mix(uFrom, uTo, .5 + side * 8.) * crossing * 1.1 + crossing * .3;
    ink = vec4(mix(GROUND, lit, uAlpha), uAlpha);
  }
`;

// What the agent bought: a slip of pale paper that comes out of the shop and passes in front of the ring.
const SLIP_VERTEX = /* glsl */ `
  ${COMMON}
  uniform vec2 uNote;
  uniform float uAt, uArc;
  out vec2 vAt;
  out vec3 vWorld;
  void main() {
    vec2 p = position.xy * uNote;
    float s = uAt + p.x;
    vWorld = vec3(s, p.y - .1 * uArc, .05 + 1.5 * uArc + .03 * sin(s * 3. - uTime * 2.) * uArc + .16 * uArc * p.x);
    vAt = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
  }
`;
const SLIP_FRAGMENT = /* glsl */ `
  ${COMMON}
  uniform vec2 uNote;
  uniform float uAlpha;
  uniform vec3 uShop, uAgent;
  uniform sampler2D uWords;
  in vec2 vAt;
  in vec3 vWorld;
  out vec4 ink;
  void main() {
    if (dot(vWorld - uShop, AXIS * vec3(-1., 1., 1.)) < 0. || dot(vWorld - uAgent, AXIS) < 0.) discard;
    vec3 paper = vec3(219., 231., 225.) / 255.;
    float level = vAt.y * 60. + .7 * sin(vAt.x * 9.) * cos(vAt.x * 2.);
    float lines = smoothstep(fwidth(level), 0., abs(fract(level - .5) - .5) - .09);
    vec2 edge = uNote * .5 - abs(vAt);
    float border = min(edge.x, edge.y);
    float frame = smoothstep(fwidth(border), 0., abs(border - .03) - .004);
    vec3 lit = mix(paper, vec3(.09, .4, .24), lines * .16 + frame * .6);
    lit = mix(lit, vec3(.043, .133, .16), texture(uWords, vAt / uNote + .5).r);
    ink = vec4(mix(GROUND, lit, uAlpha), uAlpha);
  }
`;

const DUST_VERTEX = /* glsl */ `
  ${COMMON}
  in vec4 aSeed;
  uniform float uWork, uSize;
  out float vSide, vLight;
  void main() {
    // Ink that comes off one side of the paper, runs once around the ring and lands on the other.
    float t = fract(uTime * (.22 + .2 * aSeed.x) + aSeed.y);
    float a = TAU * (aSeed.z + t * .55), away = sin(t * 3.14159);
    float r = uSize * mix(.12 + .3 * aSeed.w, .5 + .42 * aSeed.w, away);
    float deep = (t - .5) * (.35 + .5 * aSeed.x);
    vec3 at = r * (ACROSS * cos(a) + vec3(0., sin(a), 0.)) + AXIS * deep;
    vSide = deep;
    vLight = away * uWork;
    vec4 view = viewMatrix * vec4(at, 1.);
    gl_Position = projectionMatrix * view;
    gl_PointSize = uPixels.y * (.004 + .009 * aSeed.w * aSeed.w) / max(.4, -view.z * .3);
  }
`;
const DUST_FRAGMENT = /* glsl */ `
  ${COMMON}
  in float vSide, vLight;
  out vec4 ink;
  void main() {
    float dot_ = smoothstep(.5, .1, length(gl_PointCoord - .5));
    ink = vec4(mix(uFrom, uTo, smoothstep(-.06, .06, vSide)) * dot_ * vLight, 1.);
  }
`;

const FLARE_VERTEX = /* glsl */ `
  ${COMMON}
  out vec2 vAt;
  void main() {
    vAt = position.xy * 2.;
    vec4 view = viewMatrix * vec4(0., 0., 0., 1.);
    view.xy += vAt * vec2(1.3, 1.15);
    gl_Position = projectionMatrix * view;
  }
`;
const FLARE_FRAGMENT = /* glsl */ `
  ${COMMON}
  uniform float uWork, uHeight;
  in vec2 vAt;
  out vec4 ink;
  void main() {
    vec2 q = vec2(vAt.x * 1.3, max(0., abs(vAt.y) * 1.15 - uHeight));
    float d = length(q);
    float fade = smoothstep(1., .2, length(vAt));
    vec3 tint = mix(uFrom, uTo, smoothstep(-.12, .12, vAt.x));
    ink = vec4(tint * (.3 * exp(-d * 7.) + .12 * exp(-d * 2.4)) * fade * uWork, 1.);
  }
`;

const SLOT_VERTEX = /* glsl */ `
  ${COMMON}
  uniform vec3 uPlace, uOut, uSide;
  uniform vec2 uPlate;
  out vec2 vAt;
  out vec3 vWorld;
  void main() {
    vAt = position.xy * uPlate;
    vWorld = uPlace + uSide * vAt.x + vec3(0., vAt.y, 0.);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
  }
`;
const SLOT_FRAGMENT = /* glsl */ `
  ${COMMON}
  uniform vec2 uPlate;
  uniform vec3 uTint, uAlarm;
  uniform float uAlpha, uAccept, uRefuse;
  in vec2 vAt;
  in vec3 vWorld;
  out vec4 ink;
  float engrave(float phase, float tone, float change) {
    float away = abs(fract(phase - .5) - .5);
    return mix(smoothstep(change, 0., away - tone * .5), tone, smoothstep(.3, .8, change));
  }
  void main() {
    // Upright lines that open around a slot as tall as a note.
    vec2 q = vec2(vAt.x, max(0., abs(vAt.y) - .4));
    float r = length(q), stone = .012 + .02 * uAccept;
    float level = vAt.x * (1. + stone / max(r * r, .006));
    float phase = level * 22.;
    float lines = engrave(phase, .24 + .1 * sin(vAt.y * 5.), fwidth(phase));
    float slot = r - .034;
    float cut = smoothstep(fwidth(slot), 0., slot);
    vec2 corner = abs(vAt) - uPlate * .5 + .1;
    float edge = length(max(corner, 0.)) + min(max(corner.x, corner.y), 0.) - .1;
    if (edge > 0.) discard;
    float frame = smoothstep(fwidth(edge), 0., abs(edge + .012) - .005);
    vec3 tint = mix(uTint, uAlarm, uRefuse);
    float near = exp(-max(slot, 0.) * mix(9., 3.2, max(uAccept, uRefuse)));
    float light = lines * (.2 + .5 * near + .6 * max(uAccept, uRefuse) * near + .5 * lamp(vWorld)) + frame * .75;
    vec3 lit = vec3(.03, .092, .11) + tint * light + tint * smoothstep(.03, 0., abs(slot)) * .8;
    ink = vec4(mix(GROUND, mix(lit, vec3(.004, .016, .02), cut), uAlpha), uAlpha);
  }
`;

/** A strip with two points per step. The shaders bend it along a curve. */
function strip(steps) {
  const points = [];
  const corners = [];
  for (let step = 0; step <= steps; step++) {
    points.push(step / steps, -1, 0, step / steps, 1, 0);
    if (step < steps) corners.push(...[0, 1, 2, 2, 1, 3].map((corner) => step * 2 + corner));
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(corners);
  return geometry;
}
const each = (geometry, name, size, values) => geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(values), size));

// The same places every time, so the picture is the same on every visit.
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const mix = (a, b, t) => a + (b - a) * t;

export { AGENT, GONE, INSIDE, REST, SHOP, TOUCH };

/** Opens the stage on a canvas. Throws when the browser has no WebGL 2. */
export function openScene(canvas, { small = false } = {}) {
  THREE.ColorManagement.enabled = false; // the inks are the page's own sRGB values, mixed as such
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setClearColor(0x07171c, 1);
  const world = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);

  const shared = {
    uTime: { value: 0 },
    uBend: { value: 1 },
    uPixels: { value: new THREE.Vector2(1, 1) },
    uLamp: { value: new THREE.Vector3(0, 0, 4) },
    uFrom: { value: colour("euro") },
    uTo: { value: colour("dollar") },
    uPetals: { value: new THREE.Vector4(PETALS.euro, PETALS.dollar, 0, 0) },
    uSize: { value: 1.3 },
    uWork: { value: 0 },
  };
  const material = (vertexShader, fragmentShader, uniforms, more) =>
    new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: { ...shared, ...uniforms }, ...more });
  const light = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, side: THREE.DoubleSide };
  const paper = { transparent: true, side: THREE.DoubleSide };
  const put = (geometry, look, order) => {
    const mesh = new THREE.Mesh(geometry, look);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    world.add(mesh);
    return mesh;
  };

  // The ring: three bundles of strands, wound against each other.
  const bundles = [
    { shape: [0.835, 0.045, 0.1, 0.4], strands: 30, lace: [1, 1, 0.62] },
    { shape: [0.655, -0.03, 0.062, -0.38], strands: 20, lace: [1, -1, 0.55] },
    { shape: [0.565, 0.012, 0.018, 0], strands: 6, lace: [2, 1, 0.9] },
  ];
  const strands = bundles.flatMap(({ shape, strands, lace }) => {
    const count = small ? Math.ceil(strands * 0.6) : strands;
    return Array.from({ length: count }, (_, strand) => ({ phase: (Math.PI * 2 * strand) / count, shape, lace }));
  });
  const coil = strip(small ? 320 : 520);
  each(coil, "aPhase", 1, strands.map(({ phase }) => phase));
  each(coil, "aBundle", 4, strands.flatMap(({ shape }) => shape));
  each(coil, "aLace", 3, strands.flatMap(({ lace }) => lace));
  coil.instanceCount = strands.length;
  const ring = put(coil, material(RING_VERTEX, RING_FRAGMENT, { uDrawn: { value: 1 }, uNear: { value: 5 }, uGlow: { value: 0 }, uAlarm: { value: 0 }, uStopped: { value: colour("stopped") } }, light), 4);

  // The lines that carry the notes.
  const dice = random(12);
  const bands = 5;
  const perBand = small ? 9 : 18;
  const count = bands * perBand;
  const flow = strip(140);
  each(flow, "aLine", 4, Array.from({ length: count }, (_, line) => {
    const band = Math.floor(line / perBand);
    const across = (line % perBand) / (perBand - 1);
    return [band * 1.2566 + across * 0.62, 1.15 + 0.5 * (band % 2) + across * 0.85, band * 1.7 + across * 1.4, 0.35 + 0.65 * Math.sin(across * Math.PI)];
  }).flat());
  flow.instanceCount = count;
  const stream = put(flow, material(STREAM_VERTEX, STREAM_FRAGMENT, { uFlow: { value: 1 }, uReach: { value: 9 }, uQuiet: { value: 0 } }, light), 1);

  // Ink in the air while a note crosses.
  const dust = new THREE.BufferGeometry();
  const specks = small ? 500 : 1400;
  dust.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(specks * 3), 3));
  dust.setAttribute("aSeed", new THREE.Float32BufferAttribute(Float32Array.from({ length: specks * 4 }, dice), 4));
  const specksOfInk = new THREE.Points(dust, material(DUST_VERTEX, DUST_FRAGMENT, {}, light));
  specksOfInk.frustumCulled = false;
  specksOfInk.renderOrder = 5;
  world.add(specksOfInk);
  const flare = put(new THREE.PlaneGeometry(1, 1), material(FLARE_VERTEX, FLARE_FRAGMENT, { uHeight: { value: NOTE.height * 0.42 } }, { ...light, depthTest: false }), 5);

  // Words printed on paper, as a mask. Red and green hold two texts for the same place.
  function print(height, align, x, y, room, largest) {
    const page = Object.assign(document.createElement("canvas"), { width: 1024, height });
    const texture = new THREE.CanvasTexture(page);
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const write = (...texts) => {
      const pen = page.getContext("2d");
      pen.globalCompositeOperation = "source-over";
      pen.fillStyle = "#000";
      pen.fillRect(0, 0, 1024, height);
      pen.globalCompositeOperation = "lighter";
      pen.textAlign = align;
      pen.fontStretch = "expanded";
      texts.forEach((text, index) => {
        let size = largest;
        do pen.font = `700 ${(size -= 4)}px "Mona Sans", sans-serif`;
        while (pen.measureText(text).width > room);
        pen.fillStyle = ["#f00", "#0f0"][index];
        pen.fillText(text, x, y);
      });
      texture.needsUpdate = true;
    };
    return { texture, write };
  }
  const amounts = print(480, "right", 962, 412, 540, 154); // before the ring, after the ring
  const answer = print(420, "center", 512, 246, 880, 120);

  const sheet = new THREE.PlaneGeometry(1, 1, small ? 60 : 110, small ? 20 : 36);
  const places = { uAgent: { value: new THREE.Vector3(AGENT, 0, 0) }, uShop: { value: new THREE.Vector3(SHOP, 0, 0) } };
  const newNote = (seed) => {
    const uniforms = {
      uNote: { value: new THREE.Vector2(NOTE.width, NOTE.height) },
      uWords: { value: amounts.texture },
      uAt: { value: 0 },
      uSeed: { value: seed },
      uPush: { value: 0 },
      uLift: { value: 0 },
      uInk: { value: 0 },
      uRing: { value: 1 },
      uAlpha: { value: 1 },
      uSlots: { value: 0 },
      ...places,
    };
    return put(sheet, material(NOTE_VERTEX, NOTE_FRAGMENT, uniforms, paper), 3);
  };
  const crowd = Array.from({ length: 6 }, (_, index) => newNote(index * 0.37 + 0.2));
  const actor = newNote(0.05);
  actor.material.uniforms.uSlots.value = 1;

  const plate = new THREE.PlaneGeometry(1, 1);
  const newSlot = (at, facing, tint) =>
    put(
      plate,
      material(
        SLOT_VERTEX,
        SLOT_FRAGMENT,
        {
          uPlace: { value: new THREE.Vector3(at, 0, 0) },
          uSide: { value: new THREE.Vector3(-Math.sin(TURN) * facing, 0, Math.cos(TURN)) },
          uPlate: { value: new THREE.Vector2(1.5, 1.72) },
          uTint: { value: colour(tint) },
          uAlarm: { value: colour("stopped") },
          uAlpha: { value: 0 },
          uAccept: { value: 0 },
          uRefuse: { value: 0 },
        },
        paper,
      ),
      2,
    );
  const agentSlot = newSlot(AGENT, 1, "euro");
  const shopSlot = newSlot(SHOP, -1, "dollar");

  const slip = put(
    new THREE.PlaneGeometry(1, 1, 40, 8),
    material(SLIP_VERTEX, SLIP_FRAGMENT, { uNote: { value: new THREE.Vector2(1.46, 0.6) }, uAt: { value: 0 }, uArc: { value: 0 }, uAlpha: { value: 1 }, uWords: { value: answer.texture }, ...places }, paper),
    6,
  );

  /* What the picture shows. Each value moves smoothly towards its aim. */
  const aim = {
    yaw: -0.42, pitch: 0.16, roll: 0, distance: 7.4, x: 0, y: 0, shiftX: 0, shiftY: 0, bend: 1,
    flow: 1, lines: 0, ring: 1, slots: 0, note: REST, ink: 0, push: 0, accept: 0, refuse: 0, alarm: 0, slip: 0, spin: 0.05, work: 0, agent: 1,
  };
  const now = { ...aim };
  const pace = { note: 4.2, ring: 2.6, refuse: 7, alarm: 7, push: 9, slip: 2.2 };
  let time = 0;
  let still = false;
  let hand = null; // where the pointer is, from -1 to 1
  const pointer = { x: 0, y: 0 };
  const lampAt = new THREE.Vector3();

  function draw(seconds) {
    const step = clamp(seconds, 0, 0.05);
    if (!still) time += step;
    for (const key of Object.keys(aim)) now[key] += (aim[key] - now[key]) * (1 - Math.exp(-step * (pace[key] ?? 3.4)));

    const over = hand ?? { x: now.shiftX * 2, y: now.shiftY * 2 };
    pointer.x += (over.x - pointer.x) * (1 - Math.exp(-step * 6));
    pointer.y += (over.y - pointer.y) * (1 - Math.exp(-step * 6));
    const yaw = now.yaw + (pointer.x - now.shiftX * 2) * 0.09;
    const pitch = now.pitch - (pointer.y - now.shiftY * 2) * 0.06;
    camera.position.set(
      now.x + now.distance * Math.sin(yaw) * Math.cos(pitch),
      now.y + now.distance * Math.sin(pitch),
      now.distance * Math.cos(yaw) * Math.cos(pitch),
    );
    camera.up.set(Math.sin(now.roll), Math.cos(now.roll), 0);
    camera.lookAt(now.x, now.y, 0);
    const { width, height } = size;
    camera.setViewOffset(width, height, -now.shiftX * width, -now.shiftY * height, width, height);
    camera.updateMatrixWorld();

    lampAt.set(pointer.x, -pointer.y, 0.5).unproject(camera).sub(camera.position).normalize();
    shared.uLamp.value.copy(camera.position).addScaledVector(lampAt, now.distance - 0.4);

    shared.uTime.value = time;
    shared.uBend.value = now.bend;
    shared.uPetals.value.w = turn += still ? 0 : step * now.spin;
    ring.material.uniforms.uDrawn.value = now.ring;
    ring.material.uniforms.uNear.value = now.distance;
    ring.material.uniforms.uGlow.value = Math.max(now.work * 0.35, now.alarm * 0.5);
    ring.material.uniforms.uAlarm.value = now.alarm;
    ring.visible = now.ring > 0.004;

    const length = crowd.length * 2.35;
    let crossing = now.work;
    crowd.forEach((note, index) => {
      const at = ((index * 2.35 + time * 0.42) % length) - length / 2;
      const { uAt, uAlpha } = note.material.uniforms;
      uAt.value = at;
      uAlpha.value = clamp(now.flow * 1.4 - 0.2) * clamp((length / 2 - Math.abs(at)) * 0.8);
      note.visible = uAlpha.value > 0.01;
      if (note.visible) crossing = Math.max(crossing, now.flow * clamp((NOTE.width / 2 + 0.15 - Math.abs(at)) * 4));
    });
    const lines = Math.max(now.flow, now.lines);
    stream.material.uniforms.uFlow.value = lines;
    stream.visible = lines > 0.01;

    const u = actor.material.uniforms;
    u.uAt.value = now.note;
    u.uInk.value = aim.ink;
    u.uRing.value = clamp(now.ring * 2 - 1);
    u.uPush.value = now.push;
    u.uAlpha.value = clamp(now.slots * 1.5 - 0.5);
    actor.visible = u.uAlpha.value > 0.01;
    if (actor.visible && !aim.ink) crossing = Math.max(crossing, u.uRing.value * now.slots * clamp((NOTE.width / 2 + 0.1 - Math.abs(now.note)) * 4));
    shared.uWork.value = crossing;
    specksOfInk.visible = flare.visible = crossing > 0.01;

    // 0 is inside the shop, 1 is with the agent, where the money was, and 2 is put away in the agent's slot.
    slip.material.uniforms.uAt.value = now.slip < 1 ? mix(GONE, REST, now.slip) : mix(REST, INSIDE, now.slip - 1);
    slip.material.uniforms.uArc.value = now.slip < 1 ? Math.sin(Math.PI * now.slip) : 0;
    slip.material.uniforms.uAlpha.value = clamp(now.slots * 1.5 - 0.5);
    slip.visible = now.slip > 0.01 && now.slip < 1.99 && now.slots > 0.35;

    for (const [slot, shown] of [[agentSlot, now.slots * now.agent], [shopSlot, now.slots]]) {
      slot.material.uniforms.uAlpha.value = clamp(shown);
      slot.visible = shown > 0.01;
    }
    shopSlot.material.uniforms.uAccept.value = now.accept;
    shopSlot.material.uniforms.uRefuse.value = now.refuse;
    renderer.render(world, camera);
  }
  let turn = 0;

  const size = { width: 1, height: 1 };
  let sharpness = Math.min(devicePixelRatio || 1, 2);
  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    Object.assign(size, { width, height });
    renderer.setPixelRatio(sharpness);
    renderer.setSize(width, height, false);
    renderer.getDrawingBufferSize(shared.uPixels.value);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  resize();

  return {
    aim,
    now,
    draw,
    resize,
    /** For a graphics card that cannot keep up: fewer pixels, same picture. */
    coarser() {
      if (sharpness > 0.8) sharpness *= 0.75;
      resize();
    },
    /** Prints the amounts on the notes: before the ring and after it. */
    print: amounts.write,
    /** Prints the answer on the slip. */
    answer: answer.write,
    /** Aims the camera: a piece of the world `span` wide and `tall` high, around `x` on the path, fills a box on the canvas. */
    frame({ left, top, width, height }, { x, span, tall, yaw, pitch, roll }) {
      const unit = Math.min(width / span, height / tall); // pixels
      Object.assign(aim, { x, yaw, pitch, roll });
      aim.distance = size.height / unit / (2 * Math.tan((camera.fov * Math.PI) / 360));
      aim.shiftX = (left + width / 2) / size.width - 0.5;
      aim.shiftY = (top + height / 2) / size.height - 0.5;
    },
    /** Skips the way there: everything is where it should be at once. */
    settle: () => Object.assign(now, aim),
    /** Keeps the lines away from the words: the share of the width, from the left, that stays calm. */
    quiet: (share) => (stream.material.uniforms.uQuiet.value = share),
    freeze: (on) => (still = on),
    point: (x, y) => (hand = x === undefined ? null : { x, y }),
    pay: (ink) => {
      shared.uFrom.value.copy(colour(ink));
      shared.uPetals.value.x = PETALS[ink];
      agentSlot.material.uniforms.uTint.value.copy(colour(ink));
    },
    /** Where a place on the path is on the canvas, in CSS pixels. */
    locate(at, height = 0) {
      const spot = new THREE.Vector3(at, height, 0).project(camera);
      return { x: ((spot.x + 1) / 2) * size.width, y: ((1 - spot.y) / 2) * size.height };
    },
    close: () => renderer.dispose(),
  };
}
