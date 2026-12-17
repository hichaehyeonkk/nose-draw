# Nose Draw 👃

A hands-free drawing prototype: your nose is the pen, your face and body are the controls.

Three pages:
- **`index.html` — Solo drawing** (plain mode): your nose is the pen.
- **`game.html` — Nose Draw Party**: a 2–4 player competitive game, joined by link (draw with random body parts, then eat the drawing).
- **`team.html` — Nose Draw Together**: a 2–4 player team game, joined by link (draw one picture together; an AI has to guess it).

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

1. **Host**: open `game.html`, type a name and a **room code** of your choice (e.g. `pizza7` — or leave it empty for a random one), press **Create a room**. The code is shown big at the top of the How to play popup, with an invite link under it.
2. **Friends** (up to 3): open `game.html`, type their name and the host's **room code**, press **Join room** — or just open the invite link. A code that's already in use, or one that doesn't exist, gets a clear message.
3. Everyone reads How to play and presses **Got it — Start!** (a host alone can use *Start alone (test)*).
4. **Pen points**: every player gets a different random body part (shoulder, eye, ear, mouth, tongue, forehead, chin, top of the head), shown on their face tile and next to their cursor.
5. **Prompt**: an abstract prompt appears for 5 s — e.g. “Loneliness”, “A Monday morning”, “Last night's dream”. It stays on screen as **Draw this: “…”** for the rest of the round. Edit the list in `PROMPTS` at the top of `static/game.js`.
6. **Activate**: everyone points their index finger at their own pen point. When all are pointing, a 3-2-1 countdown runs (restarts if someone lets go; after 20 s the game starts anyway).
7. **Draw the prompt — 60 s** with your pen point. The pen starts ON; touch your pen point with your index finger to turn it OFF / ON. Open your mouth for thicker lines; point at something in your room and hold to pick its color.
8. **Eat — 10 s**: open and close your mouth to bite the drawing. What you eat turns into your player color, and each bite shows "+N px".
9. **Podium**: 1st, 2nd and 3rd by pixels eaten, with the prompt shown. The host can press **Play again**.

Test timings with URL parameters, e.g. `game.html?draw=20&eat=5` (the invite link keeps them).

How it connects: browser-to-browser (WebRTC) through the free PeerJS connection service, so it also works from GitHub Pages — no game server needed. The room creator's browser is the "host" that runs the clock and counts pixels; if the host leaves, the room ends. Most home/office networks work; some strict networks (some university or corporate Wi-Fi) block direct connections — then try another network or a phone hotspot.

## Nose Draw Together (team.html)

1. One player creates a room and shares the link (2–4 players). Everyone reads **How to play** and presses Start. Camera **and microphone** are on so the team can talk (🎤 button to mute).
2. **Team meeting — 1 min**: agree on one thing to draw. The host picks it from the list of things the AI knows (search or 🎲 Random); everyone sees the choice. The host can start early with *We're ready — start drawing*.
3. **Draw together — 3 min** on one shared canvas, everyone with their nose: touch your nose = pen on/off, open mouth = thicker, point & hold = pick a color from your room, stay still + blink twice = eraser (eat the drawing), touch your nose = back to the pen. Everyone shows two thumbs up to finish early.
4. **AI judge**: a doodle-recognition model guesses the drawing. If the team's answer — or something very close (e.g. fish ↔ whale, house ↔ barn) — is in its **top 3 guesses, the whole team wins**; otherwise everyone loses.

The AI judge is **DoodleNet** (ml5.js, MIT license), trained on Google's *Quick, Draw!* doodles. It runs free in the host's browser (no API key) and knows 345 everyday things — which is why the answer is picked from its list. Model files: `static/models/doodlenet/`.

Test timings: `team.html?meet=20&draw=60`.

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
static/game.css       Styles for both multiplayer games
team.html             Nose Draw Together (team game)
static/team.js        Team game: meeting, shared drawing, AI judging
static/judge.js       AI judge (DoodleNet): prepares the drawing, top guesses, win check
static/models/        DoodleNet model files (MIT, ml5.js)
static/style.css      Styles
drawings/             Finished drawings (Flask mode)
```

Solo layers: mirrored live camera (bottom) → drawing → cursor & color picker → toolbar → finger pointer.
The pen tip sits on your nose in the mirror; the eraser sits on your mouth. (Switch to "Amplified" in the D panel to draw far with small movements.)

Tracking runs in the browser with Google MediaPipe (Face / Hand / Pose Landmarker).
No video is sent to the server, so it reacts in real time; the Python server only serves the page and saves drawings.
