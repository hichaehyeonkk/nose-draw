// AI judge — a free doodle-recognition model that runs in the browser (no API key).
// DoodleNet (ml5.js, MIT) was trained on Google's "Quick, Draw!" doodles and knows 345 things.
// It looks at a 28×28 picture of the drawing, so we crop to the drawing, thicken the lines
// and invert it (ink = bright), the way the training doodles look. This setup recognised
// ~83% of test doodles within its top 3 guesses.

const TFJS = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js";
const MODEL = new URL("./models/doodlenet/model.json", import.meta.url).href;
const LABELS_URL = new URL("./models/doodlenet/class_names.txt", import.meta.url).href;

let model = null, labels = null, loading = null;

export const pretty = (l) => l.replace(/_/g, " ").replace(/^The /, "the ");

function loadScript(src) {
  return new Promise((res, rej) => {
    if (window.tf) return res();
    const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Couldn't load TensorFlow.js"));
    document.head.appendChild(s);
  });
}
export async function loadLabels() {
  if (!labels) labels = (await (await fetch(LABELS_URL)).text()).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return labels;
}
export function loadJudge() {
  loading ||= (async () => {
    await loadScript(TFJS);
    await loadLabels();
    model = await window.tf.loadLayersModel(MODEL);
  })();
  return loading;
}

// canvas (transparent background, any ink color) → 28×28 Float32Array, 1 = ink
function prepare(cv) {
  const W = cv.width, H = cv.height, src = cv.getContext("2d").getImageData(0, 0, W, H).data;
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    if (src[(y * W + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;                                   // nothing drawn
  const side = Math.max(x1 - x0, y1 - y0, 20) * 1.08 + 10, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const M = 112, m = document.createElement("canvas"); m.width = m.height = M;
  const mq = m.getContext("2d", { willReadFrequently: true });
  mq.imageSmoothingEnabled = true; mq.imageSmoothingQuality = "high";
  mq.drawImage(cv, cx - side / 2, cy - side / 2, side, side, 0, 0, M, M);
  const md = mq.getImageData(0, 0, M, M).data;
  let a = new Float32Array(M * M);
  for (let i = 0; i < a.length; i++) a[i] = Math.min(1, (md[i * 4 + 3] / 255) * 3);
  for (let it = 0; it < 2; it++) {                           // thicken lines (3×3 max filter, twice)
    const b = new Float32Array(M * M);
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
      let mx = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx;
        if (yy >= 0 && yy < M && xx >= 0 && xx < M && a[yy * M + xx] > mx) mx = a[yy * M + xx];
      }
      b[y * M + x] = mx;
    }
    a = b;
  }
  const f = M / 28, o = new Float32Array(784);               // average down to 28×28
  for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) {
    let s = 0, n = 0;
    for (let yy = y * f; yy < (y + 1) * f; yy++) for (let xx = x * f; xx < (x + 1) * f; xx++) { s += a[yy * M + xx]; n++; }
    o[y * 28 + x] = Math.min(1, s / n);
  }
  return o;
}

// → [{ label, p }] best first, or [] if the canvas is empty
export async function judge(cv, k = 5) {
  await loadJudge();
  const input = prepare(cv);
  if (!input) return [];
  const tf = window.tf;
  const scores = tf.tidy(() => model.predict(tf.tensor4d(input, [1, 28, 28, 1])).dataSync());
  return [...scores].map((p, i) => ({ label: labels[i], p })).sort((a, b) => b.p - a.p).slice(0, k);
}

// "close enough" families — a guess in the same family as the answer also counts
const FAMILIES = [
  ["fish", "whale", "shark", "dolphin"], ["house", "barn", "church", "castle", "hospital"],
  ["smiley_face", "face"], ["car", "police_car", "van", "pickup_truck", "firetruck", "ambulance", "school_bus", "bus"],
  ["cat", "tiger", "lion"], ["dog", "bear", "panda", "teddy-bear"], ["cup", "mug", "coffee_cup", "wine_glass"],
  ["tree", "palm_tree", "bush"], ["flower", "sunflower", "rose"], ["sea", "ocean", "beach", "pond", "river"],
  ["mountain", "volcano"], ["bird", "duck", "parrot", "owl", "swan", "flamingo"], ["boat", "sailboat", "cruise_ship", "speedboat"],
  ["airplane", "helicopter"], ["cake", "birthday_cake"], ["guitar", "violin", "cello"], ["moon", "sun", "star"],
];
// win if the answer (or a close relative) is in the AI's top 3
export function verdict(answer, guesses, top = 3) {
  const best = guesses.slice(0, top);
  const exact = best.find((g) => g.label === answer);
  if (exact) return { win: true, exact: true, match: exact.label };
  const fam = FAMILIES.find((f) => f.includes(answer));
  const close = fam && best.find((g) => fam.includes(g.label));
  if (close) return { win: true, exact: false, match: close.label };
  return { win: false };
}
