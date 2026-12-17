// Nose Draw Together — a cooperative game for 2–4 players joined by link.
//
//   lobby (How to play → Start) → meeting (1 min, voice: agree on what to draw; the host picks it
//   from the AI's vocabulary) → draw (3 min, one shared canvas, everyone draws with their nose)
//   → judging (the AI guesses) → result (answer in the AI's top 3 → the whole team wins)
//
// Networking: PeerJS (WebRTC). The room creator is the HOST: runs the clock, relays drawing,
// keeps the master canvas and runs the AI judge. Everyone sends camera + mic to everyone.
import {
  clamp, lerp, rgbHex, OneEuro, startCamera, loadTrackers, makeDetector,
  indexExtended, isPointing, isThumbUp, bodyPoint, faceWidth, pickerSample, audioInit, sfx,
} from "./core.js";
import { loadJudge, loadLabels, judge, verdict, pretty } from "./judge.js";

const Q = new URLSearchParams(location.search);
const CW = 1280, CH = 720;
const CFG = {
  meetSec: +(Q.get("meet") || 60),        // test with ?meet=20&draw=40
  drawSec: +(Q.get("draw") || 180),
  judgeMs: 5200,                          // "the AI is thinking…" reveal
  maxPlayers: 4,
  gain: 1.4,                              // nose moves this much more on the canvas than in your camera
  minWidth: 3, maxWidth: 30, jawMin: 0.04, jawMax: 0.65,
  touchRatio: 0.38, touchHoldMs: 150, touchReleaseMs: 400, touchCooldown: 900, handPause: 1.0,   // nose touch = pen on/off
  pickHold: 1100, pickMoveTol: 0.035, pickMinFaceDist: 1.6,                                       // eyedropper
  blinkClose: 0.5, blinkOpen: 0.3, blinkMaxMs: 450, doubleBlinkWindow: 700, blinkCooldown: 1200, // eraser toggle
  stillWindow: 500, stillMax: 0.05, stillBefore: 300,
  biteOpen: 0.22, biteClose: 0.10, biteMin: 12, biteMax: 70,
  thumbsHold: 1200,                       // everyone thumbs-up this long → finish early
};
const COLORS = ["#ff4d6d", "#3a86ff", "#22c55e", "#ff9f1c"];
const $ = (s) => document.querySelector(s);
const video = $("#cam");
const ink = $("#ink").getContext("2d", { willReadFrequently: true });
const fx = $("#fx").getContext("2d");

/* ============================================================ state */
const me = {
  id: null, name: "", stream: null, ink: null, jaw: 0, width: 5, noseN: null, mouthN: null, hands: [],
  penOn: true, eraser: false, handNear: false, thumbs: false, muted: false,
  touch: { on: false, inSince: 0, awaySince: 0, last: 0 },
  pick: { active: false, p: 0, rgb: null, anchor: null, start: 0, latched: false, lostAt: 0, tipN: null, posN: null },
  blink: { closed: false, closedAt: 0, times: [], last: 0 }, hist: [], stillSince: 0,
  bite: { open: false, max: 0 },
};
const players = new Map();   // id → { id, name, slot, color, ready, cur, last, stream }
const pendingStreams = new Map();
let peer = null, isHost = false, hostConn = null, roomId = null, joined = false;
const conns = new Map();
const G = { phase: "lobby", endsAt: 0, answer: null, guesses: [], result: null, lastBeep: 0 };
const HST = { solo: false, thumbsSince: 0 };
const crumbs = [];
const pf = { x: new OneEuro(), y: new OneEuro(), mx: new OneEuro(), my: new OneEuro() };
let LABELS = [];

/* ============================================================ helpers */
let toastT;
function toast(msg) {
  const el = $("#toast"); el.textContent = msg; el.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("show"), 1800);
}
function showFatal(msg) { $("#fatal-msg").textContent = msg; $("#fatal").classList.remove("hidden"); }
const r3 = (n) => (n ? { x: Math.round(n.x * 1000) / 1000, y: Math.round(n.y * 1000) / 1000 } : null);
const toCanvas = (n) => ({ x: clamp(CW / 2 + (n.x - 0.5) * CFG.gain * CW, 0, CW), y: clamp(CH / 2 + (n.y - 0.5) * CFG.gain * CH, 0, CH) });
const biteRadius = (j) => lerp(CFG.biteMin, CFG.biteMax, clamp((j - CFG.biteOpen) / (CFG.jawMax - CFG.biteOpen)));
const myPlayer = () => players.get(me.id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ============================================================ networking */
function peerOptions() {
  const o = { debug: 1, config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }] } };
  if (Q.get("peerhost")) Object.assign(o, { host: Q.get("peerhost"), port: +(Q.get("peerport") || 9000), path: Q.get("peerpath") || "/", secure: Q.get("peersecure") === "1" });
  return o;
}
function inviteLink() { const u = new URL(location.href); u.searchParams.set("room", roomId); return u.toString(); }
function onPeerError(err) {
  console.error(err);
  if (err.type === "peer-unavailable") showFatal("Room not found. Check the link, or ask the host to create a new room.");
  else if (err.type === "unavailable-id") createRoom();
  else if (["network", "server-error", "socket-error", "socket-closed"].includes(err.type)) showFatal("Can't reach the connection server. Check your internet connection and try again.");
}
function send(msg) { if (isHost) broadcast({ ...msg, from: me.id }); else if (hostConn?.open) hostConn.send(msg); }
function broadcast(msg, except) { for (const [id, c] of conns) if (id !== except && c.open) c.send(msg); }

// ---------- host ----------
function createRoom() {
  roomId = "nt-" + Math.random().toString(36).slice(2, 8);
  peer = new Peer(roomId, peerOptions());
  peer.on("open", (id) => {
    me.id = id; isHost = true;
    hostAddPlayer(id, me.name); hostSync();
    history.replaceState(null, "", inviteLink());
    $("#invite").classList.remove("hidden"); $("#invite-link").value = inviteLink();
    $("#lobby").classList.add("hidden");
    onPhase("lobby", 0);
    // the host's browser runs the AI judge: load it now
    $("#judge-status").textContent = "🤖 Loading the AI judge…";
    loadJudge().then(() => { $("#judge-status").textContent = "🤖 AI judge ready ✓"; })
      .catch((e) => { console.error(e); $("#judge-status").textContent = "🤖 Couldn't load the AI judge — check your internet connection."; });
  });
  peer.on("connection", hostHandleConn);
  peer.on("call", answerCall);
  peer.on("error", onPeerError);
}
function hostAddPlayer(id, name) {
  const used = new Set([...players.values()].map((p) => p.slot));
  const slot = [0, 1, 2, 3].find((s) => !used.has(s));
  addPlayer({ id, name: name || `Player ${slot + 1}`, slot, color: COLORS[slot], ready: false });
}
function rosterMsg() { return { t: "roster", players: [...players.values()].map(({ id, name, slot, color, ready }) => ({ id, name, slot, color, ready })) }; }
function hostSync() { const m = rosterMsg(); broadcast(m); applyRoster(m); }
function hostHandleConn(c) {
  c.on("data", (m) => hostOnData(c, m));
  c.on("close", () => {
    conns.delete(c.peer);
    if (players.has(c.peer)) { toast(`${players.get(c.peer).name} left`); players.delete(c.peer); renderTiles(); hostSync(); }
  });
}
function hostOnData(c, m) {
  const id = c.peer;
  if (m.t === "hello") {
    if (players.size >= CFG.maxPlayers) { c.send({ t: "denied", why: "This room is full (4 players max)." }); setTimeout(() => c.close(), 400); return; }
    if (G.phase !== "lobby") { c.send({ t: "denied", why: "A game is in progress in this room. Try the link again in a few minutes." }); setTimeout(() => c.close(), 400); return; }
    conns.set(id, c); hostAddPlayer(id, m.name);
    c.send({ t: "phase", phase: G.phase, ms: 0 });
    hostSync(); toast(`${players.get(id).name} joined`); sfx.ping();
    return;
  }
  const p = players.get(id); if (!p) return;
  if (m.t === "ready") { p.ready = true; hostSync(); }
  else if (m.t === "f") { applyFrame(id, m); broadcast({ ...m, from: id }, id); }
  else if (m.t === "bite") hostBite(id, m.x, m.y, m.r);
}
function setPhase(phase, ms = 0, data = {}) { broadcast({ t: "phase", phase, ms, data }); onPhase(phase, ms, data); }
function hostBite(pid, x, y, r) {
  if (G.phase !== "draw") return;
  applyBite(pid, x, y, r);
  broadcast({ t: "bite", from: pid, x, y, r });
}
function hostSetAnswer(label) {
  G.answer = label; broadcast({ t: "answer", label }); renderMeeting(); sfx.pick();
}
async function hostJudge() {
  setPhase("judging", CFG.judgeMs);
  let guesses = [];
  try { guesses = await judge($("#ink")); } catch (e) { console.error(e); }
  const top = guesses.map((g) => ({ label: g.label, p: Math.round(g.p * 1000) / 1000 }));
  const v = G.answer ? verdict(G.answer, top) : { win: false };
  broadcast({ t: "guesses", guesses: top }); G.guesses = top;
  setTimeout(() => setPhase("result", 0, { answer: G.answer, guesses: top, ...v }), CFG.judgeMs);
}
function hostTick(now) {
  const ps = [...players.values()];
  if (G.phase === "lobby") {
    if (ps.length && ps.every((p) => p.ready) && (ps.length >= 2 || HST.solo)) { HST.solo = false; G.answer = null; setPhase("meeting", CFG.meetSec * 1000); }
  } else if (G.phase === "meeting") {
    if (now >= G.endsAt && G.answer) setPhase("draw", CFG.drawSec * 1000);
  } else if (G.phase === "draw") {
    // finish early: everyone shows two thumbs up
    const all = ps.length && ps.every((p) => (p.id === me.id ? me.thumbs : p.cur?.th));
    if (all) HST.thumbsSince ||= now; else HST.thumbsSince = 0;
    if (now >= G.endsAt || (HST.thumbsSince && now - HST.thumbsSince > CFG.thumbsHold)) { HST.thumbsSince = 0; hostJudge(); }
  }
}

// ---------- guest ----------
function joinRoom(code) {
  roomId = code;
  peer = new Peer(peerOptions());
  peer.on("open", (id) => {
    me.id = id;
    hostConn = peer.connect(code, { reliable: true });
    hostConn.on("open", () => hostConn.send({ t: "hello", name: me.name }));
    hostConn.on("data", guestOnData);
    hostConn.on("close", () => { if (joined) showFatal("The host left the room."); });
  });
  peer.on("call", answerCall);
  peer.on("error", onPeerError);
}
function guestOnData(m) {
  switch (m.t) {
    case "denied": showFatal(m.why); break;
    case "roster": {
      applyRoster(m);
      if (!joined) {
        joined = true; $("#lobby").classList.add("hidden");
        for (const p of players.values()) if (p.id !== me.id) callPeer(p.id);
        onPhase(G.phase, 0);
      }
      break;
    }
    case "phase": onPhase(m.phase, m.ms, m.data); break;
    case "f": applyFrame(m.from, m); break;
    case "bite": applyBite(m.from, m.x, m.y, m.r); break;
    case "answer": G.answer = m.label; renderMeeting(); break;
    case "guesses": G.guesses = m.guesses; break;
  }
}

// ---------- video + voice ----------
function callPeer(id) {
  if (!me.stream) return;
  const call = peer.call(id, me.stream);
  call.on("stream", (s) => setStream(id, s));
}
function answerCall(call) { call.answer(me.stream); call.on("stream", (s) => setStream(call.peer, s)); }
function setStream(id, s) { const p = players.get(id); if (p) { p.stream = s; renderTiles(); } else pendingStreams.set(id, s); }

/* ============================================================ players & tiles */
function addPlayer(d) {
  players.set(d.id, { ...d, cur: null, last: null, stream: d.id === me.id ? me.stream : pendingStreams.get(d.id) || null });
}
function applyRoster(m) {
  const ids = new Set(m.players.map((p) => p.id));
  for (const id of [...players.keys()]) if (!ids.has(id)) players.delete(id);
  for (const d of m.players) { const p = players.get(d.id); if (p) Object.assign(p, d); else addPlayer(d); }
  const mine = myPlayer(); if (mine && !me.ink) me.ink = mine.color;
  renderTiles(); renderReadyList();
}
const tileEls = [];
function buildTiles() {
  const box = $("#tiles");
  for (let i = 0; i < 4; i++) {
    const t = document.createElement("div");
    t.className = "tile";
    t.innerHTML = `<video autoplay playsinline muted></video><canvas></canvas>
      <div class="t-empty">Waiting for a teammate…<br/>Share the room link</div>
      <div class="t-badge hidden"></div><div class="t-score hidden"></div>
      <div class="t-bar hidden"><span class="t-dot"></span><span class="t-name"></span><span class="t-point"></span></div>`;
    box.appendChild(t);
    tileEls.push({ el: t, video: t.querySelector("video"), cv: t.querySelector("canvas"), empty: t.querySelector(".t-empty"),
      badge: t.querySelector(".t-badge"), mic: t.querySelector(".t-score"), bar: t.querySelector(".t-bar"),
      dot: t.querySelector(".t-dot"), name: t.querySelector(".t-name"), point: t.querySelector(".t-point") });
  }
}
function renderTiles() {
  tileEls.forEach((T, slot) => {
    const p = [...players.values()].find((pp) => pp.slot === slot);
    T.player = p || null;
    T.el.classList.toggle("me", !!p && p.id === me.id);
    T.empty.classList.toggle("hidden", !!p);
    T.bar.classList.toggle("hidden", !p);
    if (!p) { T.video.srcObject = null; T.el.style.borderColor = "transparent"; return; }
    const isMe = p.id === me.id, stream = isMe ? me.stream : p.stream;
    T.video.muted = isMe;                         // hear your teammates, not yourself
    if (stream && T.video.srcObject !== stream) { T.video.srcObject = stream; T.video.play().catch(() => {}); }
    T.el.style.borderColor = p.color; T.dot.style.background = p.color; T.name.textContent = p.name;
  });
}
function updateTilesHud(now) {
  for (const T of tileEls) {
    const p = T.player; if (!p) continue;
    const isMe = p.id === me.id, c = isMe ? null : p.cur;
    let badge = "";
    if (G.phase === "lobby") badge = p.ready ? "✓ Ready" : "📖 Reading…";
    else if (G.phase === "draw") {
      const eraser = isMe ? me.eraser : !!c?.er, on = isMe ? me.penOn : c?.on !== 0, th = isMe ? me.thumbs : !!c?.th;
      badge = th ? "👍👍 Done" : eraser ? "😋 Eraser" : on ? "✏️ Pen ON" : "⏸ Pen OFF";
    }
    T.badge.textContent = badge; T.badge.classList.toggle("hidden", !badge);
    const muted = isMe ? me.muted : !!c?.mu;
    T.mic.textContent = "🔇"; T.mic.classList.toggle("hidden", !muted);
    T.point.textContent = "👃 Nose"; T.point.classList.toggle("hidden", G.phase !== "draw");
    drawTileOverlay(T, p, now);
  }
}
function drawTileOverlay(T, p, now) {
  const cv = T.cv, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const c = cv.getContext("2d"); c.clearRect(0, 0, w, h);
  if (G.phase !== "draw") return;
  const vw = T.video.videoWidth || 960, vh = T.video.videoHeight || 540, s = Math.max(w / vw, h / vh);
  const map = (n) => ({ x: (w - vw * s) / 2 + n.x * vw * s, y: (h - vh * s) / 2 + n.y * vh * s });
  const isMe = p.id === me.id;
  if (isMe && me.pick.active && me.pick.rgb) {      // eyedropper on your own tile
    const a = map(me.pick.tipN), b = map(me.pick.posN);
    c.setLineDash([2, 4]); c.strokeStyle = "#fff"; c.lineWidth = 2; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); c.setLineDash([]);
    c.fillStyle = rgbHex(me.pick.rgb); c.beginPath(); c.arc(b.x, b.y, 11, 0, Math.PI * 2); c.fill();
    c.strokeStyle = "#fff"; c.lineWidth = 2.5; c.stroke();
    if (me.pick.p > 0) { c.lineWidth = 3; c.beginPath(); c.arc(b.x, b.y, 17, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * me.pick.p); c.stroke(); }
  }
}

/* ============================================================ shared canvas */
function clearBoard() { ink.clearRect(0, 0, CW, CH); for (const p of players.values()) p.last = null; }
function applyFrame(pid, m) {
  const p = players.get(pid); if (!p) return;
  p.cur = m;
  if (m.down && G.phase === "draw") {
    ink.strokeStyle = ink.fillStyle = m.c; ink.lineCap = ink.lineJoin = "round"; ink.lineWidth = m.w;
    ink.beginPath();
    if (p.last) { ink.moveTo(p.last.x, p.last.y); ink.lineTo(m.x, m.y); ink.stroke(); }
    else { ink.arc(m.x, m.y, m.w / 2, 0, Math.PI * 2); ink.fill(); }
    p.last = { x: m.x, y: m.y };
  } else p.last = null;
}
function applyBite(pid, x, y, r) {
  const p = players.get(pid);
  const x0 = Math.max(0, Math.floor(x - r)), y0 = Math.max(0, Math.floor(y - r));
  const w = Math.min(CW, Math.ceil(x + r)) - x0, h = Math.min(CH, Math.ceil(y + r)) - y0;
  if (w > 0 && h > 0) {
    const d = ink.getImageData(x0, y0, w, h).data;
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * 6.28, dist = Math.random() * r, px = x + Math.cos(a) * dist, py = y + Math.sin(a) * dist;
      const ix = Math.floor(px - x0), iy = Math.floor(py - y0), k = (iy * w + ix) * 4;
      if (ix < 0 || iy < 0 || ix >= w || iy >= h || d[k + 3] < 30) continue;
      crumbs.push({ x: px, y: py, vx: (Math.random() - 0.5) * 4, vy: -Math.random() * 4, life: 1, c: `rgb(${d[k]},${d[k + 1]},${d[k + 2]})`, s: 3 + Math.random() * 4 });
    }
  }
  ink.save(); ink.globalCompositeOperation = "destination-out";
  ink.beginPath(); ink.arc(x, y, r, 0, Math.PI * 2); ink.fill(); ink.restore();
  if (pid === me.id || !p) sfx.chomp();
}

/* ============================================================ my tracking → my pen */
function toggleEraser() {
  me.eraser = !me.eraser; me.penOn = true; me.bite.open = false; sfx.eraser();
  toast(me.eraser ? "😋 Eraser — open & close your mouth to eat the drawing" : "✏️ Pen mode");
}
function onNoseTouch() {
  if (me.eraser) { me.eraser = false; me.penOn = true; sfx.ping(); toast("✏️ Eraser OFF · Pen ON"); return; }
  me.penOn = !me.penOn;
  if (me.penOn) { sfx.ping(); toast("✏️ Pen ON"); } else { sfx.off(); toast("⏸ Pen OFF — move freely"); }
}
function processTouch(best, now) {
  const t = me.touch;
  const inZone = best < CFG.touchRatio, away = best > CFG.touchRatio * 1.6;   // "away" includes "no hand seen"
  if (inZone) { t.inSince ||= now; t.awaySince = 0; } else { t.inSince = 0; if (away) t.awaySince ||= now; }
  if (!t.on && inZone && now - t.inSince >= CFG.touchHoldMs) {
    t.on = true;
    if (now - t.last > CFG.touchCooldown) { t.last = now; onNoseTouch(); }
  } else if (t.on && t.awaySince && now - t.awaySince >= CFG.touchReleaseMs) t.on = false;
}
function processPicker(det, fw, now) {
  const pk = me.pick, vw = video.videoWidth, vh = video.videoHeight;
  const far = (hh) => me.noseN && Math.hypot((1 - hh[8].x - me.noseN.x) * vw, (hh[8].y - me.noseN.y) * vh) / (fw * vw) > CFG.pickMinFaceDist;
  const h = G.phase === "draw" && fw ? det.hands.find((hh) => isPointing(hh) && far(hh)) : null;
  if (!h) { pk.active = false; pk.p = 0; pk.lostAt ||= now; if (now - pk.lostAt > 350) { pk.latched = false; pk.anchor = null; pk.rgb = null; } return; }
  pk.lostAt = 0; pk.active = true;
  const { sx, sy, rgb } = pickerSample(video, h);
  pk.rgb = pk.rgb ? pk.rgb.map((v, i) => lerp(v, rgb[i], 0.35)) : rgb;
  pk.tipN = { x: 1 - h[8].x, y: h[8].y }; pk.posN = { x: 1 - sx / vw, y: sy / vh };
  const moved = pk.anchor ? Math.hypot(pk.posN.x - pk.anchor.x, pk.posN.y - pk.anchor.y) : Infinity;
  if (pk.latched) { if (moved > CFG.pickMoveTol * 2) { pk.latched = false; pk.anchor = null; } else { pk.p = 1; return; } }
  if (moved > CFG.pickMoveTol) { pk.anchor = { ...pk.posN }; pk.start = now; }
  pk.p = clamp((now - pk.start) / CFG.pickHold);
  if (pk.p >= 1) { pk.latched = true; me.ink = rgbHex(pk.rgb); sfx.pick(); toast(`🎨 Color picked ${me.ink}`); }
}
// eraser toggle = two quick blinks while the head is still (blinks while drawing are ignored)
function processBlink(det, now) {
  const bl = me.blink;
  const steady = me.stillSince && now - me.stillSince >= CFG.stillBefore;
  if (!me.stillSince) { bl.times = []; bl.closed = false; }
  const l = det.bs.eyeBlinkLeft ?? 0, r = det.bs.eyeBlinkRight ?? 0;
  if (!bl.closed && l > CFG.blinkClose && r > CFG.blinkClose) { if (steady) { bl.closed = true; bl.closedAt = now; } }
  else if (bl.closed && l < CFG.blinkOpen && r < CFG.blinkOpen) { bl.closed = false; if (now - bl.closedAt < CFG.blinkMaxMs) bl.times.push(now); }
  bl.times = bl.times.filter((t) => now - t < CFG.doubleBlinkWindow);
  if (bl.times.length >= 2 && now - bl.last > CFG.blinkCooldown) { bl.times = []; bl.last = now; toggleEraser(); }
}
function localFrame(det, now) {
  const f = det.faceLm;
  me.hands = det.hands;
  me.jaw = det.bs.jawOpen ?? 0;
  const t = clamp((me.jaw - CFG.jawMin) / (CFG.jawMax - CFG.jawMin));
  me.width = lerp(me.width, CFG.minWidth + Math.pow(t, 1.2) * (CFG.maxWidth - CFG.minWidth), 0.35);
  me.noseN = bodyPoint("nose", f, det.poseLm);
  me.mouthN = bodyPoint("mouth", f, det.poseLm);
  const fw = faceWidth(f);
  // head stillness (for the blink eraser)
  if (me.noseN && fw) {
    me.hist.push({ t: now, x: me.noseN.x, y: me.noseN.y });
    while (me.hist.length && now - me.hist[0].t > CFG.stillWindow) me.hist.shift();
    const ar = (video.videoHeight || 540) / (video.videoWidth || 960);
    const motion = me.hist.reduce((m, p) => Math.max(m, Math.hypot(p.x - me.noseN.x, (p.y - me.noseN.y) * ar)), 0) / fw;
    if (motion < CFG.stillMax) me.stillSince ||= now; else me.stillSince = 0;
  }
  // fingertip → nose (pen on/off)
  let best = Infinity;
  if (me.noseN && fw) {
    const vw = video.videoWidth, vh = video.videoHeight;
    for (const h of det.hands) if (indexExtended(h)) best = Math.min(best, Math.hypot((1 - h[8].x - me.noseN.x) * vw, (h[8].y - me.noseN.y) * vh) / (fw * vw));
  }
  me.handNear = best < CFG.handPause;
  me.thumbs = det.hands.filter(isThumbUp).length >= 2;
  if (G.phase === "draw") { processTouch(best, now); processBlink(det, now); }
  processPicker(det, fw, now);
  if (!players.size || G.phase === "lobby") return;

  let pen = null, mouth = null;
  if (me.noseN) { const c = toCanvas(me.noseN); pen = { x: pf.x.filter(c.x, now), y: pf.y.filter(c.y, now) }; }
  if (me.mouthN) { const c = toCanvas(me.mouthN); mouth = { x: pf.mx.filter(c.x, now), y: pf.my.filter(c.y, now) }; }
  const down = G.phase === "draw" && !!pen && me.penOn && !me.eraser && !me.handNear && !me.pick.active && !me.thumbs;
  const msg = {
    t: "f", down, x: pen ? Math.round(pen.x) : -99, y: pen ? Math.round(pen.y) : -99,
    w: Math.round(me.width * 10) / 10, c: me.ink || myPlayer()?.color || "#18181b",
    on: me.penOn ? 1 : 0, hp: me.handNear ? 1 : 0, er: me.eraser ? 1 : 0, pk: me.pick.active ? 1 : 0,
    th: me.thumbs ? 1 : 0, mu: me.muted ? 1 : 0,
    mx: mouth ? Math.round(mouth.x) : -99, my: mouth ? Math.round(mouth.y) : -99,
    mr: Math.round(biteRadius(Math.max(me.jaw, CFG.biteOpen))), mo: me.bite.open ? 1 : 0,
  };
  applyFrame(me.id, msg);
  send(msg);
  // eraser: open → close the mouth = one bite at your mouth
  if (G.phase === "draw" && me.eraser && mouth && !me.handNear) {
    const b = me.bite;
    if (!b.open && me.jaw > CFG.biteOpen) { b.open = true; b.max = me.jaw; }
    else if (b.open) {
      b.max = Math.max(b.max, me.jaw);
      if (me.jaw < CFG.biteClose) {
        b.open = false;
        const r = Math.round(biteRadius(b.max)), x = Math.round(mouth.x), y = Math.round(mouth.y);
        if (isHost) hostBite(me.id, x, y, r); else hostConn?.open && hostConn.send({ t: "bite", x, y, r });
      }
    }
  } else me.bite.open = false;
}

/* ============================================================ phases (every client) */
function onPhase(phase, ms = 0, data = {}) {
  const now = performance.now(), prev = G.phase;
  G.phase = phase; G.endsAt = now + ms; G.lastBeep = 0;
  document.body.dataset.phase = phase;
  $("#meeting").classList.toggle("hidden", phase !== "meeting");
  $("#verdict").classList.toggle("hidden", phase !== "judging" && phase !== "result");
  if (phase === "lobby") {
    clearBoard(); G.answer = null; G.guesses = []; G.result = null;
    if (prev !== "lobby" || !$("#ready-btn").disabled) openHowto(prev !== "lobby");
  }
  if (phase === "meeting") {
    $("#howto").classList.add("hidden"); clearBoard(); G.answer = null;
    $("#m-q").value = ""; renderMeeting(); sfx.go(); toast("🗣 Team meeting — decide what to draw!");
  }
  if (phase === "draw") {
    clearBoard(); sfx.go();
    me.penOn = true; me.eraser = false; me.ink = myPlayer()?.color || me.ink;
    Object.assign(me.touch, { on: false, inSince: 0, awaySince: 0, last: now });
    toast(`✏️ Draw together: ${pretty(G.answer || "")}!`);
  }
  if (phase === "judging") { sfx.bell(); G.judgeStart = now; }
  if (phase === "result") {
    G.result = data; G.answer = data.answer ?? G.answer; G.guesses = data.guesses || G.guesses;
    renderVerdict(now);
    if (data.win) { sfx.fanfare(); confetti(); } else sfx.undo();
  }
}

/* ============================================================ meeting: pick what to draw */
function renderMeeting() {
  const a = $("#m-answer");
  a.innerHTML = G.answer ? `Team answer: <b>${esc(pretty(G.answer))}</b>` : (isHost ? "Pick your team's answer below ⬇︎" : "The host is choosing the answer…");
  a.classList.toggle("set", !!G.answer);
  $("#m-go").classList.toggle("hidden", !(isHost && G.answer));
  const q = $("#m-q").value.trim().toLowerCase().replace(/\s+/g, "_");
  const list = LABELS.filter((l) => !q || l.toLowerCase().includes(q)).slice(0, 40);
  $("#m-list").innerHTML = list.map((l) => `<button class="chip${l === G.answer ? " on" : ""}" data-l="${esc(l)}" ${isHost ? "" : "disabled"}>${esc(pretty(l))}</button>`).join("")
    + (list.length ? "" : `<span class="m-none">The AI doesn't know that one — try another word</span>`);
}

/* ============================================================ verdict */
function renderVerdict(now) {
  const el = $("#verdict");
  if (G.phase === "judging") {
    // the AI "thinks out loud" through its guesses, worst → best
    const gs = G.guesses.length ? [...G.guesses].reverse() : [];
    const k = Math.floor((now - G.judgeStart) / (CFG.judgeMs / Math.max(1, gs.length + 1)));
    const shown = gs[Math.min(k, gs.length - 1)];
    const html = `<div class="v-robot">🤖</div><div class="v-think">${shown ? `Hmm… is it <b>${esc(pretty(shown.label))}</b>?` : "Let me look at your drawing…"}</div>`;
    if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
    return;
  }
  const r = G.result || {};
  const rows = (G.guesses || []).slice(0, 5).map((g, i) => {
    const hit = r.win && g.label === r.match;
    return `<div class="v-row${i < 3 ? " top" : ""}${hit ? " hit" : ""}"><span>${i + 1}. ${esc(pretty(g.label))}</span><i style="width:${Math.max(2, g.p * 100)}%"></i><em>${Math.round(g.p * 100)}%</em></div>`;
  }).join("") || `<div class="v-row"><span>(nothing was drawn)</span></div>`;
  el.innerHTML = `<div class="v-title ${r.win ? "win" : "lose"}">${r.win ? "🎉 TEAM WINS!" : "💥 Everyone loses…"}</div>
    <div class="v-sub">${r.win ? (r.exact ? `<b>${esc(pretty(r.match))}</b> was in the AI's top 3 guesses!` : `The AI guessed <b>${esc(pretty(r.match))}</b> — close enough to <b>${esc(pretty(r.answer))}</b>!`)
      : `Your answer was <b>${esc(pretty(r.answer || "?"))}</b>, but it wasn't in the AI's top 3.`}</div>
    <div class="v-list">${rows}</div>
    <div class="v-actions">${isHost ? `<button class="primary" id="again-btn">Play again</button>` : `<span class="status">Waiting for the host…</span>`}
      <a class="ghost" id="dl-btn" download="nose-draw-together.png">Download drawing</a></div>`;
  el.dataset.html = "";
  const out = document.createElement("canvas"); out.width = CW; out.height = CH;
  const o = out.getContext("2d"); o.fillStyle = "#fff"; o.fillRect(0, 0, CW, CH); o.drawImage(ink.canvas, 0, 0);
  $("#dl-btn").href = out.toDataURL("image/png");
  $("#again-btn")?.addEventListener("click", () => { for (const p of players.values()) p.ready = false; hostSync(); setPhase("lobby"); });
}
function confetti() {
  const cv = $("#confetti"), c = cv.getContext("2d");
  cv.width = innerWidth; cv.height = innerHeight;
  const parts = Array.from({ length: 180 }, () => ({ x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * 0.5, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 4, r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3, c: COLORS[Math.floor(Math.random() * 4)], s: 6 + Math.random() * 6 }));
  const t0 = performance.now();
  (function step(t) {
    c.clearRect(0, 0, cv.width, cv.height);
    for (const p of parts) { p.x += p.vx; p.y += p.vy; p.r += p.vr; c.save(); c.translate(p.x, p.y); c.rotate(p.r); c.fillStyle = p.c; c.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); c.restore(); }
    if (t - t0 < 5000) requestAnimationFrame(step); else c.clearRect(0, 0, cv.width, cv.height);
  })(t0);
}

/* ============================================================ How to play */
function openHowto(resetReady = true) {
  if (resetReady) { $("#ready-btn").disabled = false; $("#ready-btn").textContent = "Got it — Start!"; }
  $("#howto").classList.remove("hidden");
  renderReadyList();
}
function renderReadyList() {
  const ps = [...players.values()].sort((a, b) => a.slot - b.slot);
  $("#ready-list").innerHTML = ps.map((p) => `<span style="background:${p.color}">${p.ready ? "✓" : "…"} ${esc(p.name)}${p.id === me.id ? " (you)" : ""}</span>`).join("");
  const n = ps.length, r = ps.filter((p) => p.ready).length;
  $("#howto-status").textContent = !myPlayer()?.ready ? `${n} player${n === 1 ? "" : "s"} in the room` :
    n < 2 ? "Waiting for teammates to join… share the link above" : `Waiting for everyone to press Start (${r}/${n} ready)`;
  $("#solo-btn").classList.toggle("hidden", !(isHost && n === 1));
}
function pressReady(solo = false) {
  $("#ready-btn").disabled = true; $("#ready-btn").textContent = "Ready ✓";
  audioInit(); sfx.ping();
  if (isHost) { const p = myPlayer(); if (p) p.ready = true; if (solo) HST.solo = true; hostSync(); }
  else hostConn?.send({ t: "ready" });
}

/* ============================================================ HUD + board overlay */
function updateHud(now) {
  const n = players.size, left = Math.max(0, Math.ceil((G.endsAt - now) / 1000));
  $("#phase-pill").textContent = { lobby: `Lobby · ${n}/4`, meeting: "🗣 Meeting", draw: "✏️ Drawing", judging: "🤖 Judging", result: G.result?.win ? "🎉 Win" : "Result" }[G.phase];
  const timed = G.phase === "meeting" || G.phase === "draw";
  const fmtT = left >= 60 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : `${left}s`;
  $("#timer-pill").textContent = timed ? (G.phase === "meeting" && left === 0 && !G.answer ? "⏱ Pick!" : `⏱ ${fmtT}`) : "⏱ —";
  $("#timer-pill").classList.toggle("hurry", timed && left <= 10);
  if (timed && left <= 3 && left > 0 && left !== G.lastBeep) { G.lastBeep = left; sfx.beep(); }
  const ans = G.answer ? pretty(G.answer).toUpperCase() : "";
  let banner = "Waiting for players…";
  if (G.phase === "lobby") banner = "Everyone reads How to play, then presses Start";
  else if (G.phase === "meeting") banner = left > 0 ? "🗣 Talk with your team and agree on ONE thing to draw" : (G.answer ? "Starting…" : isHost ? "⏱ Time's up — pick the answer to start drawing!" : "⏱ Waiting for the host to pick the answer…");
  else if (G.phase === "draw") banner = me.eraser ? "😋 Eraser — open & close your mouth to eat · touch your nose for the pen"
    : me.penOn ? `✏️ Draw together: ${ans} · touch nose = pen on/off · all 👍👍 = done` : `⏸ Pen OFF — move, then touch your nose to draw · Drawing: ${ans}`;
  else if (G.phase === "judging") banner = "🤖 The AI is looking at your drawing…";
  else if (G.phase === "result") banner = G.result?.win ? `🎉 The AI recognised your ${ans}!` : `The AI didn't get it — it was ${ans}`;
  $("#banner").textContent = banner;
  if (G.phase === "judging") renderVerdict(now);
}
function drawFx() {
  fx.clearRect(0, 0, CW, CH);
  if (G.phase === "draw") for (const p of players.values()) {
    const m = p.id === me.id ? p.cur : p.cur; if (!m || m.x < 0) continue;
    if (m.er && m.mx >= 0) {
      fx.strokeStyle = p.color; fx.lineWidth = 4; fx.fillStyle = m.mo ? p.color + "33" : "transparent";
      fx.beginPath(); fx.arc(m.mx, m.my, m.mr, 0, Math.PI * 2); fx.fill(); fx.stroke();
      tag(`😋 ${p.name}`, m.mx, m.my - m.mr - 16, p.color);
      continue;
    }
    const r = Math.max(4, m.w / 2), off = m.on === 0;
    if (off) { fx.setLineDash([6, 6]); fx.strokeStyle = p.color; fx.lineWidth = 3; fx.beginPath(); fx.arc(m.x, m.y, r + 4, 0, Math.PI * 2); fx.stroke(); fx.setLineDash([]); }
    else {
      fx.globalAlpha = m.pk || m.hp ? 0.4 : 1;
      fx.fillStyle = m.c; fx.beginPath(); fx.arc(m.x, m.y, r, 0, Math.PI * 2); fx.fill();
      fx.strokeStyle = p.color; fx.lineWidth = 3; fx.beginPath(); fx.arc(m.x, m.y, r + 4, 0, Math.PI * 2); fx.stroke();
      fx.globalAlpha = 1;
    }
    tag(`${p.name}${off ? " · OFF" : ""}`, m.x, m.y - r - 18, p.color);
  }
  for (let i = crumbs.length - 1; i >= 0; i--) {
    const c = crumbs[i]; c.x += c.vx; c.y += c.vy; c.vy += 0.3; c.life -= 0.03;
    if (c.life <= 0) { crumbs.splice(i, 1); continue; }
    fx.globalAlpha = c.life; fx.fillStyle = c.c; fx.fillRect(c.x, c.y, c.s, c.s);
  }
  fx.globalAlpha = 1;
}
function tag(text, x, y, color) {
  fx.font = "800 18px Pretendard, sans-serif"; fx.textAlign = "center"; fx.textBaseline = "middle";
  const w = fx.measureText(text).width + 20;
  fx.fillStyle = color; fx.beginPath(); fx.roundRect(x - w / 2, y - 14, w, 28, 14); fx.fill();
  fx.fillStyle = "#fff"; fx.fillText(text, x, y + 1); fx.textBaseline = "alphabetic";
}
function fitBoard() {
  const wrap = $("#board-wrap"), aw = wrap.clientWidth, ah = wrap.clientHeight;
  const w = Math.min(aw, ah * 16 / 9, 1120), h = w * 9 / 16;
  Object.assign($("#board").style, { width: `${w}px`, height: `${h}px` });
}

/* ============================================================ boot */
let detect = null;
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  const det = detect?.(now);
  if (det) localFrame(det, now);
  if (isHost) hostTick(now);
  updateHud(now);
  updateTilesHud(now);
  drawFx();
}
async function boot() {
  buildTiles(); fitBoard(); addEventListener("resize", fitBoard);
  LABELS = (await loadLabels().catch(() => [])).slice().sort((a, b) => a.localeCompare(b));
  const code = Q.get("room"), nameIn = $("#name");
  nameIn.value = localStorage.getItem("nd-name") || "";
  if (code) { $("#create-btn").classList.add("hidden"); $("#join-btn").classList.remove("hidden"); $("#join-btn").textContent = `Join room ${code}`; }
  const go = (fn) => {
    me.name = nameIn.value.trim() || "Player"; localStorage.setItem("nd-name", me.name);
    audioInit(); $("#create-btn").disabled = $("#join-btn").disabled = true; $("#lobby-status").textContent = "Connecting…"; fn();
  };
  $("#create-btn").onclick = () => go(createRoom);
  $("#join-btn").onclick = () => go(() => joinRoom(code));
  $("#ready-btn").onclick = () => pressReady(false);
  $("#solo-btn").onclick = () => pressReady(true);
  $("#copy-btn").onclick = () => { navigator.clipboard?.writeText($("#invite-link").value); toast("🔗 Link copied!"); };
  $("#m-q").addEventListener("input", renderMeeting);
  $("#m-list").addEventListener("click", (e) => { const b = e.target.closest(".chip"); if (b && isHost && G.phase === "meeting") hostSetAnswer(b.dataset.l); });
  $("#m-rand").onclick = () => { if (isHost) hostSetAnswer(LABELS[Math.floor(Math.random() * LABELS.length)]); else { $("#m-q").value = pretty(LABELS[Math.floor(Math.random() * LABELS.length)]); renderMeeting(); } };
  $("#m-go").onclick = () => { if (isHost && G.answer && G.phase === "meeting") setPhase("draw", CFG.drawSec * 1000); };
  $("#mic-btn").onclick = () => {
    const tr = me.stream?.getAudioTracks()[0]; if (!tr) return;
    me.muted = !me.muted; tr.enabled = !me.muted;
    $("#mic-btn").textContent = me.muted ? "🔇 Mic off" : "🎤 Mic on"; $("#mic-btn").classList.toggle("off", me.muted);
  };
  requestAnimationFrame(loop);
  try {
    me.stream = await startCamera(video, { audio: true });
    const hasMic = me.stream.getAudioTracks().length > 0;
    $("#mic-btn").classList.toggle("hidden", !hasMic);
    $("#lobby-status").textContent = (hasMic ? "Camera + mic on ✓" : "Camera on ✓ (no microphone)") + " — loading face tracking…";
    $("#create-btn").disabled = $("#join-btn").disabled = false;
    detect = makeDetector(video, await loadTrackers());
    $("#lobby-status").textContent = "Ready ✓";
  } catch (e) {
    console.error(e);
    $("#lobby-status").textContent = "Couldn't start: " + (e.message || e) + " — check camera permission and internet connection.";
  }
}
window.__nd = { me, G, players };   // handy for debugging in the browser console
boot();
