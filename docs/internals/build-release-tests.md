# Build, release, tests

## Running it

Open `index.html` in a browser. Nothing else is needed.

## The offline copy

`node build.js` inlines the stylesheet and every script (in `index.html`'s
order) into `dist/wro-planner.html`, with the commit and date as
`window.RP_BUILD` (shown in the File menu).

## Tests

    node tests/run.js

runs every suite in `tests/` in Node, loading the app's scripts into a VM
context with a fake DOM (`tests/harness.js`). A suite that exits without its
`PASS` line counts as failed. Among them:

- `boot.js`: every script loads, in order; no browser storage;
- sketch, constraints, solver (dense and sparse), curves, polyline;
- routes, actions, route mode UI, insert previews, segments;
- simulation and collisions; field walls and wall align;
- line and start-area detection (against real mats);
- autosave and project files; the robot bridge client; colours; hotkeys;
- `golden.js`: generated code against saved baselines in `tests/expected/`
  (`node tests/golden.js --update` re-captures them; review the diff);
- `build.js`: the one-file build works.

## Release

On every push to `main`, GitHub Actions:

- **Build and release** (`.github/workflows/release.yml`): runs the tests,
  builds `dist/wro-planner.html` and puts it on the `latest` release, which
  is what **File > Download offline copy** links to. Failing tests publish
  nothing.
- **Pages** (`.github/workflows/pages.yml`): publishes the planner itself
  (`index.html`, `style.css`, `js/`) at the site's root and this
  documentation, built with MkDocs Material, under `/docs/`.

Build the docs locally with `pip install mkdocs-material` and
`mkdocs serve` (or `mkdocs build --strict`).
