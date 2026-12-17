// Nose Draw: Control Testing Lab
// Still drawing with your nose — every control can be switched on/off in the panel (mouse).
// Where a control has variants (a/b/c), only one of them can be on at a time.
import {
  clamp, lerp, rgbHex, OneEuro, startCamera, loadTrackers, makeDetector,
  indexExtended, isPointing, isThumbUp, pickerSample, audioInit, sfx, note, scratch,
} from "./core.js";

/* ============================================================
   TUNING — every threshold lives here (meters in the D panel)
   ============================================================ */
const CFG = {
  // every function can be switched on/off in the panel (remembered after reload)
  features: {
    mouthDraw: false, tapDraw: false,                 // 1  start drawing (a | b)
    color: false,                                     // 2  point at your room
    fill: false,                                      // 3  tongue fill
    eat: false, wipe: false,                          // 4  erase (a | b)
    tongueClear: false, push: false, coverEyes: false, blow: false, // 5 clear all (a | b | c | d)
    submitOne: false, submitTwo: false, submitOk: false, // 6 submit (a | b | c)
    soundPlay: false, soundScratch: false,            // stroke sound (a | b)
    wink: false, smile: false, p2: false, wiggle: false, // gimmicks
    texture: false,                                   // experimental: texture brush
    snot: false, tears: false, scarf: false, octopus: false,   // body FX
    toolIcon: true,                                   // display
  },

  minWidth: 2, maxWidth: 44,
  jawMin: 0.04, jawMax: 0.65,

  // 1a · open mouth to draw — but not while talking
  drawOpen: 0.14, drawHold: 280,
  talkMaxOpen: 350, talkCycles: 2, talkWindow: 1500, talkPause: 900,
  // 1b · tap your nose
  touchRatio: 0.38, touchHoldMs: 150, touchReleaseMs: 400, touchCooldown: 900,
  handPause: 1.0,

  // 2 · point at your room (also used by the texture brush)
  pickHold: 1500, pickMoveTol: 0.04, pickMinFaceDist: 1.2,
  pickReach: 0.18,         // sample point just beyond the fingertip (share of the finger length)

  // tongue (3 + 5a): newly pink/red spots around the mouth compared with your closed mouth
  tongueThr: 0.45, tongueGain: 0.14, tongueDebounce: 150, tonguePixels: true,
  clearHold: 3000,         // 5a: tongue out this long = clear all (a short tongue = fill)
  clearShowAfter: 400,     // the clear ring appears after this long

  // 4a · eat your drawing: ONE deliberate bite switches to the eraser
  eatCycles: 1, eatOpen: 0.35, eatClose: 0.10, eatMinOpen: 80, eatMaxOpen: 600, eatMaxGap: 900, eatWindow: 2000,
  eraserGrace: 400,
  biteOpen: 0.22, biteClose: 0.10, eraserMin: 10, eraserMax: 95,

  // 4b · palm facing the camera = eraser right away, fixed medium size
  palmHold: 40, palmLose: 700,   // keeps erasing through short tracking gaps (fast hand moves)
  palmFacing: 0.35,        // knuckle span / hand length above this = palm faces the camera
  palmRadius: 32,          // ≈ 1.4 × a medium mouth stroke
  palmFollow: 0.4,         // while erasing, any hand within this share of the screen keeps it going

  // 5b · hand edge to the camera, push sideways
  pushSide: 0.38, pushDist: 0.22, pushMaxMs: 1600,
  // 5c · both hands over your eyes
  coverDist: 0.9,          // hand center within this many face widths of the eyes
  coverOne: 0.5,           // one big hand right on the eyes also counts
  coverHold: 250,
  // 5d · blow it away: pursed lips (+ puffed cheeks / leaning forward help)
  blowThr: 0.55, blowHold: 400,

  // 6 · submit: hold the gesture this long
  submitHold: 800,

  // gimmicks
  winkClose: 0.45, winkDiff: 0.25, winkMinMs: 80, winkMaxMs: 1200, winkEarRatio: 0.5,
  smileThr: 0.45, teethThr: 0.08, smileDebounce: 150,
  rainbowAfter: 1500, rainbowHold: 2500, rainbowFade: 2500, rainbowStep: 0.35,
  p2Touch: 34,
  magicThr: 0.03, magicHold: 600, magicCooldown: 2000,   // finger wiggle energy (both hands)
  wiggleFrameMs: 110,

  // body FX · 💧 snot strings / 😢 tears: little ropes you pull out with a fingertip
  strandGrab: 0.18,        // fingertip within this many face widths of a nostril / lower eyelid starts a strand
  strandSeg: 9, strandMaxNodes: 90, strandMax: 8, strandRelease: 260, strandGravity: 1500,
  strandDwell: 1500,       // hold the fingertip still this long (ms) → that's where the strand ends
  strandStill: 0.06,       // "still" = fingertip stays within this many face widths
  wipeSpeed: 1.6,          // 😢 / 🤧 a hand moving faster than this (face widths/s) across a tear / under the nose wipes it away

  bangThr: 4.2,            // headbang: head roll speed (rad/s) + head speed → strands whirl like a pinwheel
  spinGain: 0.18, spinMax: 3.2,
  // 🧣 magic scarf: mouth open → a corner peeks out; pinch it near your mouth and pull
  scarfOpen: 0.3, scarfGrab: 0.5, scarfSeg: 16, scarfW: 15, scarfFollow: 0.35, scarfRelease: 350,
  scarfMaxNodes: 240, scarfPerColor: 5, scarfGravity: 1700,
  // 🐙 octopus paint: one hand at each ear + puffed cheeks
  earGrab: 0.5, puffThr: 0.45, octoHold: 200, octoRate: 2,

  // experimental: texture brush
  texMin: 0.05, texMax: 0.3,   // capture square = share of the video width; mouth open = bigger
};
const FT = CFG.features;
const GROUPS = {               // only one per group can be on
  start: ["mouthDraw", "tapDraw"], erase: ["eat", "wipe"], clear: ["tongueClear", "push", "coverEyes", "blow"],
  submit: ["submitOne", "submitTwo", "submitOk"], sound: ["soundPlay", "soundScratch"],
  point: ["color", "texture"],  // both use pointing at the room
};
const BLACK = { name: "Black", hex: "#18181b" };
const STORE_KEY = "nosedraw-control-lab-v3";

/* ============================================================ DOM */
const $ = (s) => document.querySelector(s);
const art = $("#art"), ui = $("#ui"), fxCv = $("#fx"), video = $("#cam");
const actx = art.getContext("2d"), uctx = ui.getContext("2d"), fctx = fxCv.getContext("2d");
const tools = Object.fromEntries([...document.querySelectorAll(".tool")].map((el) => [el.dataset.tool, el]));
let W = innerWidth, H = innerHeight;

/* ============================================================ STATE */
const S = {
  phase: "intro",          // intro (welcome) → drawing ↔ done (masterpiece)
  ready: false,
  needsSwitch: true,       // show "switch on a function" until the first one is on
  penOn: false, tool: "pen",
  color: BLACK, texture: null, width: 6, jaw: 0,
  cursor: { x: W / 2, y: H / 2 }, mouth: { x: W / 2, y: H / 2 },
  faceLm: null, handsLm: [], faceW: 0.2, eyes: null,
  faceVisible: false, handNear: false, drawing: false, wasDrawing: false, lastPing: 0,
  touch: { on: false, last: 0, inSince: 0, awaySince: 0 },
  mouthDraw: { open: false, openAt: 0, quick: [], talkUntil: 0, talking: false },
  picker: { active: false, tip: null, pos: null, anchor: null, start: 0, p: 0, rgb: null, latched: false, lostAt: 0, box: 0 },
  lockFx: null,
  eat: { open: false, openAt: 0, lastClose: 0, cycles: [] },
  eraserSince: 0, bite: { open: false, max: 0 },
  tongue: { score: 0, map: null, x: 0, out: false, seenSince: 0, start: 0, anchor: null, nose0: null, x0: 0, yaw0: 0,
    side: 0, swings: [], hside: 0, hswings: [], filled: false, clearP: 0 },
  palm: { on: false, seenSince: 0, lastSeen: 0, x: null, y: null, wipe: null, ratio: 0 },
  push: { x0: null, t0: 0, dir: 0, p: 0, x: 0, y: 0, last: 0, seen: false },
  cover: { since: 0, black: false, p: 0, nearAt: 0 },
  blow: { since: 0, p: 0, fw: [] },
  submit: { since: 0, p: 0 },
  wink: { side: 0, since: 0, last: 0, idx: -1 },
  smile: 0, teeth: 0, smileSince: 0, rainbowUntil: 0, lastTwinkle: 0,
  magic: { e: [0, 0], prev: [null, null], since: 0, last: 0, on: false, frame: 0, frameAt: 0 },
  sound: { lastNote: 0, dist: 0, last: null },
  uiPtr: { el: null, start: 0, p: 0, pos: null },
  head: { yaw: 0, roll: 0 },
  bs: {}, log: [],
};
const actions = [];
let stroke = null, lastCleared = null, frameNow = 0;
const crumbs = [], sparkles = [], hearts = [], gone = [], confetti = [];
const rainbowStrokes = new Set();

/* ============================================================ helpers */
let toastTimer;
function logEvent(msg) {
  const t = new Date().toLocaleTimeString("en-GB");
  S.log.unshift(`${t}  ${msg}`); S.log.length = Math.min(S.log.length, 10);
  const el = $("#event-log"); if (el) el.textContent = S.log.join("\n");
}
function toast(msg) {
  logEvent(msg.replace(/^[^A-Za-z↩]+/, ""));
  const el = $("#toast"); el.textContent = msg; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 1700);
}
function flash(name) {
  const el = tools[name]; if (!el) return;
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}
const fx = new OneEuro(), fy = new OneEuro(), mfx = new OneEuro(), mfy = new OneEuro();
function toScreen(mx, y) {
  const vw = video.videoWidth || 1280, vh = video.videoHeight || 720, s = Math.max(W / vw, H / vh);
  return { x: (W - vw * s) / 2 + mx * vw * s, y: (H - vh * s) / 2 + y * vh * s };
}
const videoScale = () => Math.max(W / (video.videoWidth || 1280), H / (video.videoHeight || 720));
const hexRgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
function hslRgb(h, s = 0.92, l = 0.56) {
  h = ((h % 360) + 360) % 360;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return [f(0), f(8), f(4)];
}
function hueOf(hex) {
  const [r0, g0, b0] = hexRgb(hex), r = r0 / 255, g = g0 / 255, b = b0 / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.08) return null;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
const hd = (h, i, j) => Math.hypot(h[i].x - h[j].x, h[i].y - h[j].y);
const handSpan = (h) => hd(h, 5, 17) / (hd(h, 0, 9) || 1e-3);
const fingerOut = (h, t, p) => hd(h, t, 0) > hd(h, p, 0) * 1.12;
const fingersOut = (h) => [[8, 6], [12, 10], [16, 14], [20, 18]].filter(([t, p]) => fingerOut(h, t, p)).length;
// palm facing the camera: index + at least two more fingers out, hand wide in the image
const isFacingPalm = (h) => (fingersOut(h) >= 4 || (fingerOut(h, 8, 6) && fingersOut(h) >= 3)) && handSpan(h) > CFG.palmFacing;
// hand edge to the camera: fingers out but the hand looks narrow
const isSidePalm = (h) => fingersOut(h) >= 2 && handSpan(h) < CFG.pushSide;
// OK sign: thumb tip touches index tip, the other three fingers out
// pointing for the picker: index finger out is enough (not an open palm, not a hand edge)
const isPickPointer = (h) => indexExtended(h) && !isFacingPalm(h) && !isSidePalm(h) && fingersOut(h) <= 2;
const isOkSign = (h) => hd(h, 4, 8) < hd(h, 0, 9) * 0.3 && fingerOut(h, 12, 10) && fingerOut(h, 16, 14) && fingerOut(h, 20, 18);
const palmCenter = (h) => {
  const ids = [0, 5, 9, 13, 17];
  return toScreen(ids.reduce((s, i) => s + (1 - h[i].x), 0) / 5, ids.reduce((s, i) => s + h[i].y, 0) / 5);
};

/* ============================================================ canvas / drawing */
function resize() {
  const dpr = devicePixelRatio || 1;
  W = innerWidth; H = innerHeight;
  for (const c of [art, ui, fxCv]) { c.width = W * dpr; c.height = H * dpr; c.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0); }
  redrawAll();
}
function drawStrokeSegment(ctx, pts, i) {
  const p0 = pts[i - 1], p1 = pts[i];
  ctx.lineWidth = p1.w;
  ctx.beginPath();
  if (i === 1) { ctx.moveTo(p0.x, p0.y); ctx.lineTo((p0.x + p1.x) / 2, (p0.y + p1.y) / 2); }
  else {
    const pp = pts[i - 2];
    ctx.moveTo((pp.x + p0.x) / 2, (pp.y + p0.y) / 2);
    ctx.quadraticCurveTo(p0.x, p0.y, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
  }
  ctx.stroke();
}
const rainbowK = (p) => clamp((frameNow - p.t - CFG.rainbowHold) / CFG.rainbowFade);
function pointColor(p, base) {
  if (!p.rb) return base;
  const k = rainbowK(p); if (k >= 1) return base;
  const a = hslRgb(p.h), b = hexRgb(base);
  return `rgb(${Math.round(lerp(a[0], b[0], k))},${Math.round(lerp(a[1], b[1], k))},${Math.round(lerp(a[2], b[2], k))})`;
}
// wiggle magic: every few frames the points jump to slightly different spots (hand-drawn "boil")
const jit = (i, f, s) => { const v = Math.sin(i * 12.9898 + f * 78.233 + s * 3.7) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
function wiggled(a) {
  if (!S.magic.on) return a.pts;
  const f = S.magic.frame, seed = a.seed ??= Math.random() * 100;
  return a.pts.map((p, i) => {
    const amp = 1.3 + p.w * 0.07;
    return { ...p, x: p.x + jit(i, f, seed) * amp, y: p.y + jit(i + 500, f, seed) * amp };
  });
}
function strokeStyleFor(ctx, a) {
  if (!a.tex) return null;
  if (!a.pat || a.patCtx !== ctx) { a.pat = ctx.createPattern(a.tex, "repeat"); a.patCtx = ctx; }
  return a.pat;
}
function drawAction(ctx, a) {
  if (a.type === "stroke") {
    const pts = wiggled(a), pat = strokeStyleFor(ctx, a);
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.strokeStyle = ctx.fillStyle = pat || pointColor(pts[0], a.color);
    if (pts.length === 1) { const p = pts[0]; ctx.beginPath(); ctx.arc(p.x, p.y, p.w / 2, 0, Math.PI * 2); ctx.fill(); }
    for (let i = 1; i < pts.length; i++) {
      if (a.rb && !pat) ctx.strokeStyle = pointColor(pts[i], a.color);
      drawStrokeSegment(ctx, pts, i);
    }
  } else if (a.type === "bite") {
    ctx.save(); ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath(); ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  } else if (a.type === "wipe") {
    ctx.save(); ctx.globalCompositeOperation = "destination-out"; ctx.lineCap = ctx.lineJoin = "round";
    a.pts.forEach((p, i) => drawWipeSegment(ctx, a.pts, i)); ctx.restore();
  } else if (a.type === "splat") {
    drawSplat(ctx, a.circles);
  } else if (a.type === "fill") {
    const o = S.magic.on ? (S.magic.frame - 1) * 0.9 : 0;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = "destination-over";
    ctx.drawImage(a.img, a.x + o, a.y - o); ctx.restore();
  }
}
function drawWipeSegment(ctx, pts, i) {
  const p = pts[i], q = pts[i - 1];
  ctx.beginPath();
  if (!q) { ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill(); return; }
  ctx.lineWidth = p.r * 2; ctx.moveTo(q.x, q.y); ctx.lineTo(p.x, p.y); ctx.stroke();
}
function redrawAll() { actx.clearRect(0, 0, W, H); actions.forEach((a) => drawAction(actx, a)); }

let hue = 0;
function addPoint(x, y, w, t) {
  if (!stroke) {
    stroke = { type: "stroke", color: S.color.hex, pts: [], tex: S.texture?.canvas || null };
    actions.push(stroke);
  }
  const last = stroke.pts[stroke.pts.length - 1];
  const d = last ? Math.hypot(x - last.x, y - last.y) : 0;
  if (last && d < 1.2) return;
  hue += d * CFG.rainbowStep;
  const rb = t < S.rainbowUntil && !stroke.tex;
  stroke.pts.push({ x, y, w, t, h: hue, rb });
  if (rb) {
    stroke.rb = true; rainbowStrokes.add(stroke);
    if (Math.random() < 0.6) addSparkle(x, y, w);
    if (t - S.lastTwinkle > 350) { S.lastTwinkle = t; sfx.twinkle(); }   // quiet sparkle sound
  }
  strokeSound(d, w, t);
  actx.lineCap = actx.lineJoin = "round";
  actx.strokeStyle = strokeStyleFor(actx, stroke) || pointColor(stroke.pts[stroke.pts.length - 1], stroke.color);
  if (stroke.pts.length > 1) drawStrokeSegment(actx, stroke.pts, stroke.pts.length - 1);
}
function endStroke() {
  if (stroke && stroke.pts.length === 1) drawAction(actx, stroke);
  stroke = null;
}
function trimStrokeSince(t) {
  if (!stroke) return;
  stroke.pts = stroke.pts.filter((p) => p.t < t);
  if (stroke.pts.length < 2) actions.splice(actions.indexOf(stroke), 1);
  stroke = null; redrawAll();
}
let fadeFrame = 0;
function updateRainbowFade() {
  if (!rainbowStrokes.size) return false;
  let anyFading = false;
  for (const s of rainbowStrokes) {
    if (!actions.includes(s)) { rainbowStrokes.delete(s); continue; }
    const live = s.pts.filter((p) => p.rb && rainbowK(p) < 1);
    if (!live.length && s !== stroke) { s.pts.forEach((p) => (p.rb = false)); s.rb = false; rainbowStrokes.delete(s); anyFading = true; continue; }
    if (live.some((p) => frameNow - p.t > CFG.rainbowHold)) anyFading = true;
    for (let i = 0; i < 2; i++) {
      const p = live[Math.floor(Math.random() * live.length)];
      if (p && rainbowK(p) < 0.7) addSparkle(p.x, p.y, p.w);
    }
  }
  return anyFading && (++fadeFrame % 2 === 0);
}

/* ============================================================ stroke sounds (a: playful · b: scratch) */
const SCALE = [0, 2, 4, 7, 9, 12, 14];   // pentatonic steps
function strokeSound(d, w, t) {
  if (!FT.soundPlay) return;
  const sd = S.sound;
  sd.dist += d;
  if (sd.dist < 26 || t - sd.lastNote < 70) return;
  const speed = sd.dist / Math.max(16, t - sd.lastNote) * 16;   // px per frame
  sd.dist = 0; sd.lastNote = t;
  const hueBase = hueOf(S.color.hex) ?? 0;
  const base = 262 * Math.pow(2, hueBase / 360) * (w < 10 ? 2 : w > 28 ? 0.5 : 1);
  const step = SCALE[clamp(Math.floor(speed / 5), 0, SCALE.length - 1)];
  note(base * Math.pow(2, step / 12), { vol: 0.045, dur: 0.08, type: Math.random() < 0.5 ? "triangle" : "square" });
}
function updateScratch(now) {
  if (!FT.soundScratch) { scratch(0); return; }
  const sd = S.sound, c = { x: S.cursor.x, y: S.cursor.y };
  const speed = sd.last ? Math.hypot(c.x - sd.last.x, c.y - sd.last.y) : 0;
  sd.last = c;
  scratch(S.drawing ? clamp(speed / 22) * (0.5 + S.width / 88) + 0.08 : 0);
}

/* ============================================================ 3 · flood fill */
const FILL_HUES = [0, 28, 48, 95, 150, 190, 215, 265, 300, 330];
function fillColorAvoiding(hexes) {
  const avoid = hexes.map(hueOf).filter((h) => h != null);
  const ok = FILL_HUES.filter((h) => avoid.every((a) => Math.min(Math.abs(h - a), 360 - Math.abs(h - a)) > 50));
  const pool = ok.length ? ok : FILL_HUES;
  return hslRgb(pool[Math.floor(Math.random() * pool.length)], 0.75, 0.66);
}
function floodFill(sx, sy, quiet = false) {
  const dpr = devicePixelRatio || 1, w = art.width, h = art.height;
  const x0 = Math.round(sx * dpr), y0 = Math.round(sy * dpr);
  if (x0 < 0 || y0 < 0 || x0 >= w || y0 >= h) return false;
  const d = actx.getImageData(0, 0, w, h).data;
  const empty = (i) => d[i * 4 + 3] < 110;
  if (!empty(y0 * w + x0)) { if (!quiet) toast("🪣 Put your nose inside an empty area to fill it"); return false; }
  const mask = new Uint8Array(w * h);
  const stack = [x0, y0];
  let minX = x0, maxX = x0, minY = y0, maxY = y0, edge = false, count = 0, border = null;
  while (stack.length) {
    const y = stack.pop(), xs = stack.pop();
    let x = xs;
    while (x > 0 && empty(y * w + x - 1) && !mask[y * w + x - 1]) x--;
    let upOpen = false, downOpen = false;
    for (; x < w && empty(y * w + x) && !mask[y * w + x]; x++) {
      mask[y * w + x] = 1; count++;
      if (x === 0 || x === w - 1 || y === 0 || y === h - 1) edge = true;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (y > 0) { const i = (y - 1) * w + x; const e = empty(i) && !mask[i]; if (e && !upOpen) { stack.push(x, y - 1); upOpen = true; } else if (!e) upOpen = false; }
      if (y < h - 1) { const i = (y + 1) * w + x; const e = empty(i) && !mask[i]; if (e && !downOpen) { stack.push(x, y + 1); downOpen = true; } else if (!e) downOpen = false; }
    }
    if (x < w && !border) border = (y * w + x) * 4;
    if (edge) break;
  }
  if (edge) { if (quiet) logEvent("fill: area not closed"); else toast("🪣 That area isn't closed — draw a closed shape first"); return false; }
  if (count < 30) return false;
  const g = Math.ceil(2 * dpr);
  minX = Math.max(0, minX - g); minY = Math.max(0, minY - g); maxX = Math.min(w - 1, maxX + g); maxY = Math.min(h - 1, maxY + g);
  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const outline = border != null ? rgbHex([d[border], d[border + 1], d[border + 2]]) : S.color.hex;
  const [r, gg, b] = fillColorAvoiding([outline, S.color.hex]);
  const c = document.createElement("canvas"); c.width = bw; c.height = bh;
  const cx = c.getContext("2d"), img = cx.createImageData(bw, bh), o = img.data;
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    let hit = mask[y * w + x];
    if (!hit) for (let dy = -g; dy <= g && !hit; dy += g) for (let dx = -g; dx <= g && !hit; dx += g) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && mask[yy * w + xx]) hit = 1;
    }
    if (hit) { const k = ((y - minY) * bw + (x - minX)) * 4; o[k] = r; o[k + 1] = gg; o[k + 2] = b; o[k + 3] = 255; }
  }
  cx.putImageData(img, 0, 0);
  const a = { type: "fill", img: c, x: minX, y: minY };
  actions.push(a); drawAction(actx, a);
  sfx.fill(); flash("fill"); toast(`🪣 Filled with ${rgbHex([r, gg, b])}`);
  return true;
}

/* ============================================================ eraser */
const probe = document.createElement("canvas");
function canvasIsEmpty() {
  probe.width = 240; probe.height = Math.max(1, Math.round(240 * H / W));
  const pc = probe.getContext("2d", { willReadFrequently: true });
  pc.clearRect(0, 0, probe.width, probe.height); pc.drawImage(art, 0, 0, probe.width, probe.height);
  const d = pc.getImageData(0, 0, probe.width, probe.height).data;
  let visible = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 40 && ++visible > 6) return false;
  return true;
}
function bite(x, y, r) {
  const dpr = devicePixelRatio || 1;
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * Math.PI * 2, dd = Math.random() * r;
    const px = x + Math.cos(a) * dd, py = y + Math.sin(a) * dd;
    const pix = actx.getImageData(px * dpr, py * dpr, 1, 1).data;
    if (pix[3] < 30) continue;
    crumbs.push({ x: px, y: py, vx: (Math.random() - 0.5) * 3, vy: -Math.random() * 3, life: 1, c: `rgb(${pix[0]},${pix[1]},${pix[2]})`, s: 2 + Math.random() * 4 });
  }
  const a = { type: "bite", x, y, r };
  actions.push(a); drawAction(actx, a); sfx.chomp();
  if (canvasIsEmpty()) setTimeout(() => {
    if (S.tool !== "eraser") return;
    setTool("pen"); sfx.ping(); toast("🍽️ You ate the whole drawing! Back to the pen");
  }, 250);
}
const eraserRadius = (j) => lerp(CFG.eraserMin, CFG.eraserMax, clamp((j - CFG.biteOpen) / (CFG.jawMax - CFG.biteOpen)));

/* ============================================================ tool changes */
function setTool(t) {
  if (S.palm.on && t !== "palm") endPalm(true);
  S.tool = t; endStroke(); S.bite.open = false;
  S.eraserSince = performance.now(); S.eat.cycles = []; S.eat.open = false;
  flash(t === "pen" ? "pen" : "eraser");
}
function onNoseTouch() {
  if (S.phase === "intro") { closeWelcome(); return; }
  if (S.phase === "done") { drawAgain(); return; }
  if (S.phase !== "drawing") return;
  endStroke();
  if (S.tool !== "pen") { setTool("pen"); sfx.ping(); toast("✏️ Eraser OFF · back to the pen"); return; }
  if (!FT.tapDraw) { toast("Switch on 1b in the lab to use the nose tap"); return; }
  S.penOn = !S.penOn;
  if (S.penOn) { sfx.ping(); toast("👃 Pen ON"); } else { sfx.off(); toast("Pen OFF"); }
}
function undo() {
  endStroke();
  if (!actions.length) {
    if (lastCleared) { actions.push(...lastCleared); lastCleared = null; redrawAll(); sfx.undo(); toast("↩︎ Drawing restored"); return; }
    toast("Nothing to undo"); return;
  }
  actions.pop(); redrawAll(); sfx.undo(); toast("↩︎ Undo");
}
function clearAll(how, dir = 1) {
  endStroke();
  resetBodyFx();
  if (S.palm.on) endPalm(true);
  if (!actions.length) { if (how !== "eyes") toast("Nothing to clear"); return false; }
  if (how !== "eyes") {
    const snap = document.createElement("canvas"); snap.width = art.width; snap.height = art.height;
    snap.getContext("2d").drawImage(art, 0, 0);
    gone.push({ img: snap, how, dir, t0: performance.now(), x: S.mouth.x, y: S.mouth.y });
  }
  lastCleared = actions.splice(0, actions.length);
  rainbowStrokes.clear();
  redrawAll(); flash("clear");
  if (how === "push") { sfx.whoosh(); toast("👋 Pushed away — canvas cleared (Z = bring it back)"); }
  else if (how === "blow") { sfx.blow(); toast("🌬️ Blown away — canvas cleared (Z = bring it back)"); for (let i = 0; i < 40; i++) addSparkle(S.mouth.x + Math.random() * W * 0.5, S.mouth.y + (Math.random() - 0.5) * H * 0.4, 16); }
  else if (how === "eyes") sfx.blackout();
  else { sfx.gulp(); toast("👅 Gulp! Canvas cleared (Z = bring it back)"); }
  if (S.tool !== "pen") setTool("pen");
  return true;
}

/* ============================================================ per-frame: face */
const ear = (f, up, low, a, b) => Math.hypot(f[up].x - f[low].x, f[up].y - f[low].y) / (Math.hypot(f[a].x - f[b].x, f[a].y - f[b].y) || 1e-3);
function processFace(det, now) {
  const f = det.faceLm;
  if (!f) { S.faceVisible = false; S.faceLm = null; endStroke(); return null; }
  S.faceVisible = true; S.faceLm = f;
  const L = (i) => ({ x: 1 - f[i].x, y: f[i].y });
  const nose = L(1), eL = L(234), eR = L(454);
  const faceW = Math.hypot(eL.x - eR.x, eL.y - eR.y); S.faceW = faceW;
  S.head.yaw = (nose.x - (eL.x + eR.x) / 2) / faceW;
  const ea = toScreen(L(33).x, L(33).y), eb = toScreen(L(263).x, L(263).y);
  S.head.roll = Math.atan2(eb.y - ea.y, eb.x - ea.x);
  S.eyes = { x: (ea.x + eb.x) / 2, y: (ea.y + eb.y) / 2, fw: faceW * (video.videoWidth || 1280) * videoScale() };
  S.bs = det.bs;
  S.jaw = det.bs.jawOpen ?? 0;
  S.smile = ((S.bs.mouthSmileLeft ?? 0) + (S.bs.mouthSmileRight ?? 0)) / 2;
  S.earL = ear(f, 159, 145, 33, 133); S.earR = ear(f, 386, 374, 263, 362);
  const j0 = FT.mouthDraw ? CFG.drawOpen : CFG.jawMin;
  const t = clamp((S.jaw - j0) / (CFG.jawMax - j0));
  S.width = lerp(S.width, CFG.minWidth + Math.pow(t, 1.2) * (CFG.maxWidth - CFG.minWidth), 0.35);
  const hist = (S.noseHist ||= []);
  hist.push({ t: now, x: nose.x, y: nose.y });
  while (hist.length && now - hist[0].t > 500) hist.shift();
  const ar = (video.videoHeight || 720) / (video.videoWidth || 1280);
  S.motion = hist.reduce((m, p) => Math.max(m, Math.hypot(p.x - nose.x, (p.y - nose.y) * ar)), 0) / faceW;
  S.nose = nose;
  const nS = toScreen(nose.x, nose.y);
  const mS = toScreen((L(13).x + L(14).x) / 2, (L(13).y + L(14).y) / 2);
  S.cursor.x = clamp(fx.filter(nS.x, now), 0, W); S.cursor.y = clamp(fy.filter(nS.y, now), 0, H);
  S.mouth.x = mfx.filter(mS.x, now); S.mouth.y = mfy.filter(mS.y, now);
  return { nose, faceW };
}

/* ============================================================ 1 · start drawing */
function processMouthDraw(now) {
  const m = S.mouthDraw;
  if (!m.open && S.jaw > CFG.drawOpen) { m.open = true; m.openAt = now; }
  else if (m.open && S.jaw < CFG.drawOpen - 0.04) {
    m.open = false;
    if (now - m.openAt < CFG.talkMaxOpen) m.quick.push(m.openAt);
  }
  m.quick = m.quick.filter((t) => now - t < CFG.talkWindow);
  if (m.quick.length >= CFG.talkCycles) {
    if (now > m.talkUntil) trimStrokeSince(m.quick[0] - 100);
    m.talkUntil = now + CFG.talkPause;
  }
  m.talking = now < m.talkUntil;
  return m.open && now - m.openAt >= CFG.drawHold && !m.talking;
}
const fingerDist = (h, fi) => {
  const vw = video.videoWidth, vh = video.videoHeight;
  return Math.hypot((1 - h[8].x - fi.nose.x) * vw, (h[8].y - fi.nose.y) * vh) / (fi.faceW * vw);
};
// with snot strings / tears on, a fingertip closer to a nostril or an eye than to the nose tip isn't a tap
function nearFxPoint(h, fi) {
  if (!(FT.snot || FT.tears) || !BFX.pts) return false;
  const tip = fingerTip(h), P = BFX.pts, nose = toScreen(fi.nose.x, fi.nose.y);
  const dn = Math.hypot(tip.x - nose.x, tip.y - nose.y);
  const keys = [...(FT.snot ? ["nostrilA", "nostrilB"] : []), ...(FT.tears ? ["eyeA", "eyeB"] : [])];
  return keys.some((k) => Math.hypot(tip.x - P[k].x, tip.y - P[k].y) < dn * 0.8);
}
function processTap(fi, now) {
  S.handNear = false;
  if (!fi) return;
  let best = Infinity;
  const fxBusy = BFX.draw || BFX.scarf.chain;   // a finger pulling snot / tears / the scarf isn't a nose tap
  for (const h of S.handsLm) if (indexExtended(h) && !isFacingPalm(h) && !isSidePalm(h) && !fxBusy && !nearFxPoint(h, fi)) best = Math.min(best, fingerDist(h, fi));
  S.handDist = best;
  S.handNear = best < CFG.handPause;
  const t = S.touch;
  const inZone = best < CFG.touchRatio && !S.palm.on;
  const away = best > CFG.touchRatio * 1.6;
  if (inZone) { t.inSince ||= now; t.awaySince = 0; }
  else { t.inSince = 0; if (away) t.awaySince ||= now; }
  if (!t.on && inZone && now - t.inSince >= CFG.touchHoldMs) {
    t.on = true;
    if (now - t.last > CFG.touchCooldown) { t.last = now; onNoseTouch(); }
  } else if (t.on && t.awaySince && now - t.awaySince >= CFG.touchReleaseMs) t.on = false;
}

/* ============================================================ 2 · color / texture from your room */
function processPicker(fi, now) {
  const pk = S.picker, texMode = FT.texture;
  const h = S.handsLm.find((hh) => isPickPointer(hh) && fingerDist(hh, fi) > CFG.pickMinFaceDist);
  if (!h) {
    pk.active = false; pk.p = 0; pk.lostAt ||= now;
    if (now - pk.lostAt > 350) { pk.latched = false; pk.anchor = null; pk.rgb = null; }
    return;
  }
  pk.lostAt = 0;
  const { sx, sy, rgb } = pickerSample(video, h, CFG.pickReach);
  pk.sx = sx; pk.sy = sy;
  pk.rgb = pk.rgb ? pk.rgb.map((v, i) => lerp(v, rgb[i], 0.35)) : rgb;
  pk.tip = toScreen(1 - h[8].x, h[8].y);
  pk.pos = toScreen(1 - sx / video.videoWidth, sy / video.videoHeight);
  // texture: the square you pick grows when you open your mouth
  pk.box = lerp(pk.box || CFG.texMin, CFG.texMin + clamp((S.jaw - CFG.jawMin) / (CFG.jawMax - CFG.jawMin)) * (CFG.texMax - CFG.texMin), 0.3);
  if (!pk.active) { pk.active = true; endStroke(); }
  const tol = CFG.pickMoveTol * Math.min(W, H);
  const moved = pk.anchor ? Math.hypot(pk.pos.x - pk.anchor.x, pk.pos.y - pk.anchor.y) : Infinity;
  if (pk.latched) { if (moved > tol * 2) { pk.latched = false; pk.anchor = null; } else { pk.p = 1; return; } }
  if (moved > tol) { pk.anchor = { ...pk.pos }; pk.start = now; }
  pk.p = clamp((now - pk.start) / CFG.pickHold);
  if (pk.p >= 1) {
    pk.latched = true;
    if (texMode) captureTexture(); else {
      const hex = rgbHex(pk.rgb);
      S.color = { name: hex, hex }; S.texture = null;
      S.lockFx = { x: pk.pos.x, y: pk.pos.y, t0: now, hex };
      sfx.lock(); flash("color"); toast(`🎨 Color locked in ✓ ${hex}`);
      const sw = $("#lab-color"); sw.classList.remove("just-locked"); void sw.offsetWidth; sw.classList.add("just-locked");
    }
  }
}
function captureTexture() {
  const pk = S.picker, vw = video.videoWidth, vh = video.videoHeight;
  const size = Math.max(16, pk.box * vw);
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const cx = c.getContext("2d");
  cx.translate(128, 0); cx.scale(-1, 1);   // mirrored like the preview
  cx.drawImage(video, clamp(pk.sx - size / 2, 0, vw - size), clamp(pk.sy - size / 2, 0, vh - size), size, size, 0, 0, 128, 128);
  S.texture = { canvas: c, url: c.toDataURL() };
  S.lockFx = { x: pk.pos.x, y: pk.pos.y, t0: performance.now(), hex: "#ffffff" };
  sfx.lock(); flash("color"); toast("🖼️ Texture locked in ✓ — now draw with it");
  const sw = $("#lab-color"); sw.classList.remove("just-locked"); void sw.offsetWidth; sw.classList.add("just-locked");
}

/* ============================================================ camera pixels around the mouth */
const G = 32;
const tcv = document.createElement("canvas"); tcv.width = tcv.height = G;
const tcx = tcv.getContext("2d", { willReadFrequently: true });
function sampleBox(x0, y0, x1, y1) {
  const vw = video.videoWidth, vh = video.videoHeight;
  x0 = clamp(x0); y0 = clamp(y0); x1 = clamp(x1); y1 = clamp(y1);
  tcx.drawImage(video, x0 * vw, y0 * vh, Math.max(2, (x1 - x0) * vw), Math.max(2, (y1 - y0) * vh), 0, 0, G, G);
  return tcx.getImageData(0, 0, G, G).data;
}
function skinRef(f, mw) {
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (const i of [205, 425]) {
    const d = sampleBox(f[i].x - mw * 0.12, f[i].y - mw * 0.12, f[i].x + mw * 0.12, f[i].y + mw * 0.12);
    for (let k = 0; k < d.length; k += 4) { sr += d[k]; sg += d[k + 1]; sb += d[k + 2]; n++; }
  }
  return { rg: sr / (sg + 1), bright: (sr + sg + sb) / (3 * n) };
}

/* ============================================================ 3 + 5a · tongue */
function tongueSample(f) {
  const t = S.tongue;
  const xa = Math.min(f[61].x, f[291].x), xb = Math.max(f[61].x, f[291].x), mw = xb - xa;
  const sk = skinRef(f, mw);
  const top = f[13].y, low = f[17].y + (f[152].y - f[17].y) * 0.6;
  const d = sampleBox(xa - mw * 0.3, top, xb + mw * 0.3, low);
  const N = G * G, red = new Uint8Array(N);
  for (let k = 0; k < N; k++) {
    const r = d[k * 4], g = d[k * 4 + 1], b = d[k * 4 + 2], br = (r + g + b) / 3;
    red[k] = r / (g + 1) > sk.rg * 1.15 && br > sk.bright * 0.45 && br < 250 ? 1 : 0;
  }
  if (!t.map) t.map = Float32Array.from(red);
  let hits = 0, sx = 0;
  for (let k = 0; k < N; k++) if (red[k] && t.map[k] < 0.4) { hits++; sx += (k % G) / (G - 1) * 2 - 1; }
  const pix = S.jaw < 0.55 ? clamp(hits / N / CFG.tongueGain) : 0;
  const score = Math.max(S.bs.tongueOut ?? 0, CFG.tonguePixels ? pix : 0);
  if (S.jaw < 0.12 && !t.out && score < CFG.tongueThr * 0.5) for (let k = 0; k < N; k++) t.map[k] = lerp(t.map[k], red[k], 0.05);
  return { score, x: hits > 6 ? -sx / hits : 0 };
}
function processTongue(now) {
  const t = S.tongue;
  if (!FT.fill && !FT.tongueClear) { t.out = false; t.score = 0; return; }
  const smp = S.faceLm ? tongueSample(S.faceLm) : { score: 0, x: 0 };
  t.score = smp.score;
  if (t.score > CFG.tongueThr) t.seenSince ||= now; else t.seenSince = 0;
  if (!t.out && t.seenSince && now - t.seenSince >= CFG.tongueDebounce) {
    Object.assign(t, { out: true, start: now, anchor: { ...S.cursor }, filled: false, clearP: 0 });
    // 3 · tongue out while the pen is active and your nose is inside a closed shape → fill it right away
    const penActive = S.tool === "pen" && (FT.mouthDraw || S.penOn);
    if (FT.fill && penActive) { t.filled = floodFill(t.anchor.x, t.anchor.y, true); }
    trimStrokeSince(now - 200);
  } else if (t.out && t.score < CFG.tongueThr * 0.7) { t.out = false; t.clearP = 0; }
  if (!t.out) return;
  // 5a · keep the tongue out for 3 s → clear everything
  if (FT.tongueClear) {
    t.clearP = clamp((now - t.start - CFG.clearShowAfter) / (CFG.clearHold - CFG.clearShowAfter));
    if (t.clearP >= 1) { t.clearP = 0; t.start = Infinity; clearAll("tongue"); }
  } else t.clearP = 0;
}

/* ============================================================ 4a · eat your drawing */
function processEat(now) {
  const c = S.eat;
  if (S.tool !== "pen") { c.open = false; c.cycles = []; return; }
  if (!c.open && S.jaw > CFG.eatOpen) {
    if (c.cycles.length && now - c.lastClose > CFG.eatMaxGap) c.cycles = [];
    c.open = true; c.openAt = now;
  } else if (c.open && S.jaw < CFG.eatClose) {
    c.open = false; c.lastClose = now;
    const d = now - c.openAt;
    if (d >= CFG.eatMinOpen && d <= CFG.eatMaxOpen) c.cycles.push(c.openAt); else c.cycles = [];
  }
  c.cycles = c.cycles.filter((t) => now - t < CFG.eatWindow);
  if (c.cycles.length >= CFG.eatCycles) {
    trimStrokeSince(c.cycles[0] - 150);
    c.cycles = []; setTool("eraser"); sfx.chomp();
    toast("😋 Eraser — keep eating! Big bites = big holes · tap nose = pen");
  }
}
function processBite() {
  const b = S.bite;
  if (!b.open && S.jaw > CFG.biteOpen) { b.open = true; b.max = S.jaw; }
  else if (b.open) {
    b.max = Math.max(b.max, S.jaw);
    if (S.jaw < CFG.biteClose) { b.open = false; bite(S.mouth.x, S.mouth.y, eraserRadius(b.max)); }
  }
}

/* ============================================================ 4b · palm = eraser right away */
function processPalm(now) {
  const pm = S.palm;
  let h = S.handsLm.find(isFacingPalm) || null;
  // already erasing: a fast-moving (blurry) hand often loses its open-palm shape — keep following it
  if (!h && pm.on && pm.x != null) h = S.handsLm.find((hh) => !isPickPointer(hh) && Math.hypot(palmCenter(hh).x - pm.x, palmCenter(hh).y - pm.y) < W * CFG.palmFollow) || null;
  pm.ratio = S.handsLm[0] ? handSpan(S.handsLm[0]) : 0;
  if (h) {
    const c = palmCenter(h);
    pm.x = pm.x == null ? c.x : lerp(pm.x, c.x, 0.85); pm.y = pm.y == null ? c.y : lerp(pm.y, c.y, 0.85);
    pm.seenSince ||= now; pm.lastSeen = now;
    if (!pm.on && now - pm.seenSince >= CFG.palmHold) {
      pm.on = true; endStroke(); S.tool = "palm"; S.bite.open = false;
      pm.wipe = { type: "wipe", pts: [] }; actions.push(pm.wipe);
      sfx.eraser(); flash("eraser");
    }
    if (pm.on) {
      pm.wipe.pts.push({ x: pm.x, y: pm.y, r: CFG.palmRadius });
      actx.save(); actx.globalCompositeOperation = "destination-out"; actx.lineCap = "round";
      drawWipeSegment(actx, pm.wipe.pts, pm.wipe.pts.length - 1); actx.restore();
    }
  } else {
    pm.seenSince = 0;
    if (pm.on && now - pm.lastSeen > CFG.palmLose) endPalm(false);
    if (!pm.on) pm.x = pm.y = null;
  }
}
function endPalm(silent) {
  const pm = S.palm;
  pm.on = false; pm.seenSince = 0;
  if (pm.wipe && pm.wipe.pts.length === 0) actions.splice(actions.indexOf(pm.wipe), 1);
  pm.wipe = null;
  if (S.tool === "palm") S.tool = "pen";
  if (!silent) {
    if (FT.tapDraw) { S.penOn = false; toast("Hand away — tap your nose to draw"); }
    else toast("Hand away — back to drawing");
    sfx.off(); flash("pen");
  }
}

/* ============================================================ 5b · push it away */
function processPush(now) {
  const ps = S.push, h = S.handsLm.find(isSidePalm) || null;
  ps.seen = !!h;
  if (!h) { if (now - ps.last > 300) { ps.x0 = null; ps.p = 0; ps.dir = 0; } return; }
  ps.last = now;
  const c = palmCenter(h); ps.x = c.x; ps.y = c.y;
  if (ps.x0 == null) { ps.x0 = c.x; ps.t0 = now; ps.dir = 0; ps.p = 0; return; }
  const dx = c.x - ps.x0;
  if (!ps.dir && Math.abs(dx) > W * 0.02) ps.dir = Math.sign(dx);
  if (ps.dir && Math.sign(dx) !== ps.dir && Math.abs(dx) > W * 0.04) { ps.x0 = c.x; ps.t0 = now; ps.dir = 0; ps.p = 0; return; }
  if (now - ps.t0 > CFG.pushMaxMs && ps.p < 1) { ps.x0 = c.x; ps.t0 = now; ps.dir = 0; ps.p = 0; return; }
  ps.p = ps.dir ? clamp((dx * ps.dir) / (W * CFG.pushDist)) : 0;
  if (ps.p >= 1) { clearAll("push", ps.dir); ps.x0 = null; ps.p = 0; ps.dir = 0; ps.last = now + 600; }
}

/* ============================================================ 5c · cover your eyes */
function processCover(now) {
  const cv = S.cover, e = S.eyes;
  let covering = false;
  if (e && S.handsLm.length) {
    const info = S.handsLm.map((h) => {
      const c = palmCenter(h), a = toScreen(1 - h[0].x, h[0].y), b = toScreen(1 - h[9].x, h[9].y);
      return { d: Math.hypot(c.x - e.x, c.y - e.y) / e.fw, size: Math.hypot(a.x - b.x, a.y - b.y) / e.fw };
    });
    if (info.some((i) => i.d < 1.3)) cv.nearAt = now;                         // a hand at the face
    const near = info.filter((i) => i.d < CFG.coverDist);
    covering = near.length >= 2                                              // both hands over the eyes
      || info.some((i) => i.d < CFG.coverOne && i.size > 0.4);               // one hand over both eyes
  }
  // the whole face covered: the face disappears right after a hand was at it
  if (!S.faceVisible && S.handsLm.length && now - cv.nearAt < 900) covering = true;
  if (covering) {
    cv.since ||= now;
    cv.p = clamp((now - cv.since) / CFG.coverHold);
    if (!cv.black && cv.p >= 1) {
      cv.black = true; $("#blackout").classList.add("on"); endStroke();
      cv.cleared = clearAll("eyes");
    }
  } else {
    cv.since = 0; cv.p = 0;
    if (cv.black && S.faceVisible && Math.max(S.bs.eyeBlinkLeft ?? 0, S.bs.eyeBlinkRight ?? 0) < 0.6) {
      cv.black = false; $("#blackout").classList.remove("on");
      toast(cv.cleared ? "🙈 Peekaboo — canvas cleared (Z = bring it back)" : "🙈 Peekaboo");
    }
  }
}

/* ============================================================ 5d · blow it away */
function processBlow(now) {
  const bl = S.blow;
  bl.fw.push({ t: now, w: S.faceW }); while (bl.fw.length && now - bl.fw[0].t > 400) bl.fw.shift();
  const forward = bl.fw.length > 1 ? clamp(((S.faceW - bl.fw[0].w) / bl.fw[0].w) * 6) : 0;   // leaning in
  const lips = Math.max(S.bs.mouthPucker ?? 0, S.bs.mouthFunnel ?? 0);
  bl.score = lips + 0.35 * (S.bs.cheekPuff ?? 0) + 0.3 * forward;
  if (bl.score > CFG.blowThr && lips > 0.3 && S.jaw < 0.4) bl.since ||= now; else { bl.since = 0; bl.p = 0; return; }
  bl.p = clamp((now - bl.since) / CFG.blowHold);
  if (bl.p >= 1) { bl.since = now + 1500; bl.p = 0; clearAll("blow"); }
}
function drawBlowHint() {
  // little wind lines leaving the mouth
  const mx = S.mouth.x, my = S.mouth.y, k = S.blow.p;
  uctx.strokeStyle = `rgba(255,255,255,${0.35 + 0.5 * k})`; uctx.lineWidth = 2; uctx.lineCap = "round";
  for (let i = -1; i <= 1; i++) {
    const y = my + i * 9, x0 = mx + 22, len = 18 + 30 * k;
    uctx.beginPath(); uctx.moveTo(x0, y); uctx.quadraticCurveTo(x0 + len / 2, y - 5, x0 + len, y); uctx.stroke();
  }
  uctx.lineCap = "butt";
}

/* ============================================================ 6 · submit your drawing */
function processSubmit(now) {
  const sb = S.submit;
  const hands = S.handsLm;
  const ok = FT.submitOne ? hands.some(isThumbUp)
    : FT.submitTwo ? hands.filter(isThumbUp).length >= 2
    : FT.submitOk ? hands.some(isOkSign) : false;
  sb.half = FT.submitTwo && hands.filter(isThumbUp).length === 1;
  if (!ok) { sb.since = 0; sb.p = 0; return; }
  sb.since ||= now;
  sb.p = clamp((now - sb.since) / CFG.submitHold);
  if (sb.p >= 1) { trimStrokeSince(sb.since); sb.since = 0; sb.p = 0; showMasterpiece(); }
}
function showMasterpiece() {
  endStroke(); S.phase = "done"; scratch(0);
  const out = document.createElement("canvas"); out.width = art.width; out.height = art.height;
  const o = out.getContext("2d"); o.fillStyle = "#fff"; o.fillRect(0, 0, out.width, out.height); o.drawImage(art, 0, 0);
  const url = out.toDataURL("image/png");
  $("#done-img").src = url; $("#download-btn").href = url;
  $("#done").classList.remove("hidden");
  sfx.fanfare(); burstConfetti();
}
function drawAgain() {
  $("#done").classList.add("hidden");
  actions.length = 0; stroke = null; lastCleared = null; rainbowStrokes.clear(); redrawAll();
  S.phase = "drawing"; S.penOn = false; S.submit.since = 0;
  allOff(); S.needsSwitch = true;
  sfx.ping(); toast("✨ Fresh canvas");
}
function burstConfetti() {
  const colors = ["#ff5a36", "#ffd23f", "#3bceac", "#5a8dee", "#c86bfa", "#ff8fb3"];
  for (let i = 0; i < 180; i++) {
    confetti.push({ x: W / 2 + (Math.random() - 0.5) * W * 0.5, y: H * 0.35 + (Math.random() - 0.5) * 60,
      vx: (Math.random() - 0.5) * 16, vy: -6 - Math.random() * 12, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4,
      w: 6 + Math.random() * 7, h: 3 + Math.random() * 5, c: colors[i % colors.length], life: 1 });
  }
}
function drawConfetti() {
  fctx.clearRect(0, 0, W, H);
  for (let i = confetti.length - 1; i >= 0; i--) {
    const c = confetti[i]; c.vy += 0.35; c.vx *= 0.99; c.x += c.vx; c.y += c.vy; c.r += c.vr; c.life -= 0.004;
    if (c.y > H + 20 || c.life <= 0) { confetti.splice(i, 1); continue; }
    fctx.save(); fctx.translate(c.x, c.y); fctx.rotate(c.r); fctx.fillStyle = c.c;
    fctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h * Math.abs(Math.cos(c.r * 2))); fctx.restore();
  }
}
// masterpiece buttons: click, or point at one and hold
function processUiPointer(now) {
  const u = S.uiPtr, h = S.handsLm.find(isPointing);
  const setP = (el, p) => el && el.style.setProperty("--p", p.toFixed(3));
  if (!h) { if (u.el) { u.el.classList.remove("pt-hover"); setP(u.el, 0); } u.el = null; u.pos = null; return; }
  const p = toScreen(1 - h[8].x, h[8].y); u.pos = p;
  const el = [...document.querySelectorAll("#done [data-point]")].find((e) => {
    const r = e.getBoundingClientRect();
    return r.width && p.x >= r.left - 8 && p.x <= r.right + 8 && p.y >= r.top - 8 && p.y <= r.bottom + 8;
  }) || null;
  if (el !== u.el) { if (u.el) { u.el.classList.remove("pt-hover"); setP(u.el, 0); } u.el = el; u.start = now; if (el) sfx.tick(); }
  if (!el) return;
  el.classList.add("pt-hover");
  const pr = clamp((now - u.start) / 1000); setP(el, pr);
  if (pr >= 1) { setP(el, 0); u.start = now + 1e9; el.click(); }
}

/* ============================================================ gimmicks */
const ACCESSORIES = ["partyHat", "topHat", "crown", "heartGlasses", "sunglasses", "readingGlasses"];
const ACC_NAMES = { partyHat: "🥳 Party hat", topHat: "🎩 Top hat", crown: "👑 Princess crown", heartGlasses: "😍 Heart glasses", sunglasses: "😎 Sunglasses", readingGlasses: "🤓 Reading glasses" };
// a wink = one eye closed while the other stays open — measured from the eye shape too,
// so it also works when you don't look into the camera
function processWink(now) {
  const wk = S.wink, l = S.bs.eyeBlinkLeft ?? 0, r = S.bs.eyeBlinkRight ?? 0;
  const hi = Math.max(l, r), lo = Math.min(l, r);
  const bsWink = hi > CFG.winkClose && hi - lo > CFG.winkDiff ? (l > r ? -1 : 1) : 0;
  const eMax = Math.max(S.earL ?? 0, S.earR ?? 0), eMin = Math.min(S.earL ?? 0, S.earR ?? 0);
  const shapeWink = eMax > 0.12 && eMin / eMax < CFG.winkEarRatio ? ((S.earL ?? 0) < (S.earR ?? 0) ? -1 : 1) : 0;
  const side = bsWink || shapeWink;
  if (side && !wk.side) { wk.side = side; wk.since = now; }
  else if (!side && wk.side) {
    const d = now - wk.since; wk.side = 0;
    if (d >= CFG.winkMinMs && d <= CFG.winkMaxMs && now - wk.last > 400) nextAccessory(now);
  }
}
function nextAccessory(now = performance.now()) {
  const wk = S.wink;
  wk.last = now; wk.idx = wk.idx + 1 >= ACCESSORIES.length ? -1 : wk.idx + 1;
  sfx.wink();
  toast(wk.idx < 0 ? "😉 Accessories off" : `😉 ${ACC_NAMES[ACCESSORIES[wk.idx]]}`);
}
// broad smile with teeth — also while drawing with an open mouth
function teethScore(f) {
  const xa = Math.min(f[78].x, f[308].x), xb = Math.max(f[78].x, f[308].x), mw = xb - xa;
  const sk = skinRef(f, Math.max(mw, 0.02));
  const y0 = Math.min(f[13].y, f[14].y), y1 = Math.max(f[13].y, f[14].y);
  // mouth open: look at the upper part (upper teeth); closed smile: the whole lip gap
  const yb = S.jaw > 0.08 ? y0 + (y1 - y0) * 0.45 : y1;
  const pad = Math.max(0.004, (y1 - y0) * 0.12);
  const d = sampleBox(xa + mw * 0.15, y0 - pad, xb - mw * 0.15, yb + pad);
  let n = 0;
  for (let k = 0; k < d.length; k += 4) {
    const r = d[k], g = d[k + 1], b = d[k + 2], br = (r + g + b) / 3;
    if (br > sk.bright * 1.0 && Math.max(r, g, b) - Math.min(r, g, b) < 50) n++;
  }
  return n / (d.length / 4);
}
function processSmile(now) {
  const upper = ((S.bs.mouthUpperUpLeft ?? 0) + (S.bs.mouthUpperUpRight ?? 0)) / 2;
  const stretch = ((S.bs.mouthStretchLeft ?? 0) + (S.bs.mouthStretchRight ?? 0)) / 2;
  const broad = Math.max(S.smile, S.smile * 0.6 + stretch * 0.6);
  S.teeth = broad > CFG.smileThr * 0.7 && S.faceLm ? teethScore(S.faceLm) : 0;
  const toothy = broad > CFG.smileThr && (S.teeth > CFG.teethThr || upper > 0.25);
  if (toothy) S.smileSince ||= now; else S.smileSince = 0;
  if (S.smileSince && now - S.smileSince >= CFG.smileDebounce) {
    if (now > S.rainbowUntil) { sfx.sparkle(); toast("😁 You smiled! Rainbow pen activated"); }
    S.rainbowUntil = now + CFG.rainbowAfter;
  }
}
function addSparkle(x, y, w) {
  sparkles.push({ x: x + (Math.random() - 0.5) * (w + 14), y: y + (Math.random() - 0.5) * (w + 14),
    vx: (Math.random() - 0.5) * 1.2, vy: -Math.random() * 1.2, life: 1, s: 3 + Math.random() * 5, h: Math.random() * 360 });
}
// wiggle magic: wiggle the fingers of BOTH hands (like casting a spell) → all lines start to boil
function processMagic(now) {
  const mg = S.magic;
  const hands = [...S.handsLm].sort((a, b) => a[0].x - b[0].x).slice(0, 2);
  for (let k = 0; k < 2; k++) {
    const h = hands[k];
    if (!h) { mg.e[k] *= 0.8; mg.prev[k] = null; continue; }
    const size = hd(h, 0, 9) || 1e-3;
    const rel = [4, 8, 12, 16, 20].map((i) => ({ x: (h[i].x - h[0].x) / size, y: (h[i].y - h[0].y) / size }));
    if (mg.prev[k]) {
      const j = rel.reduce((s, p, i) => s + Math.hypot(p.x - mg.prev[k][i].x, p.y - mg.prev[k][i].y), 0) / rel.length;
      mg.e[k] = lerp(mg.e[k], j, 0.3);
    }
    mg.prev[k] = rel;
  }
  const both = hands.length >= 2 && mg.e[0] > CFG.magicThr && mg.e[1] > CFG.magicThr;
  if (both) mg.since ||= now; else mg.since = 0;
  if (mg.since && now - mg.since >= CFG.magicHold && now - mg.last > CFG.magicCooldown) {
    mg.last = now; mg.since = 0; mg.on = !mg.on; sfx.magic();
    for (let i = 0; i < 30; i++) addSparkle(Math.random() * W, Math.random() * H, 20);
    toast(mg.on ? "✨ Wiggle magic! Your lines are alive" : "✨ Lines calm again");
    redrawAll();
  }
}
const P2 = { x: 0, y: 0, t0: performance.now(), stroke: null, lastHeart: 0 };
function processPlayerTwo(now) {
  if (!FT.p2) { P2.stroke = null; return; }
  const t = (now - P2.t0) / 1000;
  let tx = W * (0.55 + 0.3 * Math.sin(t * 0.43) * Math.cos(t * 0.17)), ty = H * (0.45 + 0.26 * Math.sin(t * 0.61 + 1));
  const seeking = (t % 9) > 6.5 && S.faceVisible;
  if (seeking) { tx = S.cursor.x + 70 * Math.cos(t * 2); ty = S.cursor.y + 40 * Math.sin(t * 2); }
  P2.x = P2.x ? lerp(P2.x, tx, seeking ? 0.06 : 0.04) : tx; P2.y = P2.y ? lerp(P2.y, ty, seeking ? 0.06 : 0.04) : ty;
  const down = (t % 5) < 3 && !seeking;
  if (down) {
    if (!P2.stroke) { P2.stroke = { type: "stroke", color: "#6c3fe0", pts: [], p2: true }; actions.push(P2.stroke); }
    const pts = P2.stroke.pts, last = pts[pts.length - 1];
    if (!last || Math.hypot(P2.x - last.x, P2.y - last.y) > 2) {
      pts.push({ x: P2.x, y: P2.y, w: 7, t: now, h: 0 });
      actx.strokeStyle = P2.stroke.color; actx.lineCap = actx.lineJoin = "round";
      if (pts.length > 1) drawStrokeSegment(actx, pts, pts.length - 1);
    }
  } else P2.stroke = null;
  const d = Math.hypot(P2.x - S.cursor.x, P2.y - S.cursor.y);
  if (S.faceVisible && d < CFG.p2Touch + Math.max(3, S.width / 2) && now - P2.lastHeart > 1500) {
    P2.lastHeart = now; burstHearts((P2.x + S.cursor.x) / 2, (P2.y + S.cursor.y) / 2);
  }
}
function burstHearts(x, y) {
  for (let i = 0; i < 14; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2, v = 2 + Math.random() * 3.5;
    hearts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, s: 12 + Math.random() * 14, rot: (Math.random() - 0.5) * 0.6 });
  }
  sfx.hearts(); toast("💞 Your pens touched!");
}

/* ============================================================ body FX
   💧 snot strings · 😢 tears · 🧣 magic scarf · 🐙 octopus paint
   Strands are little ropes (Verlet physics) hanging from a face point: they lag behind and
   swing when you move your head, and whirl around like a pinwheel when you headbang. */
const BFX = {
  strands: [],             // { kind: "snot"|"tear", anchor, nodes: [{x,y,px,py}], seg, w }
  draw: null,              // the strand you are pulling out with your finger right now
  cool: 0,                 // after letting go, the fingertip has to leave the face point first
  wipePrev: [],            // last fingertip / palm positions per hand (to measure wipe speed)
  gone: [],                // strands that are fading out

  spin: 0, spinDir: 1, bang: 0, prevA: null, prevN: null, prevT: 0,
  scarf: { peek: 0, chain: null, falling: [], lostAt: 0 },
  octo: { since: 0, on: false, drops: [], puff: 0, base: null, act: null, ears: 0, lastSfx: 0 },
};
const SCARF_COLORS = ["#ff3b6b", "#ff9f1c", "#ffe14d", "#3ddc84", "#2ec5ff", "#7b5cff", "#ff5fd2"];

// face points on screen (mirrored like the camera image)
function fxPoints() {
  const f = S.faceLm; if (!f) return null;
  const P = (i) => toScreen(1 - f[i].x, f[i].y);
  const mid = (a, b, t = 0.5) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });
  const fw = S.eyes?.fw || 200;
  const lowL = P(145), lowR = P(374);                  // lower eyelids → tears start just below them
  return {
    fw,
    nostrilA: mid(P(2), P(98), 0.55), nostrilB: mid(P(2), P(327), 0.55),
    eyeA: { x: lowL.x, y: lowL.y + fw * 0.03 }, eyeB: { x: lowR.x, y: lowR.y + fw * 0.03 },
    mouth: mid(P(13), P(14)), earA: P(234), earB: P(454), top: P(10), chin: P(152),
  };
}
const fxScale = (pts) => clamp(pts.fw / 260, 0.5, 2.2);
const fingerTip = (h) => toScreen(1 - h[8].x, h[8].y);
const isPinch = (h) => hd(h, 4, 8) < hd(h, 0, 9) * 0.38;
const pinchPoint = (h) => toScreen(1 - (h[4].x + h[8].x) / 2, (h[4].y + h[8].y) / 2);

// ---------- headbang → pinwheel spin
function processHeadbang(pts, now) {
  const a = Math.atan2(pts.top.x - pts.chin.x, -(pts.top.y - pts.chin.y));   // head "up" direction
  const n = { x: (pts.top.x + pts.chin.x) / 2, y: (pts.top.y + pts.chin.y) / 2 };
  if (BFX.prevA != null && now > BFX.prevT) {
    const dt = (now - BFX.prevT) / 1000;
    let da = a - BFX.prevA; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    const w = da / dt;                                                          // head roll speed (rad/s)
    const v = Math.hypot(n.x - BFX.prevN.x, n.y - BFX.prevN.y) / dt / pts.fw;  // head speed (face widths/s)
    const e = Math.abs(w) + v * 0.6;
    BFX.bang = lerp(BFX.bang, e, 0.25);
    if (BFX.bang > CFG.bangThr) {
      if (Math.abs(w) > 0.8) BFX.spinDir = Math.sign(w);
      if (BFX.spin < 0.1 && (BFX.strands.length || BFX.scarf.chain)) toast("🌀 Headbang! Pinwheel!");
      BFX.spin = Math.min(CFG.spinMax, BFX.spin + (BFX.bang - CFG.bangThr) * CFG.spinGain);
    }
  }
  BFX.prevA = a; BFX.prevN = n; BFX.prevT = now;
}

// ---------- 💧 / 😢 strands: put your fingertip on a nostril / under an eye and pull
function processStrands(pts, now) {
  const kinds = []; if (FT.snot) kinds.push("nostrilA", "nostrilB"); if (FT.tears) kinds.push("eyeA", "eyeB");
  if (!kinds.length) { BFX.draw = null; return; }
  const sc = fxScale(pts);
  // a pointing finger only (an open hand is wiping a tear away)
  const h = S.handsLm.find((hh) => indexExtended(hh) && fingersOut(hh) <= 2);
  const tip = h ? fingerTip(h) : null;
  const d = BFX.draw;
  if (d) {
    if (tip) {
      d.lastSeen = now;
      const st = d.strand, seg = st.seg, N = st.nodes;
      // the last node is the fingertip; new nodes are laid down behind it as the finger moves on
      if (N.length === 1) N.push({ x: tip.x, y: tip.y, px: tip.x, py: tip.y });
      let prev = N[N.length - 2];
      let dist = Math.hypot(tip.x - prev.x, tip.y - prev.y);
      while (dist > seg * 1.5 && N.length < CFG.strandMaxNodes) {          // the strand grows along your finger
        const k = seg / dist, nn = { x: prev.x + (tip.x - prev.x) * k, y: prev.y + (tip.y - prev.y) * k };
        nn.px = nn.x; nn.py = nn.y; N.splice(N.length - 1, 0, nn); prev = nn;
        dist = Math.hypot(tip.x - prev.x, tip.y - prev.y);
      }
      st.pin = tip;
      // holding the fingertip still for a moment fixes the end point
      if (!d.still || Math.hypot(tip.x - d.still.x, tip.y - d.still.y) > CFG.strandStill * pts.fw) d.still = { x: tip.x, y: tip.y, t: now };
      d.dwellP = N.length >= 4 ? clamp((now - d.still.t) / CFG.strandDwell) : 0;
    }
    if ((!tip && now - d.lastSeen > CFG.strandRelease) || d.dwellP >= 1 || d.strand.nodes.length >= CFG.strandMaxNodes) {
      const st = d.strand; st.pin = null; BFX.draw = null; BFX.cool = now;
      if (st.nodes.length < 4) BFX.strands.splice(BFX.strands.indexOf(st), 1);
      else { sfx.lock?.(); toast(st.kind === "snot" ? "💧 Snot string done" : "😢 Tear done"); logEvent(st.kind === "snot" ? "Snot string released" : "Tear released"); }
    }
    return;
  }
  // fingertip speed: a hand swiping past (wiping) never starts a strand
  const th = (BFX.tipHist ||= []);
  if (tip) th.push({ x: tip.x, y: tip.y, t: now }); else th.length = 0;
  while (th.length && now - th[0].t > 250) th.shift();
  // resting = stayed within a small circle for the last ¼ s
  const slow = tip && th.length >= 2 && now - th[0].t > 120 && th.every((q) => Math.hypot(q.x - tip.x, q.y - tip.y) < pts.fw * 0.12);
  if (!tip || now - BFX.cool < 800) return;
  let best = null, bd = Infinity;
  for (const k of kinds) {
    const p = pts[k], dd = Math.hypot(tip.x - p.x, tip.y - p.y);
    if (k.startsWith("nostril") && tip.y < p.y - pts.fw * 0.03) continue;   // touching the nose tip (above the nostrils) is the nose tap
    if (dd < bd) { bd = dd; best = k; }
  }
  // the fingertip has to rest on the nostril / eye for a moment (a hand just passing by doesn't start one)
  if (best && bd < CFG.strandGrab * pts.fw && slow) BFX.nearSince ||= now; else BFX.nearSince = 0;
  if (best && bd < CFG.strandGrab * pts.fw && now - BFX.nearSince > 150) {
    const p = pts[best], kind = best.startsWith("nostril") ? "snot" : "tear";
    const strand = { kind, anchor: best, nodes: [{ x: p.x, y: p.y, px: p.x, py: p.y }], seg: CFG.strandSeg * sc, w: (kind === "snot" ? 7 : 5) * sc, born: now };
    BFX.strands.push(strand); BFX.draw = { strand, lastSeen: now };
    while (BFX.strands.length > CFG.strandMax) { const old = BFX.strands.shift(); if (BFX.draw?.strand === old) BFX.draw = null; }
    if (kind === "snot") { sfx.tongue?.(); toast("🤧 Pulling a snot string…"); } else { sfx.tick(); toast("😢 Drawing a tear…"); }
  }
}

// 😢 wipe: a hand sweeping quickly across a tear takes it away
function processWipe(pts, now) {
  const cur = S.handsLm.map((h) => [fingerTip(h), toScreen(1 - h[12].x, h[12].y), palmCenter(h),
    toScreen(1 - h[6].x, h[6].y), toScreen(1 - h[5].x, h[5].y)]);          // + side of the index finger / back of the hand
  const prev = BFX.wipePrev; BFX.wipePrev = cur.map((ps) => ({ ps, t: now }));
  if (now - BFX.cool < 800) return;                                   // right after finishing a strand
  // 😢 under the eye · 🤧 under the nose (the spot between the nostrils and the upper lip)
  const under = { x: (pts.nostrilA.x + pts.nostrilB.x) / 2, y: (pts.nostrilA.y + pts.nostrilB.y) / 2 + pts.fw * 0.06 };
  cur.forEach((ps, hi) => {
    const pv = prev[hi]; if (!pv || now - pv.t > 150) return;
    const dt = (now - pv.t) / 1000 || 1 / 60;
    ps.forEach((p, k) => {
      const q = pv.ps[k], dx = p.x - q.x, dy = p.y - q.y, speed = Math.hypot(dx, dy) / dt / pts.fw;
      if (speed < CFG.wipeSpeed) return;
      for (const st of BFX.strands) {
        if (st.gone || st.swept || BFX.draw?.strand === st) continue;
        if (st.kind === "tear") {
          if (!FT.tears) continue;
          const hit = st.nodes.some((n) => segDist(n, q, p) < Math.max(st.w * 2.5, pts.fw * 0.06));
          if (hit) { st.gone = now; BFX.cool = now; sfx.whoosh?.(); toast("🤚 Tear wiped away"); }
        } else {
          // a sideways swipe right under the nose (or across the snot string itself)
          if (!FT.snot || Math.abs(dx) < Math.abs(dy) * 0.8) continue;
          const hit = segDist(under, q, p) < pts.fw * 0.16 || st.nodes.some((n) => segDist(n, q, p) < Math.max(st.w * 2.5, pts.fw * 0.05));
          if (hit) {
            // drag along in the hand's direction (gentle, so it stays on screen)
            const len = Math.hypot(dx, dy) || 1, v = Math.min(pts.fw * 0.05, len / (dt * 60));
            st.swept = { t: now, vx: dx / len * v, vy: dy / len * v }; st.pin = null; BFX.cool = now;
            sfx.whoosh?.(); toast("🤧 Wiped!");
          }
        }
      }
    });
  });
}
function segDist(n, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1;
  const t = clamp(((n.x - a.x) * dx + (n.y - a.y) * dy) / L);
  return Math.hypot(n.x - (a.x + dx * t), n.y - (a.y + dy * t));
}
// rope physics: node 0 sits on the face point, optional pin at the far end (finger / hand)
function stepRope(nodes, anchor, pin, seg, dt, grav, spinCenter) {
  const g = grav * dt * dt, damp = 0.985;
  const spin = BFX.spin, dir = BFX.spinDir;
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    const vx = (n.x - n.px) * damp, vy = (n.y - n.py) * damp;
    n.px = n.x; n.py = n.y;
    let fx2 = 0, fy2 = g * (1 - Math.min(0.85, spin / CFG.spinMax));
    if (spin > 0.02 && spinCenter) {                    // pinwheel: push sideways around the face point + outward
      const rx = n.x - spinCenter.x, ry = n.y - spinCenter.y, r = Math.hypot(rx, ry) || 1;
      fx2 += (-ry / r) * dir * spin * 1.6 + (rx / r) * spin * 0.5;
      fy2 += (rx / r) * dir * spin * 1.6 + (ry / r) * spin * 0.5;
    }
    n.x += vx + fx2; n.y += vy + fy2;
  }
  if (anchor) { nodes[0].x = anchor.x; nodes[0].y = anchor.y; nodes[0].px = anchor.x; nodes[0].py = anchor.y; }
  const last = nodes[nodes.length - 1];
  if (pin) { last.x = pin.x; last.y = pin.y; }
  for (let it = 0; it < 6; it++) {
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1], b = nodes[i];
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1e-3, diff = (d - seg) / d;
      const aFixed = i - 1 === 0 && anchor, bFixed = i === nodes.length - 1 && pin;
      if (aFixed && bFixed) continue;
      if (aFixed) { b.x -= dx * diff; b.y -= dy * diff; }
      else if (bFixed) { a.x += dx * diff; a.y += dy * diff; }
      else { a.x += dx * diff * 0.5; a.y += dy * diff * 0.5; b.x -= dx * diff * 0.5; b.y -= dy * diff * 0.5; }
    }
    if (anchor) { nodes[0].x = anchor.x; nodes[0].y = anchor.y; }
  }
}

// ---------- 🧣 magic scarf: open your mouth → a corner peeks out; pinch it and pull
function processScarf(pts, now) {
  const sc = BFX.scarf, sz = fxScale(pts);
  const open = S.jaw > CFG.scarfOpen;
  sc.peek = lerp(sc.peek, open && !sc.chain ? 1 : 0, 0.2);
  if (!sc.chain) {
    if (sc.peek < 0.6) return;
    for (const h of S.handsLm) {
      const p = isPinch(h) ? pinchPoint(h) : indexExtended(h) ? fingerTip(h) : null;
      if (p && Math.hypot(p.x - pts.mouth.x, p.y - pts.mouth.y) < CFG.scarfGrab * pts.fw) {
        const seg = CFG.scarfSeg * sz;
        sc.chain = { nodes: [{ x: pts.mouth.x, y: pts.mouth.y, px: pts.mouth.x, py: pts.mouth.y }, { x: p.x, y: p.y, px: p.x, py: p.y }],
          cols: [0, 0], seg, w: CFG.scarfW * sz, color: Math.floor(Math.random() * SCARF_COLORS.length), count: 0, pin: p, born: now };
        sc.lostAt = 0; sfx.magic?.(); toast("🧣 Pull! Keep pulling…");
        return;
      }
    }
    return;
  }
  const ch = sc.chain;
  // follow the hand that pulls (nearest pinch / fingertip / palm to the end of the scarf)
  let hand = null, hd2 = Infinity;
  for (const h of S.handsLm) {
    const p = isPinch(h) ? pinchPoint(h) : indexExtended(h) ? fingerTip(h) : palmCenter(h);
    const d = Math.hypot(p.x - ch.pin.x, p.y - ch.pin.y);
    if (d < hd2) { hd2 = d; hand = { h, p }; }
  }
  const letGo = !hand || hd2 > CFG.scarfFollow * Math.min(W, H) || fingersOut(hand.h) >= 4;
  if (letGo) { sc.lostAt ||= now; } else { sc.lostAt = 0; ch.pin = hand.p; }
  if (sc.lostAt && now - sc.lostAt > CFG.scarfRelease) {
    // let go: the whole scarf comes out and flutters down
    ch.pin = null; ch.free = now; sc.falling.push(ch); sc.chain = null; sc.lostAt = 0;
    sfx.sparkle?.(); toast(`🧣 Ta-da! ${Math.max(1, Math.round(ch.count / CFG.scarfPerColor))} scarves!`);
    return;
  }
  // more cloth comes out of the mouth the further you pull
  for (let k = 0; k < 4 && ch.nodes.length < CFG.scarfMaxNodes; k++) {
    const n1 = ch.nodes[1];
    const dd = Math.hypot(n1.x - pts.mouth.x, n1.y - pts.mouth.y);
    if (dd <= ch.seg) break;
    ch.count++;
    if (ch.count % CFG.scarfPerColor === 0) { ch.color = (ch.color + 1 + Math.floor(Math.random() * 2)) % SCARF_COLORS.length; sfx.tick(); }
    const t = ch.seg / dd;
    const nn = { x: pts.mouth.x + (n1.x - pts.mouth.x) * t, y: pts.mouth.y + (n1.y - pts.mouth.y) * t };
    nn.px = nn.x; nn.py = nn.y;
    ch.nodes.splice(1, 0, nn); ch.cols.splice(1, 0, ch.color);
  }
}

// ---------- 🐙 octopus paint: both hands on your ears + puffed cheeks → paint shoots out of your mouth
function puffScore(f) {
  const d = (a, b) => Math.hypot(f[a].x - f[b].x, f[a].y - f[b].y);
  const ratio = (d(58, 288) + d(132, 361)) / 2 / (d(33, 263) || 1e-3);   // puffed cheeks = wider lower face
  const o = BFX.octo;
  const calm = S.jaw < 0.15 && S.smile < 0.4;
  if (!o.base && ratio > 0) o.base = ratio;
  const geo = calm && o.base ? clamp((ratio / o.base - 1) / 0.07) : 0;
  const s = Math.max(S.bs.cheekPuff ?? 0, geo, 0.75 * Math.max(S.bs.mouthPucker ?? 0, S.bs.mouthFunnel ?? 0));
  if (calm && s < 0.2 && ratio > 0) o.base = lerp(o.base, ratio, 0.02);       // keeps learning your normal face
  return s;
}
function processOctopus(pts, now) {
  const o = BFX.octo;
  o.puff = puffScore(S.faceLm);
  // one hand at each ear (a fingertip, the thumb or the palm close to it)
  const near = (h, ear) => Math.min(...[4, 8, 12, 16].map((i) => { const p = toScreen(1 - h[i].x, h[i].y); return Math.hypot(p.x - ear.x, p.y - ear.y); }),
    Math.hypot(palmCenter(h).x - ear.x, palmCenter(h).y - ear.y)) < CFG.earGrab * pts.fw;
  const hs = S.handsLm;
  o.ears = hs.length >= 2 && ((near(hs[0], pts.earA) && near(hs[1], pts.earB)) || (near(hs[0], pts.earB) && near(hs[1], pts.earA))) ? 2
    : hs.some((h) => near(h, pts.earA) || near(h, pts.earB)) ? 1 : 0;
  const want = o.ears === 2 && o.puff > CFG.puffThr;
  if (want) o.since ||= now; else o.since = 0;
  const on = want && now - o.since > CFG.octoHold;
  if (on && !o.on) { o.act = { type: "splat", circles: [], color: S.color.hex }; actions.push(o.act); toast("🐙 Octopus paint!"); }
  if (!on && o.on) o.act = null;
  o.on = on;
  if (!on) return;
  // spray: towards where your head points; facing the camera = a big burst all around
  const sz = fxScale(pts), yaw = S.head.yaw, aimed = Math.abs(yaw) > 0.08;
  const base = yaw > 0 ? 0 : Math.PI;
  for (let i = 0; i < CFG.octoRate; i++) {
    const ang = aimed ? base + (Math.random() - 0.5) * 1.2 + (Math.random() - 0.3) * 0.6 : Math.random() * Math.PI * 2;
    const sp = (aimed ? 12 + Math.random() * 16 : 7 + Math.random() * 14) * sz * (0.6 + o.puff * 0.6);
    const hue = hueOf(S.color.hex), col = S.color.hex === BLACK.hex ? `hsl(${260 + Math.random() * 20}, 30%, ${8 + Math.random() * 10}%)`
      : `hsl(${hue + (Math.random() - 0.5) * 30}, 80%, ${42 + Math.random() * 14}%)`;
    o.drops.push({ x: pts.mouth.x, y: pts.mouth.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 2, r: (3 + Math.random() * 6) * sz, life: 10 + Math.random() * 22, col, act: o.act });
  }
  if (now - o.lastSfx > 160) { o.lastSfx = now; sfx.blow?.(); }
}
function landDrop(d) {
  if (!actions.includes(d.act)) return;              // undone / cleared mid-air
  const R = d.r * (1.4 + Math.random() * 1.6), circles = [{ x: d.x, y: d.y, r: R, c: d.col }];
  for (let k = 0; k < 5; k++) { const a = Math.random() * 6.28, dist = R * (0.6 + Math.random() * 0.6); circles.push({ x: d.x + Math.cos(a) * dist, y: d.y + Math.sin(a) * dist, r: R * (0.2 + Math.random() * 0.35), c: d.col }); }
  for (let k = 0; k < 2; k++) { const a = Math.random() * 6.28, dist = R * (1.5 + Math.random() * 1.4); circles.push({ x: d.x + Math.cos(a) * dist, y: d.y + Math.sin(a) * dist, r: R * (0.08 + Math.random() * 0.12), c: d.col }); }
  d.act.circles.push(...circles);
  drawSplat(actx, circles);
}
function drawSplat(ctx, circles) {
  for (const c of circles) { ctx.fillStyle = c.c; ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.fill(); }
}

function processBodyFx(now, det) {
  const pts = fxPoints(); if (!pts) return;
  BFX.pts = pts;
  if (FT.snot || FT.tears || FT.scarf) processHeadbang(pts, now);
  processStrands(pts, now);
  if (FT.tears || FT.snot) processWipe(pts, now);
  if (FT.scarf) processScarf(pts, now);
  if (FT.octopus) processOctopus(pts, now); else BFX.octo.on = false;
}
// a hand busy with a body effect shouldn't tap the nose or draw
const bodyFxBusy = () => !!(BFX.draw || BFX.scarf.chain || BFX.octo.on);
function resetBodyFx(kinds) {
  if (!kinds || kinds.includes("snot") || kinds.includes("tear")) {
    BFX.strands = BFX.strands.filter((s) => kinds && !kinds.includes(s.kind));
    if (BFX.draw && !BFX.strands.includes(BFX.draw.strand)) BFX.draw = null;
  }
  if (!kinds || kinds.includes("scarf")) { BFX.scarf.chain = null; BFX.scarf.falling = []; BFX.scarf.peek = 0; }
  if (!kinds || kinds.includes("octopus")) { BFX.octo.on = false; BFX.octo.drops = []; BFX.octo.since = 0; BFX.octo.act = null; }
}

// ---------- drawing (every frame, physics too)
function drawBodyFx(now) {
  const pts = S.faceVisible ? BFX.pts : null;
  const dt = Math.min(1 / 30, BFX.lastDraw ? (now - BFX.lastDraw) / 1000 : 1 / 60); BFX.lastDraw = now;
  BFX.spin *= 0.965; if (BFX.spin < 0.01) BFX.spin = 0;
  // strands
  BFX.strands = BFX.strands.filter((st) => !st.gone || now - st.gone < 450);
  for (const st of BFX.strands) {
    const anchor = pts ? pts[st.anchor] : null;
    if (!anchor) continue;
    if (st.gone) {                                          // wiped / blown: shrinks back and fades
      const k = (now - st.gone) / 450;
      const keep = Math.max(2, Math.round(st.nodes.length * (1 - k * 0.6)));
      if (st.nodes.length > keep) st.nodes.length = keep;
      uctx.globalAlpha = clamp(1 - k);
    }
    if (st.swept) {                                         // wiped: torn off the nose and dragged along with the hand
      const k = (now - st.swept.t) / 550;
      if (k >= 1) { st.gone = now - 450; continue; }
      if (!st.swept.started) {
        st.swept.started = true;
        // give every node the hand's speed: the end near the hand a bit more, so it smears out
        st.nodes.forEach((n, i) => { const w = 0.6 + 0.6 * (i / st.nodes.length); n.px = n.x - st.swept.vx * w; n.py = n.y - st.swept.vy * w; });
      }
      stepRope(st.nodes, null, null, st.seg * (1 + k * 0.35), dt, CFG.strandGravity * 0.3, null);   // stretches as it flies
      uctx.globalAlpha = clamp(1 - k * k);
      drawStrand(st, now); uctx.globalAlpha = 1;
      continue;
    }
    stepRope(st.nodes, anchor, st.pin, st.seg, dt, CFG.strandGravity, anchor);
    drawStrand(st, now);
    uctx.globalAlpha = 1;
  }
  const d = BFX.draw;
  if (d && d.dwellP > 0.05 && d.strand.pin) {               // ring around the fingertip: keep still to finish
    const p = d.strand.pin, r = 16;
    uctx.save(); uctx.lineWidth = 4; uctx.lineCap = "round";
    uctx.strokeStyle = "rgba(255,255,255,.45)"; uctx.beginPath(); uctx.arc(p.x, p.y, r, 0, Math.PI * 2); uctx.stroke();
    uctx.strokeStyle = d.strand.kind === "snot" ? "#9bc53d" : "#4aa8ff";
    uctx.beginPath(); uctx.arc(p.x, p.y, r, -Math.PI / 2, -Math.PI / 2 + d.dwellP * Math.PI * 2); uctx.stroke();
    uctx.restore();
  }
  // scarf
  const sc = BFX.scarf;
  if (sc.chain && pts) { stepRope(sc.chain.nodes, pts.mouth, sc.chain.pin, sc.chain.seg, dt, CFG.scarfGravity, pts.mouth); drawScarf(sc.chain, now); }
  for (let i = sc.falling.length - 1; i >= 0; i--) {
    const ch = sc.falling[i];
    stepRope(ch.nodes, null, null, ch.seg, dt, CFG.scarfGravity * 0.6, null);
    for (const n of ch.nodes) n.x += Math.sin(now / 300 + n.y / 60) * 0.4;      // flutter
    const age = (now - ch.free) / 1000, a = clamp(1 - (age - 4) / 2);
    if (a <= 0 || ch.nodes.every((n) => n.y > H + 80)) { sc.falling.splice(i, 1); continue; }
    uctx.globalAlpha = a; drawScarf(ch, now); uctx.globalAlpha = 1;
  }
  if (pts && FT.scarf && !sc.chain && sc.peek > 0.05) drawScarfPeek(pts, now);
  // octopus drops in the air
  const o = BFX.octo;
  for (let i = o.drops.length - 1; i >= 0; i--) {
    const d = o.drops[i];
    d.x += d.vx; d.y += d.vy; d.vx *= 0.93; d.vy = d.vy * 0.93 + 0.35; d.life -= 1;
    if (d.life <= 0 || d.y > H + 30) { if (d.life <= 0) landDrop(d); o.drops.splice(i, 1); continue; }
    uctx.fillStyle = d.col; uctx.beginPath(); uctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); uctx.fill();
  }
  if (pts && FT.octopus && o.ears && !o.on) {              // little hint: which part is still missing
    tag(pts.mouth.x, pts.mouth.y + pts.fw * 0.35, o.ears < 2 ? "🐙 Both hands on your ears" : "🐙 Puff your cheeks!", "rgba(80,30,120,.75)");
  }
}
function smoothPath(ctx, nodes) {
  ctx.beginPath(); ctx.moveTo(nodes[0].x, nodes[0].y);
  for (let i = 1; i < nodes.length - 1; i++) ctx.quadraticCurveTo(nodes[i].x, nodes[i].y, (nodes[i].x + nodes[i + 1].x) / 2, (nodes[i].y + nodes[i + 1].y) / 2);
  const l = nodes[nodes.length - 1]; ctx.lineTo(l.x, l.y);
}
function drawStrand(st, now) {
  const N = st.nodes; if (N.length < 2) return;
  const snot = st.kind === "snot";
  if (!snot) return drawTear(st, now);
  const body = snot ? "rgba(178, 205, 72, .82)" : "rgba(140, 205, 255, .7)";
  const edge = snot ? "rgba(110, 135, 30, .55)" : "rgba(70, 140, 220, .45)";
  const shine = snot ? "rgba(240, 255, 190, .7)" : "rgba(255, 255, 255, .85)";
  uctx.save(); uctx.lineCap = uctx.lineJoin = "round";
  // gooey body: tapered by drawing the path in a few passes, thick at the top
  const parts = 3;
  for (let k = 0; k < parts; k++) {
    const from = Math.floor((N.length - 1) * k / parts), to = Math.floor((N.length - 1) * (k + 1) / parts) + 1;
    const seg = N.slice(from, Math.min(N.length, to + 1)); if (seg.length < 2) continue;
    const w = st.w * (1 - k * 0.22);
    uctx.strokeStyle = edge; uctx.lineWidth = w + 2.5; smoothPath(uctx, seg); uctx.stroke();
    uctx.strokeStyle = body; uctx.lineWidth = w; smoothPath(uctx, seg); uctx.stroke();
  }
  uctx.strokeStyle = shine; uctx.lineWidth = Math.max(1.2, st.w * 0.22);
  smoothPath(uctx, N.slice(0, Math.max(2, Math.floor(N.length * 0.8)))); uctx.stroke();
  // a drop at the end that wobbles
  const l = N[N.length - 1], p = N[N.length - 2];
  const r = st.w * (snot ? 1.15 : 1.05) * (1 + 0.08 * Math.sin(now / 120 + st.born));
  const ang = Math.atan2(l.y - p.y, l.x - p.x);
  uctx.fillStyle = body; uctx.strokeStyle = edge; uctx.lineWidth = 2;
  uctx.beginPath(); uctx.ellipse(l.x + Math.cos(ang) * r * 0.4, l.y + Math.sin(ang) * r * 0.4, r * 1.15, r, ang, 0, Math.PI * 2); uctx.fill(); uctx.stroke();
  uctx.fillStyle = shine; uctx.beginPath(); uctx.arc(l.x - r * 0.25, l.y - r * 0.2, r * 0.28, 0, Math.PI * 2); uctx.fill();
  uctx.restore();
}
// 😢 a tear is one even, wavy line (no drop at the end)
function drawTear(st, now) {
  const N = st.nodes, amp = st.w * 0.9, pts2 = [];
  for (let i = 0; i < N.length; i++) {
    const a = N[Math.max(0, i - 1)], b = N[Math.min(N.length - 1, i + 1)];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
    const w = Math.sin(i * 1.1 - now / 220) * amp * Math.min(1, i / 3);   // starts straight at the eye
    pts2.push({ x: N[i].x - dy / d * w, y: N[i].y + dx / d * w });
  }
  uctx.save(); uctx.lineCap = uctx.lineJoin = "round";
  uctx.strokeStyle = "rgba(70, 140, 220, .45)"; uctx.lineWidth = st.w + 2.5; smoothPath(uctx, pts2); uctx.stroke();
  uctx.strokeStyle = "rgba(140, 205, 255, .75)"; uctx.lineWidth = st.w; smoothPath(uctx, pts2); uctx.stroke();
  uctx.strokeStyle = "rgba(255, 255, 255, .8)"; uctx.lineWidth = Math.max(1.2, st.w * 0.25); smoothPath(uctx, pts2); uctx.stroke();
  uctx.restore();
}
function drawScarf(ch, now) {
  const N = ch.nodes; if (N.length < 2) return;
  for (let i = 1; i < N.length; i++) {
    const a = N[i - 1], b = N[i];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
    const nx = -dy / d, ny = dx / d;
    // each piece of cloth ripples a little
    const w1 = ch.w * (0.75 + 0.3 * Math.sin(now / 140 + i * 0.9)), w0 = ch.w * (0.75 + 0.3 * Math.sin(now / 140 + (i - 1) * 0.9));
    const col = SCARF_COLORS[ch.cols[Math.min(i, ch.cols.length - 1)] ?? 0];
    uctx.fillStyle = col;
    uctx.beginPath();
    uctx.moveTo(a.x + nx * w0, a.y + ny * w0); uctx.lineTo(b.x + nx * w1, b.y + ny * w1);
    uctx.lineTo(b.x - nx * w1, b.y - ny * w1); uctx.lineTo(a.x - nx * w0, a.y - ny * w0); uctx.closePath(); uctx.fill();
    uctx.fillStyle = "rgba(255,255,255,.18)";            // soft shine stripe
    uctx.beginPath(); uctx.moveTo(a.x + nx * w0 * 0.6, a.y + ny * w0 * 0.6); uctx.lineTo(b.x + nx * w1 * 0.6, b.y + ny * w1 * 0.6);
    uctx.lineTo(b.x + nx * w1 * 0.2, b.y + ny * w1 * 0.2); uctx.lineTo(a.x + nx * w0 * 0.2, a.y + ny * w0 * 0.2); uctx.closePath(); uctx.fill();
    if (ch.cols[i] !== ch.cols[i - 1]) {                 // a knot where two scarves are tied together
      uctx.fillStyle = "rgba(0,0,0,.25)"; uctx.beginPath(); uctx.arc(a.x, a.y, ch.w * 0.45, 0, Math.PI * 2); uctx.fill();
    }
  }
}
function drawScarfPeek(pts, now) {
  // a colorful corner of cloth peeking out between the lips
  const sz = fxScale(pts), k = BFX.scarf.peek, s = CFG.scarfW * sz * 1.6 * k;
  const wob = Math.sin(now / 160) * 0.25;
  uctx.save(); uctx.translate(pts.mouth.x, pts.mouth.y + 2); uctx.rotate(wob);
  uctx.fillStyle = SCARF_COLORS[(Math.floor(now / 1500)) % SCARF_COLORS.length];
  uctx.beginPath(); uctx.moveTo(-s * 0.7, -s * 0.15); uctx.quadraticCurveTo(0, s * 0.2, s * 0.7, -s * 0.15); uctx.lineTo(s * 0.15, s * 1.1); uctx.closePath(); uctx.fill();
  uctx.strokeStyle = "rgba(0,0,0,.2)"; uctx.lineWidth = 1.5; uctx.stroke();
  uctx.restore();
  if (k > 0.8) tag(pts.mouth.x, pts.mouth.y + pts.fw * 0.42, "🧣 Pinch it and pull!", "rgba(200,40,100,.75)");
}

/* ============================================================ main per-frame */
function process(det, now) {
  S.handsLm = det.hands; S.fps = det.fps;
  const fi = processFace(det, now);
  if (S.phase === "done") { processUiPointer(now); return; }
  if (S.phase !== "drawing") return;
  processTap(fi, now);
  if (FT.wipe) processPalm(now); else if (S.palm.on) endPalm(true);
  if (FT.push) processPush(now); else { S.push.p = 0; S.push.seen = false; S.push.x0 = null; }
  if (FT.coverEyes) processCover(now);
  if (FT.blow && fi) processBlow(now); else { S.blow.p = 0; S.blow.since = 0; }
  if (FT.submitOne || FT.submitTwo || FT.submitOk) processSubmit(now);
  if (FT.wiggle) processMagic(now);
  processPlayerTwo(now);
  if (S.phase !== "drawing") return;
  if (!fi) { endStroke(); S.picker.active = false; S.drawing = false; updateScratch(now); return; }

  if ((FT.color || FT.texture) && !S.palm.on) processPicker(fi, now); else S.picker.active = false;
  processTongue(now);
  if (FT.eat) processEat(now); else if (S.tool === "eraser") setTool("pen");
  if (FT.wink) processWink(now);
  if (FT.smile) processSmile(now);
  if (FT.snot || FT.tears || FT.scarf || FT.octopus) processBodyFx(now, det);

  const mouthDraws = FT.mouthDraw ? processMouthDraw(now) : false;
  const penWants = (FT.tapDraw && S.penOn) || mouthDraws;
  const paused = S.picker.active || S.tongue.out || S.push.seen || S.submit.p > 0 || S.cover.black || bodyFxBusy() ||
    (FT.tapDraw && S.handNear);
  S.drawing = S.tool === "pen" && penWants && !paused;
  // 1a: same "pen on" sound as the nose tap when the mouth starts a stroke
  if (FT.mouthDraw && S.drawing && !S.wasDrawing && now - S.lastPing > 500) { sfx.ping(); S.lastPing = now; }
  S.wasDrawing = S.drawing;
  if (S.drawing) addPoint(S.cursor.x, S.cursor.y, S.width, now);
  else endStroke();
  updateScratch(now);
  if (S.tool === "eraser" && !paused && now - S.eraserSince > CFG.eraserGrace) processBite(); else S.bite.open = false;
}

/* ============================================================ welcome */
function closeWelcome() {
  if (S.phase !== "intro" || !S.ready) return;
  S.phase = "drawing";
  $("#intro").classList.add("fade"); setTimeout(() => $("#intro").classList.add("hidden"), 500);
  sfx.ping();
  S.needsSwitch = true;
}
// every test round starts with all functions off (the tool icon is a display option and stays)
function allOff() { for (const k of Object.keys(FT)) if (k !== "toolIcon") FT[k] = false; featureChanged(); }

/* ============================================================ rendering */
function render(now = performance.now()) {
  frameNow = now;
  let redraw = updateRainbowFade();
  if (S.magic.on && now - S.magic.frameAt > CFG.wiggleFrameMs) { S.magic.frameAt = now; S.magic.frame = (S.magic.frame + 1) % 3; redraw = true; }
  if (redraw) redrawAll();
  uctx.clearRect(0, 0, W, H);
  drawGone(now);
  for (const c of crumbs) { c.x += c.vx; c.y += c.vy; c.vy += 0.25; c.life -= 0.03; }
  for (let i = crumbs.length - 1; i >= 0; i--) if (crumbs[i].life <= 0) crumbs.splice(i, 1);
  crumbs.forEach((c) => { uctx.globalAlpha = c.life; uctx.fillStyle = c.c; uctx.fillRect(c.x, c.y, c.s, c.s); });
  drawSparkles(); drawHearts();
  uctx.globalAlpha = 1;
  drawConfetti();

  if (S.faceVisible && FT.wink && S.wink.idx >= 0) drawAccessory(ACCESSORIES[S.wink.idx]);
  drawBodyFx(now);
  drawTracking();
  if (FT.p2) drawPlayerTwo();
  if (S.phase === "drawing" && S.faceVisible) {
    if (S.tool === "eraser") drawEraserCursor(S.mouth.x, S.mouth.y);
    else if (S.tool === "pen") drawPenCursor(S.cursor.x, S.cursor.y, now);
    drawProgressHints();
    if (FT.toolIcon) drawToolIcon();
  }
  if (S.phase === "drawing") {
    if (S.palm.x != null && FT.wipe) drawPalmCursor();
    if (S.push.seen && FT.push) drawPushHint();
    if (S.picker.active) drawPicker();
    if (S.cover.p > 0 && !S.cover.black && S.eyes) drawCoverHint();
    if (S.submit.p > 0 || S.submit.half) drawSubmitHint();
  }
  if (S.phase === "done" && S.uiPtr.pos) drawUiPointer();
  drawLockFx(now);
  updateToolbar(); updatePanel();
}
function drawPenCursor(x, y, now) {
  const r = Math.max(3, S.width / 2), rainbow = now < S.rainbowUntil;
  uctx.lineWidth = 1.5;
  const ready = FT.tapDraw && S.penOn;
  if (S.drawing || ready) {
    uctx.globalAlpha = S.drawing ? 1 : 0.45;
    if (S.texture) uctx.fillStyle = uctx.createPattern(S.texture.canvas, "repeat");
    else uctx.fillStyle = rainbow ? `hsl(${hue % 360} 92% 56%)` : S.color.hex;
    uctx.beginPath(); uctx.arc(x, y, r, 0, Math.PI * 2); uctx.fill();
    uctx.strokeStyle = "rgba(255,255,255,.9)"; uctx.stroke(); uctx.globalAlpha = 1;
  } else {
    uctx.setLineDash([4, 4]); uctx.strokeStyle = "rgba(255,255,255,.9)";
    uctx.beginPath(); uctx.arc(x, y, r + 4, 0, Math.PI * 2); uctx.stroke(); uctx.setLineDash([]);
  }
  if (S.lockFx && now - S.lockFx.t0 < 1400) {
    const k = (now - S.lockFx.t0) / 1400;
    uctx.strokeStyle = S.texture ? "#fff" : S.color.hex; uctx.lineWidth = 4 * (1 - k);
    uctx.beginPath(); uctx.arc(x, y, r + 6 + k * 26, 0, Math.PI * 2); uctx.stroke();
  }
  if (FT.mouthDraw && S.mouthDraw.talking) tag(x, y - r - 14, "talking — pen paused");
}
function tag(x, y, text, bg = "rgba(24,24,27,.55)") {
  uctx.font = "600 11px Pretendard, sans-serif"; uctx.textAlign = "center";
  const w = uctx.measureText(text).width + 12;
  uctx.fillStyle = bg; uctx.beginPath(); uctx.roundRect(x - w / 2, y - 9, w, 18, 9); uctx.fill();
  uctx.fillStyle = "rgba(255,255,255,.95)"; uctx.fillText(text, x, y + 4); uctx.textAlign = "start";
}
function ring(x, y, R, p, color = "#ff5a36") {
  uctx.lineWidth = 3; uctx.strokeStyle = "rgba(255,255,255,.28)";
  uctx.beginPath(); uctx.arc(x, y, R, 0, Math.PI * 2); uctx.stroke();
  if (p > 0) {
    uctx.strokeStyle = color; uctx.lineCap = "round";
    uctx.beginPath(); uctx.arc(x, y, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p); uctx.stroke(); uctx.lineCap = "butt";
  }
}
function drawProgressHints() {
  const t = S.tongue, mx = S.mouth.x, my = S.mouth.y;
  if (S.blow.p > 0) drawBlowHint();
  if (!t.out) return;
  // 5a: thin ring around the mouth fills while the tongue stays out
  if (FT.tongueClear && nowMs() - t.start > CFG.clearShowAfter) {
    ring(mx, my, 34, t.clearP);
    tag(mx, my + 50, "keep it out → clear all");
  }
}
const nowMs = () => performance.now();
function drawEraserCursor(x, y) {
  const r = eraserRadius(Math.max(S.jaw, CFG.biteOpen));
  uctx.lineWidth = 2.5;
  uctx.strokeStyle = S.bite.open ? "#ff5a36" : "#fff";
  uctx.fillStyle = S.bite.open ? "rgba(255,90,54,.12)" : "transparent";
  uctx.beginPath(); uctx.arc(x, y, r, 0, Math.PI * 2); uctx.fill(); uctx.stroke();
}
function drawPalmCursor() {
  const pm = S.palm;
  uctx.lineWidth = 2.5; uctx.setLineDash(pm.on ? [] : [5, 5]);
  uctx.strokeStyle = pm.on ? "#ff5a36" : "rgba(255,255,255,.8)";
  uctx.fillStyle = pm.on ? "rgba(255,90,54,.14)" : "transparent";
  uctx.beginPath(); uctx.arc(pm.x, pm.y, CFG.palmRadius, 0, Math.PI * 2); uctx.fill(); uctx.stroke(); uctx.setLineDash([]);
}
// 5b: as soon as the hand edge is seen, show what to do; the bar fills as you push
function drawPushHint() {
  const ps = S.push, bw = 150, bx = ps.x - bw / 2, by = ps.y - 84;
  tag(ps.x, by - 16, ps.p > 0.05 ? `clear all — keep pushing ${ps.dir > 0 ? "→" : "←"}` : "clear all: push across the screen ↔");
  uctx.fillStyle = "rgba(255,255,255,.3)"; uctx.beginPath(); uctx.roundRect(bx, by, bw, 5, 3); uctx.fill();
  if (ps.p > 0) {
    uctx.fillStyle = "#ff5a36";
    const pw = Math.max(5, bw * ps.p);
    uctx.beginPath(); uctx.roundRect(ps.dir >= 0 ? bx : bx + bw - pw, by, pw, 5, 3); uctx.fill();
    // motion trail
    for (let i = 1; i <= 4; i++) {
      uctx.strokeStyle = `rgba(255,90,54,${0.18 * (5 - i) / 4})`; uctx.lineWidth = 3;
      const tx = ps.x - ps.dir * i * 14;
      uctx.beginPath(); uctx.moveTo(tx, ps.y - 40); uctx.lineTo(tx, ps.y + 40); uctx.stroke();
    }
  }
  uctx.strokeStyle = "rgba(255,90,54,.9)"; uctx.lineWidth = 3; uctx.lineCap = "round";
  uctx.beginPath(); uctx.moveTo(ps.x, ps.y - 45); uctx.lineTo(ps.x, ps.y + 45); uctx.stroke(); uctx.lineCap = "butt";
}
function drawCoverHint() { ring(S.eyes.x, S.eyes.y, S.eyes.fw * 0.55, S.cover.p, "#fff"); }
function drawSubmitHint() {
  const h = S.handsLm.find(isThumbUp) || S.handsLm.find(isOkSign);
  if (!h) return;
  const c = palmCenter(h);
  ring(c.x, c.y, 42, S.submit.p, "#2e9e46");
  tag(c.x, c.y + 60, S.submit.half ? "both thumbs up to submit" : "submitting…");
}
function drawPicker() {
  const { tip, pos, p, rgb, latched, box } = S.picker;
  if (!tip || !pos || !rgb) return;
  uctx.setLineDash([2, 3]); uctx.strokeStyle = "rgba(255,255,255,.9)"; uctx.lineWidth = 2;
  uctx.beginPath(); uctx.moveTo(tip.x, tip.y); uctx.lineTo(pos.x, pos.y); uctx.stroke(); uctx.setLineDash([]);
  if (FT.texture) {
    const s = box * (video.videoWidth || 1280) * videoScale();
    uctx.strokeStyle = latched ? "#2e9e46" : "#fff"; uctx.lineWidth = 2.5; uctx.setLineDash(latched ? [] : [6, 4]);
    uctx.strokeRect(pos.x - s / 2, pos.y - s / 2, s, s); uctx.setLineDash([]);
    ring(pos.x, pos.y - s / 2 - 16, 9, p, latched ? "#2e9e46" : "#fff");
    if (latched) tag(pos.x, pos.y + s / 2 + 16, "✓ texture locked in", "rgba(46,158,70,.9)");
    else tag(pos.x, pos.y + s / 2 + 16, "open mouth = bigger area");
    return;
  }
  uctx.fillStyle = latched ? S.color.hex : rgbHex(rgb); uctx.beginPath(); uctx.arc(pos.x, pos.y, 14, 0, Math.PI * 2); uctx.fill();
  uctx.strokeStyle = "#fff"; uctx.lineWidth = 3; uctx.stroke();
  uctx.lineWidth = 4; uctx.lineCap = "round"; uctx.strokeStyle = latched ? "#2e9e46" : "#fff";
  uctx.beginPath(); uctx.arc(pos.x, pos.y, 21, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p); uctx.stroke(); uctx.lineCap = "butt";
  if (latched) tag(pos.x, pos.y + 36, "✓ locked in", "rgba(46,158,70,.9)");
}
function drawLockFx(now) {
  const L = S.lockFx; if (!L) return;
  const k = (now - L.t0) / 900; if (k > 1) return;
  uctx.globalAlpha = 1 - k; uctx.strokeStyle = L.hex; uctx.lineWidth = 6 * (1 - k) + 1;
  for (const m of [1, 1.6]) { uctx.beginPath(); uctx.arc(L.x, L.y, 22 + k * 60 * m, 0, Math.PI * 2); uctx.stroke(); }
  uctx.globalAlpha = 1;
}
function drawUiPointer() {
  const { pos } = S.uiPtr;
  fctx.lineWidth = 3; fctx.strokeStyle = "#fff"; fctx.fillStyle = "rgba(255,90,54,.9)";
  fctx.beginPath(); fctx.arc(pos.x, pos.y, 8, 0, Math.PI * 2); fctx.fill(); fctx.stroke();
}
function drawSparkles() {
  for (let i = sparkles.length - 1; i >= 0; i--) {
    const s = sparkles[i]; s.x += s.vx; s.y += s.vy; s.life -= 0.025;
    if (s.life <= 0) { sparkles.splice(i, 1); continue; }
    uctx.globalAlpha = s.life; uctx.fillStyle = Math.random() < 0.5 ? "#fff" : `hsl(${s.h} 95% 70%)`;
    const r = s.s * (0.6 + 0.4 * Math.sin(s.life * 20));
    uctx.beginPath();
    for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4, rr = k % 2 ? r * 0.35 : r; uctx.lineTo(s.x + Math.cos(a) * rr, s.y + Math.sin(a) * rr); }
    uctx.closePath(); uctx.fill();
  }
}
function drawHearts() {
  for (let i = hearts.length - 1; i >= 0; i--) {
    const h = hearts[i]; h.x += h.vx; h.y += h.vy; h.vy += 0.05; h.vx *= 0.98; h.life -= 0.014;
    if (h.life <= 0) { hearts.splice(i, 1); continue; }
    uctx.save(); uctx.globalAlpha = Math.min(1, h.life * 1.6); uctx.translate(h.x, h.y); uctx.rotate(h.rot);
    heartPath(uctx, 0, 0, h.s); uctx.fillStyle = i % 3 ? "#ff3d7f" : "#ff8fb3"; uctx.fill(); uctx.restore();
  }
}
function heartPath(c, x, y, s) {
  c.beginPath(); c.moveTo(x, y + s * 0.35);
  c.bezierCurveTo(x - s * 0.9, y - s * 0.25, x - s * 0.35, y - s * 0.85, x, y - s * 0.35);
  c.bezierCurveTo(x + s * 0.35, y - s * 0.85, x + s * 0.9, y - s * 0.25, x, y + s * 0.35);
}
function drawGone(now) {
  for (let i = gone.length - 1; i >= 0; i--) {
    const g = gone[i], k = (now - g.t0) / 550;
    if (k >= 1) { gone.splice(i, 1); continue; }
    const e = k * k;
    uctx.save(); uctx.globalAlpha = 1 - k;
    if (g.how === "push") uctx.translate(g.dir * e * W, 0);
    else if (g.how === "blow") { uctx.translate(e * W * 0.35, -e * H * 0.25); uctx.translate(W / 2, H / 2); uctx.scale(1 + e * 0.3, 1 + e * 0.3); uctx.translate(-W / 2, -H / 2); }
    else { uctx.translate(g.x, g.y); uctx.scale(1 - e, 1 - e); uctx.translate(-g.x, -g.y); }
    uctx.drawImage(g.img, 0, 0, W, H); uctx.restore();
  }
}
function drawPlayerTwo() {
  uctx.fillStyle = "#6c3fe0"; uctx.strokeStyle = "#fff"; uctx.lineWidth = 3;
  uctx.beginPath(); uctx.arc(P2.x, P2.y, 11, 0, Math.PI * 2); uctx.fill(); uctx.stroke();
  uctx.font = "700 12px Pretendard, sans-serif";
  const w = uctx.measureText("Player two").width + 14;
  uctx.fillStyle = "#6c3fe0"; uctx.beginPath(); uctx.roundRect(P2.x + 16, P2.y - 11, w, 22, 11); uctx.fill();
  uctx.fillStyle = "#fff"; uctx.fillText("Player two", P2.x + 23, P2.y + 4);
}
// ---------- wink accessories, anchored to the face. Hats sit ON the head.
function drawAccessory(kind) {
  const f = S.faceLm; if (!f) return;
  const P = (i) => toScreen(1 - f[i].x, f[i].y);
  const a = P(234), b = P(454), fw = Math.hypot(a.x - b.x, a.y - b.y);
  const top = P(10), chin = P(152);
  const fh = Math.hypot(top.x - chin.x, top.y - chin.y);
  const ux = (top.x - chin.x) / (fh || 1), uy = (top.y - chin.y) / (fh || 1);
  // "up" = from the chin to the forehead, so hats and glasses are always the right way up —
  // even if the camera image is mirrored or the eye points come in the other order
  const rot = Math.atan2(ux, -uy);
  // hats sit ON the head: just above the top forehead point, so the brim covers the hairline
  const lift = { partyHat: 0.06, topHat: 0.03, crown: 0.07 }[kind] ?? 0;
  const head = { x: top.x + ux * fh * lift, y: top.y + uy * fh * lift };
  uctx.save(); uctx.lineJoin = uctx.lineCap = "round";
  if (kind === "partyHat") {
    uctx.translate(head.x, head.y); uctx.rotate(rot + 0.18);
    const bw = fw * 0.5, hh = fw * 0.78;
    uctx.beginPath(); uctx.moveTo(-bw / 2, 0); uctx.lineTo(0, -hh); uctx.lineTo(bw / 2, 0);
    uctx.quadraticCurveTo(0, fw * 0.07, -bw / 2, 0); uctx.closePath();
    uctx.fillStyle = "#ff4f9a"; uctx.fill();
    uctx.save(); uctx.clip();
    for (let i = -4; i < 8; i++) { uctx.fillStyle = i % 2 ? "#ffd23f" : "#4fc3f7"; uctx.beginPath(); uctx.moveTo(-bw, -i * hh * 0.18); uctx.lineTo(bw, -i * hh * 0.18 - hh * 0.25); uctx.lineTo(bw, -i * hh * 0.18 - hh * 0.32); uctx.lineTo(-bw, -i * hh * 0.18 - hh * 0.07); uctx.fill(); }
    uctx.restore();
    uctx.beginPath(); uctx.moveTo(-bw / 2, 0); uctx.lineTo(0, -hh); uctx.lineTo(bw / 2, 0);   // outline of the cone
    uctx.quadraticCurveTo(0, fw * 0.07, -bw / 2, 0); uctx.closePath();
    uctx.strokeStyle = "#7a1d48"; uctx.lineWidth = 2.5; uctx.stroke();
    uctx.beginPath();
    uctx.fillStyle = "#fff"; uctx.beginPath(); uctx.arc(0, -hh, fw * 0.06, 0, Math.PI * 2); uctx.fill(); uctx.stroke();
    // little fringe at the bottom
    uctx.strokeStyle = "#ffd23f"; uctx.lineWidth = 3;
    for (let i = 0; i <= 6; i++) { const x = -bw / 2 + (bw * i) / 6; uctx.beginPath(); uctx.moveTo(x, 0); uctx.lineTo(x + 3, fw * 0.05); uctx.stroke(); }
  } else if (kind === "topHat") {
    uctx.translate(head.x, head.y); uctx.rotate(rot);
    uctx.fillStyle = "#1d1d22"; uctx.strokeStyle = "#000"; uctx.lineWidth = 3;
    uctx.beginPath(); uctx.ellipse(0, 0, fw * 0.58, fw * 0.1, 0, 0, Math.PI * 2); uctx.fill(); uctx.stroke();
    uctx.beginPath(); uctx.moveTo(-fw * 0.34, 0); uctx.lineTo(-fw * 0.38, -fw * 0.68); uctx.quadraticCurveTo(0, -fw * 0.76, fw * 0.38, -fw * 0.68);
    uctx.lineTo(fw * 0.34, 0); uctx.quadraticCurveTo(0, fw * 0.06, -fw * 0.34, 0); uctx.fill(); uctx.stroke();
    uctx.fillStyle = "#c62f3a"; uctx.beginPath(); uctx.moveTo(-fw * 0.345, -fw * 0.08); uctx.lineTo(-fw * 0.355, -fw * 0.2);
    uctx.quadraticCurveTo(0, -fw * 0.25, fw * 0.355, -fw * 0.2); uctx.lineTo(fw * 0.345, -fw * 0.08); uctx.quadraticCurveTo(0, -fw * 0.03, -fw * 0.345, -fw * 0.08); uctx.fill();
    uctx.fillStyle = "rgba(255,255,255,.12)"; uctx.fillRect(-fw * 0.26, -fw * 0.62, fw * 0.07, fw * 0.38);
  } else if (kind === "crown") {
    uctx.translate(head.x, head.y); uctx.rotate(rot);
    const bw = fw * 0.62, hh = fw * 0.34;
    uctx.beginPath(); uctx.moveTo(-bw / 2, 0);
    const pts = [[-0.5, -1], [-0.25, -0.55], [0, -1.15], [0.25, -0.55], [0.5, -1]];
    pts.forEach(([px, py]) => uctx.lineTo(px * bw, py * hh));
    uctx.lineTo(bw / 2, 0); uctx.quadraticCurveTo(0, hh * 0.18, -bw / 2, 0); uctx.closePath();
    const g = uctx.createLinearGradient(0, -hh, 0, 0); g.addColorStop(0, "#ffe680"); g.addColorStop(1, "#e3a91b");
    uctx.fillStyle = g; uctx.fill(); uctx.strokeStyle = "#9a6b06"; uctx.lineWidth = 2.5; uctx.stroke();
    [[-0.5, -1], [0, -1.15], [0.5, -1]].forEach(([px, py], i) => { uctx.fillStyle = ["#ff5fa2", "#7fd1ff", "#ff5fa2"][i]; uctx.beginPath(); uctx.arc(px * bw, py * hh, fw * 0.035, 0, Math.PI * 2); uctx.fill(); });
    [-0.28, 0, 0.28].forEach((px, i) => { uctx.fillStyle = ["#b05cff", "#ff4f6d", "#3bceac"][i]; uctx.beginPath(); uctx.ellipse(px * bw, -hh * 0.25, fw * 0.03, fw * 0.04, 0, 0, Math.PI * 2); uctx.fill(); });
  } else {
    // glasses: centered between the pupils
    const p1 = P(468), p2 = P(473), mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const l = p1, r = p2;
    const d = Math.hypot(l.x - r.x, l.y - r.y);
    uctx.translate(mid.x, mid.y); uctx.rotate(rot);
    const temples = (y, R, col, lw) => {
      uctx.strokeStyle = col; uctx.lineWidth = lw;
      uctx.beginPath(); uctx.moveTo(-d / 2 - R, y); uctx.lineTo(-fw * 0.5, y - R * 0.15);
      uctx.moveTo(d / 2 + R, y); uctx.lineTo(fw * 0.5, y - R * 0.15); uctx.stroke();
    };
    if (kind === "heartGlasses") {
      const R = d * 0.5;
      for (const sx of [-d / 2, d / 2]) {
        heartPath(uctx, sx, R * 0.15, R * 1.35);
        uctx.fillStyle = "rgba(255,60,120,.7)"; uctx.fill(); uctx.strokeStyle = "#d4145a"; uctx.lineWidth = Math.max(3, d * 0.06); uctx.stroke();
      }
      uctx.strokeStyle = "#d4145a"; uctx.beginPath(); uctx.moveTo(-d / 2 + R * 0.7, -R * 0.2); uctx.quadraticCurveTo(0, -R * 0.45, d / 2 - R * 0.7, -R * 0.2); uctx.stroke();
      temples(-R * 0.25, R * 0.75, "#d4145a", Math.max(3, d * 0.05));
    } else if (kind === "sunglasses") {
      const R = d * 0.46;
      uctx.fillStyle = "rgba(8,8,12,.93)"; uctx.strokeStyle = "#000"; uctx.lineWidth = Math.max(3, d * 0.06);
      for (const sx of [-1, 1]) {
        uctx.beginPath();
        uctx.moveTo(sx * d / 2 - R, -R * 0.55); uctx.lineTo(sx * d / 2 + R, -R * 0.55);
        uctx.quadraticCurveTo(sx * d / 2 + R * 1.02, R * 0.75, sx * d / 2, R * 0.72);
        uctx.quadraticCurveTo(sx * d / 2 - R * 1.02, R * 0.75, sx * d / 2 - R, -R * 0.55); uctx.fill(); uctx.stroke();
        uctx.strokeStyle = "rgba(255,255,255,.35)"; uctx.lineWidth = 2;
        uctx.beginPath(); uctx.moveTo(sx * d / 2 - R * 0.6, -R * 0.3); uctx.lineTo(sx * d / 2 - R * 0.2, R * 0.2); uctx.stroke();
        uctx.strokeStyle = "#000"; uctx.lineWidth = Math.max(3, d * 0.06);
      }
      uctx.beginPath(); uctx.moveTo(-d / 2 + R, -R * 0.45); uctx.lineTo(d / 2 - R, -R * 0.45); uctx.stroke();
      temples(-R * 0.45, R, "#000", Math.max(3, d * 0.06));
    } else if (kind === "readingGlasses") {
      const R = d * 0.36;
      uctx.strokeStyle = "#8a5a2b"; uctx.lineWidth = Math.max(2, d * 0.035); uctx.fillStyle = "rgba(220,235,255,.18)";
      for (const sx of [-d / 2, d / 2]) { uctx.beginPath(); uctx.arc(sx, 0, R, 0, Math.PI * 2); uctx.fill(); uctx.stroke(); }
      uctx.beginPath(); uctx.moveTo(-d / 2 + R, -R * 0.15); uctx.quadraticCurveTo(0, -R * 0.55, d / 2 - R, -R * 0.15); uctx.stroke();
      uctx.fillStyle = "rgba(255,255,255,.55)";
      for (const sx of [-d / 2, d / 2]) { uctx.beginPath(); uctx.ellipse(sx - R * 0.35, -R * 0.35, R * 0.18, R * 0.08, -0.6, 0, Math.PI * 2); uctx.fill(); }
      temples(-R * 0.1, R, "#8a5a2b", Math.max(2, d * 0.035));
    }
  }
  uctx.restore();
}
// ---------- ONE small icon next to the pen: the tool that is active right now
const ICONS = {
  pen: new Path2D("M4 20l1.2-4.6L15.6 5a2.1 2.1 0 013 3L8.2 18.4z M13.5 7l3.5 3.5"),
  eraser: new Path2D("M7 20h13 M4.6 14.6l9.9-9.9a2 2 0 012.8 0l2 2a2 2 0 010 2.8L12 16.8 9.2 19.6a2 2 0 01-2.8 0l-1.8-1.8a2 2 0 010-2.8z M9.5 9.7l4.8 4.8"),
  fill: new Path2D("M5 11l7-7 7 7-7 7z M5 11h14 M20 15c0 1.5 1 2.5 1 3.5a1 1 0 01-2 0c0-1 1-2 1-3.5z"),
  clear: new Path2D("M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13"),
  hand: new Path2D("M8 13V5.5a1.5 1.5 0 013 0V12 M11 11V4a1.5 1.5 0 013 0v7 M14 11V5.5a1.5 1.5 0 013 0V13 M17 11.5a1.5 1.5 0 013 0V15a6 6 0 01-6 6h-1.5a6 6 0 01-5-2.7L5 15a1.5 1.5 0 012.5-1.6L8 14"),
};
function activeTool() {
  if (S.push.p > 0.05 || (S.tongue.out && S.tongue.clearP > 0.02) || S.cover.p > 0 || S.blow.p > 0) return "clear";
  if (S.tongue.out && S.tongue.filled) return "fill";
  if (S.picker.active) return "color";
  if (S.palm.on) return "hand";
  if (S.tool === "eraser") return "eraser";
  return "pen";
}
function drawToolIcon() {
  const kind = activeTool();
  let x, y;
  if (kind === "hand" && S.palm.x != null) { x = S.palm.x + CFG.palmRadius * 0.75; y = S.palm.y - CFG.palmRadius * 0.75; }
  else if (kind === "eraser") { const r = eraserRadius(Math.max(S.jaw, CFG.biteOpen)); x = S.mouth.x + r * 0.72 + 6; y = S.mouth.y - r * 0.72 - 6; }
  else { const r = Math.max(3, S.width / 2); x = S.cursor.x + r * 0.72 + 14; y = S.cursor.y - r * 0.72 - 14; }
  const special = kind !== "pen";
  uctx.fillStyle = special ? "#ff5a36" : "rgba(255,255,255,.95)";
  uctx.beginPath(); uctx.arc(x, y, 12, 0, Math.PI * 2); uctx.fill();
  if (kind === "color") {
    uctx.fillStyle = FT.texture && S.picker.rgb ? "#fff" : S.picker.rgb ? rgbHex(S.picker.rgb) : S.color.hex;
    uctx.beginPath(); uctx.arc(x, y, 6.5, 0, Math.PI * 2); uctx.fill(); uctx.strokeStyle = "#fff"; uctx.lineWidth = 1.5; uctx.stroke();
    return;
  }
  uctx.save(); uctx.translate(x - 7.5, y - 7.5); uctx.scale(0.625, 0.625);
  uctx.strokeStyle = special ? "#fff" : "#18181b"; uctx.lineWidth = 2.6; uctx.lineCap = uctx.lineJoin = "round";
  uctx.stroke(ICONS[kind]); uctx.restore();
}
function drawTracking() {
  const f = S.faceLm;
  if (f && FT.tapDraw && S.handNear) {
    const n = toScreen(1 - f[1].x, f[1].y), a = toScreen(1 - f[234].x, f[234].y), b = toScreen(1 - f[454].x, f[454].y);
    uctx.strokeStyle = S.touch.on ? "#ff5a36" : "rgba(255,255,255,.8)"; uctx.lineWidth = 2;
    uctx.beginPath(); uctx.arc(n.x, n.y, Math.hypot(a.x - b.x, a.y - b.y) * CFG.touchRatio, 0, Math.PI * 2); uctx.stroke();
  }
  if (S.picker.active || S.palm.on || S.push.seen) return;
  for (const h of S.handsLm) {
    const p = toScreen(1 - h[8].x, h[8].y);
    uctx.fillStyle = "#4fc3f7"; uctx.strokeStyle = "#fff"; uctx.lineWidth = 2;
    uctx.beginPath(); uctx.arc(p.x, p.y, 7, 0, Math.PI * 2); uctx.fill(); uctx.stroke();
  }
}

/* ============================================================ toolbar + panel status */
function updateToolbar() {
  const t = tools;
  t.pen.classList.toggle("active", S.drawing);
  const penLabel = FT.tapDraw ? (S.penOn ? "ON" : "OFF") : FT.mouthDraw ? (S.drawing ? "ON" : "—") : "—";
  t.pen.querySelector(".badge").textContent = penLabel;
  t.pen.classList.toggle("on", penLabel === "ON");
  t.size.classList.toggle("active", S.drawing && S.jaw > CFG.jawMin + 0.05);
  const dot = $("#size-dot"), d = clamp(S.width, 4, 36); dot.style.width = dot.style.height = d + "px";
  const sw = $("#color-swatch");
  sw.style.background = S.texture ? `url(${S.texture.url}) center/cover` : S.color.hex;
  t.color.classList.toggle("active", S.picker.active);
  t.fill.classList.toggle("active", S.tongue.out && FT.fill && S.tongue.filled);
  t.eraser.classList.toggle("active", S.tool !== "pen");
  t.eraser.classList.toggle("eating", (S.tool === "eraser" && S.bite.open) || S.palm.on);
  t.clear.classList.toggle("active", S.tongue.clearP > 0.02 || S.push.p > 0.05 || S.cover.p > 0 || S.blow.p > 0);
  t.done.classList.toggle("active", S.submit.p > 0);
  t.pen.classList.toggle("off", !FT.tapDraw && !FT.mouthDraw);
  t.color.classList.toggle("off", !FT.color && !FT.texture);
  t.fill.classList.toggle("off", !FT.fill);
  t.eraser.classList.toggle("off", !FT.eat && !FT.wipe);
  t.clear.classList.toggle("off", !FT.tongueClear && !FT.push && !FT.coverEyes && !FT.blow);
  t.done.classList.toggle("off", !FT.submitOne && !FT.submitTwo && !FT.submitOk);
}
function updatePanel() {
  const now = performance.now();
  const live = {
    mouthDraw: FT.mouthDraw && S.drawing && S.mouthDraw.open,
    tapDraw: FT.tapDraw && S.penOn && S.tool === "pen",
    color: FT.color && S.picker.active,
    texture: FT.texture && (S.picker.active || !!S.texture),
    fill: FT.fill && S.tongue.out && S.tongue.filled,
    eat: S.tool === "eraser",
    wipe: S.palm.on,
    tongueClear: FT.tongueClear && S.tongue.out && S.tongue.clearP > 0.02,
    blow: S.blow.p > 0,
    push: S.push.seen,
    coverEyes: S.cover.p > 0 || S.cover.black,
    submitOne: FT.submitOne && S.submit.p > 0, submitTwo: FT.submitTwo && (S.submit.p > 0 || S.submit.half), submitOk: FT.submitOk && S.submit.p > 0,
    soundPlay: FT.soundPlay && S.drawing, soundScratch: FT.soundScratch && S.drawing,
    wink: FT.wink && (S.wink.side !== 0 || S.wink.idx >= 0),
    smile: FT.smile && now < S.rainbowUntil,
    p2: FT.p2,
    wiggle: FT.wiggle && (S.magic.on || S.magic.since > 0),
    snot: FT.snot && (BFX.draw?.strand.kind === "snot" || (BFX.spin > 0.1 && BFX.strands.some((s) => s.kind === "snot"))),
    tears: FT.tears && (BFX.draw?.strand.kind === "tear" || (BFX.spin > 0.1 && BFX.strands.some((s) => s.kind === "tear"))),
    scarf: FT.scarf && (!!BFX.scarf.chain || BFX.scarf.peek > 0.6),
    octopus: FT.octopus && BFX.octo.on,
  };
  document.querySelectorAll("[data-live]").forEach((el) => el.classList.toggle("live", !!live[el.dataset.live]));
  let txt = "Waiting for your face…";
  if (S.phase === "intro") txt = S.ready ? "Ready — press “Start testing”" : "Starting camera…";
  else if (S.phase === "done") txt = "🎉 All done! Here is your masterpiece";
  else if (S.cover.black) txt = "🙈 Eyes covered — canvas cleared";
  else if (S.faceVisible || S.palm.on || S.push.seen) {
    if (S.tool === "eraser") txt = S.bite.open ? "😋 Eating…" : "😋 Eraser — bite to erase · tap nose = pen";
    else if (S.palm.on) txt = "🖐️ Palm eraser";
    else if (BFX.octo.on) txt = "🐙 Spraying paint!";
    else if (BFX.scarf.chain) txt = "🧣 Pulling the magic scarf…";
    else if (BFX.draw) txt = BFX.draw.strand.kind === "snot" ? "🤧 Pulling a snot string…" : "😢 Drawing a tear…";
    else if (BFX.spin > 0.3) txt = "🌀 Headbang pinwheel!";
    else if (S.push.seen) txt = S.push.p > 0.05 ? "✋ Pushing it away…" : "✋ Hand edge seen — push across to clear";
    else if (S.submit.p > 0) txt = "👍 Submitting…";
    else if (S.blow.p > 0) txt = "🌬️ Blowing…";
    else if (S.tongue.out) txt = S.tongue.clearP > 0.02 ? "👅 Tongue out — keep it out to clear all" : S.tongue.filled ? "🪣 Filled!" : "👅 Tongue out";
    else if (S.picker.active) txt = S.picker.latched ? (FT.texture ? "🖼️ Texture locked in ✓" : "🎨 Color locked in ✓") : FT.texture ? "🖼️ Picking a texture…" : "🎨 Picking a color…";
    else if (S.drawing) txt = now < S.rainbowUntil ? "🌈 Rainbow drawing!" : S.texture ? "🖼️ Drawing with your texture" : `✏️ Drawing · width ${Math.round(S.width)}`;
    else if (!FT.tapDraw && !FT.mouthDraw) txt = "Switch on 1a or 1b to draw";
    else if (FT.mouthDraw && S.mouthDraw.talking) txt = "🗣️ Talking — pen paused";
    else if (FT.tapDraw) txt = S.penOn ? "✏️ Pen ON (paused)" : "👃 Tap your nose to draw";
    else txt = "👄 Open your mouth to draw";
  }
  const el = $("#lab-now"); if (el.textContent !== txt) el.textContent = txt;
  $("#start-hint").classList.toggle("show", S.phase === "drawing" && S.needsSwitch);
  const swatch = $("#lab-color");
  swatch.style.background = S.texture ? `url(${S.texture.url}) center/cover` : S.color.hex;
  $("#lab-color-hex").textContent = S.texture ? "Texture from your room" : S.color.hex === BLACK.hex ? "Black (default)" : S.color.hex;
  $("#lab-color-state").classList.toggle("hidden", S.color.hex === BLACK.hex && !S.texture);
  const keys = Object.keys(FT).filter((k) => k !== "toolIcon");
  $("#lab-count").textContent = `${keys.filter((k) => FT[k]).length} of ${keys.length} on`;
}

/* ============================================================ D panel meters */
const METERS = [
  ["jawOpen", () => S.jaw, CFG.drawOpen],
  ["talking", () => (S.mouthDraw.talking ? 1 : S.mouthDraw.quick.length / CFG.talkCycles), 1],
  ["tongue", () => S.tongue.score, CFG.tongueThr],
  ["clear", () => Math.max(S.tongue.clearP, S.push.p, S.cover.p), 1],
  ["blow", () => S.blow.score ?? 0, CFG.blowThr],
  ["handSpan", () => (S.handsLm[0] ? handSpan(S.handsLm[0]) : 0), CFG.palmFacing],
  ["smile", () => S.smile, CFG.smileThr],
  ["teeth", () => S.teeth, CFG.teethThr],
  ["eyeL", () => S.earL ?? 0, null],
  ["eyeR", () => S.earR ?? 0, null],
  ["magic", () => Math.min(S.magic.e[0], S.magic.e[1]) * 10, CFG.magicThr * 10],
  ["submit", () => S.submit.p, 1],
  ["pick", () => S.picker.p, 1],
  ["headbang", () => BFX.bang / 8, CFG.bangThr / 8],
  ["puff", () => BFX.octo.puff, CFG.puffThr],
  ["ears", () => BFX.octo.ears / 2, 1],
  ["fps/60", () => (S.fps ?? 0) / 60, 20 / 60],
];
function buildMeters() {
  $("#meters").innerHTML = METERS.map(([n]) => `<div class="meter"><span>${n}</span><div class="bar"><i></i><em></em></div><span>0</span></div>`).join("");
}
function updateMeters() {
  if ($("#debug").classList.contains("hidden")) return;
  [...document.querySelectorAll(".meter")].forEach((el, i) => {
    const [, get, thr] = METERS[i], v = get();
    el.querySelector("i").style.width = clamp(v) * 100 + "%";
    const em = el.querySelector("em"); em.style.display = thr == null ? "none" : ""; em.style.left = clamp(thr ?? 0) * 100 + "%";
    el.lastChild.textContent = v.toFixed(2);
  });
}

/* ============================================================ panel: every function on/off (mouse) */
const NAMES = {
  mouthDraw: "1a · Open your mouth", tapDraw: "1b · Tap your nose", color: "2 · Point at your room",
  fill: "3 · Tongue fill", eat: "4a · Eat your drawing", wipe: "4b · Palm eraser",
  tongueClear: "5a · Tongue out 3 s", push: "5b · Push it away", coverEyes: "5c · Cover your eyes", blow: "5d · Blow it away",
  submitOne: "6a · One thumb up", submitTwo: "6b · Two thumbs up", submitOk: "6c · OK sign",
  soundPlay: "Sound a · Playful notes", soundScratch: "Sound b · Pencil scratch",
  wink: "😉 Wink", smile: "🌈 Toothy smile", p2: "💞 Player two", wiggle: "✨ Wiggle magic",
  texture: "🖼️ Texture brush", toolIcon: "Tool icon next to the pen",
  snot: "💧 Snot strings", tears: "😢 Tears", scarf: "🧣 Magic scarf", octopus: "🐙 Octopus paint",
};
const groupOf = (k) => Object.values(GROUPS).find((g) => g.includes(k));
function saveFeatures() { try { localStorage.setItem(STORE_KEY, JSON.stringify({ toolIcon: FT.toolIcon })); } catch {} }
function syncPanel() {
  document.querySelectorAll("#lab input[type=checkbox]").forEach((c) => (c.checked = !!FT[c.name]));
  $("#pen-hint").textContent = FT.tapDraw ? "Tap nose" : FT.mouthDraw ? "Open mouth" : "off";
  $("#eraser-hint").textContent = FT.eat ? "Eat" : FT.wipe ? "Palm" : "off";
  $("#clear-hint").textContent = FT.tongueClear ? "Tongue 3 s" : FT.push ? "Push away" : FT.coverEyes ? "Cover eyes" : FT.blow ? "Blow" : "off";
  $("#fill-hint").textContent = FT.fill ? "Tongue out" : "off";
  $("#color-hint").textContent = FT.texture ? "Texture" : FT.color ? "Point & hold" : "off";
  $("#done-hint").textContent = FT.submitOne ? "Thumb up" : FT.submitTwo ? "Two thumbs" : FT.submitOk ? "OK sign" : "off";
}
function featureChanged() {
  endStroke();
  if (!FT.eat && S.tool === "eraser") setTool("pen");
  if (!FT.wipe && S.palm.on) endPalm(true);
  if (!FT.tapDraw) S.penOn = false;
  if (!FT.fill && !FT.tongueClear) S.tongue.out = false;
  if (!FT.push) { S.push.x0 = null; S.push.p = 0; S.push.seen = false; }
  if (!FT.coverEyes && S.cover.black) { S.cover.black = false; $("#blackout").classList.remove("on"); }
  if (!FT.p2) P2.stroke = null;
  if (!FT.wink) S.wink.idx = -1;
  if (!FT.smile) S.rainbowUntil = 0;
  if (!FT.wiggle && S.magic.on) { S.magic.on = false; redrawAll(); }
  if (!FT.texture) S.texture = null;
  const offFx = [...(!FT.snot ? ["snot"] : []), ...(!FT.tears ? ["tear"] : []), ...(!FT.scarf ? ["scarf"] : []), ...(!FT.octopus ? ["octopus"] : [])];
  if (offFx.length) resetBodyFx(offFx);
  if (!FT.soundScratch) scratch(0);
  S.mouthDraw.quick = [];
  syncPanel(); saveFeatures();
}
// switching one variant on switches the others of the same control off
function setFeature(k, on) {
  FT[k] = on;
  if (on && k !== "toolIcon") S.needsSwitch = false;
  let note2 = "";
  if (on) {
    const g = groupOf(k);
    if (g) g.forEach((o) => { if (o !== k && FT[o]) { FT[o] = false; note2 = ` (${NAMES[o]} off)`; } });
  }
  featureChanged();
  return note2;
}
try {
  const s = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
  if ("toolIcon" in s) FT.toolIcon = !!s.toolIcon;
  for (const g of Object.values(GROUPS)) { let seen = false; for (const k of g) { if (FT[k] && seen) FT[k] = false; if (FT[k]) seen = true; } }
} catch {}
syncPanel();
document.querySelectorAll("#lab input[type=checkbox]").forEach((inp) => inp.addEventListener("change", (e) => {
  const el = e.target, extra = setFeature(el.name, el.checked);
  el.blur();
  toast(`${el.checked ? "✅" : "⬜️"} ${NAMES[el.name]} ${el.checked ? "on" : "off"}${extra}`);
}));
$("#lab-all-on").addEventListener("click", (e) => {
  for (const k of Object.keys(FT)) FT[k] = !groupOf(k) || groupOf(k)[0] === k;   // first variant of each control
  S.needsSwitch = false; featureChanged(); e.currentTarget.blur(); toast("✅ All on (first variant of each control)");
});
$("#lab-all-off").addEventListener("click", (e) => {
  for (const k of Object.keys(FT)) if (k !== "toolIcon") FT[k] = false;
  featureChanged(); e.currentTarget.blur(); toast("⬜️ All off");
});
$("#lab-toggle").addEventListener("click", (e) => { $("#lab").classList.toggle("min"); e.currentTarget.blur(); });
$("#welcome-btn").addEventListener("click", closeWelcome);
$("#again-btn").addEventListener("click", drawAgain);

addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT") return;
  const k = e.key.toLowerCase();
  if (k === "d") $("#debug").classList.toggle("hidden");
  if (k === "t") $("#lab").classList.toggle("min");
  if (S.phase === "intro") { if (k === " " || k === "enter") { e.preventDefault(); closeWelcome(); } return; }
  if (S.phase === "done") { if (k === " " || k === "enter") { e.preventDefault(); drawAgain(); } return; }
  if (k === " ") { e.preventDefault(); onNoseTouch(); }
  if (k === "e") setTool(S.tool === "pen" ? "eraser" : "pen");
  if (k === "f") floodFill(S.cursor.x, S.cursor.y);
  if (k === "x") clearAll(FT.push ? "push" : "tongue", 1);
  if (k === "z") undo();
  if (k === "w") nextAccessory();
  if (k === "r") { S.rainbowUntil = performance.now() + CFG.rainbowAfter + 1500; sfx.sparkle(); toast("🌈 Rainbow pen!"); }
  if (k === "h") burstHearts(S.cursor.x, S.cursor.y);
  if (k === "m") { S.magic.on = !S.magic.on; sfx.magic(); redrawAll(); }
  if (k === "s") showMasterpiece();
  if (k === "g") { BFX.spin = CFG.spinMax; BFX.spinDir *= -1; toast("🌀 Pinwheel (test)"); }
});
addEventListener("resize", resize);

/* ============================================================ boot */
window.noseLab = { S, CFG, actions, floodFill, activeTool, setFeature, BFX };   // for testing in the browser console
let detect = null;
async function start() {
  const st = $("#intro-status"), retry = $("#start-btn"), go = $("#welcome-btn");
  retry.classList.add("hidden"); go.disabled = true;
  audioInit();
  try {
    st.textContent = "Starting camera and tracking…";
    const [, trackers] = await Promise.all([startCamera(video), loadTrackers()]);
    detect = makeDetector(video, trackers);
  } catch (e) {
    console.error(e);
    st.textContent = "Couldn't start: " + (e.message || e) + " — check camera permission and internet connection.";
    retry.classList.remove("hidden"); return;
  }
  S.ready = true; go.disabled = false;
  st.textContent = "Camera ready ✓"; st.classList.add("ok");
  $("#cam-status").textContent = "Looking for your face…";
  requestAnimationFrame(loop);
}
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  const det = detect(now);
  if (det) {
    process(det, now);
    updateMeters();
    $("#cam-status").textContent = S.faceVisible ? "● Tracking" : "Can't see your face";
  }
  render(now);
}
$("#start-btn").addEventListener("click", start);
buildMeters();
resize();
start();
