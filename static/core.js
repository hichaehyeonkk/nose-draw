// Nose Draw — shared building blocks for the solo page (main.js) and the party game (game.js)
//   • MediaPipe loading + per-frame detection (face / hands / pose)
//   • gesture helpers (pointing, thumbs up), body points (ear, chin, shoulder…)
//   • jitter filter, camera color sampler (eyedropper), sounds
import {
  FilesetResolver, FaceLandmarker, HandLandmarker, PoseLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODELS = {
  face: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  hand: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
  pose: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
};

/* ------------------------------------------------------------ math */
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
const hex2 = (n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, "0");
export const rgbHex = ([r, g, b]) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

export class OneEuro {        // jitter filter for cursors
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

/* ------------------------------------------------------------ camera + MediaPipe */
export async function startCamera(video) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 30 }, facingMode: "user" }, audio: false,
  });
  video.srcObject = stream; video.muted = true; await video.play();
  return stream;
}
export async function loadTrackers() {
  const fs = await FilesetResolver.forVisionTasks(WASM);
  const base = (path) => ({ baseOptions: { modelAssetPath: path, delegate: "GPU" }, runningMode: "VIDEO" });
  const [face, hand, pose] = await Promise.all([
    FaceLandmarker.createFromOptions(fs, { ...base(MODELS.face), numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true }),
    HandLandmarker.createFromOptions(fs, { ...base(MODELS.hand), numHands: 2 }),
    PoseLandmarker.createFromOptions(fs, { ...base(MODELS.pose), numPoses: 1 }),
  ]);
  return { face, hand, pose };
}
// Runs the models on new video frames only. Pose runs every 3rd frame (shoulders change slowly).
export function makeDetector(video, trackers) {
  let lastTime = -1, frame = 0, lastPose = null, fpsN = 0, fpsT0 = 0, fps = 0;
  return function detect(now) {
    if (video.readyState < 2 || video.currentTime === lastTime) return null;
    lastTime = video.currentTime;
    const face = trackers.face.detectForVideo(video, now);
    const hands = trackers.hand.detectForVideo(video, now);
    if (frame++ % 3 === 0) lastPose = trackers.pose.detectForVideo(video, now);
    fpsN++; if (now - fpsT0 >= 1000) { fps = fpsN * 1000 / (now - fpsT0); fpsN = 0; fpsT0 = now; }
    const bs = {}; (face.faceBlendshapes?.[0]?.categories || []).forEach((c) => (bs[c.categoryName] = c.score));
    return {
      faceLm: face.faceLandmarks?.[0] || null,
      faceM: face.facialTransformationMatrixes?.[0]?.data || null,   // 3D head pose (used for head roll)
      bs,
      hands: hands.landmarks || [],
      pose: lastPose,
      poseLm: lastPose?.landmarks?.[0] || null,
      fps,
    };
  };
}

/* ------------------------------------------------------------ hands */
const hd = (h, i, j) => Math.hypot(h[i].x - h[j].x, h[i].y - h[j].y);
// index finger out (tip farther from the wrist than its middle joint)
export const indexExtended = (h) => hd(h, 8, 0) > hd(h, 6, 0) * 1.1;
// pointing pose: index out, at least two of the other fingers curled
export const isPointing = (h) => indexExtended(h) &&
  [[12, 10], [16, 14], [20, 18]].filter(([t, p]) => hd(h, t, 0) < hd(h, p, 0) * 1.05).length >= 2;
export function isThumbUp(h) {
  const size = hd(h, 0, 9);
  const thumbUp = h[4].y < h[3].y && h[3].y < h[2].y && (h[2].y - h[4].y) > 0.5 * size &&
    h[4].y < Math.min(h[8].y, h[12].y, h[16].y, h[20].y);
  const curled = [[8, 6], [12, 10], [16, 14], [20, 18]].filter(([t, p]) => hd(h, t, 0) < hd(h, p, 0) * 1.1).length;
  return thumbUp && curled >= 3;
}

/* ------------------------------------------------------------ body points
   All points are returned MIRRORED and normalized (x: 0 = left of the mirror, 1 = right). */
export const BODY_POINTS = [
  { key: "shoulderL", label: "Left shoulder" }, { key: "shoulderR", label: "Right shoulder" },
  { key: "eyeL", label: "Left eye" },           { key: "eyeR", label: "Right eye" },
  { key: "earL", label: "Left ear" },           { key: "earR", label: "Right ear" },
  { key: "mouth", label: "Mouth" },             { key: "tongue", label: "Tongue" },
  { key: "forehead", label: "Forehead" },       { key: "chin", label: "Chin" },
  { key: "headTop", label: "Top of the head" },
];
export const pointLabel = (k) => BODY_POINTS.find((p) => p.key === k)?.label ?? k;
export function bodyPoint(key, f, p) {
  const F = (i) => (f && f[i] ? { x: 1 - f[i].x, y: f[i].y } : null);
  const P = (i) => (p && p[i] && (p[i].visibility ?? 1) > 0.5 ? { x: 1 - p[i].x, y: p[i].y } : null);
  const mid = (a, b) => (a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null);
  switch (key) {
    case "nose": return F(1);
    case "shoulderL": return P(11);
    case "shoulderR": return P(12);
    case "eyeL": return F(473) || mid(F(362), F(263));
    case "eyeR": return F(468) || mid(F(33), F(133));
    case "earL": return F(454);
    case "earR": return F(234);
    case "mouth": return mid(F(13), F(14));
    case "tongue": {                                 // MediaPipe has no tongue point: just below the lips
      const m = mid(F(13), F(14)), c = F(152);
      return m && c ? { x: lerp(m.x, c.x, 0.4), y: lerp(m.y, c.y, 0.4) } : null;
    }
    case "forehead": return F(151);
    case "chin": return F(152);
    case "headTop": {                                // a bit above the hairline
      const t = F(10), c = F(152);
      return t && c ? { x: t.x + (t.x - c.x) * 0.3, y: t.y + (t.y - c.y) * 0.3 } : null;
    }
  }
  return null;
}
// face width in normalized x units (distance between the face edges)
export const faceWidth = (f) => (f ? Math.hypot(f[234].x - f[454].x, f[234].y - f[454].y) : 0);

/* ------------------------------------------------------------ eyedropper: average camera color */
const sampleCv = document.createElement("canvas"); sampleCv.width = sampleCv.height = 6;
const sctx = sampleCv.getContext("2d", { willReadFrequently: true });
export function sampleVideo(video, px, py, size) {
  sctx.drawImage(video, px - size / 2, py - size / 2, size, size, 0, 0, 6, 6);
  const d = sctx.getImageData(0, 0, 6, 6).data; let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  const n = d.length / 4; return [r / n, g / n, b / n];
}
// Sample point just beyond the fingertip of a pointing hand. Returns raw (un-mirrored) video pixels.
export function pickerSample(video, h, reach = 0.55) {
  const vw = video.videoWidth, vh = video.videoHeight;
  const tx = h[8].x * vw, ty = h[8].y * vh, bx = h[5].x * vw, by = h[5].y * vh;
  const len = Math.hypot(tx - bx, ty - by) || 1;
  const sx = clamp(tx + (tx - bx) * reach, 4, vw - 4), sy = clamp(ty + (ty - by) * reach, 4, vh - 4);
  return { sx, sy, rgb: sampleVideo(video, sx, sy, Math.max(8, len * 0.18)) };
}

/* ------------------------------------------------------------ sound (WebAudio, no files) */
let AC = null;
export function audioInit() {
  AC ||= new (window.AudioContext || window.webkitAudioContext)();
  AC.resume?.().catch(() => {});
  const unlock = () => AC?.resume?.().catch(() => {});
  addEventListener("pointerdown", unlock); addEventListener("keydown", unlock);
}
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
// stroke sounds (control testing lab)
export function note(f, { vol = 0.05, dur = 0.09, type = "triangle" } = {}) { tone(f, dur, { vol, type }); }
let scratchNode = null;
export function scratch(level) {        // continuous pencil scratch, level 0..1
  if (!AC || (!scratchNode && level <= 0)) return;   // nothing to do until it's needed
  if (!scratchNode) {
    const len = AC.sampleRate * 2, buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = AC.createBufferSource(); src.buffer = buf; src.loop = true;
    const bp = AC.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 2400; bp.Q.value = 0.8;
    const hp = AC.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 900;
    const g = AC.createGain(); g.gain.value = 0;
    src.connect(bp).connect(hp).connect(g).connect(AC.destination); src.start();
    scratchNode = { g, bp };
  }
  const t = AC.currentTime;
  scratchNode.g.gain.setTargetAtTime(Math.max(0, level) * 0.2, t, 0.03);
  scratchNode.bp.frequency.setTargetAtTime(1700 + level * 2300, t, 0.05);
}
export const sfx = {
  ping: () => { tone(1568, 0.28, { vol: 0.22 }); tone(3136, 0.18, { vol: 0.06, delay: 0.01 }); }, // "ping!"
  off:  () => tone(1046, 0.16, { vol: 0.15, to: 620 }),
  pick: () => { tone(880, 0.09, { vol: 0.14, type: "triangle" }); tone(1320, 0.14, { vol: 0.14, type: "triangle", delay: 0.08 }); },
  tick: () => tone(1200, 0.03, { vol: 0.05, type: "square" }),
  beep: () => tone(880, 0.12, { vol: 0.14, type: "square" }),
  go:   () => { tone(1320, 0.25, { vol: 0.18, type: "square" }); tone(1760, 0.3, { vol: 0.1, type: "square", delay: 0.05 }); },
  bell: () => [1046, 1318, 1046, 1318].forEach((f, i) => tone(f, 0.18, { vol: 0.16, type: "triangle", delay: i * 0.12 })),
  undo: () => tone(700, 0.22, { vol: 0.14, to: 260, type: "triangle" }),
  eraser: () => { tone(330, 0.08, { vol: 0.15, type: "square" }); tone(220, 0.1, { vol: 0.12, type: "square", delay: 0.09 }); },
  chomp: () => { noise(0.09, 0.35, 700); tone(160, 0.08, { vol: 0.15, type: "square", to: 90 }); },
  done: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, { vol: 0.14, type: "triangle", delay: i * 0.1 })),
  wheel: () => { tone(660, 0.1, { vol: 0.12 }); tone(990, 0.12, { vol: 0.12, delay: 0.07 }); },
  shakeOff: () => { noise(0.18, 0.18, 1800); tone(520, 0.2, { vol: 0.1, to: 140, type: "triangle" }); },
  // "blep" — a wobbly raspberry for sticking the tongue out
  tongue: () => { for (let i = 0; i < 6; i++) tone(i % 2 ? 150 : 210, 0.06, { vol: 0.13, type: "sawtooth", delay: i * 0.045 }); tone(700, 0.12, { vol: 0.08, to: 1100, type: "triangle", delay: 0.28 }); },
  // control testing lab
  lock: () => { tone(1318, 0.1, { vol: 0.14, type: "triangle" }); tone(1760, 0.28, { vol: 0.14, type: "triangle", delay: 0.09 }); },
  fill: () => { tone(300, 0.14, { vol: 0.16, to: 900 }); tone(900, 0.12, { vol: 0.08, type: "triangle", delay: 0.12 }); },
  whoosh: () => { noise(0.5, 0.32, 2600); tone(700, 0.45, { vol: 0.07, to: 110, type: "sawtooth" }); },
  gulp: () => { tone(420, 0.16, { vol: 0.16, to: 120 }); tone(260, 0.22, { vol: 0.12, to: 70, type: "triangle", delay: 0.14 }); },
  hearts: () => [784, 988, 1318].forEach((f, i) => tone(f, 0.2, { vol: 0.12, delay: i * 0.07 })),
  sparkle: () => [2093, 2637, 3136, 2637].forEach((f, i) => tone(f, 0.08, { vol: 0.05, type: "triangle", delay: i * 0.05 })),
  wink: () => tone(1500, 0.09, { vol: 0.12, to: 2300, type: "triangle" }),
  kiss: () => { noise(0.05, 0.3, 5000); tone(1400, 0.1, { vol: 0.12, to: 420 }); tone(700, 0.06, { vol: 0.07, type: "triangle", delay: 0.08 }); },
  twinkle: () => tone(2300 + Math.random() * 1500, 0.14, { vol: 0.022 }),
  magic: () => [880, 1175, 1568, 2093, 2637].forEach((f, i) => tone(f, 0.18, { vol: 0.06, type: "triangle", delay: i * 0.05 })),
  blow: () => { noise(0.7, 0.32, 1300); noise(0.45, 0.18, 3200); },
  blackout: () => tone(320, 0.45, { vol: 0.09, to: 80 }),
  fanfare: () => [523, 659, 784, 1046, 784, 1046].forEach((f, i) => tone(f, 0.28, { vol: 0.15, type: "triangle", delay: i * 0.13 })),
};
