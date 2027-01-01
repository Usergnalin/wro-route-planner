# Protocol: `wro-route-bridge/1`

A bridge is an HTTP server speaking JSON. This page is everything the planner
expects from one. [Writing one](example.md) has a working example.

## Transport

- Plain HTTP with JSON bodies (`Content-Type: application/json`).
- Listen on `localhost` only, unless the user asks for more: anyone who can
  reach the port can run code through it.
- The planner page is usually on another origin (GitHub Pages, or a file), so
  answer CORS on every response:

        Access-Control-Allow-Origin: *
        Access-Control-Allow-Methods: GET, POST, OPTIONS
        Access-Control-Allow-Headers: Content-Type
        Access-Control-Allow-Private-Network: true

    The last one is Chrome's Private Network Access: a public page calling
    localhost asks first, with an `OPTIONS` request. Answer every `OPTIONS`
    with `204` and these headers.

- An https page may only call plain http on `localhost`. A bridge on another
  machine is reached through a tunnel (see [Robot bridge](index.md)).

## `GET /info`

What the bridge is and can do. The planner reads it on Connect, with a 3 s
timeout.

```json
{
  "protocol": "wro-route-bridge/1",
  "name": "Our robot (simulated)",
  "estimate": true,
  "deploy": true,
  "upload": false,
  "notes": "What its times can be trusted for, in a sentence."
}
```

| Field | |
|---|---|
| `protocol` | must be `wro-route-bridge/1`, or the planner won't use it |
| `name` | shown in Config and in tooltips |
| `estimate` | it answers `/estimate` |
| `deploy` | it answers `/deploy` (the Send to robot button appears) |
| `upload` | `/deploy` flashes the robot, not only builds; the planner says so before sending |
| `notes` | shown in Config next to the name |

## `GET /`

Optional: a connection test, for a person with a browser or `curl`. Ours
returns `/info` plus `"ok": true`, or a small status page when the request
`Accept`s HTML.

## `POST /estimate`

How long the route takes, per action.

**Request:**

```json
{
  "code": "bot.moveStraight(300, {.speed=2000});\nbot.turn(90, 0, {});\n...",
  "actions": [ { "line": 5, "id": 12 }, { "line": 6, "id": 13 } ]
}
```

- `code`: the generated code, exactly as in the Generated code panel.
- `actions`: which planner action each line of `code` came from. `line` counts
  from 1. Lines not listed (the header, segment comments) belong to no action.
  An action can own several lines; a template can render more than one.

**Answer:**

```json
{
  "ok": true,
  "total_ms": 7420.0,
  "actions": [
    { "id": 12, "ms": 930.0, "labels": ["straight 300"], "flags": [] },
    { "id": 13, "ms": 410.0, "labels": ["turn 90"], "flags": ["unchecked"] }
  ],
  "skipped": [ { "line": 9, "id": 14, "error": "expected ';' before ..." } ],
  "warnings": [ "The program returns with 2 moves not done yet ..." ]
}
```

| Field | |
|---|---|
| `ok` | false when there's no estimate; then `error` says why |
| `total_ms` | the whole route, shown in the route's status line |
| `actions[]` | per action id: `ms` (its time), `labels` (what it did, for the tooltip), `flags` |
| `skipped[]` | lines left out, e.g. they don't compile for the robot; `id` is the action they belong to; the rest is still timed |
| `warnings[]` | shown as ⚠ with the total, the text in its tooltip |
| `error` | with `ok: false`, shown instead of a total |

An action's time should be the time until the next action can start: for a
move, until it has finished (settled, or handed over to the next move).

Flags the planner knows:

| Flag | Shown | Means |
|---|---|---|
| `guess` | `~0.90 s` | depends on sensors (line follow to a junction, wall align) |
| `unchecked` | grey | the bridge's model for this kind of move isn't yet checked against the robot |
| `unfinished` | `—` when under 1 ms | it didn't finish (e.g. the program ended first) |

Other flags are shown in the tooltip as they are.

### Behaviour the planner relies on

- **Only the latest code counts.** The planner sends the route about 0.5 s
  after each change. If the route changes while an estimate is running, it
  aborts that request and sends the new code; an answer for old code is
  dropped. A bridge may also answer `{"ok": false, "superseded": true}` to an
  older request when a newer one has arrived.
- **Cache.** The same code is sent again often (undo, switching back). Answer
  it from a cache: it makes the planner feel instant.
- **Time.** The planner waits up to 120 s, but aim for well under a second or
  two; people iterate on routes quickly.
- **Don't fail the whole estimate** for a line you can't run: leave it out,
  list it in `skipped`, and time the rest.

## `POST /deploy`

Put the code on the robot.

**Request:** `{ "code": "..." }`

**Answer:**

```json
{ "ok": true, "uploaded": false, "message": "Written to src/main.cpp and built", "log": "..." }
```

- `message` (or `error` with `ok: false`) is shown to the user, with the last
  few lines of `log`.
- The planner asks the user before sending, and waits up to 10 minutes.
- If building fails, leave the robot program as it was.

## Errors

Any endpoint may answer `{ "ok": false, "error": "..." }`; the planner shows
the text. An HTTP error status or no answer shows as "not connected" (Connect)
or as no estimate.
