# AGENTS.md

Instructions for AI agents working on this repository. People visiting the
repo want [README.md](README.md); how the planner works is in
[`docs/internals/`](docs/internals/architecture.md).

## Version control

This project is under Git. Track every change.

1. **Before changing anything:** `git status` and `git diff`, to see the
   current state.
2. **Branches:** features and larger changes go on a branch
   (`feat/...`, `fix/...`, `docs/...`), merged into `main` when the owner
   approves. Small fixes may go straight to `main`.
3. **One commit per logical change**, with a conventional message:
   `feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`, with a scope
   where it helps (`feat(route): ...`).
4. **Never force-push or rewrite history** unless explicitly told to.
5. **After a task:** `git log --oneline -5` to check the commits are clean.
6. **Keep [CHANGES.md](CHANGES.md) up to date**: a new entry at the top for
   every change, saying what changed and why, and which tests cover it.

## Rules the code keeps

- **No dependencies.** Plain JavaScript, CSS and HTML; no npm, no bundler, no
  CDN. It must keep working from a file opened from disk.
- **No browser storage.** No `localStorage`, `sessionStorage` or IndexedDB:
  `tests/boot.js` fails if they're used. Settings go in the project file
  (`RP.projectData()` in `js/persist.js`, read back in `RP.openProject`).
- **Match the surrounding code**: `var`, function expressions on `RP`,
  comments that explain why in plain words, at the density of the file
  you're in. Each file starts with a header comment saying what it is for;
  keep it true.
- **Sketch mode shows sketch information only** (solver status colours,
  constraints, groups); route information (move colours, times) appears only
  in Route mode.
- **Undo:** call `RP.pushHistory('What it was')` before a user-visible change,
  so it is one undo step.
- **Dialogs:** use the app's own (`RP.showMessage`, `RP.askConfirm`,
  `RP.askText`, `RP.openChoiceDialog`), never `alert` / `confirm` / `prompt`.

## Testing

- `node tests/run.js` must pass. It runs every suite in `tests/` in Node on a
  fake DOM (`tests/harness.js`); a suite that exits without its `PASS` line
  counts as failed.
- Add tests with every feature or fix, in the suite for that area (or a new
  one, added to `tests/run.js`).
- Generated-code baselines are in `tests/expected/`; `node tests/golden.js
  --update` re-captures them; review the diff, it's the point of them.
- Check UI changes in a real browser. Playwright with Chromium
  (`executablePath: /usr/bin/chromium` in this environment) works well: open
  `index.html`, open a project with `RP.openProject(new File([text], 'p.json'))`,
  then click and screenshot.

## Documentation

The documentation site is built from [`docs/`](docs/) with MkDocs Material
(`mkdocs.yml`). When behaviour changes, update the page that describes it:

- `docs/guide/`: how to use the planner;
- `docs/bridge/`: the robot bridge protocol, for people writing bridges.
  Keep it in step with `js/ui/bridge.js`;
- `docs/internals/`: how the code works.

`mkdocs build --strict` must pass (no broken links or missing files).

## Release

On every push to `main`:

- `.github/workflows/release.yml` runs the tests and puts the one-file build
  (`node build.js` → `dist/wro-planner.html`) on the `latest` release: the
  offline download.
- `.github/workflows/pages.yml` publishes the planner (`index.html`,
  `style.css`, `js/`) at <https://usergnalin.github.io/wro-route-planner/>
  and the docs under `/docs/`.

Browsers may cache the online planner for up to 10 minutes after a deploy
(a hard reload gets the new one).

## Code map

All state and functions live on `window.RP`. Scripts load in `index.html`'s
order; see [Architecture](docs/internals/architecture.md).

| Where | What |
|---|---|
| `js/core.js` | state, geometry, snapping, undo, colour and config tables |
| `js/sketch/` | entities, constraints, the Levenberg–Marquardt solver |
| `js/model/` | construction meaning (groups, roles), routes and actions, the resolver, parameters |
| `js/output.js` | steps and code generation |
| `js/sim/` | pose track and collision sweep |
| `js/persist.js`, `js/autosave.js` | project file contents, saving and opening |
| `js/ui/` | panels, dialogs, pickers, the bridge client, hotkeys |
| `js/events.js`, `js/main.js` | input handling, start-up |

Entry points that are handy from the console or a test:

- `RP.openProject(file)`, `RP.projectData()`, `RP.projectText()`;
- `RP.getActiveRoute()`, `RP.resolveRoute(route)`,
  `RP.resolveTimeline(route)`, `RP.computeSteps(route)`;
- `RP.generateCode(route)`, `RP.generateCodeWithMap(route)`;
- `RP.addConstructionLine(x1, y1, x2, y2)`, `RP.Sketch.addConstraint(sk, type, refs)`,
  `RP.solveSketch()`;
- `RP.addMove(routeId, entityId, opts)`, `RP.setEditMode('sketch' | 'route')`;
- `RP.pushHistory(label)`, `RP.undo()`, `RP.redo()`.

## Known issues

- Start-area detection doesn't find the start area on the 2022 mats or the
  2023 Elementary / Junior mats (a different design).
