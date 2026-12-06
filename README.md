# Nose Draw 👃

A hands-free drawing prototype: your nose is the pen, your face and body are the controls.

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

## Gestures

| Function | Gesture | Behavior |
|---|---|---|
| Pen ON/OFF | Touch your nose with your index finger | First touch starts ("ping!"). Each touch after that turns the pen on/off. Touching while the eraser is on turns the eraser off and the pen on |
| Pen size | Open your mouth | The wider you open, the thicker the line |
| Color wheel | Quick head tilt to either side (ear toward shoulder, then back upright) | Opens the 12-color wheel → turn your head to point at a color and hold for 1 s. Center = black. Touch your nose to cancel. Tilts are ignored for 2.5 s after picking. Turning your head or leaning your body doesn't count |
| Undo | Shrug (shoulders up and down) | Removes the last stroke or bite. Your shoulders need to be visible to the camera |
| Eraser | Stay still, then blink twice quickly | Switches pen ↔ eraser. Blinks while moving/drawing are ignored. Open and close your mouth to "eat" the drawing at your mouth — the wider the bite, the more it erases. When everything is eaten, the eraser turns off and returns to the pen (OFF) |
| Done | Thumbs up with both hands 👍👍 (hold 0.9 s) | Shows the finished screen and saves the PNG |

## Tuning

- Press **D** for a panel with live tracking values (mouth, head tilt, blink, motion, thumbs, shoulders…) and their thresholds (red marks).
- The color wheel trigger can be switched in the panel: **head tilt / puff cheeks / raise eyebrows**.
- Face tracking points are hidden by default; you can turn them on in the panel.
- **C** = recenter cursor. Test keys: Space (nose touch), E (eraser), Z (undo), K (color wheel).
- All thresholds live in `CFG` at the top of `static/main.js`.

## Structure

```
index.html            Layout (intro, toolbar, finished screen) — the file Live Server opens
app.py                Flask server (serves the same index.html + save API)
static/main.js        MediaPipe tracking + gesture detection + drawing
static/style.css      Styles
drawings/             Finished drawings (Flask mode)
```

Layers: mirrored live camera (bottom) → drawing → cursor & color wheel → toolbar.
The pen tip sits on your nose in the mirror; the eraser sits on your mouth. (Switch to "Amplified" in the D panel to draw far with small movements.)

Tracking runs in the browser with Google MediaPipe (Face / Hand / Pose Landmarker).
No video is sent to the server, so it reacts in real time; the Python server only serves the page and saves drawings.
