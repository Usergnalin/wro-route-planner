# Architecture

The planner is one page of plain JavaScript, CSS and HTML, with no
dependencies, no build step to run it, and no server. Open `index.html` and
it runs; `build.js` also inlines everything into one file for the offline
copy.

## The `RP` namespace

Every script adds to one global object, `window.RP`. State lives on it too
(`RP.lines`, `RP.routes`, `RP.sketch`, `RP.codeConfig`...), so the browser
console or a test can drive anything. Scripts are plain `<script>` tags,
loaded in dependency order; each file's header comment says what it is for.

## Files, in load order

| Area | Files |
|---|---|
| Core | `js/core.js`: state, DOM references, geometry helpers, snapping, undo / redo, zoom and pan, colour and constant tables |
| Chrome | `js/ui/icons.js` (inlined icons), `js/ui/chrome.js` (menus, dialog tabs, dock and side-bar resizing) |
| Sketch | `js/sketch/linalg.js`, `sketch.js`, `constraints.js`, `smooth.js`, `solver.js`: the constraint geometry ([Sketch and solver](sketch-solver.md)) |
| Drawing | `js/render.js`: the canvas |
| Geometry panel | `js/routes.js`: the group columns, rows and their drag and drop |
| Model | `js/model/construction.js` (what geometry means: groups, roles, obstacles, reference lines), `route.js`, `action.js`, `resolver.js`, `params.js` ([Routes and code](routes-and-code.md)) |
| Vision | `js/vision/line-detect.js`, `start-area.js`: finding mat lines and the start area in the photo (run in a worker) |
| Output | `js/output.js`: code generation |
| Simulation | `js/sim/pose.js` (the route as robot poses), `collision.js` (sweeping the body) |
| Files | `js/persist.js` (project contents, opening), `js/autosave.js` (the file on disk) |
| UI | `js/config.js` and `js/ui/*.js`: Sketch and Route mode panels, dialogs, the colour picker, progress bar, line review, insert previews, the robot bridge client, hotkeys |
| Wiring | `js/events.js` (mouse, keyboard, buttons), `js/main.js` (start-up) |

## Two documents

A project has two drawings, each its own sketch with its own geometry and
groups:

- the **mat** (`RP.DOC_MAT`): the field, route geometry, obstacles;
- the **robot** (`RP.DOC_ROBOT`): the robot's body and drive axis.

`RP.getDoc(id)` returns one; the active one is mirrored into `RP.sketch`,
`RP.constructionMeta` and `RP.groups`.

## Data flow

1. **Sketch.** Entities and constraints in `RP.sketch`; the solver moves
   points until every constraint holds. `RP.constructionMeta` says what each
   entity is (role, group, visibility).
2. **Views.** `RP.rebuildLines()` turns the solved sketch into `RP.lines`,
   `RP.smooths` and `RP.points`: flat, drawable views.
3. **Route.** A route is an ordered list of actions that *refer to* geometry
   by id. The resolver walks it against the solved sketch.
4. **Steps.** `RP.computeSteps(route)` turns the walk into steps (forward,
   turn, curve, line trace...), each tagged with its action id.
5. **Output.** Steps are rendered through the movement templates into code;
   the pose track and collision sweep use the same walk.

## Rules the code keeps

- **No browser storage.** Everything is in the project file; a test fails if
  `localStorage` is used.
- **Undo** snapshots the whole state (`RP.pushHistory(label)` before a change,
  `RP.undo()` / `RP.redo()`).
- **Sketch mode shows sketch information** (solver status, constraints);
  route information (move colours, times) only appears in Route mode.
