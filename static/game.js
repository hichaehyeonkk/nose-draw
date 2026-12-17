// Nose Draw Party — up to 4 players join by link (like a Discord activity).
//
// Networking: PeerJS (WebRTC). The player who creates the room is the HOST: it runs the
// game clock, hands out pen points, counts eaten pixels and relays everyone's drawing.
// Every player sends their camera to every other player so all faces are visible.
//
// Flow:  lobby (How to play → Start) → assign (random, all different pen points)
//        → activate (everyone points at their pen point for 3 s) → draw (60 s)
//        → eat (10 s, bites scored in pixels) → results (podium)
import {
  clamp, lerp, rgbHex, OneEuro, startCamera, loadTrackers, makeDetector,
  indexExtended, isPointing, BODY_POINTS, pointLabel, bodyPoint, faceWidth, pickerSample, audioInit, sfx,
} from "./core.js";

const Q = new URLSearchParams(location.search);
const CW = 1280, CH = 720;                 // shared canvas size (scores are counted in these pixels)
const CFG = {
  drawSec: +(Q.get("draw") || 60),         // test with ?draw=20&eat=5
  eatSec: +(Q.get("eat") || 10),
  assignMs: 2600,                          // roulette before the pen points are revealed
  promptMs: 5000,                          // how long the drawing prompt is shown before activation
  activateHold: 3000,                      // everyone must point at their pen point this long
  activateTimeout: 20000,                  // …or the game starts anyway after this
  maxPlayers: 4,
  gain: 1.4,                               // your pen point moves this much more on the canvas than in your camera
  minWidth: 3, maxWidth: 34, jawMin: 0.04, jawMax: 0.65,
  activateDist: 0.6,                       // fingertip within this many face widths of the pen point = pointing at it
  penHoldMs: 150,                          // pen on/off: fingertip stays on the pen point this long…
  penReleaseMs: 400,                       // …and must be clearly away this long before the next toggle
  penCooldown: 900,
  penPause: 1.0,                           // a fingertip this close to the pen point pauses drawing (no stray lines while reaching)
  pickHold: 1100, pickMoveTol: 0.035, pickMinFaceDist: 1.6,   // eyedropper
  biteOpen: 0.22, biteClose: 0.10, biteMin: 14, biteMax: 80,   // eating
};
const COLORS = ["#ff4d6d", "#3a86ff", "#22c55e", "#ff9f1c"];
// Abstract drawing prompts — one is picked at random each round (edit freely)
const PROMPTS = [
  "Loneliness", "A Monday morning", "Freedom", "The smell of rain", "Nostalgia", "Chaos", "Time running out",
  "A secret", "Jealousy", "First love", "Silence", "Déjà vu", "Being late", "Hope", "Infinity", "A bad idea",
  "Growing up", "Homesick", "Gravity", "Luck", "Last night's dream", "Boredom", "Pure happiness", "Fear of the dark",
  "A white lie", "Balance", "Too much coffee", "A forgotten memory", "The future", "Inner peace", "Anger", "Curiosity",
  "Change", "Friendship", "The end of summer", "Midnight", "Stress", "Calm", "A surprise", "Wanting more",
  "Sunday evening", "Waiting", "Courage", "An awkward silence", "Starting over",
];
const $ = (s) => document.querySelector(s);
const video = $("#cam");
const ink = $("#ink").getContext("2d", { willReadFrequently: true });
const marks = $("#marks").getContext("2d");
const fx = $("#fx").getContext("2d");

/* ============================================================ state */
const me = {
  id: null, name: "", stream: null, point: null, ink: null, jaw: 0, width: 6,
  penN: null, mouthN: null, noseN: null, touching: false, faceVisible: false, hands: [],
  pick: { active: false, p: 0, rgb: null, anchor: null, start: 0, latched: false, lostAt: 0, tipN: null, posN: null },
  bite: { open: false, max: 0 },
  penOn: true, handNearPen: false, penDist: Infinity,
  tt: { on: false, inSince: 0, awaySince: 0, last: 0 },   // pen-point touch state (on/off toggle)
};
const players = new Map();   // id → { id, name, slot, color, ready, point, score, touching, penN, mouthN, cur, last, stream }
const pendingStreams = new Map();
let peer = null, isHost = false, hostConn = null, roomId = null, roomCode = null, joined = false;
// Room codes: the host picks a code (or gets a random one); friends type it in, or use the link.
// The connection-server id is "nosedraw-" + code, so codes don't collide with other apps.
const PEER_PREFIX = "nosedraw-";
const cleanCode = (c) => String(c || "").toLowerCase().trim().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").slice(0, 20);
let customCode = false;
const conns = new Map();     // host only: guest id → data connection
const G = { phase: "lobby", endsAt: 0, actP: 0, actOk: {}, rouletteUntil: 0, lastBeep: 0, prompt: "" };
const HST = { actHold: 0, lastAct: 0, lastScores: 0, solo: false };
const pops = [], crumbs = [];
const pf = { x: new OneEuro(), y: new OneEuro(), mx: new OneEuro(), my: new OneEuro() };

/* ============================================================ helpers */
let toastT;
function toast(msg) {
  const el = $("#toast"); el.textContent = msg; el.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("show"), 1800);
}
function showFatal(msg) { $("#fatal-msg").textContent = msg; $("#fatal").classList.remove("hidden"); }
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const r3 = (n) => (n ? { x: Math.round(n.x * 1000) / 1000, y: Math.round(n.y * 1000) / 1000 } : null);
const toCanvas = (n) => ({ x: clamp(CW / 2 + (n.x - 0.5) * CFG.gain * CW, 0, CW), y: clamp(CH / 2 + (n.y - 0.5) * CFG.gain * CH, 0, CH) });
const biteRadius = (j) => lerp(CFG.biteMin, CFG.biteMax, clamp((j - CFG.biteOpen) / (CFG.jawMax - CFG.biteOpen)));
const myPlayer = () => players.get(me.id);
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ============================================================ networking */
function peerOptions() {
  const o = { debug: 1, config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }] } };
  // for local testing with your own PeerServer: ?peerhost=127.0.0.1&peerport=9000
  if (Q.get("peerhost")) Object.assign(o, { host: Q.get("peerhost"), port: +(Q.get("peerport") || 9000), path: Q.get("peerpath") || "/", secure: Q.get("peersecure") === "1" });
  return o;
}
function inviteLink() {
  const u = new URL(location.href);
  u.searchParams.set("room", roomCode);
  return u.toString();
}
function onPeerError(err) {
  console.error(err);
  if (err.type === "peer-unavailable") {
    if (joined) return;
    lobbyRetry(`No room with the code "${roomCode}". Check the code with your host.`);
  } else if (err.type === "unavailable-id") {
    if (customCode) lobbyRetry(`The room code "${roomCode}" is already in use — choose another one.`);
    else createRoom();                                                         // random code taken → try another
  }
  else if (["network", "server-error", "socket-error", "socket-closed"].includes(err.type)) showFatal("Can't reach the connection server. Check your internet connection and try again.");
}
function lobbyRetry(msg) {                 // back to the lobby form with a message
  try { peer?.destroy(); } catch {}
  peer = null; hostConn = null; isHost = false;
  $("#lobby-status").textContent = msg; $("#lobby-status").classList.add("err");
  $("#create-btn").disabled = $("#join-btn").disabled = false;
}
function send(msg) {                       // from me to everyone
  if (isHost) broadcast({ ...msg, from: me.id });
  else if (hostConn?.open) hostConn.send(msg);
}
function broadcast(msg, except) { for (const [id, c] of conns) if (id !== except && c.open) c.send(msg); }

// ---------- host ----------
function createRoom(code = "") {
  customCode = !!code;
  roomCode = code || Math.random().toString(36).slice(2, 7);
  roomId = PEER_PREFIX + roomCode;
  peer = new Peer(roomId, peerOptions());
  peer.on("open", (id) => {
    me.id = id; isHost = true;
    hostAddPlayer(id, me.name); hostSync();
    history.replaceState(null, "", inviteLink());
    $("#invite").classList.remove("hidden"); $("#invite-link").value = inviteLink();
    $("#room-code").textContent = roomCode.toUpperCase();
    $("#lobby").classList.add("hidden");
    onPhase("lobby", 0);
  });
  peer.on("connection", hostHandleConn);
  peer.on("call", answerCall);
  peer.on("error", onPeerError);
}
function hostAddPlayer(id, name) {
  const used = new Set([...players.values()].map((p) => p.slot));
  const slot = [0, 1, 2, 3].find((s) => !used.has(s));
  addPlayer({ id, name: name || `Player ${slot + 1}`, slot, color: COLORS[slot], ready: false, point: null, score: 0 });
}
function rosterMsg() {
  return { t: "roster", players: [...players.values()].map(({ id, name, slot, color, ready, point, score }) => ({ id, name, slot, color, ready, point, score })) };
}
function hostSync() { const m = rosterMsg(); broadcast(m); applyRoster(m); }
function hostHandleConn(c) {
  c.on("data", (m) => hostOnData(c, m));
  c.on("close", () => {
    conns.delete(c.peer);
    if (players.has(c.peer)) { toast(`${players.get(c.peer).name} left`); removePlayer(c.peer); hostSync(); }
  });
}
function hostOnData(c, m) {
  const id = c.peer;
  if (m.t === "hello") {
    if (players.size >= CFG.maxPlayers) { c.send({ t: "denied", why: "This room is full (4 players max)." }); setTimeout(() => c.close(), 400); return; }
    if (G.phase !== "lobby") { c.send({ t: "denied", why: "A game is in progress in this room. Try the link again in a minute." }); setTimeout(() => c.close(), 400); return; }
    conns.set(id, c);
    hostAddPlayer(id, m.name);
    c.send({ t: "phase", phase: G.phase, ms: 0 });
    hostSync(); toast(`${players.get(id).name} joined`); sfx.ping();
    return;
  }
  const p = players.get(id); if (!p) return;
  if (m.t === "ready") { p.ready = true; hostSync(); }
  else if (m.t === "f") { applyFrame(id, m); broadcast({ ...m, from: id }, id); }
  else if (m.t === "bite") hostBite(id, m.x, m.y, m.r);
}
function setPhase(phase, ms = 0, data = {}) {
  broadcast({ t: "phase", phase, ms, data });
  onPhase(phase, ms, data);
}
function scoreMap() { return Object.fromEntries([...players.values()].map((p) => [p.id, p.score])); }
function hostBite(pid, x, y, r) {
  if (G.phase !== "eat") return;
  const n = applyBite(pid, x, y, r, true);
  const p = players.get(pid); if (p) p.score += n;
  broadcast({ t: "bite", from: pid, x, y, r, n });
}
function startGame() {
  // every player gets a DIFFERENT random pen point
  const keys = shuffle(BODY_POINTS.map((b) => b.key));
  const points = {};
  [...players.values()].forEach((p, i) => { p.point = keys[i]; points[p.id] = keys[i]; p.score = 0; });
  HST.solo = false; HST.actHold = 0;
  setPhase("assign", CFG.assignMs, { points });
}
function hostTick(now) {
  const ps = [...players.values()];
  if (G.phase === "lobby") {
    if (ps.length && ps.every((p) => p.ready) && (ps.length >= 2 || HST.solo)) startGame();
  } else if (G.phase === "assign") {
    if (now >= G.endsAt) {
      let prompt; do { prompt = PROMPTS[Math.floor(Math.random() * PROMPTS.length)]; } while (prompt === G.prompt && PROMPTS.length > 1);
      setPhase("prompt", CFG.promptMs, { prompt });
    }
  } else if (G.phase === "prompt") {
    if (now >= G.endsAt) setPhase("activate", CFG.activateTimeout);
  } else if (G.phase === "activate") {
    const ok = Object.fromEntries(ps.map((p) => [p.id, !!p.touching]));
    const all = ps.length && ps.every((p) => p.touching);
    if (all) HST.actHold ||= now; else HST.actHold = 0;
    const pAct = all ? clamp((now - HST.actHold) / CFG.activateHold) : 0;
    G.actP = pAct; G.actOk = ok;
    if (now - HST.lastAct > 100) { HST.lastAct = now; broadcast({ t: "act", p: pAct, ok }); }
    if (pAct >= 1) setPhase("draw", CFG.drawSec * 1000);
    else if (now >= G.endsAt) { setPhase("draw", CFG.drawSec * 1000, { forced: true }); }
  } else if (G.phase === "draw") {
    if (now >= G.endsAt) setPhase("eat", CFG.eatSec * 1000);
  } else if (G.phase === "eat") {
    if (now - HST.lastScores > 250) { HST.lastScores = now; broadcast({ t: "scores", s: scoreMap() }); }
    if (now >= G.endsAt) setPhase("results", 0, { scores: scoreMap() });
  }
}

// ---------- guest ----------
function joinRoom(code) {
  roomCode = code; roomId = PEER_PREFIX + code;
  peer = new Peer(peerOptions());
  peer.on("open", (id) => {
    me.id = id;
    hostConn = peer.connect(roomId, { reliable: true });
    const myPeer = peer;
    setTimeout(() => { if (peer === myPeer && !joined && !hostConn?.open) lobbyRetry(`Couldn't find a room with the code "${roomCode}". Check the code with your host.`); }, 8000);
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
      if (!joined) {                       // newcomer calls everyone who is already here
        joined = true; $("#lobby").classList.add("hidden");
        for (const p of players.values()) if (p.id !== me.id) callPeer(p.id);
        onPhase(G.phase, 0);
      }
      break;
    }
    case "phase": onPhase(m.phase, m.ms, m.data); break;
    case "f": applyFrame(m.from, m); break;
    case "bite": applyBite(m.from, m.x, m.y, m.r, false, m.n); break;
    case "scores": for (const [id, s] of Object.entries(m.s)) { const p = players.get(id); if (p) p.score = s; } break;
    case "act": G.actP = m.p; G.actOk = m.ok; break;
  }
}

// ---------- video ----------
function callPeer(id) {
  if (!me.stream) return;
  const call = peer.call(id, me.stream);
  call.on("stream", (s) => setStream(id, s));
}
function answerCall(call) {
  call.answer(me.stream);
  call.on("stream", (s) => setStream(call.peer, s));
}
function setStream(id, s) {
  const p = players.get(id);
  if (p) { p.stream = s; renderTiles(); } else pendingStreams.set(id, s);
}

/* ============================================================ players & tiles */
function addPlayer(d) {
  players.set(d.id, { ...d, touching: false, penN: null, mouthN: null, cur: null, last: null, stream: d.id === me.id ? me.stream : pendingStreams.get(d.id) || null });
}
function removePlayer(id) { players.delete(id); renderTiles(); }
function applyRoster(m) {
  const ids = new Set(m.players.map((p) => p.id));
  for (const id of [...players.keys()]) if (!ids.has(id)) players.delete(id);
  for (const d of m.players) {
    const p = players.get(d.id);
    if (p) Object.assign(p, d); else addPlayer(d);
  }
  const mine = myPlayer();
  if (mine) { me.point = mine.point; if (!me.ink) me.ink = mine.color; }
  renderTiles(); renderReadyList();
}

const tileEls = [];
function buildTiles() {
  const box = $("#tiles");
  for (let i = 0; i < 4; i++) {
    const t = document.createElement("div");
    t.className = "tile";
    t.innerHTML = `<video autoplay playsinline muted></video><canvas></canvas>
      <div class="t-empty">Waiting for a player…<br/>Share the room link</div>
      <div class="t-badge hidden"></div><div class="t-score hidden"></div>
      <div class="t-bar hidden"><span class="t-dot"></span><span class="t-name"></span><span class="t-point"></span></div>
      <div class="t-meter"></div>`;
    box.appendChild(t);
    tileEls.push({ el: t, video: t.querySelector("video"), cv: t.querySelector("canvas"), empty: t.querySelector(".t-empty"),
      badge: t.querySelector(".t-badge"), score: t.querySelector(".t-score"), bar: t.querySelector(".t-bar"),
      dot: t.querySelector(".t-dot"), name: t.querySelector(".t-name"), point: t.querySelector(".t-point"), meter: t.querySelector(".t-meter") });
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
    const stream = p.id === me.id ? me.stream : p.stream;
    if (stream && T.video.srcObject !== stream) { T.video.srcObject = stream; T.video.play().catch(() => {}); }
    T.el.style.borderColor = p.color;
    T.dot.style.background = p.color;
    T.name.textContent = p.name;
  });
}
function updateTilesHud(now) {
  const maxScore = Math.max(1, ...[...players.values()].map((p) => p.score || 0));
  for (const T of tileEls) {
    const p = T.player; if (!p) continue;
    // pen point label (rolls like a slot machine while points are being picked)
    let label = "";
    if (G.phase === "assign" && now < G.rouletteUntil) label = "🎲 " + pointLabel(BODY_POINTS[Math.floor(now / 90 + p.slot * 3) % BODY_POINTS.length].key);
    else if (p.point && G.phase !== "lobby") label = "✏️ " + pointLabel(p.point);
    T.point.textContent = label; T.point.classList.toggle("hidden", !label);
    // status badge
    let badge = "";
    if (G.phase === "lobby") badge = p.ready ? "✓ Ready" : "📖 Reading…";
    else if (G.phase === "activate") badge = G.actOk[p.id] ? "☝️ ✓ Activated" : "☝️ Point at it!";
    else if (G.phase === "draw") { const on = p.id === me.id ? me.penOn : p.cur?.on !== 0; badge = on ? "✏️ Pen ON" : "⏸ Pen OFF"; }
    T.badge.textContent = badge; T.badge.classList.toggle("hidden", !badge);
    T.el.classList.toggle("ok", G.phase === "activate" && !!G.actOk[p.id]);
    // eaten pixels
    const showScore = G.phase === "eat" || G.phase === "results";
    T.score.textContent = `🍽 ${fmt(p.score || 0)} px`; T.score.classList.toggle("hidden", !showScore);
    T.score.style.background = showScore ? p.color : "";
    T.meter.style.width = showScore ? `${(p.score || 0) / maxScore * 100}%` : "0";
    T.meter.style.background = p.color;
    drawTileOverlay(T, p, now);
  }
}
// marker on the face tile: where this player's pen point is (and the eyedropper for yourself)
function drawTileOverlay(T, p, now) {
  const cv = T.cv, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const c = cv.getContext("2d"); c.clearRect(0, 0, w, h);
  const vw = T.video.videoWidth || 960, vh = T.video.videoHeight || 540, s = Math.max(w / vw, h / vh);
  const map = (n) => ({ x: (w - vw * s) / 2 + n.x * vw * s, y: (h - vh * s) / 2 + n.y * vh * s });
  const isMe = p.id === me.id;
  const penN = isMe ? me.penN : p.penN;
  const showPen = penN && ["activate", "draw"].includes(G.phase) || (penN && G.phase === "assign" && now >= G.rouletteUntil);
  if (showPen) {
    const q = map(penN), pulse = 9 + Math.sin(now / 160) * 3;
    c.strokeStyle = p.color; c.lineWidth = 4;
    c.beginPath(); c.arc(q.x, q.y, pulse + 6, 0, Math.PI * 2); c.stroke();
    c.fillStyle = "#fff"; c.beginPath(); c.arc(q.x, q.y, 5, 0, Math.PI * 2); c.fill();
  }
  const mouthN = isMe ? me.mouthN : p.mouthN;
  if (G.phase === "eat" && mouthN) {
    const q = map(mouthN); c.strokeStyle = p.color; c.lineWidth = 4;
    c.beginPath(); c.arc(q.x, q.y, 16, 0, Math.PI * 2); c.stroke();
  }
  if (isMe && (G.phase === "activate" || G.phase === "draw")) {   // your fingertips, to help aim
    for (const hh of me.hands) { const q = map({ x: 1 - hh[8].x, y: hh[8].y }); c.fillStyle = "#4fc3f7"; c.beginPath(); c.arc(q.x, q.y, 6, 0, Math.PI * 2); c.fill(); }
  }
  if (isMe && me.pick.active && me.pick.rgb) {               // eyedropper
    const a = map(me.pick.tipN), b = map(me.pick.posN);
    c.setLineDash([2, 4]); c.strokeStyle = "#fff"; c.lineWidth = 2; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); c.setLineDash([]);
    c.fillStyle = rgbHex(me.pick.rgb); c.beginPath(); c.arc(b.x, b.y, 11, 0, Math.PI * 2); c.fill();
    c.strokeStyle = "#fff"; c.lineWidth = 2.5; c.stroke();
    if (me.pick.p > 0) { c.lineWidth = 3; c.beginPath(); c.arc(b.x, b.y, 17, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * me.pick.p); c.stroke(); }
  }
}

/* ============================================================ drawing on the shared canvas */
function clearBoard() {
  ink.clearRect(0, 0, CW, CH); marks.clearRect(0, 0, CW, CH);
  for (const p of players.values()) p.last = null;
}
function applyFrame(pid, m) {
  const p = players.get(pid); if (!p) return;
  p.penN = m.pn; p.mouthN = m.mn; p.touching = !!m.tch; p.cur = m;
  if (m.down && G.phase === "draw") {
    ink.strokeStyle = ink.fillStyle = m.c; ink.lineCap = ink.lineJoin = "round"; ink.lineWidth = m.w;
    ink.beginPath();
    if (p.last) { ink.moveTo(p.last.x, p.last.y); ink.lineTo(m.x, m.y); ink.stroke(); }
    else { ink.arc(m.x, m.y, m.w / 2, 0, Math.PI * 2); ink.fill(); }
    p.last = { x: m.x, y: m.y };
  } else p.last = null;
}
// A bite: the eaten ink is copied onto the "marks" layer in the eater's color (so everyone can
// see who ate what), then erased. The host also counts the eaten pixels → score.
const tmp = document.createElement("canvas"), tctx = tmp.getContext("2d", { willReadFrequently: true });
function countInk(x0, y0, w, h, cx, cy, r) {
  const d = ink.getImageData(x0, y0, w, h).data; let n = 0;
  for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
    const dx = x0 + xx + 0.5 - cx, dy = y0 + yy + 0.5 - cy;
    if (dx * dx + dy * dy <= r * r && d[(yy * w + xx) * 4 + 3] > 16) n++;
  }
  return n;
}
function applyBite(pid, x, y, r, score, nKnown = 0) {
  const p = players.get(pid); if (!p) return 0;
  const x0 = Math.max(0, Math.floor(x - r)), y0 = Math.max(0, Math.floor(y - r));
  const x1 = Math.min(CW, Math.ceil(x + r)), y1 = Math.min(CH, Math.ceil(y + r)), w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0) return 0;
  const before = score ? countInk(x0, y0, w, h, x, y, r) : 0;
  // tint what is about to be eaten
  tmp.width = w; tmp.height = h;
  tctx.drawImage(ink.canvas, x0, y0, w, h, 0, 0, w, h);
  tctx.globalCompositeOperation = "source-in"; tctx.fillStyle = p.color; tctx.fillRect(0, 0, w, h);
  tctx.globalCompositeOperation = "source-over";
  marks.save(); marks.beginPath(); marks.arc(x, y, r, 0, Math.PI * 2); marks.clip();
  marks.globalAlpha = 0.5; marks.drawImage(tmp, x0, y0); marks.restore();
  // crumbs in the color of what was eaten
  const d = tctx.getImageData(0, 0, w, h).data;
  for (let i = 0; i < 10; i++) {
    const a = Math.random() * 6.28, dist = Math.random() * r, px = x + Math.cos(a) * dist, py = y + Math.sin(a) * dist;
    const ix = Math.floor(px - x0), iy = Math.floor(py - y0);
    if (ix < 0 || iy < 0 || ix >= w || iy >= h || d[(iy * w + ix) * 4 + 3] < 30) continue;
    crumbs.push({ x: px, y: py, vx: (Math.random() - 0.5) * 4, vy: -Math.random() * 4, life: 1, c: p.color, s: 3 + Math.random() * 4 });
  }
  // eat
  ink.save(); ink.globalCompositeOperation = "destination-out";
  ink.beginPath(); ink.arc(x, y, r, 0, Math.PI * 2); ink.fill(); ink.restore();
  const n = score ? before - countInk(x0, y0, w, h, x, y, r) : nKnown;
  if (n > 0) pops.push({ x, y: y - r, text: `+${fmt(n)}`, color: p.color, life: 1 });
  if (pid === me.id) sfx.chomp();
  return n;
}

/* ============================================================ my tracking → my pen */
function processPicker(det, fw, now) {
  const pk = me.pick;
  const vw = video.videoWidth, vh = video.videoHeight;
  const far = (hh) => me.noseN && Math.hypot((1 - hh[8].x - me.noseN.x) * vw, (hh[8].y - me.noseN.y) * vh) / (fw * vw) > CFG.pickMinFaceDist;
  const nearPen = (hh) => me.penN && Math.hypot((1 - hh[8].x - me.penN.x) * vw, (hh[8].y - me.penN.y) * vh) / (fw * vw) < CFG.penPause;
  const h = G.phase === "draw" && fw ? det.hands.find((hh) => isPointing(hh) && far(hh) && !nearPen(hh)) : null;
  if (!h) {
    pk.active = false; pk.p = 0; pk.lostAt ||= now;
    if (now - pk.lostAt > 350) { pk.latched = false; pk.anchor = null; pk.rgb = null; }
    return;
  }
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
// Pen on/off: touch your pen point with your index finger (like the nose touch in solo mode).
// Debounced: the finger has to stay a moment, and be clearly gone before the next toggle,
// because the hand tracker often drops out for a frame while a finger covers the face.
function penToggle(best, now) {
  const t = me.tt;
  const inZone = best < CFG.activateDist;
  const away = best > CFG.activateDist * 1.6;            // includes "no hand seen"
  if (inZone) { t.inSince ||= now; t.awaySince = 0; }
  else { t.inSince = 0; if (away) t.awaySince ||= now; }
  if (!t.on && inZone && now - t.inSince >= CFG.penHoldMs) {
    t.on = true;
    if (now - t.last > CFG.penCooldown) {
      t.last = now; me.penOn = !me.penOn;
      if (me.penOn) { sfx.ping(); toast("✏️ Pen ON"); } else { sfx.off(); toast("⏸ Pen OFF — move freely"); }
    }
  } else if (t.on && t.awaySince && now - t.awaySince >= CFG.penReleaseMs) t.on = false;
}

function localFrame(det, now) {
  const f = det.faceLm, pl = det.poseLm;
  me.faceVisible = !!f; me.hands = det.hands;
  me.jaw = det.bs.jawOpen ?? 0;
  const t = clamp((me.jaw - CFG.jawMin) / (CFG.jawMax - CFG.jawMin));
  me.width = lerp(me.width, CFG.minWidth + Math.pow(t, 1.2) * (CFG.maxWidth - CFG.minWidth), 0.35);
  me.penN = me.point ? bodyPoint(me.point, f, pl) : null;
  me.mouthN = bodyPoint("mouth", f, pl);
  me.noseN = bodyPoint("nose", f, pl);
  const fw = faceWidth(f);
  // index fingertip → your pen point (activation, and pen on/off while drawing)
  let best = Infinity;
  if (me.penN && fw) {
    const vw = video.videoWidth, vh = video.videoHeight;
    for (const h of det.hands) if (indexExtended(h))
      best = Math.min(best, Math.hypot((1 - h[8].x - me.penN.x) * vw, (h[8].y - me.penN.y) * vh) / (fw * vw));
  }
  me.penDist = best;
  me.touching = best < CFG.activateDist;
  me.handNearPen = best < CFG.penPause;
  if (G.phase === "draw") penToggle(best, now);
  processPicker(det, fw, now);
  if (!players.size || G.phase === "lobby") return;

  // pen + mouth positions on the shared canvas (smoothed)
  let pen = null, mouth = null;
  if (me.penN) { const c = toCanvas(me.penN); pen = { x: pf.x.filter(c.x, now), y: pf.y.filter(c.y, now) }; } else { pf.x.reset(); pf.y.reset(); }
  if (me.mouthN) { const c = toCanvas(me.mouthN); mouth = { x: pf.mx.filter(c.x, now), y: pf.my.filter(c.y, now) }; }
  const down = G.phase === "draw" && !!pen && !me.pick.active && me.penOn && !me.handNearPen;
  const msg = {
    t: "f", down, x: pen ? Math.round(pen.x) : -99, y: pen ? Math.round(pen.y) : -99,
    w: Math.round(me.width * 10) / 10, c: me.ink || myPlayer()?.color || "#18181b",
    pn: r3(me.penN), mn: r3(me.mouthN), tch: me.touching,
    mx: mouth ? Math.round(mouth.x) : -99, my: mouth ? Math.round(mouth.y) : -99,
    mr: Math.round(biteRadius(Math.max(me.jaw, CFG.biteOpen))), mo: me.bite.open ? 1 : 0, pk: me.pick.active ? 1 : 0,
    on: me.penOn ? 1 : 0, hp: me.handNearPen ? 1 : 0,
  };
  applyFrame(me.id, msg);
  send(msg);

  // eating: open → close = one bite, size = how wide the mouth was
  if (G.phase === "eat" && mouth) {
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
  const now = performance.now();
  const prev = G.phase;
  G.phase = phase; G.endsAt = now + ms; G.lastBeep = 0; G.phaseStart = now;
  document.body.dataset.phase = phase;
  if (phase === "lobby") {
    $("#podium").classList.add("hidden"); G.prompt = "";
    for (const p of players.values()) { p.point = null; p.score = 0; }
    me.point = null; me.ink = myPlayer()?.color || null;
    if (prev !== "lobby" || !$("#ready-btn").disabled) openHowto(prev !== "lobby");
  }
  if (phase === "assign") {
    $("#howto").classList.add("hidden");
    for (const [id, k] of Object.entries(data.points || {})) { const p = players.get(id); if (p) p.point = k; }
    me.point = data.points?.[me.id] || null;
    G.rouletteUntil = now + ms - 500;
    clearBoard(); sfx.tick();
  }
  if (phase === "prompt") { G.prompt = data.prompt || ""; sfx.go(); }
  if (phase === "activate") { sfx.beep(); G.actP = 0; G.actOk = {}; }
  if (phase === "draw") {
    clearBoard(); sfx.go();
    me.penOn = true; Object.assign(me.tt, { on: true, inSince: 0, awaySince: 0, last: now });
    toast(data.forced ? "⏱ Time's up — GO!" : "✏️ GO! Draw!");
  }
  if (phase === "eat") {
    for (const p of players.values()) { p.score = 0; p.last = null; }
    me.bite.open = false; sfx.bell(); toast("🔔 EAT THE DRAWING!");
  }
  if (phase === "results") showPodium(data.scores || {});
}

/* ============================================================ How to play */
function openHowto(resetReady = true) {
  if (resetReady) { $("#ready-btn").disabled = false; $("#ready-btn").textContent = "Got it — Start!"; }
  $("#howto").classList.remove("hidden");
  renderReadyList();
}
function renderReadyList() {
  const ps = [...players.values()].sort((a, b) => a.slot - b.slot);
  $("#ready-list").innerHTML = ps.map((p) => `<span style="background:${p.color}">${p.ready ? "✓" : "…"} ${p.name}${p.id === me.id ? " (you)" : ""}</span>`).join("");
  const n = ps.length, r = ps.filter((p) => p.ready).length;
  const iAmReady = myPlayer()?.ready;
  $("#howto-status").textContent = !iAmReady ? `${n} player${n === 1 ? "" : "s"} in the room` :
    n < 2 ? "Waiting for friends to join… share the link above" : `Waiting for everyone to press Start (${r}/${n} ready)`;
  $("#solo-btn").classList.toggle("hidden", !(isHost && n === 1));
}
function pressReady(solo = false) {
  $("#ready-btn").disabled = true; $("#ready-btn").textContent = "Ready ✓";
  audioInit(); sfx.ping();
  if (isHost) { const p = myPlayer(); if (p) p.ready = true; if (solo) HST.solo = true; hostSync(); }
  else hostConn?.send({ t: "ready" });
}

/* ============================================================ podium */
function snapshot(T) {
  const v = T?.video; if (!v || !v.videoWidth) return "";
  const c = document.createElement("canvas"), s = 160; c.width = c.height = s;
  const g = c.getContext("2d"), side = Math.min(v.videoWidth, v.videoHeight);
  g.translate(s, 0); g.scale(-1, 1);
  g.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, s, s);
  return c.toDataURL("image/jpeg", 0.85);
}
function showPodium(scores) {
  for (const [id, s] of Object.entries(scores)) { const p = players.get(id); if (p) p.score = s; }
  const ranked = [...players.values()].sort((a, b) => (b.score || 0) - (a.score || 0));
  const col = (p, rank) => {
    if (!p) return "";
    const T = tileEls.find((t) => t.player?.id === p.id);
    return `<div class="pod r${rank}"><img src="${snapshot(T)}" style="border-color:${p.color}" alt="" />
      <div class="p-name">${["🥇", "🥈", "🥉"][rank - 1]} ${p.name}</div><div class="p-px">${fmt(p.score || 0)} px eaten</div>
      <div class="block" style="background:${p.color}">${rank}</div></div>`;
  };
  $("#podium-cols").innerHTML = col(ranked[1], 2) + col(ranked[0], 1) + col(ranked[2], 3);
  $("#podium-prompt").textContent = G.prompt ? `The prompt was “${G.prompt}”` : "";
  $("#podium-rest").textContent = ranked[3] ? `4th · ${ranked[3].name} · ${fmt(ranked[3].score || 0)} px` : "";
  $("#again-btn").classList.toggle("hidden", !isHost);
  $("#podium-status").textContent = isHost ? "" : "Waiting for the host to start a new round…";
  // drawing (with the colored bite marks) for download
  const out = document.createElement("canvas"); out.width = CW; out.height = CH;
  const o = out.getContext("2d"); o.fillStyle = "#fff"; o.fillRect(0, 0, CW, CH); o.drawImage(marks.canvas, 0, 0); o.drawImage(ink.canvas, 0, 0);
  $("#dl-btn").href = out.toDataURL("image/png");
  $("#podium").classList.remove("hidden");
  sfx.fanfare(); confetti();
}
function confetti() {
  const cv = $("#confetti"), c = cv.getContext("2d");
  cv.width = innerWidth; cv.height = innerHeight;
  const parts = Array.from({ length: 160 }, () => ({ x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * 0.5, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 4, r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3, c: COLORS[Math.floor(Math.random() * 4)], s: 6 + Math.random() * 6 }));
  const t0 = performance.now();
  (function step(t) {
    c.clearRect(0, 0, cv.width, cv.height);
    for (const p of parts) { p.x += p.vx; p.y += p.vy; p.r += p.vr; c.save(); c.translate(p.x, p.y); c.rotate(p.r); c.fillStyle = p.c; c.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); c.restore(); }
    if (t - t0 < 5000 && !$("#podium").classList.contains("hidden")) requestAnimationFrame(step); else c.clearRect(0, 0, cv.width, cv.height);
  })(t0);
}

/* ============================================================ HUD + board overlay */
function updateHud(now) {
  const n = players.size, left = Math.max(0, Math.ceil((G.endsAt - now) / 1000));
  const phaseName = { lobby: `Lobby · ${n}/4`, assign: "Pen points", prompt: "🎨 Prompt", activate: "Get ready", draw: "✏️ Draw!", eat: "😋 Eat!", results: "Results" }[G.phase];
  $("#phase-pill").textContent = phaseName;
  const timed = G.phase === "draw" || G.phase === "eat";
  $("#timer-pill").textContent = timed ? `⏱ ${left}s` : "⏱ —";
  $("#timer-pill").classList.toggle("hurry", timed && left <= 5);
  if (timed && left <= 3 && left > 0 && left !== G.lastBeep) { G.lastBeep = left; sfx.beep(); }
  const pt = me.point ? pointLabel(me.point).toUpperCase() : "";
  // the prompt sits in the big banner (“Draw this: …”); your own instructions go in the line below
  const hasPrompt = !!G.prompt && ["prompt", "activate", "draw", "eat", "results"].includes(G.phase) && !(G.phase === "prompt" && now - G.phaseStart < 1200);
  $("#draw-this").classList.toggle("hidden", !hasPrompt);
  const bt = hasPrompt ? `“${G.prompt}”` : "";
  let banner = "Waiting for players…";
  if (G.phase === "lobby") banner = "Everyone reads How to play, then presses Start";
  else if (G.phase === "prompt") banner = `Get ready to draw this with your ${pt}`;
  else if (G.phase === "assign") banner = now < G.rouletteUntil ? "🎲 Picking everyone's pen point…" : `Your pen point: ${pt}`;
  else if (G.phase === "activate") banner = `☝️ Point at your ${pt} and hold it there!`;
  else if (G.phase === "draw") banner = me.penOn
    ? `✏️ Draw with your ${pt}! · touch your ${pt} = pen on/off · open mouth = thicker`
    : `⏸ Pen OFF — move to a new spot, then touch your ${pt} to draw again`;
  else if (G.phase === "eat") banner = "😋 EAT the drawing! Open & close your mouth — bigger bites eat more";
  else if (G.phase === "results") banner = "🏆 Results";
  if (hasPrompt) { $("#banner").textContent = bt; $("#subline").textContent = banner; }
  else { $("#banner").textContent = banner; $("#subline").textContent = ""; }
  $("#subline").classList.toggle("hidden", !hasPrompt);
  $("#banner").classList.toggle("prompt", hasPrompt);

  // big message in the middle of the canvas
  let html = "";
  if (G.phase === "assign") {
    html = now < G.rouletteUntil
      ? `<div><div class="lbl">Your pen point is…</div><div class="point">🎲 ${pointLabel(BODY_POINTS[Math.floor(now / 90) % BODY_POINTS.length].key)}</div></div>`
      : `<div><div class="lbl">Your pen point is</div><div class="point">${pointLabel(me.point || "")}!</div></div>`;
  } else if (G.phase === "prompt") {
    html = now - G.phaseStart < 1200
      ? `<div><div class="lbl">Your drawing prompt is…</div><div class="num">🎨</div></div>`
      : `<div class="prompt-reveal"><div class="lbl">Draw this:</div><div class="prompt-big">“${esc(G.prompt)}”</div>
         <div class="small">with your ${pointLabel(me.point || "")} · you'll have ${CFG.drawSec} seconds</div></div>`;
  } else if (G.phase === "activate") {
    const waiting = [...players.values()].filter((p) => !G.actOk[p.id]).map((p) => p.name);
    const num = G.actP > 0 ? Math.max(1, Math.ceil(3 * (1 - G.actP))) : "☝️";
    if (typeof num === "number" && num !== G.lastCount) { G.lastCount = num; sfx.beep(); }
    if (typeof num !== "number") G.lastCount = null;
    html = `<div><div class="num">${num}</div><div class="lbl">Point at your ${pointLabel(me.point || "")}</div>
      <div class="small">${waiting.length ? "Waiting for: " + waiting.join(", ") : "Everyone's ready — hold it!"}</div></div>`;
  }
  const cm = $("#center-msg"); if (cm.dataset.html !== html) { cm.innerHTML = html; cm.dataset.html = html; }
}
function drawFx() {
  fx.clearRect(0, 0, CW, CH);
  for (const p of players.values()) {
    const m = p.cur; if (!m || m.x < 0) continue;
    if (G.phase === "draw") {
      const r = Math.max(4, m.w / 2), off = m.on === 0;
      if (off) {                                   // pen OFF: dashed ring, no fill
        fx.setLineDash([6, 6]); fx.strokeStyle = p.color; fx.lineWidth = 3;
        fx.beginPath(); fx.arc(m.x, m.y, r + 4, 0, Math.PI * 2); fx.stroke(); fx.setLineDash([]);
      } else {
        fx.globalAlpha = m.pk || m.hp ? 0.4 : 1;
        fx.fillStyle = m.c; fx.beginPath(); fx.arc(m.x, m.y, r, 0, Math.PI * 2); fx.fill();
        fx.strokeStyle = p.color; fx.lineWidth = 3; fx.beginPath(); fx.arc(m.x, m.y, r + 4, 0, Math.PI * 2); fx.stroke();
        fx.globalAlpha = 1;
      }
      tag(`${p.name} · ${pointLabel(p.point || "")}${off ? " · OFF" : ""}`, m.x, m.y - r - 18, p.color);
    } else if (G.phase === "eat" && m.mx >= 0) {
      fx.strokeStyle = p.color; fx.lineWidth = 4; fx.fillStyle = m.mo ? p.color + "33" : "transparent";
      fx.beginPath(); fx.arc(m.mx, m.my, m.mr, 0, Math.PI * 2); fx.fill(); fx.stroke();
      tag(`😋 ${p.name}`, m.mx, m.my - m.mr - 16, p.color);
    }
  }
  for (let i = crumbs.length - 1; i >= 0; i--) {
    const c = crumbs[i]; c.x += c.vx; c.y += c.vy; c.vy += 0.3; c.life -= 0.03;
    if (c.life <= 0) { crumbs.splice(i, 1); continue; }
    fx.globalAlpha = c.life; fx.fillStyle = c.c; fx.fillRect(c.x, c.y, c.s, c.s);
  }
  for (let i = pops.length - 1; i >= 0; i--) {
    const p = pops[i]; p.y -= 1.2; p.life -= 0.02;
    if (p.life <= 0) { pops.splice(i, 1); continue; }
    fx.globalAlpha = p.life; fx.font = "900 28px Pretendard, sans-serif"; fx.textAlign = "center";
    fx.lineWidth = 5; fx.strokeStyle = "#fff"; fx.strokeText(p.text, p.x, p.y); fx.fillStyle = p.color; fx.fillText(p.text, p.x, p.y);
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
  buildTiles(); fitBoard();
  addEventListener("resize", fitBoard);
  const boardFit = new ResizeObserver(fitBoard); boardFit.observe($("#board-wrap"));   // re-fit when the prompt lines appear
  const nameIn = $("#name"), codeIn = $("#code");
  nameIn.value = localStorage.getItem("nd-name") || "";
  const linkCode = cleanCode(Q.get("room"));
  if (linkCode) { codeIn.value = linkCode; $("#join-btn").classList.add("primary-strong"); }   // opened from an invite link
  const go = (fn) => {
    me.name = nameIn.value.trim() || "Player";
    localStorage.setItem("nd-name", me.name);
    audioInit();
    $("#create-btn").disabled = $("#join-btn").disabled = true;
    $("#lobby-status").textContent = "Connecting…"; $("#lobby-status").classList.remove("err");
    fn();
  };
  $("#create-btn").onclick = () => {
    const c = cleanCode(codeIn.value);
    if (codeIn.value.trim() && c.length < 3) { $("#lobby-status").textContent = "Room codes need at least 3 letters or numbers."; return; }
    go(() => createRoom(c));
  };
  $("#join-btn").onclick = () => {
    const c = cleanCode(codeIn.value);
    if (c.length < 3) { $("#lobby-status").textContent = "Type the room code your host gave you."; codeIn.focus(); return; }
    go(() => joinRoom(c));
  };
  codeIn.addEventListener("keydown", (e) => { if (e.key === "Enter") $("#join-btn").click(); });
  $("#ready-btn").onclick = () => pressReady(false);
  $("#solo-btn").onclick = () => pressReady(true);
  $("#copy-btn").onclick = () => { navigator.clipboard?.writeText($("#invite-link").value); toast("🔗 Link copied!"); };
  $("#again-btn").onclick = () => { for (const p of players.values()) { p.ready = false; p.point = null; p.score = 0; } hostSync(); setPhase("lobby"); };
  requestAnimationFrame(loop);
  try {
    me.stream = await startCamera(video);
    $("#lobby-status").textContent = "Camera on ✓ — loading face tracking…";
    $("#create-btn").disabled = $("#join-btn").disabled = false;
    const trackers = await loadTrackers();
    detect = makeDetector(video, trackers);
    $("#lobby-status").textContent = "Ready ✓";
  } catch (e) {
    console.error(e);
    $("#lobby-status").textContent = "Couldn't start: " + (e.message || e) + " — check camera permission and internet connection.";
  }
}
window.__nd = { me, G, players };   // handy for debugging in the browser console
boot();
