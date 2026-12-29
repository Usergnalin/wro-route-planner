# WRO RoboMission Route Planner

A single-page offline web app for planning and generating autonomous robot movement code from a photograph of the WRO competition mat.

> **Context:** Built for WRO RoboMission Senior 2026 — ["Mosaic Masters"](#what-is-wro-robomission-senior-2026).

---

## ⚠️ AI Agent Instructions — Version Control

> **This project is under Git version control.** If you are an AI agent working on this codebase, you **must** use the local Git repository for all changes. Do not make edits without tracking them.
>
> ### Required Workflow for AI Agents
>
> 1. **Before making changes:** run `git status` and `git diff` to understand the current state.
> 2. **For every logical change:** create a commit with a descriptive message.
>    ```bash
>    git add -A
>    git commit -m "<type>: <short description>"
>    ```
>    Use conventional commit types: `feat:`, `fix:`, `refactor:`, `docs:`, `style:`, `chore:`.
> 3. **After completing a task:** verify with `git log --oneline -5` that your commits are clean and well-described.
> 4. **Never force-push or rewrite history** unless explicitly instructed.
> 5. **Read `AUDIT.md`** before making changes — it documents known bugs and the intended fix order.
> 6. **Keep `CHANGES.md` updated** with a summary of what you changed and why.
>
> ### Example Commit Messages
>
> ```
> feat: add virtual robot footprint overlay to waypoints
> fix: prevent keydown hijack when focused in text inputs
> refactor: extract computeSteps as single source of truth
> docs: update README with usage quickstart
> ```

---

## Why This Exists

### The "Shotgunning" Problem

WRO RoboMission introduces **surprise rules** on competition day — an extra mission or modified constraints revealed only at the event. After the reveal, teams have limited time (typically 2 hours) and **very few practice runs** to adapt their robot code. The conventional approach of "eyeballing distances, guessing angles, running the robot, hoping it works" — shotgunning — wastes precious runs on mechanical errors instead of logic bugs.

This tool replaces estimation with **measured precision**: overlay a photo of the competition mat, calibrate a known distance, draw construction lines for reference points, and plan routes. The tool then generates the exact `move()` and `turn()` calls so the robot goes where you intend on the first attempt.

### Designed for Offline Use

The competition venue may not have internet access, so there is nothing to fetch and nothing to install.

**Use it online** at <https://usergnalin.github.io/wro-route-planner/>, or **download the one-file copy** - [wro-planner.html](https://github.com/Usergnalin/wro-route-planner/releases/latest/download/wro-planner.html) (also File → Download offline copy) - and open it from disk, no internet needed. Every push to `main` runs the tests and, if they pass, rebuilds that file onto the repo's **latest** release (`.github/workflows/release.yml`). File → the version line says which commit a copy was built from.

Working on the source, open `index.html` directly — it loads its modules as plain `<script src>` tags, so no server and no build step are needed.

To carry it around, run:

```bash
node build.js          # -> dist/wro-planner.html
```

That folds the stylesheet and every script — the icon set included — into **one self-contained ~700 KB HTML file** with no dependencies. Copy it to a USB stick, double-click it, and it works — no install, no admin rights, nothing for a school laptop's policy to block. `build.js` itself has no dependencies either; it is plain Node.

Projects are ordinary `.json` files — **File → Save Project** / **Open Project** — so they travel with you exactly as you'd expect: copy the file, copy the project. There is no in-browser project store to lose track of, and no size limit beyond what your filesystem has.

---

## What Is WRO RoboMission Senior 2026?

- **Theme:** "Robots Meet Culture" — **Mosaic Masters**
- **Objective:** Design and program a fully autonomous robot that helps restore a damaged mosaic. The robot transports tools, delivers building materials, and places coloured mosaic tiles on the competition field.
- **Key constraints:**
  - Fully autonomous — no remote control
  - Precision positioning is critical (tiles must be placed exactly)
  - Obstacles on the field, surroundings must be protected
  - A **surprise extra mission** is revealed at the International Final (October 8, 2026); local events may also have surprise rules
  - Robots are built from LEGO, typically programmed with EV3/SPIKE/Robot Inventor Python or block-based languages
- **Age group:** 14–19 (Senior)

---

## What This Tool Does

1. **Load a photo** of the WRO competition mat (drag-and-drop or file picker)
2. **Calibrate** by drawing a construction line on a known distance (e.g. the mat edge = 2362 mm) — establishes pixels-per-mm
3. **Draw construction lines** on reference points (mat corners, game object positions). Lines auto-label with mm lengths. Lines snap to each other's endpoints and intersections, with 90° angle snapping
4. **Create routes** — ordered sequences of waypoints drawn on the mat. Waypoints snap to construction-line features for precision. Midpoint insertion allows adding stops along existing legs
5. **Set robot config** — chassis dimensions, wheelbase, start position, and start heading
6. **Generate output:**
   - **Human-readable step-by-step instructions** (e.g. "Turn right 90°", "Forward 450 mm")
   - **Curves** — arcs and smooth corners are one sketch geometry (Curve tool): `ramp` 0 is an arc, above 0 the curvature eases in and out along raised-cosine ramps (no curvature jumps, so the robot can drive it exactly — the robot library's `bot.curve(angle, radius, {.ramp})` is the same shape). Shaped by its **corner points** (where its tangents meet) rather than a centre: one corner point for turns under 180°, two — split half way round — for U-turns and anything up to just under 360°, the edge between them being its middle tangent. Constrainable along its whole length; code gets `{angle}`, `{radius}` (tightest), `{ramp}`, `{reversed}`. Old arcs load as curves automatically
   - **Code template output** — one strict template per movement (forward, turn, curve, wall align, line traces, trigger), each with its own parameters (speed, acceleration, flags — whatever your robot API takes) whose values you set per action in Route mode
   - Total distance summary
7. **Save/Open** projects as `.json` files (mat image + routes + calibration + config, all in one)
8. **Full undo/redo** (80 levels) for all edits

---

## Architecture

```
wro-route-planner/
├── index.html          # Single-page app shell (toolbars, canvas, panels, overlays)
├── style.css           # All styling — dark theme as CSS tokens, menus, panels, dialog
├── js/
│   ├── core.js         # Global state (RP namespace), DOM refs, geometry helpers,
│   │                     coordinate transforms, snap system, undo/redo, zoom/pan, tool switching
│   ├── render.js       # Canvas rendering — construction lines, routes, waypoints,
│   │                     route arrows, snap indicator, drag previews, robot start marker
│   ├── routes.js       # Route CRUD — create, delete, add/insert/remove waypoints,
│   │                     UI sync (dropdown + sidebar list)
│   ├── output.js       # Instruction generation + code template output
│   │                     (single computeSteps() source for both)
│   ├── persist.js      # Project file contents, opening projects, replacing the photo
│   ├── autosave.js     # The file on disk: save, save as, autosave, unsaved-changes warning
│   ├── config.js       # Robot config panel, project-wide code settings, config migration
│   │                     prompt, recalibration
│   ├── events.js       # All mouse/touch/keyboard/button event handlers
│   ├── main.js         # Bootstrap — ResizeObserver, initial state, init call
│   ├── sketch/         # Geometry + constraint solver (no DOM)
│   ├── model/          # Construction layer, routes, actions, resolver,
│   │                     params.js (templates, parameters, rendering, migration)
│   ├── sim/            # Pose track and collision sweep (no DOM)
│   └── ui/
│       ├── icons.js    # Inlined Material Design Icons + RP.icon / setLabel / setEye / setTone
│       ├── chrome.js   # Click-to-open menus, dialog tabs, resizable bottom dock
│       ├── params-ui.js # Template editor, parameter tables, route-panel parameter rows
│       ├── sketch-ui.js, route-ui.js, sim-ui.js   # Mode panels
├── build.js            # Dependency-free build: inlines everything into
│                         dist/wro-planner.html for carrying around
├── AUDIT.md            # Detailed code audit with severity-ranked bugs (mostly resolved)
├── CHANGES.md          # Changelog: snap system rework + audit fix summary
├── BRIDGE.md           # Robot bridge protocol: route times + Send to robot
└── README.md           # This file
```

### Module Dependency Order (load order in `index.html`)

```
core.js → ui/icons.js → ui/chrome.js → sketch/* → render.js → routes.js → model/* → output.js
        → sim/* → persist.js → autosave.js → config.js → ui/sketch-ui, route-ui, params-ui, sim-ui → events.js → main.js
```

All modules extend the shared `window.RP` namespace. `core.js` initializes the namespace and global state; `main.js` kicks off the app.

### Key Design Decisions

- **Snap targets are construction lines only** — route waypoints and segments are NEVER snap targets. This keeps the planning precise: you mark reference features on the mat first, then snap routes to those references.
- **Single source of truth for instructions and code** — `RP.computeSteps(route)` produces an array of `{kind:'turn', deg, dirRight}` / `{kind:'forward', mm}` steps consumed by both the on-screen instructions and the code generator.
- **All state in one namespace** — `RP.lines`, `RP.routes`, `RP.calibration`, `RP.robotConfig`, `RP.codeConfig`. Undo/redo snapshots and restores the whole thing.
- **Canvas is DPR-aware** — renders at native device resolution for sharp lines on HiDPI screens.
- **Two sketch documents, not one sketch with a role tag** — the mat (field geometry, routes, obstacles) and the robot body are separate `RP.Sketch` instances in unrelated coordinate spaces. The solver treats a sketch as one system, so a robot drawn into the mat would join the mat's DOF count, could be constrained to mat geometry, and would be dragged around by mat edits — a body and the field it drives over have nothing to solve together. `RP.sketch` / `RP.constructionMeta` always point at the ACTIVE document and the other parks in `RP.documents`, so every existing reader works unchanged. Both share one `RP.calibration`, which is what makes the robot's footprint directly comparable to mat coordinates.
- **The robot's frame comes from a drawn line, not numbers** — one line in the robot document tagged `role:'drive'` fixes both the origin (its start point is the turning centre) and the facing (it points forwards). One entity rather than two, because an axle alone leaves "which way is forward?" unanswerable and it cannot be guessed from a body outline. `RP.robotFrame()` / `RP.robotFootprint()` read it out; the footprint is expressed once in robot-local coordinates so a sweep never recomputes it per pose. Which end is the nose is stored as metadata (`flipped`), not by reordering the line's points — swapping `p1`/`p2` on the entity would silently negate any angle constraint measured against it.
- **Everything is in exactly one group; there is no "ungrouped"** — a document always has a `Default` group, new geometry is filed into the *current* group without being asked, and old files migrate into `Default` on load. A second kind of membership that behaves differently would be a rule to carry in your head for no benefit.
- **Groups gate visibility in one place** — a group is a named bag of geometry with one switch, and hiding it is *exactly* hiding each member: invisible, unclickable, unsnappable. That works because the gate is applied once, in `rebuildLines`, where the `visible` field of the `RP.lines`/`smooths`/`points` view is computed — the ~20 consumers that already check `visible === false` (render, snap, hit tests, selection, the layer list) inherit it without knowing groups exist. Readers that name a document explicitly (`obstacleSegments`, `robotFootprint`) pass that document's own groups, since `RP.groups` follows the active document.
- **Route segments are derived from boundary markers** — a segment runs from its marker until the next one, so boundaries move with edits for free. A stored `{startAction, endAction}` pair would need mending every time an action was inserted or removed. The leading span is deliberately *not* given a marker: forcing one onto the head of every route would put a segment row in front of people who never asked for segments and rewrite every existing project's action list, so an unsegmented route has no markers and behaves exactly as it always did.
- **Segment headings are keyed off each step's owning segment, not off marker positions** — so a segment whose actions all emitted nothing (a route of pure junction turns, say) never gets a heading with no code under it, and an excluded segment takes its heading away with it.
- **Excluded segments are filtered AFTER the walk** — `computeSteps` still runs over the whole route, so an included segment's headings and distances are the real ones rather than what they would be if the excluded parts had never existed. Generated code says when it is partial, and states the assumed start pose when the kept part does not begin at the route's own start.
- **A break is shown, never fixed** — the planner reports where the route stops being continuous and how far apart the endpoints are, and stops there. Joining them is a constraint, and adding a constraint nobody asked for is exactly how a sketch acquires conflicts it takes an afternoon to unpick — so the fix stays in Sketch mode, where it is visible and undoable. `RP.routeBreaks()` reports EVERY break rather than stopping at the first, which is what `resolveRoute` does and is right for codegen and useless to a human.
- **Overlapping moves cycle on repeated clicks** — driving out and back along one line is two moves on one entity at identical distance, so nearest-wins alone could never select the second. `routeHitTest` gathers everything within a hair of the nearest and advances through them, the same way actions sharing a junction already did.
- **Geometry is inserted where it connects, not always appended** — `RP.bestInsertionFor` scores every slot in the route by how many of the two neighbouring junctions the geometry actually meets (2 = it bridges a gap exactly, 1 = it extends a chain, 0 = nothing touches) and inserts at the best one. Ties go to the latest slot, so drawing a route in order still appends. Appending blindly is only right while building a route front-to-back; editing one — which is what adapting to a surprise mission is — meant every mid-route addition landed disconnected and had to be dragged into place by hand.
- **Turn angles are never rounded away** — the robot integrates emitted angles into its own idea of its heading, so a dropped or rounded turn is a permanent error in that idea. Generated values carry `RP.CODE_DECIMALS` (3) decimal places, and a turn is only suppressed when it would print as zero at that precision (`RP.turnEpsilonDeg()`). The old 0.5° threshold meant typing 89.5° at a 90° corner silently discarded the 0.5° remainder while the planner still advanced its heading the full 90.
- **The simulator reads the timeline, not `computeSteps()`** — the obvious source for a pose track is the steps the robot actually executes, but a `linetrace_junct` step carries only a junction COUNT with no distance, so dead reckoning loses the robot at the first junction trace and every pose after it is fiction. `RP.resolveTimeline()` has real coordinates for every move, so `RP.simPoseTrack()` walks that instead and is exact by construction.
- **Turns in place are swept, not skipped** — a long robot pivoting in a tight corner is a real way to hit something, so rotations are sampled at `RP.SIM_TURN_DEG` just as straights are sampled at `RP.SIM_STEP_MM`.
- **The footprint is a convex hull** — a body drawn as loose lines is a point cloud with no reliable ordering, so the hull is the smallest polygon containing everything drawn. Conservative in the right direction: it can flag a collision a concave body would have squeezed past, but it can never miss one.
- **Uncertainty is a box in MAT axes, and is off by default** — dead-reckoning drift grows an axis-aligned uncertainty box with distance driven, and each move that re-references something the robot can actually sense collapses it onto the direction that move does NOT measure: a wall align fixes distance to the wall but not position along it; a line trace fixes lateral but not along-track; a junction trace fixes both. Mat axes rather than robot-local, because that is the frame the corrections live in. `driftPerMm` defaults to **0** on purpose — the rate is a property of one robot on one surface, and inventing a plausible default would silently inflate every collision warning on a guess.
- **Certain and possible collisions are counted separately** — a hit is `certain` if the body collides at its true size, and merely possible if only the drift-inflated envelope reaches it. Collapsing the two would let a real collision hide among speculative ones.
- **A wall align trusts the geometry, exactly like a line trace** — it says what the robot DOES at the end of a leg; it is not a reason to move where the leg ends. Nothing is auto-constrained, nothing is auto-deleted, and switching a move's mode never writes to the sketch. Draw the end point where the turning centre should come to rest; if you want it held off a wall by the body's overhang, apply a **Distance to line** constraint yourself, in the sketcher, where you can see it and it can be solved against everything else you drew. (This replaced an automatic `point_line_distance` that fought the user's own constraints and shifted geometry the moment a move changed mode. Projects made before it keep their constraints as ordinary geometry — nothing touches them on load.)
- **The robot's extents are measured from the drawn body** — `RP.robotExtentsMm()` is what the collision sweep uses, and it is reported in Config > General so the drive axis can be checked against the drawing.
- **The solver stops when iterating stops paying, not at a fixed tolerance** — `tol` is an absolute residual, but coordinates are not: a mat-sized sketch runs to six figures of pixels, where 1e-9 is finer than a double can represent, so a perfectly-solved sketch could never trip it and re-ran its whole iteration budget on every solve. `RP.Sketch.solve` therefore also exits when the residual is already under `conflictTol` and a further iteration cannot improve it by 10%, and caps the damped-retry search at `RP.Sketch.MAX_LM_RETRIES` (each retry is a full O(n³) factorisation, and damping only ever shrinks the step). Genuine conflicts are unaffected — the diminishing-returns exit only applies below `conflictTol`.
- **Endpoint tangency is FreeCAD's, oriented** — `smooth_tangent_at` is the signed angle between the line's own direction and the curve's direction at the end they share (towards the corner point next to it), locked to 0 or π when it is made (planegcs' `ConstraintAngleViaPoint`). "Corner point on the line" says the same thing but is just as satisfied by a line folded back over the curve, so drags could fold a line through zero length and call it solved; locked, a fold is an error of π. Corner points stay free to be put on lines by hand, which is how a U-turn's middle tangent is constrained.
- **Drags have priorities, like FreeCAD's** — the sketch's constraints always win, and the cursor is satisfied only as far as they allow. A drag is a session (`RP.Sketch.dragPoint` … `endDrag`) that remembers every line's length; soft rows, zero above the floor, resist any of them dropping below 10% of that. Free ends therefore stay put as they always did until a line gets short, and then get pushed ahead instead of the line collapsing to a point with no direction. An out-of-reach cursor becomes a soft target; a move that would break a curve (its corner points no longer making one) or swing one of its ends round, or turn a solvable sketch red is refused — dragging a corner point across the chord to make the curve turn the other way is allowed, and the point waits for the next mouse event. Geometry not connected to the dragged point is frozen, which is exact and keeps each move to the piece being dragged.
- **Every solve is guarded against collapse** — `RP.Sketch.solve` checks afterwards whether any line dropped below 10% of what it was, and if so redoes the solve with the same soft floors and then settles it exactly. Swinging a line a long way — making a steep tangent line horizontal — finds shrinking it the cheapest route otherwise. Hard constraints win the final pass, so a dimension that asks for a short line still gets one.
- **Auto-tangency seeds the geometry before constraining it** — `smooth_tangent_at` constrains an angle and says nothing about how long the line is, so the solver reaching tangency by swinging the far end changes the line's length as a side effect. `RP.seedTangentLine` (`js/model/construction.js`) rotates a freshly-drawn line about the curve end it joins first, setting the angle exactly and leaving the length alone. It is only a starting guess; the constraint still goes on afterwards and the solver still has the last word.
- **Code config is two tables** — `RP.CODE_CONFIG_FIELDS` (`js/core.js`) lists the project-wide fields (comment prefix, unit, true/false spelling) and `RP.MOVEMENTS` lists each movement's templates and built-ins. Defaults, old-save backfilling, the editor and codegen all walk these instead of naming fields by hand.
- **Parameters belong to a movement, not to the project** — the only reason for a shared parameter list would be one value used by many movements, but every movement's template is written by hand anyway, so a separate list would just be a second place to keep in sync. Per movement, Forward's `speed` and Turn's `speed` are simply two parameters with their own defaults, and renaming one can never break another movement's template.
- **Templates are strict** — the user's text, with each `{placeholder}` filled in and nothing added or removed: no commas, quoting or argument syntax is assumed, because every language and robot library spells those differently. An empty value fills in nothing. A placeholder that is neither a built-in nor a parameter of that movement is left in the output as typed and listed above the generated code, never silently dropped. `{{name}}` is a literal `{name}` (for a C++ brace initialiser); other braces are never placeholders.
- **Built-ins are measured and cannot be shadowed** — `{distance}`, `{angle}`, `{radius}`, `{reversed}`, `{expected_distance}` and `{name}` come from the drawing (or the trigger), and a parameter may not take those names: a typed "radius" would let the code disagree with the curve that was drawn. Junction count is an ordinary parameter, because the planner never used it.
- **A template's value is plain text; tokens are only how the editor shows it** — the editor serializes back to `{name}` text, and the one tokenizer (`RP.parseTemplate`) is shared by the editor and codegen, so the editor can never show a token the output would not fill in. The `{…}` being typed stays plain text until it is picked or left, because with an auto-closed brace `{s}` is already a complete placeholder after one letter.
- **The chrome follows Immich, the canvas does not** — panels, menus and controls take their colours from tokens in `style.css` (Immich's dark palette and `#adcbfa` accent), but canvas colours stay in `render.js`, chosen for legibility over a mat photo. Restyling the panels must never make a route harder to see.
- **JS never writes colours or widths** — a status line gets a meaning (`RP.setTone(el, 'bad')`), a row gets a class (`is-off`, `tone-warn`), and the stylesheet decides what that looks like. A caption that changes at runtime goes through `RP.setLabel(el, icon, text)`; setting `textContent` would wipe the icon.
- **Menus open on click, never on hover** — hover dropdowns opened whenever the pointer crossed the top bar on its way to the canvas, and could not be opened on a touch screen at all. An open menu swallows Escape in the capture phase, so closing it does not also clear the selection.

---

## Features

### Core Planning
- [x] Load competition mat photo (drag-and-drop or file picker)
- [x] Draw construction lines with auto-labeled mm lengths
- [x] Calibrate by drawing a line on a known distance
- [x] Recalibrate later using the longest existing construction line
- [x] Create named multi-waypoint routes
- [x] Insert waypoints by clicking route segment midpoints
- [x] **Named groups with a current group** — new geometry goes into whichever
      group is current, so filing costs nothing while drawing. The Geometry
      panel shows **a column per group**, side by side; the current one is the
      lighter column, marked with a pencil. Click a column's name to draw into
      it (double-click to rename), **+** at the end to add one, and drag rows
      between columns to move them (the whole selection if the row is in it).
      Picking geometry on the canvas scrolls its column to it. Drag the gap
      between Geometry and the panel beside it to share the width
      (double-click: half and half)
- [x] Right-click → **Add to "…"** files geometry into the current group in one
      click. If the right-clicked line is part of a multi-selection it moves the
      whole selection, so shift-clicking a dozen lines then filing them is still
      two clicks
- [x] One eye per group hides everything in it at once, completely: no
      rendering, no clicking, no snapping, and its obstacles stop colliding.
      Setting a hidden group current un-hides it, so the next line drawn cannot
      vanish as it is created. `Default` cannot be deleted; deleting any other
      group keeps its geometry and moves it to `Default`
- [x] **Route segments** — **✂ Split** starts a new segment at the selected
      action, so one segment ends exactly where the next begins. Each segment
      header carries two independent switches: an eye (draw it or not) and a
      checkbox (put it in the generated code or not) — seeing a section you are
      not currently running is ordinary, so the two are not tied together.
      Double-click to rename, ✕ removes a boundary and merges into the segment
      above. Segments are named when you split (and renameable after), and
      each one gets a `# Segment <name>` heading above its own lines in the
      generated code. Generating part of a route replaces commenting code
      out by hand
- [x] **Break diagnosis** — a broken route draws a red ⊗ on the canvas exactly
      where the chain snaps, with the gap in mm beside it, and a red
      **⚡ Route breaks here** row lands between the two moves in the action
      list. `0.0 mm · not joined` is the important one: endpoints at the same
      pixel with no coincident constraint look perfectly continuous and are
      not. The status line says how many breaks there are in total
- [x] Repeated clicks cycle through moves that overlap, so an out-and-back pair
      sharing one line is reachable
- [x] Action rows show each move's length, so a back-and-forth section reads
      `Straight · 400 mm` rather than three identical `Straight` rows
- [x] Clicking geometry in Route mode inserts it where it joins the route —
      bridging a gap lands it in the gap, extending the front lands it at the
      front, and sequential drawing still appends
- [x] Move waypoints and line endpoints by dragging (Select tool)
- [x] Delete waypoints via right-click
- [x] Show/hide individual routes
- [x] Show/hide individual construction lines, curves and points — from the
      geometry list or by right-clicking them. Hidden geometry is fully
      inert: it is not drawn, not snapped to, and not clickable, which is
      how you get a line out of the way when several overlap
- [x] Show/hide individual route moves too — independent of the
      construction line's own visibility, from the action list's eye
      icon, the move's detail panel, or right-clicking the move. Hiding a
      move is purely presentational (generated code is unaffected) and
      also frees the construction line underneath to render as a guide
      again, for when overlapping route lines fight for the cursor
- [x] Geometry list available in **both** Sketch and Route mode; clicking a
      row highlights that geometry on the canvas, and clicking geometry on
      the canvas (in Select, Constrain or Route mode) selects and scrolls
      to its row in return — the list and the canvas always agree
- [x] Hover to preview, click to select — in both the geometry list and the
      route action list, hovering a row highlights what that row points at
      on the canvas, so you can see what you are about to select and
      operate on before committing to it. Hover state is purely transient:
      never saved, never in undo history
- [x] Route move colour says which WAY the robot drives, not what kind of
      move it is: **blue forwards, orange backwards**, for straights and
      curves alike (line trace, wall align and teleport keep their own
      colours, since those are about what the move *does*)
- [x] Robot start position marker with heading arrow
- [x] Snap system: endpoints, intersections, 90° angle, along-line projection
- [x] Ctrl to temporarily disable snap
- [x] Zoom (scroll/pinch/+/-/ctrl+wheel) and pan (drag/arrow keys)
- [x] FreeCAD-style drawing: with no tool picked you're in the default
      mode - click / shift-click to select, drag any point (snapping),
      drag empty space to pan, constrain with the hotkeys or buttons,
      Delete removes. Line, Curve, Point and **Polyline** are one-shot:
      draw one and you're back, with it selected. Polyline: click point
      after point, M switches straight / curve (tangent where they meet),
      right-click / Esc / Enter / double-click ends it, the first point
      closes it
- [x] **Detect mat lines** — finds the mat's printed lines in the photo and adds them as fixed reference lines ("Mat lines" group) to snap and constrain to: centrelines with widths, junctions joined, gaps bridged, text and curves left out; review and leave lines out before adding; detecting again keeps the ones found again. Reference lines are left out of the solve, so hundreds cost nothing; right-click → Convert to normal line to edit one
- [x] Mute the mat photo (saturation, contrast, brightness in Config > Appearance) so geometry stands out; **O** flips to the original
- [x] Config dialog: **General** (robot start pose, drift, autosave), **Appearance** (badges, values, tabs, and every canvas colour as a hex code with a swatch), **Code & parameters** (Output page, then one page per movement)
- [x] Less clutter: in Config > Appearance, **Badges** and **Values** each
      show Always, On hover or On select (saved with the project); every
      line and curve has a small tab at its middle / apex, and tabs that
      would overlap slide apart, so overlapping geometry can still be
      hovered and clicked
- [x] FreeCAD-style merged constraints — one **Coincident** button (`C`)
      joins two points, pins a point to a line, or pins a point to a curve;
      one **Dimension** button (`D`) sets a line's length, the gap between
      two points, a point's distance to a line, a curve's radius, or the
      angle between two lines; the `A` hotkey applies Horizontal or
      Vertical, whichever the selected line is already closer to. Which
      one you get is decided by what's selected. The solver and the saved
      file still store the specific constraint — only the button/key is
      shared
- [x] Ranges instead of set values — any constraint with a number
      (length, distance, distance to a line, angle, curve radius) can hold
      it within a range instead (`min`–`max`, or just "at least" / "at
      most"). Inside the range it removes no freedom, so you can drag to
      try a route out and it stops at the limits. Set in the value dialog
      (our own, with a **Set value / Range** switch; double-click a
      dimension on the canvas to change it) or the Selected Constraint
      panel. In the solver a range is the constraint's own residual
      measured against the nearer limit, zero inside
      (`RP.Sketch.rangedDef`), and it does not count as redundant
- [x] Fit-to-view

### Output
- [x] Step-by-step turn/forward instructions
- [x] Auto-generated code with customizable templates
- [x] One strict template per movement (turns have optional pivot-left /
      pivot-right variants that fall back to the plain turn)
- [x] Built-in placeholders measured from the drawing: `{distance}`,
      `{angle}`, `{radius}`, `{reversed}`, `{name}`, `{expected_distance}`
      (wall align — the leg length as drawn, so a real robot can slow down
      on approach instead of driving blind)
- [x] **Parameters per movement** — number, text, true/false or choice, each
      with a default (empty = fill in nothing). Created, renamed, retyped and
      deleted next to the template; renaming rewrites the template and every
      action's value
- [x] **Postman-style template editor** — type `{` for a list of that
      movement's built-ins and parameters, narrowed as you type; Tab/Enter
      inserts a token, and a new name can be created straight from the list
- [x] True/false spelled per project: `True/False`, `true/false`, `1/0`,
      `TRUE/FALSE`
- [x] Configurable: comment prefix, output unit
- [x] 3 decimal places on every emitted distance and angle, and residual turns
      emitted rather than rounded away — so the angles the robot integrates
      always sum to the geometry they came from
- [x] Parameter values per action in Route mode — the default shows as grey
      text, a value you type wins, and one click resets it. True/false is a
      two-button toggle, choices a dropdown. The action list shows the values
      an action set itself
- [x] Unknown placeholders are listed above the generated code; click one to
      jump to that movement's template
- [x] Unit conversion (mm, cm, m, in)
- [x] One-click copy (Instructions / Code)
- [x] Total distance summary

### Persistence
- [x] Save/Open projects as `.json` files (includes image, routes, calibration, config)
- [x] **Autosave to the same file** in Chrome and Edge, once saved or opened (Ctrl+S); other
      browsers download a copy. Can be turned off per project in Config > General. Warns before leaving with unsaved changes
- [x] **Replace the mat photo** without losing the project (open or drop an image)
- [x] Undo/Redo (80 levels, covers all mutations)

### UX
- [x] Dark theme modelled on Immich, with every colour a CSS token in `style.css`
- [x] Inlined SVG icons (Material Design Icons) — identical on every OS, no network
- [x] Click-to-open File menu; tools live once, in the left sidebar
- [x] Status bar under the canvas (tool, snap, hover/click position, counts, solver state, scale)
- [x] Right sidebar shows only what is selected, as cards
- [x] Collapsible bottom panels (Geometry / Constraints / Generated code) in a dock
      whose height is dragged from its top edge
- [x] Robot & Code dialog split into Robot / Code & parameters tabs
- [x] Snap indicator crosshair
- [x] Construction line drawing preview
- [x] Route continuation magnet circle on last waypoint
- [x] Keyboard shortcuts: Ctrl+Z/Y, Escape, arrow keys, +/-, F
- [x] The arrow keys are reserved for panning in every tool — no
      constraint shortcut may claim them, so navigation never depends on
      which tool happens to be active. This is also what freed up WASD
      to match FreeCAD's own constraint letters. Constraint keys
      (Constrain tool only): `C` coincident, `D` dimension, `A`
      horizontal-or-vertical (picks whichever the selected line is
      closer to), `H`/`V` horizontal/vertical directly, `N` angle,
      `T` tangent, `E` equal, `L` lock
- [x] Touch support (pan, pinch-zoom)
- [x] No keyboard hijacking when focused in text inputs
- [x] Live preview of code template changes

### Robot Config
- [x] Robot body drawn as its own sketch document (Sketch mode → Robot), with the
      full constraint tools. Right-click a line to make it the drive axis; select
      it for a panel showing the turning centre, reach ahead/behind and body size,
      with **⇄ Reverse forward direction** to swap which end is the nose
- [x] Body reach ahead/behind/either side of the turning centre measured from the
      drawing and reported in Config > General — it is what the collision sweep uses
- [x] Obstacles: the mat's **Obstacles** group (always there, like Default).
      Whatever is in it is an obstacle — drag geometry into its column, or make
      it the current group and right-click → Add to "Obstacles". Rendered red, collected by `RP.obstacleSegments()` for
      the simulator
- [x] **Positional uncertainty** — set Drift (mm per mm driven) in Config > General and
      the swept body grows as the robot dead-reckons, shrinking again at each wall
      align (normal axis), line trace (lateral) and junction trace (both). Hits
      only the drifted envelope reaches are listed as "possible" in amber with a
      dashed envelope on canvas, separately counted from certain ones
- [x] **Collision simulation** (Route mode) — the robot body is swept along the
      whole route, turns in place included, and every contact with an obstacle
      is reported in a Simulation panel with how far into the route it happens
      and which obstacle it is. Click a warning to select the move it happened
      on; hover to highlight it on the canvas. Warnings only — nothing is
      blocked. Recomputed on edit (~15ms on a 100-action route), never on render
- [x] Start position placement (click on map)
- [x] Start heading drag-to-set
- [x] Visual start marker on canvas with heading line

### Code Quality
- [x] Undo/redo deep-clone safety (no shared references)
- [x] Calibration prompt cancel properly resets state
- [x] Route name/id off-by-one fixed
- [x] Input validation on numeric fields
- [x] All JS files pass `node --check`

### Robot bridge

Connect a robot bridge (Config > General > Robot bridge) and every action in
the route list shows how long it takes, from your robot's own code, a moment
after each change; Send to robot puts the code on the robot. The protocol is
in [BRIDGE.md](./BRIDGE.md).

---

## TODO / Future Improvements

### High Priority
- [ ] **Virtual robot footprint overlay** — show robot chassis rect at waypoints to visualize clearance and avoid obstacle collisions
- [ ] **WRO scoring calculator** — integrate WRO 2026 scoring rules to estimate score from planned routes (which tiles picked, which delivered, time estimate)
- [ ] **Multi-route code merge** — generate a single combined program from multiple routes (e.g. "Route 1: collect tools, Route 2: place tiles, Route 3: return home")
- [ ] **Angle tolerance / rounding** — option to snap turn angles to common values (45°, 90°, 180°) for robots with limited turn precision
- [ ] **Waypoint labels** — allow naming waypoints (e.g. "Pick up red tile", "Drop zone A") and include them as inline comments in generated code
- [ ] **Route sequence ordering** — define execution order of routes and whether they chain (robot ends route A at position that becomes start of route B)

### Medium Priority
- [ ] **L/R turn convention toggle** — invert turn direction for mats photographed upside-down or mirrored
- [ ] **Grid overlay** — optional grid aligned with construction lines, useful for scoring-zone visualization
- [ ] **Distance measurement tool** — click two points anywhere to see the mm distance without drawing a permanent line
- [ ] **Route duplication** — clone a route as a starting point for a variation
- [ ] **Export to specific robot formats** — EV3 Python, SPIKE Prime Python, Robot Inventor Python, LEGO block code (via comment-annotated pseudocode)
- [ ] **Undo history browser** — see what each undo step will revert
- [ ] **Two-finger pan on touch devices** — currently only pinch-zoom and single-finger pan

### Polish / Low Priority
- [ ] Replace native `prompt()`/`alert()`/`confirm()` with in-app styled modals
- [ ] Magic number constants consolidation (screen-distance thresholds, snap radius, etc.)
- [ ] Arrow-key navigation inside menus (they open on click / Enter and close on Escape, but items are reached with Tab)
- [ ] Print-friendly route card layout
- [ ] Dark/light theme toggle
- [ ] `package.json` with ESLint/Prettier for code quality enforcement
- [ ] `<script defer>` on all JS loads for non-blocking parse
- [ ] Inline `onclick` handlers migrated to `addEventListener`

### Consideration / Discussion Needed
- [ ] **Route time estimation** — using robot speed + turn rate to estimate execution time (useful for the 2-minute match limit)
- [ ] **Line-following segments** — support line-follow mode (not just odometry) as a segment type, since WRO mats have guide lines
- [ ] **Obstacle zones** — define "keep-out" rectangles/circles that routes must not intersect, with visual warnings
- [ ] **Distance vs. encoder counts** — direct encoder tick output for robots that use raw encoder values instead of mm

---

## Usage Quickstart

### For a Human
1. Open `index.html` in a modern browser — or `node build.js` and open `dist/wro-planner.html`, which is the same app in one portable file. No server needed either way.
2. **File** → **Open Image** → load your mat photo.
3. Select the **📏 Construction Line** tool.
4. Drag to draw a line on a known distance (e.g. the full width of the mat, which is 2362 mm for a standard WRO mat). Enter the known mm value when prompted. This calibrates the image.
5. Draw more construction lines on reference points (mat borders, game object positions).
6. Switch to **📍 Route** tool. Click near the last waypoint dot and drag to extend the route. Waypoints snap to your construction lines.
7. Click **🤖 Robot Config** to set chassis dimensions, start position, and heading.
8. Read the turn-by-turn instructions and copy the generated code from the **📋 Instructions** panel at the bottom.
9. Save your work: **Ctrl+S**. In Chrome and Edge it autosaves to that file from then on.

### For an AI Agent
1. This is a browser-based offline tool. You can inspect the codebase (see [Architecture](#architecture) above) and the [AUDIT.md](./AUDIT.md) for known issues.
2. All state lives in `window.RP`. You can programmatically drive it via browser console or a headless test harness.
3. Key state objects: `RP.lines[]`, `RP.routes[]`, `RP.calibration`, `RP.robotConfig`, `RP.codeConfig`.
4. Programmatic entry points: `RP.computeSteps(route)`, `RP.generateCode(route)`, `RP.createRoute(name)`, `RP.addWaypoint(x, y)`, `RP.pushHistory()`, `RP.loadImageFromDataUrl(dataUrl)`.
5. The generated code is template-driven via `RP.codeConfig` — you can modify templates to target any programming language or robot platform.

---

## Technical Notes

- **Zero dependencies** — no npm, no bundler, no CDN. Pure vanilla JS, CSS, and HTML.
- **Projects persist as `.json` files** — no browser storage, no size quota. **File → Save Project** / **Open Project**.
- **Canvas rendering** scales everything by `1/RP.scale` so visual elements stay constant pixel size regardless of zoom.
- **Snap priority:** construction-line endpoint/intersection → 90° angle from anchor → perpendicular projection onto construction line.
- **Undo/redo** snapshots all state with `JSON.parse(JSON.stringify(...))` deep clones — safe from reference-sharing bugs.
- **Unit conversion** uses a lookup table: `{ mm: 1, cm: 10, m: 1000, in: 25.4 }`. Unknown units treated as mm.
