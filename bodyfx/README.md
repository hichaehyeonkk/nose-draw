> **Body FX version** — based on the Control Testing Lab by agathko (https://agathko.github.io/NoseDraw-WS2026_27/), with four extra switches in the panel: 💧 Snot strings, 😢 Tears, 🧣 Magic scarf, 🐙 Octopus paint.

# Nose Draw 👃

A hands-free drawing prototype: your nose is the pen, your face and body are the controls.

Two pages:
- **`index.html` — Solo drawing** (plain mode): your nose is the pen.
- **`game.html` — Nose Draw Party**: a 2–4 player game, joined by link.

## Run

**Option 1 — VS Code Live Server (recommended)**
Right-click `index.html` (the one in the top folder) → **Open with Live Server**, or click **Go Live** in the bottom-right of VS Code.
The browser reloads automatically whenever a file changes. Finished drawings are downloaded as PNG.

**Option 2 — Flask**
```bash
pip3 install -r requirements.txt
python3 app.py
```
Open http://127.0.0.1:5000 in Chrome. Finished drawings are saved into `drawings/`.
(If the page is open in Live Server while Flask is also running, drawings are saved into `drawings/` too.)

The camera only works on 127.0.0.1 / localhost. An internet connection is needed to load the tracking models.

## Nose Draw Party (game.html)

1. One player opens `game.html`, types a name and presses **Create a room**. The **How to play** popup shows an invite link — send it to up to 3 friends.
2. Everyone reads How to play and presses **Got it — Start!**. The game starts when everyone in the room is ready (a host alone can use *Start alone (test)*).
3. **Pen points**: every player gets a different random body part (shoulder, eye, ear, mouth, tongue, forehead, chin, top of the head). It's shown on your face tile and next to your cursor on the canvas.
4. **Activate**: everyone points their index finger at their own pen point. When all players are pointing, a 3-2-1 countdown runs (it restarts if someone lets go; after 20 s the game starts anyway).
5. **Draw — 60 s** on the shared canvas with your pen point. The pen starts ON; **touch your pen point with your index finger to turn the pen OFF / ON** (lift it to move to a new spot). Drawing pauses while your finger is near the pen point. Open your mouth for thicker lines; point at something in your room and hold to pick its color.
6. **Eat — 10 s**: open and close your mouth to bite the drawing. Bigger bites eat more. What you eat turns into your player color, and each bite shows "+N px".
7. **Podium**: 1st, 2nd and 3rd by pixels eaten. The host can press **Play again**.

Test timings with URL parameters, e.g. `game.html?draw=20&eat=5` (the invite link keeps them).

How it connects: browser-to-browser (WebRTC) through the free PeerJS connection service, so it also works from GitHub Pages — no game server needed. The room creator's browser is the "host" that runs the clock and counts pixels; if the host leaves, the room ends. Most home/office networks work; some strict networks (some university or corporate Wi-Fi) block direct connections — then try another network or a phone hotspot.

## Gestures (solo drawing)

| Function | Gesture | Behavior |
|---|---|---|
| Pen ON/OFF | Touch your nose with your index finger | First touch starts ("ping!"). Each touch after that turns the pen on/off. Touching while the eraser is on turns the eraser off and the pen on |
| Pen size | Open your mouth | The wider you open, the thicker the line |
| Color | Point at anything in the room and hold | A circle appears just beyond your fingertip showing the camera color there. Hold still until the ring fills → that becomes your pen color. Drawing pauses while you point |
| Undo | Shrug (shoulders up and down) | Removes the last stroke or bite. Your shoulders need to be visible to the camera |
| Eraser | Stay still, then blink twice quickly | Switches pen ↔ eraser. Blinks while moving/drawing are ignored. Open and close your mouth to "eat" the drawing — the wider the bite, the more it erases. When everything is eaten, the pen turns ON automatically |
| Done | Thumbs up with both hands 👍👍 (hold 0.9 s) | Shows the finished screen and saves the PNG. Buttons there can be pressed by pointing and holding |

## 🧪 Nose Draw: Control Testing Lab (start page)

Opening the prototype (`index.html`, Live Server, Flask `/` or GitHub Pages) lands straight in the lab. The earlier solo mode is `solo.html`, the party game `game.html` (not linked from the lab). A welcome message explains the idea; press **Start testing** (or Enter). Every test round starts with **all functions off** — "Switch on a function on the left to start" stays in the lower third until you switch the first one on (also after "Draw again").

**Every function has its own switch** in the panel (mouse). Only what is switched on reacts. Where a control has variants **a / b / c, only one can be on** — switching one on turns the others off. Color picking and the texture brush share the pointing gesture, so they exclude each other too. Switched-on rows show **ON**, a green **LIVE** badge shows what is being triggered right now, switched-off tools are greyed out in the toolbar. "All on" turns on the first variant of each control.

| # | Function | How |
|---|---|---|
| 1a | Start drawing: open your mouth | Mouth open = drawing (plays the same "pen on" sound as the tap), wider = thicker; talking pauses the pen |
| 1b | Start drawing: tap your nose | Tap = pen on/off, mouth opening = stroke width |
| 2 | Change color | Stretch out your index finger → the picker appears right at your fingertip; hold 1.5 s → "✓ locked in" |
| 3 | Fill an area | Pen on, nose inside a closed shape, stick your tongue out briefly → filled right away with a random contrasting color |
| 4a | Erase: eat your drawing | ONE real bite (wide open → closed) = eraser; big bites = big holes; tap nose = pen |
| 4b | Erase: palm eraser | Palm to the camera = eraser right away, fixed medium size; keeps erasing through fast moves and short tracking gaps |
| 5a | Clear all: tongue out 3 s | Keep the tongue out; a thin ring around the mouth fills, then everything is cleared (a short tongue only fills) |
| 5b | Clear all: push it away | Hand edge to the camera → hint "clear all: push across the screen" appears; the bar fills while you push |
| 5c | Clear all: cover your eyes | Two hands, one hand or the whole face → screen fades to black, canvas cleared; show your eyes → black fades away quickly |
| 5d | Clear all: blow it away | Purse your lips and blow (puffed cheeks / leaning in help) → the drawing drifts off the screen |
| 6a/b/c | Submit | One thumb up / two thumbs up / OK sign → "All done! Here is your masterpiece" on a floating card with confetti, buttons "Draw again" (fresh canvas) and "Download PNG" |
| ♪ a/b | Stroke sounds | a: playful notes (faster = higher, color = pitch) · b: pencil scratch (louder when faster) |
| 😉 | Wink | One wink (works without looking at the camera): party hat → top hat → princess crown → heart glasses → sunglasses → reading glasses → nothing |
| 🌈 | Big toothy smile | While drawing (mouth open is fine): "You smiled! Rainbow pen activated", fine rainbow with a quiet sparkle; fades back to the chosen color |
| 💞 | Multiplayer simulation | "Player two" draws along; touching pens → hearts |
| ✨ | Wiggle magic | Wiggle the fingers of both hands → all lines start to boil/wiggle (WigglyPaint style); again = calm |
| 💧 | Snot strings (Body FX) | Index fingertip on a nostril and pull → a snot string follows the finger; hold the finger still ~1.5 s → that's the end, it hangs, swings with the head (rope physics), headbang → spins like a pinwheel; wipe sideways under the nose (finger / back of the hand) → the snot is swept away with the hand |
| 😢 | Tears (Body FX) | Same mechanism starting just under an eye, drawn as an even wavy line; wipe across it with your hand → gone |
| 🧣 | Magic scarf (Body FX) | Open mouth → a cloth corner peeks out; pinch it near the lips and pull → knotted rainbow scarves keep coming; open hand → it falls and flutters away |
| 🐙 | Octopus paint (Body FX) | One hand at each ear + puffed cheeks → paint sprays from the mouth in the pen color (turn the head to aim); splats are part of the drawing (undo / clear work) |
| 🖼️ | Texture brush (experimental) | Point + hold 1.5 s to pick a piece of your room (open mouth = bigger area) → paint with it as a pattern |
| Display | Tool icon next to the pen | One small icon of the tool in use |

Progress indicators are small and on the camera image. Cleared by mistake? **Z** brings it back.

**Tracking notes:** hats and glasses are turned by the chin → forehead direction, so they are always the right way up. The tongue and teeth are found in the camera image around the mouth (compared with your normal closed mouth); winks also use the shape of each eye; palm vs. hand edge is told apart by how wide the hand looks. Meters for all of this are in the **D** panel.

Test keys: Space nose tap · E eraser · F fill · X clear · Z undo · W wink · R rainbow · H hearts · M wiggle · S submit · G pinwheel spin · T hide panel · D meters. All thresholds are in `CFG` at the top of `static/lab.js`.

## Tuning

- Press **D** for a panel with live tracking values (mouth, blink, motion, pucker, color pick, thumbs, shoulders…) and their thresholds (red marks).
- Face tracking points are hidden by default; you can turn them on in the panel.
- **C** = recenter cursor. Test keys: Space (nose touch), E (eraser), Z (undo).
- All thresholds live in `CFG` at the top of `static/main.js` (solo) and `static/game.js` (game).

## Structure

```
index.html            Solo drawing page — the file Live Server opens
game.html             Nose Draw Party (multiplayer game)
app.py                Flask server (serves both pages + save API)
static/core.js        Shared: MediaPipe tracking, gesture helpers, body points, eyedropper, sounds
static/main.js        Solo drawing logic
static/game.js        Party game: rooms, phases, shared canvas, eating & scoring
static/game.css       Party game styles
static/style.css      Styles
drawings/             Finished drawings (Flask mode)
```

Solo layers: mirrored live camera (bottom) → drawing → cursor & color picker → toolbar → finger pointer.
The pen tip sits on your nose in the mirror; the eraser sits on your mouth. (Switch to "Amplified" in the D panel to draw far with small movements.)

Tracking runs in the browser with Google MediaPipe (Face / Hand / Pose Landmarker).
No video is sent to the server, so it reacts in real time; the Python server only serves the page and saves drawings.
