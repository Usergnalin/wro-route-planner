# Robot bridge

A robot bridge is a small program that runs next to your robot's code and
lets the planner ask it two things:

- **How long does this route take?** It runs the generated code however it
  can - ideally on your robot library itself, with the motors simulated - and
  says how long each action takes. The planner shows the times next to the
  actions in the route list and the total under the route, a moment after
  every change.
- **Put this on the robot.** "Send to robot" (code panel) hands it the code,
  and it puts it into your robot program and builds or uploads it.

The planner knows nothing about your robot; everything robot-specific lives
in the bridge. Set its address in Config > General > Robot bridge (saved
with the project). Without one, nothing changes.

The bridge for the WRO2027 robot is `tools/bridge.py` in that repo (lib/Bot
compiled for the PC on simulated motors, `tools/sim`).

## Protocol: `wro-route-bridge/1`

HTTP + JSON. The planner's page can be on another site (GitHub Pages) or a
file, so the bridge must answer CORS:

    Access-Control-Allow-Origin: *
    Access-Control-Allow-Methods: GET, POST, OPTIONS
    Access-Control-Allow-Headers: Content-Type
    Access-Control-Allow-Private-Network: true      (Chrome, page -> localhost)

and an `OPTIONS` request with 204. Listen on localhost only.

The planner online is https, and browsers only let an https page call plain
http on `localhost`. For a bridge on another machine, tunnel it so it is
localhost here: `ssh -L 8340:localhost:8340 thatmachine`.

### `GET /info`

```json
{ "protocol": "wro-route-bridge/1", "name": "Our robot (simulated)",
  "estimate": true, "deploy": true, "upload": false,
  "notes": "What its times can be trusted for, in a sentence." }
```

`estimate` / `deploy`: what it can do. `upload`: whether `/deploy` flashes
the robot (the planner says so before sending).

### `POST /estimate`

```json
{ "code": "<the generated code>",
  "actions": [ { "line": 7, "id": 12 }, { "line": 8, "id": 13 } ] }
```

`actions` says which planner action each line of `code` came from (lines
count from 1). The bridge times the code and gives each action the time of
whatever its lines did:

```json
{ "ok": true, "total_ms": 7420.0,
  "actions": [ { "id": 12, "ms": 930.0, "labels": ["curve 50 r1174"], "flags": ["unchecked"] } ],
  "skipped": [ { "line": 9, "id": 14, "error": "doesn't compile: ..." } ],
  "warnings": [ "The program returns with 2 moves not done yet ..." ] }
```

- `flags` per action: `guess` (depends on sensors - shown as `~0.9 s`),
  `unchecked` (not yet compared with the real robot), `unfinished` (didn't
  finish).
- `skipped`: lines left out (they don't build); the rest is still timed.
- `warnings`: shown with the total.
- On failure: `{ "ok": false, "error": "..." }`.

The planner only ever shows the answer for the code as it is now: when the
route changes while an estimate runs, the old answer is dropped (and its
request aborted). Answering the same code again from a cache is encouraged.

### `POST /deploy`

```json
{ "code": "<the generated code>" }
```

```json
{ "ok": true, "uploaded": false, "message": "Written to src/main.cpp and built", "log": "..." }
```

The planner asks first, shows `message` (or `error`) and the end of `log`.
A bridge should leave the robot program as it was when the build fails.
