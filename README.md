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
