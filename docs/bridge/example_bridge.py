#!/usr/bin/env python3
"""A minimal robot bridge for the WRO Route Planner (wro-route-bridge/1).

Standard library only. Start it, then in the planner: Config > General >
Robot bridge, address localhost:8340, Connect.

The estimate here is deliberately naive - distance / speed and angle / turn
rate, read off each line of code - so it works with any template. Replace
estimate_line() with something that knows your robot: ideally run your real
robot library against simulated motors, so the times follow your code.
"""
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 8340
SPEED_MM_S = 500.0       # straight-line speed, mm/s
TURN_DEG_S = 180.0       # turning speed, deg/s
SETTLE_S = 0.15          # time to stop and settle after each move

NUMBER = re.compile(r"-?\d+(?:\.\d+)?")
cache = {}


def estimate_line(line):
    """Seconds one line of generated code takes, or None if it isn't a move."""
    text = line.strip()
    if not text or text.startswith(("#", "//")):
        return None
    numbers = [abs(float(n)) for n in NUMBER.findall(text)]
    if not numbers:
        return 0.0
    name = text.lower()
    if "curve" in name and len(numbers) > 1:           # angle, radius: an arc's length
        return numbers[0] * 3.14159 / 180 * numbers[1] / SPEED_MM_S + SETTLE_S
    if "turn" in name:
        return numbers[0] / TURN_DEG_S + SETTLE_S     # first number: the angle
    return numbers[0] / SPEED_MM_S + SETTLE_S         # first number: the distance


def estimate(req):
    code = req.get("code", "")
    if code in cache:
        return cache[code]
    lines = code.split("\n")
    owner = {a["line"]: a["id"] for a in req.get("actions", [])}
    per_action = {}
    for number, line in enumerate(lines, 1):
        seconds = estimate_line(line)
        if seconds is None or number not in owner:
            continue
        entry = per_action.setdefault(owner[number], {"id": owner[number], "ms": 0.0, "labels": [], "flags": []})
        entry["ms"] += seconds * 1000
        entry["labels"].append(line.strip()[:40])
    actions = list(per_action.values())
    answer = {"ok": True, "total_ms": sum(a["ms"] for a in actions), "actions": actions,
              "skipped": [], "warnings": []}
    cache[code] = answer
    return answer


def deploy(req):
    with open("route.txt", "w") as f:        # put it where your robot program picks it up
        f.write(req.get("code", ""))
    return {"ok": True, "uploaded": False, "message": "Written to route.txt", "log": ""}


INFO = {"protocol": "wro-route-bridge/1", "name": "Example bridge", "estimate": True,
        "deploy": True, "upload": False, "notes": "Distance / speed only - a starting point."}


class Handler(BaseHTTPRequestHandler):
    def send(self, status, body=None):
        data = json.dumps(body).encode() if body is not None else b""
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        if body is not None:
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send(204)

    def do_GET(self):
        if self.path.rstrip("/") in ("", "/info"):
            return self.send(200, dict(INFO, ok=True))
        self.send(404, {"ok": False, "error": "not found"})

    def do_POST(self):
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
            if self.path == "/estimate":
                return self.send(200, estimate(req))
            if self.path == "/deploy":
                return self.send(200, deploy(req))
            self.send(404, {"ok": False, "error": "not found"})
        except Exception as e:          # say what went wrong, keep serving
            self.send(200, {"ok": False, "error": str(e)})


if __name__ == "__main__":
    print("Example bridge on http://localhost:%d" % PORT)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
