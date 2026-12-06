// Nose Draw — hands-free drawing
// Tracking: MediaPipe Face (landmarks + blendshapes), Hands (index fingertip), Pose (shoulders)
import {
  FilesetResolver, FaceLandmarker, HandLandmarker, PoseLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODELS = {
  face: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  hand: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
  pose: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
};

/* ============================================================
   TUNING — every threshold lives here (also partly in the D panel)
   ============================================================ */
const CFG = {
  cursorMode: "direct",    // "direct" = pen sits on your real nose in the mirror · "amplified" = small moves travel far
  sensitivity: 3.2,        // amplified mode only
  showMesh: false,         // draw live face-tracking points (toggle in the D panel)
  minWidth: 2, maxWidth: 44,
  jawMin: 0.04, jawMax: 0.65,   // jawOpen range mapped to pen width

  touchRatio: 0.38,        // fingertip→nose distance / face width counted as "touch"
  touchCooldown: 900,      // ms between nose toggles
  handPause: 1.3,          // hand this close to the nose pauses drawing

  colorTrigger: "tilt",    // "tilt" (head tilt, either side) | "cheek" | "brows"
  tiltDeg: 18,             // tilt the head at least this far (ear toward shoulder)…
  tiltMaxTurn: 0.12,       // …without turning the head left/right meanwhile (yaw change)
  tiltReturnDeg: 7,        // …then come back upright
  tiltMaxMs: 1500,         // within this time (a quick tilt, not leaning)
  tiltRestAfterWheel: 2500,  // ms the tilt gesture is ignored after the wheel closes
  cheekThr: 0.45, browThr: 0.55, triggerHold: 400,
  cheekGeoGain: 0.07,      // +7% lower-face width vs. your normal face = full "puff"
  wheelDwell: 1000, wheelDeadzone: 0.07, wheelPitchGain: 1.6,

  blinkClose: 0.50, blinkOpen: 0.30,   // eyeBlink blendshape thresholds
  blinkMaxMs: 450,         // longer than this = eyes just closed, not a blink
  doubleBlinkWindow: 700, blinkCooldown: 1200,
  stillWindow: 500,        // blinks only count when the head has been still…
  stillMax: 0.05,          // …moving less than 5% of the face width within that window
  stillBefore: 300,        // …for at least this long before the eyes close

  shrugRise: 0.09,         // shoulder rise / shoulder width
  shrugNeck: 0.10,         // relative drop of ear→shoulder distance
  shrugMaxMs: 2200,

  biteOpen: 0.22, biteClose: 0.10, eraserMin: 10, eraserMax: 95,

  thumbsHold: 900,         // both thumbs up this long = finished
};

// Simplest 12-color wheel (clockwise from the top). Center hub = black.
const PALETTE = [
  { name: "Red", hex: "#e53935" }, { name: "Red-orange", hex: "#f4511e" },
  { name: "Orange", hex: "#fb8c00" }, { name: "Amber", hex: "#fbb000" },
  { name: "Yellow", hex: "#fdd835" }, { name: "Lime", hex: "#9ccc28" },
  { name: "Green", hex: "#2e9e46" }, { name: "Teal", hex: "#00a19a" },
  { name: "Blue", hex: "#1e78d8" }, { name: "Indigo", hex: "#3949ab" },
  { name: "Purple", hex: "#7b3fb0" }, { name: "Magenta", hex: "#c2338a" },
];
const BLACK = { name: "Black", hex: "#18181b" };

/* ============================================================ DOM */
const $ = (s) => document.querySelector(s);
const art = $("#art"), ui = $("#ui"), video = $("#cam");
const actx = art.getContext("2d"), uctx = ui.getContext("2d");
const tools = Object.fromEntries([...document.querySelectorAll(".tool")].map((el) => [el.dataset.tool, el]));
let W = innerWidth, H = innerHeight;

/* ============================================================ STATE */
const S = {
  phase: "intro",          // intro → ready → drawing ↔ finished
  active: false,           // pen/eraser "down"
  tool: "pen",             // "pen" | "eraser"
  color: BLACK,
  width: 6, jaw: 0,
  cursor: { x: W / 2, y: H / 2 },  // pen tip (nose)
  mouth: { x: W / 2, y: H / 2 },   // eraser bites here
  faceLm: null, handsLm: [],
  center: null,            // nose position used as canvas center
  faceVisible: false, handNear: false,
  touch: { on: false, last: 0 },
  trigger: { start: 0, latched: false },
  wheel: { open: false, yaw0: 0, pitch0: 0, hover: -1, hoverStart: 0, armed: false, dx: 0, dy: 0 },
  blink: { closed: false, closedAt: 0, times: [], last: 0 },
  cheek: { base: null, geo: 0, score: 0 },
  shrug: { base: null, up: false, upAt: 0, last: 0, rise: 0, neckDrop: 0 },
  bite: { open: false, max: 0 },
  thumbs: { start: 0, p: 0, count: 0 },
  head: { yaw: 0, pitch: 0, roll: 0 },
  tilt: { down: false, at: 0, last: 0, restUntil: 0, armed: true },
  bs: {},
};
const actions = [];        // [{type:"stroke", color, pts:[{x,y,w,t}]}, {type:"bite", x,y,r}]
let stroke = null;

/* ============================================================ SOUND (WebAudio, no files) */
let AC = null;
function tone(f, dur, { type = "sine", vol = 0.2, to = null, delay = 0 } = {}) {
  if (!AC) return;
  const t = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(AC.destination); o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur, vol = 0.25, freq = 900) {
  if (!AC) return;
  const len = AC.sampleRate * dur, buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
  f.type = "lowpass"; f.frequency.value = freq; g.gain.value = vol;
  src.buffer = buf; src.connect(f).connect(g).connect(AC.destination); src.start();
}
const sfx = {
  ping: () => { tone(1568, 0.28, { vol: 0.22 }); tone(3136, 0.18, { vol: 0.06, delay: 0.01 }); }, // "ping!"
  off:  () => tone(1046, 0.16, { vol: 0.15, to: 620 }),
  wheel: () => { tone(660, 0.1, { vol: 0.12 }); tone(990, 0.12, { vol: 0.12, delay: 0.07 }); },
  pick: () => { tone(880, 0.09, { vol: 0.14, type: "triangle" }); tone(1320, 0.14, { vol: 0.14, type: "triangle", delay: 0.08 }); },
  tick: () => tone(1200, 0.03, { vol: 0.05, type: "square" }),
  undo: () => tone(700, 0.22, { vol: 0.14, to: 260, type: "triangle" }),
  eraser: () => { tone(330, 0.08, { vol: 0.15, type: "square" }); tone(220, 0.1, { vol: 0.12, type: "square", delay: 0.09 }); },
  chomp: () => { noise(0.09, 0.35, 700); tone(160, 0.08, { vol: 0.15, type: "square", to: 90 }); },
  done: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, { vol: 0.14, type: "triangle", delay: i * 0.1 })),
};

/* ============================================================ helpers */
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
let toastTimer;
function toast(msg) {
  const el = $("#toast"); el.textContent = msg; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 1400);
}
function flash(name) {
  const el = tools[name]; el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}

class OneEuro {               // jitter filter for the nose cursor
  constructor(minCutoff = 1.0, beta = 0.012, dCutoff = 1.0) { Object.assign(this, { minCutoff, beta, dCutoff }); this.x = null; }
  a(cut, dt) { const r = 2 * Math.PI * cut * dt; return r / (r + 1); }
  filter(x, t) {
    if (this.x === null) { this.x = x; this.dx = 0; this.t = t; return x; }
    const dt = Math.max(1e-3, (t - this.t) / 1000); this.t = t;
    const dx = (x - this.x) / dt;
    this.dx = lerp(this.dx, dx, this.a(this.dCutoff, dt));
    const cut = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x = lerp(this.x, x, this.a(cut, dt));
    return this.x;
  }
  reset() { this.x = null; }
}
const fx = new OneEuro(), fy = new OneEuro(), mfx = new OneEuro(), mfy = new OneEuro();

// mirrored, normalized video coords → screen pixels (video is object-fit: cover, full screen)
function toScreen(mx, y) {
  const vw = video.videoWidth || 1280, vh = video.videoHeight || 720, s = Math.max(W / vw, H / vh);
  return { x: (W - vw * s) / 2 + mx * vw * s, y: (H - vh * s) / 2 + y * vh * s };
}

/* ============================================================ canvas / drawing */
function resize() {
  const dpr = devicePixelRatio || 1;
  W = innerWidth; H = innerHeight;
  for (const c of [art, ui]) { c.width = W * dpr; c.height = H * dpr; c.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0); }
  redrawAll();
}

function drawStrokeSegment(ctx, pts, i) {
  // smooth curve through midpoints, width taken per point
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
function drawAction(ctx, a) {
  if (a.type === "stroke") {
    ctx.strokeStyle = ctx.fillStyle = a.color; ctx.lineCap = ctx.lineJoin = "round";
    if (a.pts.length === 1) { const p = a.pts[0]; ctx.beginPath(); ctx.arc(p.x, p.y, p.w / 2, 0, Math.PI * 2); ctx.fill(); }
    for (let i = 1; i < a.pts.length; i++) drawStrokeSegment(ctx, a.pts, i);
  } else if (a.type === "bite") {
    ctx.save(); ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath(); ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
}
function redrawAll() { actx.clearRect(0, 0, W, H); actions.forEach((a) => drawAction(actx, a)); }

function addPoint(x, y, w, t) {
  if (!stroke) { stroke = { type: "stroke", color: S.color.hex, pts: [] }; actions.push(stroke); }
  const last = stroke.pts[stroke.pts.length - 1];
  if (last && Math.hypot(x - last.x, y - last.y) < 1.2) return;
  stroke.pts.push({ x, y, w, t });
  actx.strokeStyle = stroke.color; actx.lineCap = actx.lineJoin = "round";
  if (stroke.pts.length > 1) drawStrokeSegment(actx, stroke.pts, stroke.pts.length - 1);
}
function endStroke() {
  if (stroke && stroke.pts.length === 1) drawAction(actx, stroke); // a single dot
  stroke = null;
}
// remove the part of the current stroke drawn while a gesture was being performed
function trimStrokeSince(t) {
  if (!stroke) return;
  stroke.pts = stroke.pts.filter((p) => p.t < t);
  if (stroke.pts.length < 2) actions.splice(actions.indexOf(stroke), 1);
  stroke = null; redrawAll();
}

const crumbs = [];
// Is anything still visible on the drawing layer? (checked on a small copy for speed)
const probe = document.createElement("canvas");
function canvasIsEmpty() {
  probe.width = 240; probe.height = Math.max(1, Math.round(240 * H / W));
  const pc = probe.getContext("2d", { willReadFrequently: true });
  pc.clearRect(0, 0, probe.width, probe.height);
  pc.drawImage(art, 0, 0, probe.width, probe.height);
  const d = pc.getImageData(0, 0, probe.width, probe.height).data;
  let visible = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 40 && ++visible > 6) return false; // ignore faint specks
  return true;
}
function allEaten() {
  if (S.tool !== "eraser") return;
  S.tool = "pen"; S.active = false; S.bite.open = false;
  sfx.off(); flash("pen");
  toast("🍽️ You ate the whole drawing! Touch your nose to draw again");
}

function bite(x, y, r) {
  // crumbs take the color of whatever was eaten
  const dpr = devicePixelRatio || 1;
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.random() * r;
    const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
    const pix = actx.getImageData(px * dpr, py * dpr, 1, 1).data;
    if (pix[3] < 30) continue;
    crumbs.push({ x: px, y: py, vx: (Math.random() - 0.5) * 3, vy: -Math.random() * 3, life: 1, c: `rgb(${pix[0]},${pix[1]},${pix[2]})`, s: 2 + Math.random() * 4 });
  }
  const a = { type: "bite", x, y, r };
  actions.push(a); drawAction(actx, a); sfx.chomp();
  if (canvasIsEmpty()) setTimeout(allEaten, 250);
}

/* ============================================================ gesture events */
function onNoseTouch() {
  if (S.phase === "ready") {
    S.phase = "drawing"; S.active = true; S.center = null; // recenter on next frame
    sfx.ping(); $("#intro").classList.add("fade"); setTimeout(() => $("#intro").classList.add("hidden"), 500);
    toast("👃 Nose pen ON — start drawing!");
    return;
  }
  if (S.phase === "finished") { closeFinish(); return; }
  if (S.phase !== "drawing") return;
  if (S.wheel.open) { closeWheel(null); return; }   // nose touch = cancel the color wheel
  endStroke();
  if (S.tool === "eraser") {           // eraser on → nose touch switches straight back to the pen
    S.tool = "pen"; S.active = true; S.bite.open = false;
    sfx.ping(); flash("pen"); toast("✏️ Eraser OFF · Pen ON");
    return;
  }
  S.active = !S.active;
  if (S.active) { sfx.ping(); toast("Pen ON"); }
  else { sfx.off(); toast("Pen OFF"); }
}
function toggleEraser() {
  S.tool = S.tool === "pen" ? "eraser" : "pen";
  S.active = true;                     // ready to use right away
  S.bite.open = false; endStroke(); sfx.eraser(); flash(S.tool === "eraser" ? "eraser" : "pen");
  toast(S.tool === "eraser" ? "😋 Eraser mode — eat your drawing!" : "✏️ Pen mode");
}
function undo() {
  endStroke();
  if (!actions.length) { toast("Nothing to undo"); return; }
  actions.pop(); redrawAll(); sfx.undo(); flash("undo"); toast("↩︎ Undo");
}
function openWheel() {
  endStroke();
  Object.assign(S.wheel, { open: true, yaw0: S.head.yaw, pitch0: S.head.pitch, hover: -1, hoverStart: 0, armed: false, dx: 0, dy: 0 });
  sfx.wheel();
}
function closeWheel(choice) {
  S.wheel.open = false;
  // rest the tilt gesture for a moment, and wait until the head is upright again,
  // so turning the head to pick a color can't reopen the wheel
  Object.assign(S.tilt, { down: false, armed: false, restUntil: performance.now() + CFG.tiltRestAfterWheel });
  if (choice) { S.color = choice; sfx.pick(); toast(`🎨 ${choice.name}`); flash("color"); }
  else { sfx.off(); toast("Color change canceled"); }
}
async function finish() {
  endStroke(); S.phase = "finished"; S.active = false; S.wheel.open = false; sfx.done();
  const out = document.createElement("canvas"), dpr = devicePixelRatio || 1;
  out.width = art.width; out.height = art.height;
  const o = out.getContext("2d"); o.fillStyle = "#fff"; o.fillRect(0, 0, out.width, out.height); o.drawImage(art, 0, 0);
  const url = out.toDataURL("image/png");
  $("#finish-img").src = url; $("#download-btn").href = url;
  $("#finish-saved").textContent = "Saving…"; $("#finish-saved").className = "status";
  $("#finish").classList.remove("hidden");
  // Opened through Flask (port 5000) → save there. Opened with Live Server → try the
  // Flask server if it happens to be running, otherwise just download the PNG.
  const saveUrl = location.port === "5000" ? "/api/save" : "http://127.0.0.1:5000/api/save";
  try {
    const r = await fetch(saveUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image: url }) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error);
    $("#finish-saved").textContent = `Saved to drawings/${j.file}`;
    $("#finish-saved").classList.add("ok");
  } catch {
    $("#download-btn").click();
    $("#finish-saved").textContent = "Saved as PNG to your Downloads folder";
    $("#finish-saved").classList.add("ok");
  }
}
function closeFinish() {
  $("#finish").classList.add("hidden"); S.phase = "drawing"; S.active = true; S.thumbs.start = 0; sfx.ping(); toast("Keep drawing");
}

/* ============================================================ per-frame processing */
function processFace(face, now) {
  const f = face.faceLandmarks?.[0];
  if (!f) { S.faceVisible = false; S.faceLm = null; endStroke(); return null; }
  S.faceVisible = true;
  const L = (i) => ({ x: 1 - f[i].x, y: f[i].y }); // mirrored like the preview
  const nose = L(1), eL = L(234), eR = L(454), top = L(10), chin = L(152), eyeA = L(33), eyeB = L(263);
  const faceW = Math.hypot(eL.x - eR.x, eL.y - eR.y);
  const faceH = Math.hypot(top.x - chin.x, top.y - chin.y);
  S.head.yaw = (nose.x - (eL.x + eR.x) / 2) / faceW;
  S.head.pitch = (nose.y - (eyeA.y + eyeB.y) / 2) / faceH;
  // roll = tilt of the line between the eyes, in degrees (sign doesn't matter for the gesture)
  // Real 3D head roll from MediaPipe's face transform (column-major 4x4): the head's
  // x-axis = first column. atan2(R10, R00) is pure roll, unaffected by turning left/right.
  // (The 2D eye line also tilts when you just turn your head, which caused false triggers.)
  const M = face.facialTransformationMatrixes?.[0]?.data;
  let roll = M && M.length >= 16
    ? Math.atan2(M[1], M[0]) * 180 / Math.PI
    : Math.atan2(eyeB.y - eyeA.y, eyeB.x - eyeA.x) * 180 / Math.PI;
  if (roll > 90) roll -= 180; else if (roll < -90) roll += 180;
  S.head.roll = roll;

  const bs = {}; (face.faceBlendshapes?.[0]?.categories || []).forEach((c) => (bs[c.categoryName] = c.score));
  S.bs = bs;
  S.jaw = bs.jawOpen ?? 0;
  const t = clamp((S.jaw - CFG.jawMin) / (CFG.jawMax - CFG.jawMin));
  S.width = lerp(S.width, CFG.minWidth + Math.pow(t, 1.2) * (CFG.maxWidth - CFG.minWidth), 0.35);

  S.faceLm = f;
  // head stillness: how far the nose wandered in the last stillWindow ms (in face widths)
  const hist = (S.noseHist ||= []);
  hist.push({ t: now, x: nose.x, y: nose.y });
  while (hist.length && now - hist[0].t > CFG.stillWindow) hist.shift();
  const ar = (video.videoHeight || 720) / (video.videoWidth || 1280);
  S.motion = hist.reduce((m, p) => Math.max(m, Math.hypot(p.x - nose.x, (p.y - nose.y) * ar)), 0) / faceW;
  const still = S.motion < CFG.stillMax;
  if (still && !S.stillSince) S.stillSince = now;
  if (!still) S.stillSince = 0;
  const nS = toScreen(nose.x, nose.y);
  const mL = L(13), mU = L(14), mS = toScreen((mL.x + mU.x) / 2, (mL.y + mU.y) / 2);
  let rx, ry;
  if (CFG.cursorMode === "direct") {
    // pen = your actual nose tip in the mirror
    rx = nS.x; ry = nS.y;
  } else {
    // amplified: nose offset from a calibrated center, scaled up
    if (!S.center) { S.center = { ...nose }; fx.reset(); fy.reset(); }
    const vw = video.videoWidth, vh = video.videoHeight, scale = CFG.sensitivity * W / vw;
    rx = W / 2 + (nose.x - S.center.x) * vw * scale;
    ry = H / 2 + (nose.y - S.center.y) * vh * scale;
  }
  S.cursor.x = clamp(fx.filter(rx, now), 0, W);
  S.cursor.y = clamp(fy.filter(ry, now), 0, H);
  // eraser follows the real mouth (direct) or sits on the cursor (amplified)
  const tx = CFG.cursorMode === "direct" ? mS.x : S.cursor.x, ty = CFG.cursorMode === "direct" ? mS.y : S.cursor.y;
  S.mouth.x = mfx.filter(tx, now); S.mouth.y = mfy.filter(ty, now);
  return { nose, faceW };
}

function processHands(hands, faceInfo, now) {
  S.handNear = false;
  S.handsLm = hands.landmarks || [];
  if (!faceInfo) return;
  const vw = video.videoWidth, vh = video.videoHeight;
  let best = Infinity;
  for (const h of hands.landmarks || []) {
    const tip = { x: 1 - h[8].x, y: h[8].y };
    const d = Math.hypot((tip.x - faceInfo.nose.x) * vw, (tip.y - faceInfo.nose.y) * vh) / (faceInfo.faceW * vw);
    best = Math.min(best, d);
  }
  S.handDist = best;
  S.handNear = best < CFG.handPause;
  if (!S.touch.on && best < CFG.touchRatio) {
    S.touch.on = true;
    if (now - S.touch.last > CFG.touchCooldown) { S.touch.last = now; onNoseTouch(); }
  } else if (S.touch.on && best > CFG.touchRatio * 1.6) S.touch.on = false;
}

// cheek puff = MediaPipe "cheekPuff" blendshape, backed up by a geometric check:
// puffed cheeks make the lower face wider relative to the eye distance.
function cheekPuffScore(f) {
  const L = (i) => f[i], d = (a, b) => Math.hypot(L(a).x - L(b).x, L(a).y - L(b).y);
  const ratio = (d(58, 288) + d(132, 361)) / 2 / d(33, 263);
  const c = S.cheek;
  const calm = S.jaw < 0.15 && Math.abs(S.head.yaw) < 0.15 &&
    ((S.bs.mouthSmileLeft ?? 0) + (S.bs.mouthSmileRight ?? 0)) / 2 < 0.4;
  if (!c.base && ratio > 0) c.base = ratio;
  const g = c.base ? (ratio / c.base - 1) / CFG.cheekGeoGain : 0;
  c.geo = calm && Number.isFinite(g) ? clamp(g) : 0;
  c.score = Math.max(S.bs.cheekPuff ?? 0, c.geo);
  if (calm && c.score < 0.2 && ratio > 0) c.base = lerp(c.base, ratio, 0.02);   // keep learning your normal face
  return c.score;
}

function processColorTrigger(now) {
  const tr = S.trigger;
  if (CFG.colorTrigger === "tilt") {
    // quick tilt to either side and back upright = open (or cancel) the color wheel
    // head tilt relative to the shoulders (so leaning your body doesn't count)
    const r = Math.max(0, Math.abs(S.head.roll) - Math.abs(S.shoulderRoll || 0)), tl = S.tilt;
    S.tiltRel = r;
    tr.p = 0;
    if (S.wheel.open) { tl.down = false; return; }              // picking a color: ignore tilts
    if (now < tl.restUntil) { tl.down = false; return; }        // just picked: resting
    if (!tl.armed) { if (r < CFG.tiltReturnDeg) tl.armed = true; return; } // wait for upright head
    if (!tl.down && r > CFG.tiltDeg) { tl.down = true; tl.at = now; tl.yaw0 = S.head.yaw; }
    else if (tl.down && Math.abs(S.head.yaw - tl.yaw0) > CFG.tiltMaxTurn) {
      tl.down = false; tl.armed = false;        // head turned → not a tilt; wait for upright
    }
    else if (tl.down && r < CFG.tiltReturnDeg) {
      tl.down = false;
      if (now - tl.at < CFG.tiltMaxMs && now - tl.last > 700) {
        tl.last = now;
        trimStrokeSince(tl.at - 400);     // the tilt itself shouldn't leave a line
        openWheel();
      }
    } else if (tl.down && now - tl.at > CFG.tiltMaxMs) tl.down = false; // just leaning, ignore
    tr.p = tl.down ? 0.5 : 0;
    return;
  }
  const cheek = S.faceLm ? cheekPuffScore(S.faceLm) : 0;
  const brow = Math.max(S.bs.browInnerUp ?? 0, ((S.bs.browOuterUpLeft ?? 0) + (S.bs.browOuterUpRight ?? 0)) / 2);
  const m = CFG.colorTrigger;
  const on = m === "cheek" ? cheek > CFG.cheekThr : brow > CFG.browThr;
  if (!on) { tr.start = 0; tr.latched = false; tr.p = 0; return; }
  if (tr.latched) { tr.p = 0; return; }
  tr.start ||= now;
  tr.p = clamp((now - tr.start) / CFG.triggerHold);
  if (tr.p >= 1) { tr.latched = true; tr.p = 0; S.wheel.open ? closeWheel(null) : openWheel(); }
}

function processWheel(now) {
  const w = S.wheel;
  const dx = S.head.yaw - w.yaw0, dy = (S.head.pitch - w.pitch0) * CFG.wheelPitchGain;
  w.dx = dx; w.dy = dy;
  let idx;
  if (Math.hypot(dx, dy) < CFG.wheelDeadzone) idx = w.armed ? "center" : -1;
  else {
    w.armed = true;
    let a = Math.atan2(dx, -dy); if (a < 0) a += Math.PI * 2; // 0 = up, clockwise
    idx = Math.floor((a + Math.PI / 12) / (Math.PI / 6)) % 12;
  }
  if (idx !== w.hover) { w.hover = idx; w.hoverStart = now; if (idx !== -1) sfx.tick(); }
  const need = idx === "center" ? CFG.wheelDwell * 1.4 : CFG.wheelDwell;
  w.p = idx === -1 ? 0 : clamp((now - w.hoverStart) / need);
  if (w.p >= 1) closeWheel(idx === "center" ? BLACK : PALETTE[idx]);
}

// eraser toggle = two quick blinks
// eraser toggle = two quick blinks WHILE THE HEAD IS STILL
// (blinks while drawing/moving are ignored, so they never clash with other gestures)
function processBlink(now) {
  const bl = S.blink;
  const steady = S.stillSince && now - S.stillSince >= CFG.stillBefore;
  if (!S.stillSince) { bl.times = []; bl.closed = false; }   // moving → forget any blinks
  const l = S.bs.eyeBlinkLeft ?? 0, r = S.bs.eyeBlinkRight ?? 0;
  if (!bl.closed && l > CFG.blinkClose && r > CFG.blinkClose) {
    if (steady) { bl.closed = true; bl.closedAt = now; }     // only start counting when still
  } else if (bl.closed && l < CFG.blinkOpen && r < CFG.blinkOpen) {
    bl.closed = false;
    if (now - bl.closedAt < CFG.blinkMaxMs) bl.times.push(now);
  }
  bl.times = bl.times.filter((t) => now - t < CFG.doubleBlinkWindow);
  if (bl.times.length >= 2 && now - bl.last > CFG.blinkCooldown) {
    bl.times = []; bl.last = now; toggleEraser();
  }
}

function processShrug(pose, now) {
  const p = pose?.landmarks?.[0];
  const sr = S.shrug;
  if (!p || p[11].visibility < 0.5 || p[12].visibility < 0.5) { sr.rise = sr.neckDrop = 0; return; }
  const sw = Math.abs(p[11].x - p[12].x) || 1e-3;
  // shoulder line angle — leaning the whole body tilts the head too, so we subtract this
  let sr2 = Math.atan2(p[12].y - p[11].y, p[12].x - p[11].x) * 180 / Math.PI;
  if (sr2 > 90) sr2 -= 180; else if (sr2 < -90) sr2 += 180;
  S.shoulderRoll = sr2;
  const shoulderY = (p[11].y + p[12].y) / 2, earY = (p[7].y + p[8].y) / 2;
  const neck = (shoulderY - earY) / sw;
  if (!sr.base) sr.base = { shoulderY, neck };
  sr.rise = (sr.base.shoulderY - shoulderY) / sw;          // shoulders went up
  sr.neckDrop = (sr.base.neck - neck) / sr.base.neck;     // ears got closer to shoulders
  const isUp = sr.rise > CFG.shrugRise && sr.neckDrop > CFG.shrugNeck; // both → not just a nod
  if (!sr.up && isUp) { sr.up = true; sr.upAt = now; }
  else if (sr.up) {
    if (sr.rise < CFG.shrugRise * 0.4) {
      sr.up = false;
      if (now - sr.upAt < CFG.shrugMaxMs && now - sr.last > 800) { sr.last = now; undo(); }
    } else if (now - sr.upAt > 3000) { sr.up = false; sr.base = { shoulderY, neck }; } // stuck → rebaseline
  }
  if (!sr.up) { sr.base.shoulderY = lerp(sr.base.shoulderY, shoulderY, 0.03); sr.base.neck = lerp(sr.base.neck, neck, 0.03); }
}

// finish = thumbs up with BOTH hands
function isThumbUp(h) {
  const d = (a, b) => Math.hypot(h[a].x - h[b].x, h[a].y - h[b].y);
  const size = d(0, 9);
  const thumbUp = h[4].y < h[3].y && h[3].y < h[2].y && (h[2].y - h[4].y) > 0.5 * size &&
    h[4].y < Math.min(h[8].y, h[12].y, h[16].y, h[20].y);
  const curled = [[8, 6], [12, 10], [16, 14], [20, 18]].filter(([tip, pip]) => d(tip, 0) < d(pip, 0) * 1.1).length;
  return thumbUp && curled >= 3;
}
function processThumbs(now) {
  const th = S.thumbs;
  th.count = S.handsLm.filter(isThumbUp).length;
  if (th.count >= 2) {
    th.start ||= now;
    th.p = clamp((now - th.start) / CFG.thumbsHold);
    if (th.p >= 1) { trimStrokeSince(th.start); th.start = 0; th.p = 0; finish(); }
  } else { th.start = 0; th.p = 0; }
}

function processBite() {
  const b = S.bite;
  if (!b.open && S.jaw > CFG.biteOpen) { b.open = true; b.max = S.jaw; }
  else if (b.open) {
    b.max = Math.max(b.max, S.jaw);
    if (S.jaw < CFG.biteClose) { b.open = false; bite(S.mouth.x, S.mouth.y, eraserRadius(b.max)); }
  }
}
const eraserRadius = (j) => lerp(CFG.eraserMin, CFG.eraserMax, clamp((j - CFG.biteOpen) / (CFG.jawMax - CFG.biteOpen)));

function process(face, hands, pose, now) {
  const fi = processFace(face, now);
  processHands(hands, fi, now);
  if (!fi || S.phase !== "drawing") { endStroke(); return; }

  processColorTrigger(now);
  if (S.wheel.open) { processWheel(now); endStroke(); return; }
  processBlink(now);
  processShrug(pose, now);
  processThumbs(now);
  if (S.phase !== "drawing") return;

  const canAct = S.active && !S.handNear;
  if (S.tool === "pen" && canAct) addPoint(S.cursor.x, S.cursor.y, S.width, now);
  else endStroke();
  if (S.tool === "eraser" && canAct) processBite(); else S.bite.open = false;
}

/* ============================================================ rendering (UI layer) */
function render() {
  uctx.clearRect(0, 0, W, H);
  // crumbs
  for (const c of crumbs) { c.x += c.vx; c.y += c.vy; c.vy += 0.25; c.life -= 0.03; }
  for (let i = crumbs.length - 1; i >= 0; i--) if (crumbs[i].life <= 0) crumbs.splice(i, 1);
  crumbs.forEach((c) => { uctx.globalAlpha = c.life; uctx.fillStyle = c.c; uctx.fillRect(c.x, c.y, c.s, c.s); });
  uctx.globalAlpha = 1;

  drawTracking();
  if (S.phase === "drawing" && S.faceVisible) {
    if (S.tool === "pen") drawPenCursor(S.cursor.x, S.cursor.y);
    else drawEraserCursor(S.mouth.x, S.mouth.y);
  }
  if (S.wheel.open) drawWheel();
  updateToolbar();
}

function drawPenCursor(x, y) {
  const r = Math.max(3, S.width / 2);
  uctx.lineWidth = 1.5;
  if (S.active && !S.handNear) {
    uctx.fillStyle = S.color.hex; uctx.beginPath(); uctx.arc(x, y, r, 0, Math.PI * 2); uctx.fill();
    uctx.strokeStyle = "rgba(255,255,255,.9)"; uctx.stroke();
  } else {
    uctx.setLineDash([4, 4]); uctx.strokeStyle = "rgba(255,255,255,.9)";
    uctx.beginPath(); uctx.arc(x, y, r + 4, 0, Math.PI * 2); uctx.stroke(); uctx.setLineDash([]);
  }
}

function drawEraserCursor(x, y) {
  // circle around the mouth = how much one bite will erase right now
  const r = eraserRadius(Math.max(S.jaw, CFG.biteOpen));
  const on = S.active && !S.handNear;
  uctx.lineWidth = 2.5; uctx.setLineDash(on ? [] : [5, 5]);
  uctx.strokeStyle = on ? (S.bite.open ? "#ff5a36" : "#fff") : "rgba(255,255,255,.6)";
  uctx.fillStyle = on && S.bite.open ? "rgba(255,90,54,.12)" : "transparent";
  uctx.beginPath(); uctx.arc(x, y, r, 0, Math.PI * 2); uctx.fill(); uctx.stroke(); uctx.setLineDash([]);
}

/* live MediaPipe tracking drawn over the mirrored camera */
function drawTracking() {
  const f = S.faceLm;
  if (f && CFG.showMesh) {
    uctx.fillStyle = "rgba(255,255,255,.45)";
    for (let i = 0; i < f.length; i += 2) { const p = toScreen(1 - f[i].x, f[i].y); uctx.fillRect(p.x - 1, p.y - 1, 2, 2); }
  }
  if (f) {
    // touch zone around the nose (turns red while touching)
    const n = toScreen(1 - f[1].x, f[1].y), a = toScreen(1 - f[234].x, f[234].y), b = toScreen(1 - f[454].x, f[454].y);
    if (S.handNear || S.phase === "ready") {
      uctx.strokeStyle = S.touch.on ? "#ff5a36" : "rgba(255,255,255,.8)"; uctx.lineWidth = 2;
      uctx.beginPath(); uctx.arc(n.x, n.y, Math.hypot(a.x - b.x, a.y - b.y) * CFG.touchRatio, 0, Math.PI * 2); uctx.stroke();
    }
  }
  // index fingertips
  for (const h of S.handsLm) {
    const p = toScreen(1 - h[8].x, h[8].y);
    uctx.fillStyle = "#4fc3f7"; uctx.strokeStyle = "#fff"; uctx.lineWidth = 2;
    uctx.beginPath(); uctx.arc(p.x, p.y, 7, 0, Math.PI * 2); uctx.fill(); uctx.stroke();
  }
}

function drawWheel() {
  const w = S.wheel, cx = W / 2, cy = H / 2 - 30, R = Math.min(W, H) * 0.24, r0 = R * 0.34;
  uctx.fillStyle = "rgba(255,255,255,.7)"; uctx.fillRect(0, 0, W, H);
  const step = Math.PI / 6;
  PALETTE.forEach((c, i) => {
    const a0 = -Math.PI / 2 + i * step - step / 2, a1 = a0 + step, hov = w.hover === i;
    const RR = hov ? R * 1.1 : R;
    uctx.beginPath(); uctx.arc(cx, cy, RR, a0, a1); uctx.arc(cx, cy, r0, a1, a0, true); uctx.closePath();
    uctx.fillStyle = c.hex; uctx.fill(); uctx.lineWidth = 3; uctx.strokeStyle = "#fff"; uctx.stroke();
    if (hov && w.p > 0) { // dwell progress on the outer edge
      uctx.beginPath(); uctx.arc(cx, cy, RR + 10, a0, a0 + step * w.p);
      uctx.strokeStyle = "#18181b"; uctx.lineWidth = 5; uctx.lineCap = "round"; uctx.stroke(); uctx.lineCap = "butt";
    }
  });
  // hub = black
  uctx.beginPath(); uctx.arc(cx, cy, r0 - 8, 0, Math.PI * 2); uctx.fillStyle = BLACK.hex; uctx.fill();
  if (w.hover === "center" && w.p > 0) {
    uctx.beginPath(); uctx.arc(cx, cy, r0 - 2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * w.p);
    uctx.strokeStyle = "#18181b"; uctx.lineWidth = 4; uctx.stroke();
  }
  // head pointer
  const k = R / 0.22, px = cx + clamp(w.dx * k, -R, R), py = cy + clamp(w.dy * k, -R, R);
  uctx.beginPath(); uctx.arc(px, py, 9, 0, Math.PI * 2); uctx.fillStyle = "#fff"; uctx.fill();
  uctx.lineWidth = 3; uctx.strokeStyle = "#18181b"; uctx.stroke();
  // labels
  const label = w.hover === "center" ? BLACK.name : w.hover >= 0 ? PALETTE[w.hover].name : "Turn your head to pick a color";
  uctx.fillStyle = "#18181b"; uctx.textAlign = "center";
  uctx.font = "700 22px Pretendard, sans-serif"; uctx.fillText(label, cx, cy + R + 52);
  uctx.font = "500 14px Pretendard, sans-serif"; uctx.fillStyle = "#777";
  uctx.fillText("Hold to select · Center = black · Touch nose = cancel", cx, cy + R + 76);
}

function setRing(name, p) { tools[name].querySelector(".ring").style.setProperty("--p", p.toFixed(3)); }
function updateToolbar() {
  const drawing = S.phase === "drawing";
  const t = tools;
  t.pen.classList.toggle("active", drawing && S.tool === "pen" && S.active);
  t.pen.classList.toggle("on", S.active);
  t.pen.querySelector(".badge").textContent = S.active ? "ON" : "OFF";
  t.size.classList.toggle("active", drawing && S.jaw > CFG.jawMin + 0.05);
  const dot = $("#size-dot"), d = clamp(S.width, 4, 36);
  dot.style.width = dot.style.height = d + "px";
  $("#color-swatch").style.background = S.color.hex;
  t.color.classList.toggle("active", S.wheel.open);
  t.eraser.classList.toggle("active", S.tool === "eraser");
  t.eraser.classList.toggle("eating", S.tool === "eraser" && S.bite.open);
  t.undo.classList.toggle("active", S.shrug.up);
  t.done.classList.toggle("active", S.thumbs.p > 0);
  setRing("color", S.trigger.p || 0);
  setRing("done", S.thumbs.p || (S.thumbs.count === 1 ? 0.5 : 0));   // half ring = one thumb seen
  setRing("eraser", S.blink.times.length === 1 ? 0.5 : 0);           // half ring = first blink seen
  $("#color-hint").textContent = { tilt: "Tilt head", cheek: "Puff cheeks", brows: "Raise brows" }[CFG.colorTrigger];
}

/* tuning meters */
const METERS = [
  ["jawOpen", () => S.jaw, CFG.biteOpen],
  ["tilt°", () => (S.tiltRel ?? 0) / 40, CFG.tiltDeg / 40],
  ["blink", () => Math.min(S.bs.eyeBlinkLeft ?? 0, S.bs.eyeBlinkRight ?? 0), CFG.blinkClose],
  ["motion", () => (S.motion ?? 0) / (CFG.stillMax * 3), 1 / 3],
  ["thumbsUp", () => S.thumbs.count / 2, 1],
  ["yaw", () => S.head.yaw + 0.5, null],
  ["shrugRise", () => S.shrug.rise * 3, CFG.shrugRise * 3],
  ["neckDrop", () => S.shrug.neckDrop * 3, CFG.shrugNeck * 3],
  ["handDist", () => (S.handDist ?? 9) / 2, CFG.touchRatio / 2],
];
function buildMeters() {
  $("#meters").innerHTML = METERS.map(([n]) => `<div class="meter"><span>${n}</span><div class="bar"><i></i><em></em></div><span>0</span></div>`).join("");
  updateMeters(true);
}
function updateMeters(force = false) {
  if (!force && $("#debug").classList.contains("hidden")) return;
  [...document.querySelectorAll(".meter")].forEach((el, i) => {
    const [, get, thr] = METERS[i], v = get();
    el.querySelector("i").style.width = clamp(v) * 100 + "%";
    const em = el.querySelector("em"); em.style.display = thr == null ? "none" : ""; em.style.left = clamp(thr ?? 0) * 100 + "%";
    el.lastChild.textContent = v.toFixed(2);
  });
}

/* ============================================================ boot */
let faceLm, handLm, poseLm, lastVideoTime = -1, frame = 0, lastPose = null;

async function start() {
  AC = new (window.AudioContext || window.webkitAudioContext)();
  const st = $("#intro-status"), btn = $("#start-btn");
  btn.disabled = true; btn.textContent = "Getting ready…";
  try {
    st.textContent = "Connecting camera…";
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720, facingMode: "user" }, audio: false });
    await video.play();
    st.textContent = "Loading tracking models… (takes a few seconds the first time)";
    const fs = await FilesetResolver.forVisionTasks(WASM);
    const base = (path) => ({ baseOptions: { modelAssetPath: path, delegate: "GPU" }, runningMode: "VIDEO" });
    [faceLm, handLm, poseLm] = await Promise.all([
      FaceLandmarker.createFromOptions(fs, { ...base(MODELS.face), numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true }),
      HandLandmarker.createFromOptions(fs, { ...base(MODELS.hand), numHands: 2 }),
      PoseLandmarker.createFromOptions(fs, { ...base(MODELS.pose), numPoses: 1 }),
    ]);
  } catch (e) {
    console.error(e);
    st.textContent = "Couldn't start: " + (e.message || e) + " — check camera permission and internet connection.";
    btn.disabled = false; btn.textContent = "Try again"; return;
  }
  btn.classList.add("hidden");
  S.phase = "ready";
  $("#cam-status").textContent = "Looking for your face…";
  requestAnimationFrame(loop);
}

function loop() {
  requestAnimationFrame(loop);
  if (video.readyState < 2) return;
  const now = performance.now();
  if (video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const face = faceLm.detectForVideo(video, now);
    const hands = handLm.detectForVideo(video, now);
    if (frame++ % 2 === 0) lastPose = poseLm.detectForVideo(video, now); // shoulders change slowly
    process(face, hands, lastPose, now);
    updateMeters();
    const found = S.faceVisible;
    $("#cam-status").textContent = found ? (S.phase === "ready" ? "Face found ✓ Touch your nose!" : "● Tracking") : "Can't see your face";
    if (S.phase === "ready") {
      const st = $("#intro-status");
      st.textContent = found ? "Face found ✓  Touch your nose with your index finger" : "Make sure your face is visible to the camera";
      st.classList.toggle("ok", found);
    }
  }
  render();
}

/* ============================================================ UI wiring */
$("#start-btn").addEventListener("click", start);
$("#new-btn").addEventListener("click", () => { actions.length = 0; stroke = null; redrawAll(); closeFinish(); });
$("#opt-trigger").value = CFG.colorTrigger;
$("#opt-trigger").addEventListener("change", (e) => { CFG.colorTrigger = e.target.value; });
$("#opt-mode").value = CFG.cursorMode;
$("#opt-mode").addEventListener("change", (e) => { CFG.cursorMode = e.target.value; S.center = null; fx.reset(); fy.reset(); });
$("#opt-mesh").checked = CFG.showMesh;
$("#opt-mesh").addEventListener("change", (e) => { CFG.showMesh = e.target.checked; });
$("#opt-sens").value = CFG.sensitivity;
$("#opt-sens").addEventListener("input", (e) => { CFG.sensitivity = +e.target.value; });
addEventListener("keydown", (e) => {
  if (e.target.tagName === "SELECT" || e.target.tagName === "INPUT") return;
  const k = e.key.toLowerCase();
  if (k === "d") $("#debug").classList.toggle("hidden");
  if (k === "c") { S.center = null; toast("Cursor recentered"); }
  if (S.phase === "intro") return;
  if (k === " ") { e.preventDefault(); onNoseTouch(); }
  if (S.phase !== "drawing") return;
  if (k === "e") toggleEraser();
  if (k === "z") undo();
  if (k === "k") S.wheel.open ? closeWheel(null) : openWheel();
});
addEventListener("resize", resize);
buildMeters();
resize();
