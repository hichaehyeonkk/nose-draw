// Nose Draw — solo (plain) mode
// Your nose is the pen · open mouth = thicker · point & hold = pick a color from the room
// still + blink twice = eraser (eat the drawing) · shrug = undo · two thumbs up = done
import {
  clamp, lerp, rgbHex, OneEuro, startCamera, loadTrackers, makeDetector,
  indexExtended, isPointing, isThumbUp, pickerSample, audioInit, sfx,
} from "./core.js";

/* ============================================================
   TUNING — every threshold lives here (also partly in the D panel)
   ============================================================ */
const CFG = {
  cursorMode: "direct",    // "direct" = pen sits on your real nose · "amplified" = small moves travel far
  sensitivity: 3.2,        // amplified cursor only
  showMesh: false,         // draw live face-tracking points (toggle in the D panel)
  minWidth: 2, maxWidth: 44,
  jawMin: 0.04, jawMax: 0.65,   // jawOpen range mapped to pen width

  touchRatio: 0.38,        // fingertip→nose distance / face width counted as "touch"
  touchHoldMs: 150,        // fingertip must stay on the nose this long (a hand passing by doesn't count)
  touchReleaseMs: 400,     // …and be clearly away this long before the next touch can count
  touchCooldown: 900,      // ms between nose toggles
  handPause: 1.0,          // hand this close to the nose pauses drawing

  pickHold: 1100,          // eyedropper: ms the picker has to stay on one spot
  pickMoveTol: 0.035,      // …moving less than this (fraction of the screen)
  pickMinFaceDist: 1.6,    // pointing hand must be at least this far from the nose (face widths)
  uiDwell: 1000,           // point at a button this long to press it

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
const BLACK = { name: "Black", hex: "#18181b" };

/* ============================================================ DOM */
const $ = (s) => document.querySelector(s);
const art = $("#art"), ui = $("#ui"), topCv = $("#top"), video = $("#cam");
const actx = art.getContext("2d"), uctx = ui.getContext("2d"), tctx = topCv.getContext("2d");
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
  center: null,            // amplified cursor calibration
  faceVisible: false, handNear: false,
  touch: { on: false, last: 0, inSince: 0, awaySince: 0 },
  log: [],                 // recent state changes, shown in the D panel
  picker: { active: false, tip: null, pos: null, anchor: null, start: 0, p: 0, rgb: null, latched: false, lostAt: 0 },
  uiPtr: { el: null, start: 0, p: 0, pos: null, latchedEl: null },
  blink: { closed: false, closedAt: 0, times: [], last: 0 },
  shrug: { base: null, up: false, upAt: 0, last: 0, rise: 0, neckDrop: 0 },
  bite: { open: false, max: 0 },
  thumbs: { start: 0, p: 0, count: 0 },
  head: { yaw: 0 },
  bs: {},
};
const actions = [];        // [{type:"stroke", color, pts:[{x,y,w,t}]}, {type:"bite", x,y,r}]
let stroke = null;
const crumbs = [];

/* ============================================================ helpers */
let toastTimer;
function logEvent(msg) {
  const t = new Date().toLocaleTimeString("en-GB");
  S.log.unshift(`${t}  ${msg}`); S.log.length = Math.min(S.log.length, 8);
  const el = $("#event-log"); if (el) el.textContent = S.log.join("\n");
}
function toast(msg) {
  logEvent(msg.replace(/^[^A-Za-z↩]+/, ""));
  const el = $("#toast"); el.textContent = msg; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 1600);
}
function flash(name) {
  const el = tools[name]; if (!el) return;
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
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
  for (const c of [art, ui, topCv]) { c.width = W * dpr; c.height = H * dpr; c.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0); }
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

// Is anything still visible on the drawing? (checked on a small copy for speed)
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
  S.tool = "pen"; S.active = true; S.bite.open = false;   // straight back to drawing
  sfx.ping(); flash("pen");
  toast("🍽️ You ate the whole drawing! Pen ON");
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
async function finish() {
  endStroke(); S.phase = "finished"; S.active = false; sfx.done();
  const out = document.createElement("canvas");
  out.width = art.width; out.height = art.height;
  const o = out.getContext("2d"); o.fillStyle = "#fff"; o.fillRect(0, 0, out.width, out.height); o.drawImage(art, 0, 0);
  const url = out.toDataURL("image/png");
  $("#finish-img").src = url; $("#download-btn").href = url;
  $("#finish-saved").textContent = "Saving…"; $("#finish-saved").className = "status";
  $("#finish").classList.remove("hidden");
  // Opened through Flask (port 5000) → save there. Opened with Live Server / GitHub Pages → try the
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
function processFace(det, now) {
  const f = det.faceLm;
  if (!f) { S.faceVisible = false; S.faceLm = null; endStroke(); return null; }
  S.faceVisible = true; S.faceLm = f;
  const L = (i) => ({ x: 1 - f[i].x, y: f[i].y }); // mirrored like the preview
  const nose = L(1), eL = L(234), eR = L(454);
  const faceW = Math.hypot(eL.x - eR.x, eL.y - eR.y);
  S.head.yaw = (nose.x - (eL.x + eR.x) / 2) / faceW;

  S.bs = det.bs;
  S.jaw = det.bs.jawOpen ?? 0;
  const t = clamp((S.jaw - CFG.jawMin) / (CFG.jawMax - CFG.jawMin));
  S.width = lerp(S.width, CFG.minWidth + Math.pow(t, 1.2) * (CFG.maxWidth - CFG.minWidth), 0.35);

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
  const mS = toScreen((L(13).x + L(14).x) / 2, (L(13).y + L(14).y) / 2);
  let rx, ry;
  if (CFG.cursorMode === "direct") { rx = nS.x; ry = nS.y; }          // pen = your actual nose tip
  else {
    if (!S.center) { S.center = { ...nose }; fx.reset(); fy.reset(); }
    const vw = video.videoWidth, vh = video.videoHeight, scale = CFG.sensitivity * W / vw;
    rx = W / 2 + (nose.x - S.center.x) * vw * scale;
    ry = H / 2 + (nose.y - S.center.y) * vh * scale;
  }
  S.cursor.x = clamp(fx.filter(rx, now), 0, W);
  S.cursor.y = clamp(fy.filter(ry, now), 0, H);
  // eraser follows the real mouth (direct) or sits on the cursor (amplified)
  const atCursor = CFG.cursorMode !== "direct";
  S.mouth.x = mfx.filter(atCursor ? S.cursor.x : mS.x, now); S.mouth.y = mfy.filter(atCursor ? S.cursor.y : mS.y, now);
  return { nose, faceW };
}

const fingerDist = (h, fi) => {
  const vw = video.videoWidth, vh = video.videoHeight;
  return Math.hypot((1 - h[8].x - fi.nose.x) * vw, (h[8].y - fi.nose.y) * vh) / (fi.faceW * vw);
};
function processHands(fi, now) {
  S.handNear = false;
  if (!fi) return;
  let best = Infinity;
  for (const h of S.handsLm) if (indexExtended(h)) best = Math.min(best, fingerDist(h, fi));
  S.handDist = best;
  S.handNear = best < CFG.handPause;
  // Touch with debounce: a finger covering the nose often makes the hand tracker drop out
  // for a frame or two — that must NOT count as "finger left" (it caused on/off flicker).
  const t = S.touch;
  const inZone = best < CFG.touchRatio;
  const away = best > CFG.touchRatio * 1.6;          // includes "hand not detected"
  if (inZone) { t.inSince ||= now; t.awaySince = 0; }
  else { t.inSince = 0; if (away) t.awaySince ||= now; }
  if (!t.on && inZone && now - t.inSince >= CFG.touchHoldMs) {
    t.on = true;
    if (now - t.last > CFG.touchCooldown) { t.last = now; onNoseTouch(); }
  } else if (t.on && t.awaySince && now - t.awaySince >= CFG.touchReleaseMs) t.on = false;
}

// Eyedropper: point at anything; the circle beyond your fingertip shows the camera color there.
// Hold still until the ring fills → that's your pen color.
function processPicker(fi, now) {
  const pk = S.picker;
  const h = S.handsLm.find((hh) => isPointing(hh) && fingerDist(hh, fi) > CFG.pickMinFaceDist);
  if (!h) {
    pk.active = false; pk.p = 0;
    pk.lostAt ||= now;
    if (now - pk.lostAt > 350) { pk.latched = false; pk.anchor = null; pk.rgb = null; }
    return;
  }
  pk.lostAt = 0;
  const { sx, sy, rgb } = pickerSample(video, h);
  pk.rgb = pk.rgb ? pk.rgb.map((v, i) => lerp(v, rgb[i], 0.35)) : rgb;
  pk.tip = toScreen(1 - h[8].x, h[8].y);
  pk.pos = toScreen(1 - sx / video.videoWidth, sy / video.videoHeight);
  if (!pk.active) { pk.active = true; endStroke(); }
  const tol = CFG.pickMoveTol * Math.min(W, H);
  const moved = pk.anchor ? Math.hypot(pk.pos.x - pk.anchor.x, pk.pos.y - pk.anchor.y) : Infinity;
  if (pk.latched) { if (moved > tol * 2) { pk.latched = false; pk.anchor = null; } else { pk.p = 1; return; } }
  if (moved > tol) { pk.anchor = { ...pk.pos }; pk.start = now; }
  pk.p = clamp((now - pk.start) / CFG.pickHold);
  if (pk.p >= 1) {
    pk.latched = true;
    const hex = rgbHex(pk.rgb);
    S.color = { name: hex, hex };
    sfx.pick(); flash("color"); toast(`🎨 Color picked ${hex}`);
  }
}

// Finish-screen buttons: point at one and hold (mouse clicks work too)
function processUiPointer(now) {
  const u = S.uiPtr;
  const h = S.handsLm.find(isPointing);
  const setP = (el, p) => el && el.style.setProperty("--p", p.toFixed(3));
  if (!h) {
    if (u.el) { u.el.classList.remove("pt-hover"); setP(u.el, 0); }
    u.el = null; u.pos = null; u.p = 0; u.latchedEl = null; return;
  }
  const p = toScreen(1 - h[8].x, h[8].y); u.pos = p;
  const el = [...document.querySelectorAll("[data-point]")].find((e) => {
    if (!e.offsetParent) return false;
    const r = e.getBoundingClientRect();
    return r.width && p.x >= r.left - 8 && p.x <= r.right + 8 && p.y >= r.top - 8 && p.y <= r.bottom + 8;
  }) || null;
  if (el !== u.el) {
    if (u.el) { u.el.classList.remove("pt-hover"); setP(u.el, 0); }
    u.el = el; u.start = now;
    if (el && el !== u.latchedEl) sfx.tick();
  }
  if (u.latchedEl && u.latchedEl !== el) u.latchedEl = null;
  if (!el) { u.p = 0; return; }
  el.classList.add("pt-hover");
  if (u.latchedEl === el) { u.p = 0; setP(el, 0); return; }
  u.p = clamp((now - u.start) / CFG.uiDwell); setP(el, u.p);
  if (u.p >= 1) { u.latchedEl = el; setP(el, 0); el.click(); }
}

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

function process(det, now) {
  S.handsLm = det.hands; S.fps = det.fps;
  const fi = processFace(det, now);
  processHands(fi, now);
  if (S.phase === "finished") processUiPointer(now);
  if (!fi || S.phase !== "drawing") { endStroke(); S.picker.active = false; return; }

  processPicker(fi, now);
  processBlink(now);
  processShrug(det.pose, now);
  processThumbs(now);
  if (S.phase !== "drawing") return;

  const canAct = S.active && !S.handNear && !S.picker.active;
  if (S.tool === "pen" && canAct) addPoint(S.cursor.x, S.cursor.y, S.width, now);
  else endStroke();
  if (S.tool === "eraser" && canAct) processBite(); else S.bite.open = false;
}

/* ============================================================ rendering */
function render() {
  uctx.clearRect(0, 0, W, H);
  tctx.clearRect(0, 0, W, H);
  // crumbs
  for (const c of crumbs) { c.x += c.vx; c.y += c.vy; c.vy += 0.25; c.life -= 0.03; }
  for (let i = crumbs.length - 1; i >= 0; i--) if (crumbs[i].life <= 0) crumbs.splice(i, 1);
  crumbs.forEach((c) => { uctx.globalAlpha = c.life; uctx.fillStyle = c.c; uctx.fillRect(c.x, c.y, c.s, c.s); });
  uctx.globalAlpha = 1;

  drawTracking();
  if (S.phase === "drawing" && S.faceVisible) {
    if (S.tool === "pen") drawPenCursor(S.cursor.x, S.cursor.y);
    else drawEraserCursor(S.mouth.x, S.mouth.y);
    if (S.picker.active) drawPicker();
  }
  if (S.phase === "finished" && S.uiPtr.pos) drawUiPointer();
  updateToolbar();
}

function drawPenCursor(x, y) {
  const r = Math.max(3, S.width / 2);
  uctx.lineWidth = 1.5;
  if (S.active) {
    // pen ON (faded while drawing is paused)
    uctx.globalAlpha = S.handNear || S.picker.active ? 0.4 : 1;
    uctx.fillStyle = S.color.hex; uctx.beginPath(); uctx.arc(x, y, r, 0, Math.PI * 2); uctx.fill();
    uctx.strokeStyle = "rgba(255,255,255,.9)"; uctx.stroke(); uctx.globalAlpha = 1;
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
function drawPicker() {
  const { tip, pos, p, rgb } = S.picker;
  if (!tip || !pos || !rgb) return;
  // dotted line from the fingertip to the sample circle
  uctx.setLineDash([2, 4]); uctx.strokeStyle = "rgba(255,255,255,.9)"; uctx.lineWidth = 2;
  uctx.beginPath(); uctx.moveTo(tip.x, tip.y); uctx.lineTo(pos.x, pos.y); uctx.stroke(); uctx.setLineDash([]);
  uctx.fillStyle = rgbHex(rgb); uctx.beginPath(); uctx.arc(pos.x, pos.y, 15, 0, Math.PI * 2); uctx.fill();
  uctx.strokeStyle = "#fff"; uctx.lineWidth = 3; uctx.stroke();
  if (p > 0) {
    uctx.lineWidth = 4; uctx.lineCap = "round";
    uctx.beginPath(); uctx.arc(pos.x, pos.y, 23, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p); uctx.stroke(); uctx.lineCap = "butt";
  }
}
function drawUiPointer() {
  const { pos, p } = S.uiPtr;
  tctx.lineWidth = 3; tctx.strokeStyle = "#fff";
  tctx.fillStyle = "rgba(255,90,54,.9)"; tctx.beginPath(); tctx.arc(pos.x, pos.y, 8, 0, Math.PI * 2); tctx.fill(); tctx.stroke();
  if (p > 0) {
    tctx.strokeStyle = "#ff5a36"; tctx.lineWidth = 4; tctx.lineCap = "round";
    tctx.beginPath(); tctx.arc(pos.x, pos.y, 18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p); tctx.stroke(); tctx.lineCap = "butt";
  }
}
/* live MediaPipe tracking drawn over the mirrored camera */
function drawTracking() {
  const f = S.faceLm;
  if (f && CFG.showMesh) {
    uctx.fillStyle = "rgba(255,255,255,.45)";
    for (let i = 0; i < f.length; i += 2) { const p = toScreen(1 - f[i].x, f[i].y); uctx.fillRect(p.x - 1, p.y - 1, 2, 2); }
  }
  if (f && (S.handNear || S.phase === "ready")) {
    // touch zone around the nose (turns red while touching)
    const n = toScreen(1 - f[1].x, f[1].y), a = toScreen(1 - f[234].x, f[234].y), b = toScreen(1 - f[454].x, f[454].y);
    uctx.strokeStyle = S.touch.on ? "#ff5a36" : "rgba(255,255,255,.8)"; uctx.lineWidth = 2;
    uctx.beginPath(); uctx.arc(n.x, n.y, Math.hypot(a.x - b.x, a.y - b.y) * CFG.touchRatio, 0, Math.PI * 2); uctx.stroke();
  }
  if (S.picker.active) return;       // the eyedropper draws its own marker
  for (const h of S.handsLm) {
    const p = toScreen(1 - h[8].x, h[8].y);
    uctx.fillStyle = "#4fc3f7"; uctx.strokeStyle = "#fff"; uctx.lineWidth = 2;
    uctx.beginPath(); uctx.arc(p.x, p.y, 7, 0, Math.PI * 2); uctx.fill(); uctx.stroke();
  }
}

function setRing(name, p) { tools[name]?.querySelector(".ring").style.setProperty("--p", p.toFixed(3)); }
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
  t.color.classList.toggle("active", S.picker.active);
  t.eraser.classList.toggle("active", S.tool === "eraser");
  t.eraser.classList.toggle("eating", S.tool === "eraser" && S.bite.open);
  t.undo.classList.toggle("active", S.shrug.up);
  t.done.classList.toggle("active", S.thumbs.p > 0);
  setRing("color", S.picker.active ? S.picker.p : 0);
  setRing("done", S.thumbs.p || (S.thumbs.count === 1 ? 0.5 : 0));   // half ring = one thumb seen
  setRing("eraser", S.blink.times.length === 1 ? 0.5 : 0);           // half ring = first blink seen
}

/* tuning meters */
const METERS = [
  ["jawOpen", () => S.jaw, CFG.biteOpen],
  ["blink", () => Math.min(S.bs.eyeBlinkLeft ?? 0, S.bs.eyeBlinkRight ?? 0), CFG.blinkClose],
  ["motion", () => (S.motion ?? 0) / (CFG.stillMax * 3), 1 / 3],
  ["pick", () => S.picker.p, 1],
  ["thumbsUp", () => S.thumbs.count / 2, 1],
  ["yaw", () => S.head.yaw + 0.5, null],
  ["shrugRise", () => S.shrug.rise * 3, CFG.shrugRise * 3],
  ["neckDrop", () => S.shrug.neckDrop * 3, CFG.shrugNeck * 3],
  ["handDist", () => (S.handDist ?? 9) / 2, CFG.touchRatio / 2],
  ["fps/60", () => (S.fps ?? 0) / 60, 20 / 60],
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
let detect = null;
// Starts automatically when the page opens: camera + tracking models load in parallel.
async function start() {
  const st = $("#intro-status"), retry = $("#start-btn");
  retry.classList.add("hidden");
  audioInit();   // browsers allow sound only after the first click/key; resumed on first interaction
  try {
    st.textContent = "Starting camera and tracking…";
    const [, trackers] = await Promise.all([startCamera(video), loadTrackers()]);
    detect = makeDetector(video, trackers);
  } catch (e) {
    console.error(e);
    st.textContent = "Couldn't start: " + (e.message || e) + " — check camera permission and internet connection. "
      + "(Opened inside Claude? The camera is blocked there — play it at hichaehyeonkk.github.io/nose-draw or with VS Code Live Server.)";
    retry.classList.remove("hidden"); return;
  }
  S.phase = "ready";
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
    const found = S.faceVisible;
    $("#cam-status").textContent = found ? (S.phase === "ready" ? "Face found ✓ Touch your nose!" : "● Tracking") : "Can't see your face";
    if (S.phase === "ready") {
      const st = $("#intro-status");
      st.textContent = found ? "Face found ✓" : "Make sure your face is visible to the camera";
      st.classList.toggle("ok", found);
    }
  }
  render();
}

/* ============================================================ UI wiring */
$("#start-btn").addEventListener("click", start);   // only shown if starting failed
$("#new-btn").addEventListener("click", () => { actions.length = 0; stroke = null; redrawAll(); closeFinish(); });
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
});
addEventListener("resize", resize);
buildMeters();
resize();
start();                                             // camera turns on as soon as the page opens
