# WRO Route Planner

Plan a WRO RoboMission run on a photo of the competition mat, and get your
robot's code for it.

WRO RoboMission adds surprise rules on competition day, and teams then have
about two hours and very few practice runs to adapt. Eyeballing distances
and guessing angles wastes those runs. This planner replaces the guessing
with measurement: draw the route on the mat photo, constrain it like a CAD
sketch, and generate the exact moves and turns, so the robot goes where you
meant on the first try.

![The planner with a route on the 2026 mat](docs/assets/planner.png)

## Try it

- **Online:** <https://usergnalin.github.io/wro-route-planner/>
- **Offline:** [wro-planner.html](https://github.com/Usergnalin/wro-route-planner/releases/latest/download/wro-planner.html),
  the whole planner in one file. It runs from disk or a USB stick, with no
  internet and nothing to install, which matters at a competition venue.

## What it does

- **Sketch on the mat photo**: lines, curves (arcs and smooth corners),
  polylines and points, snapped to the mat's printed lines, which it finds
  in the photo for you.
- **Constraints**: lengths, angles, coincident, tangent, horizontal and
  vertical, solved live, so a 300 mm straight stays 300 mm.
- **Routes**: string geometry into moves (straight, curve, line trace, wall
  align), with turns worked out at every corner, triggers for your robot's
  actions, and segments.
- **Code for any robot library**: every line comes from templates and
  parameters you can edit, so the output can be Python, C++ or anything else.
- **Collision check**: your robot's body swept along the route, turns
  included, against the obstacles you mark, with optional drift.
- **Move times and Send to robot**, through a [robot bridge](https://usergnalin.github.io/wro-route-planner/docs/bridge/)
  you write for your own robot.
- **One project file** per plan, photo included; autosaves in Chrome and Edge.

## Documentation

**<https://usergnalin.github.io/wro-route-planner/docs/>**:

- a guide to using the planner;
- the robot bridge protocol, for connecting your own robot code;
- how the planner works inside.

## Development

No dependencies, no build step to run it: it's plain JavaScript, CSS and
HTML.

```bash
git clone https://github.com/Usergnalin/wro-route-planner
cd wro-route-planner
# open index.html in a browser
node tests/run.js      # the test suite (Node)
node build.js          # the one-file offline copy -> dist/wro-planner.html
```

The documentation is in [`docs/`](docs/) (MkDocs Material:
`pip install mkdocs-material`, then `mkdocs serve`). Changes are listed in
[CHANGES.md](CHANGES.md). AI agents working on the code: read
[AGENTS.md](AGENTS.md) first.

## Licence

[Apache 2.0](LICENSE).
