"""
Nose Draw — hands-free drawing prototype.

Python (Flask) serves the web page and stores finished drawings.
Face / hand / shoulder tracking runs in the browser with Google MediaPipe,
so the drawing reacts in real time without sending video to the server.

Run (either way works):
    • VS Code Live Server: right-click index.html → "Open with Live Server"
      (auto-reloads on every file change; finished drawings are downloaded as PNG)
    • Flask: pip install -r requirements.txt && python3 app.py → http://127.0.0.1:5000
      (finished drawings are saved into ./drawings)
"""
import base64
import re
from datetime import datetime
from pathlib import Path

from flask import Flask, jsonify, request, send_from_directory

BASE_DIR = Path(__file__).resolve().parent
DRAWINGS_DIR = BASE_DIR / "drawings"
DRAWINGS_DIR.mkdir(exist_ok=True)

app = Flask(__name__)


@app.route("/")
def index():
    # same index.html that VS Code Live Server opens (= Nose Draw: Control Testing Lab)
    return send_from_directory(BASE_DIR, "index.html")


@app.route("/solo.html")
def solo():
    # the plain solo drawing mode (the start page is the Control Testing Lab)
    return send_from_directory(BASE_DIR, "solo.html")


@app.route("/lab.html")
def lab():
    return send_from_directory(BASE_DIR, "lab.html")


@app.route("/game.html")
def game():
    # the multiplayer party game (players join with ?room=... links)
    return send_from_directory(BASE_DIR, "game.html")


@app.after_request
def allow_live_server(resp):
    # lets the page opened by Live Server (port 5500) save drawings through this server
    if request.path.startswith("/api/"):
        resp.headers["Access-Control-Allow-Origin"] = "*"
        resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return resp


@app.route("/api/save", methods=["POST", "OPTIONS"])
def save_drawing():
    """Receive the finished drawing (PNG data URL) and store it in ./drawings."""
    if request.method == "OPTIONS":
        return "", 204
    data = (request.get_json(silent=True) or {}).get("image", "")
    match = re.match(r"^data:image/png;base64,(.+)$", data)
    if not match:
        return jsonify(ok=False, error="invalid image"), 400
    name = f"nosedraw_{datetime.now():%Y%m%d_%H%M%S}.png"
    (DRAWINGS_DIR / name).write_bytes(base64.b64decode(match.group(1)))
    return jsonify(ok=True, file=name, url=f"/drawings/{name}")


@app.get("/drawings/<path:name>")
def drawings(name):
    return send_from_directory(DRAWINGS_DIR, name)


if __name__ == "__main__":
    print("\n  Nose Draw →  http://localhost:5000\n")
    app.run(host="127.0.0.1", port=5000, debug=True)
