# Line detection — handoff note

Status: a plan. Nothing here is implemented yet. Written against `main` at
`28cab38` (2026-12-28). Once the work lands, fold what is still true into
CHANGES.md and delete this file.

## Goal

Find the black lines in the mat photo and offer them as geometry to snap
and constrain to, so the mat does not have to be traced by hand.

## Decide first: reference geometry, or ordinary geometry?

Recommended: detected lines are **reference geometry**. They cannot be
dragged, they can be snapped and constrained to, and a "Convert to normal
line" action makes an ordinary, editable copy of the ones you want to edit.

A photo gives positions, not design intent. Editable detected lines would
bring hundreds of degrees of freedom with nothing holding them.

## Do not copy how field walls are pinned

`RP.createFieldBoundary` (js/model/construction.js) pins its corners with
`fix` constraints. That is fine for four corners, but every pinned point
still adds 2 parameters and 2 equations. A detected mat could have
hundreds.

`RP.Sketch.solve` can already leave points out altogether: ids in
`opts.fixedPoints` are skipped by `RP.Sketch.buildIndex` and read as
constants, and constraints may still refer to them. Dragging uses this.

Median solve time after nudging one point: 20 drawn lines, plus N reference
lines that nothing is constrained to (node, cloud machine; compare the
columns, not the absolute times):

| N reference lines | `fix` constraints | left out via `fixedPoints` |
|---|---|---|
| 0 | 1.4 ms | 1.4 ms |
| 50 | 8.9 ms (n = 280) | 1.4 ms (n = 80) |
| 100 | 28 ms (n = 480) | 0.9 ms (n = 80) |
| 200 | 91 ms (n = 880) | 1.0 ms (n = 80) |
| 400 | 367 ms (n = 1680) | 2.1 ms (n = 80) |

The solution and DOF count were the same both ways. So the likely shape is
a persistent flag on reference points that `buildIndex` honours, rather
than every caller having to pass a list.

## Is more sparse work needed?

Already in `main` (`cad5058`): sparse LDLT from `RP.Sketch.SPARSE_MIN` = 80
parameters up. The Jacobian it is built from is still a dense m x n array
(`RP.LinAlg.zeroMatrix(m, n)` in `RP.Sketch.solve`, read by
`sparseNormal`), so assembling it still grows with m x n.

- Reference geometry left out of the solve: n does not grow with the number
  of detected lines, so probably no more sparse work. Measure first.
- Ordinary geometry: a sparse Jacobian is the first thing to look at.
  Profile before choosing; the rank computation is another candidate.

## Edge cases to decide and test

Solver and sketch
- **Drag components.** Dragging freezes `RP.Sketch.pointsOutsideComponent`.
  Two unrelated drawings constrained to the same reference line must not
  become one component, or dragging one solves both. Constants should not
  connect things.
- **Constraints between references only** can never be satisfied by moving
  anything. Refuse them when they are added, not as a conflict later.
- **Dragging, or typing a dimension onto, a reference line** must do nothing
  visible, or offer to convert it.
- **DOF count, "fully constrained" colouring and conflict messages** should
  ignore reference points.
- **Deleting a detected line that constraints refer to**: same rules as an
  ordinary line, one undo step.

Detection
- One thick line has two edges: return its centreline once, and keep the
  measured width (line following cares).
- A line broken by glare, folds, or game objects: merge collinear pieces
  within a gap, but do not bridge gaps that are printed on the mat.
- Duplicate and near-parallel results a few pixels apart.
- T, + and L junctions: ends should meet at one shared point.
- Curves: the sketch has smooth curves. Fit one or skip it; do not return a
  chain of tiny lines.
- Text, logos, coloured area borders and the mat's own edge are not lines
  to follow. Allow choosing which results to keep.
- Uneven light, shadows, perspective or slight rotation in the photo. Do
  not snap angles to 0 / 90 degrees silently.

App
- **Replacing the photo** (`RP.replacePhoto`) keeps geometry and scales the
  new photo to the old width. Old results may no longer match: keep them,
  and offer to detect again.
- **Detecting again** replaces lines that constraints and routes may use.
  Match new to old and keep ids where possible; never drop silently.
- **Work in project coordinates.** Geometry is in `RP.imgNaturalW` x
  `RP.imgNaturalH`, which is not the photo's pixel size after a replacement.
- **The muted photo** (Config > Appearance) is drawn over the photo, so read
  pixels from `RP.img`, not from the visible canvas.
- **Undo, autosave, old files.** One detection is one undo step. The results
  go in the project file, and files without them must still open. Check the
  cost of 80 undo snapshots with hundreds of extra lines.
- **Snapping and hit-testing** loop over every line. Check intersections in
  particular with several hundred lines, and that detected lines do not
  crowd out drawn ones. A visibility toggle or their own group would help.
- **Obstacles and wall align** must not treat a printed line as something
  the robot can hit.

## Constraints on the implementation

- No dependencies, no network, one HTML file that runs from disk (README).
- Detection can take a while on a full-size photo: do not freeze the page.
  Workers started from a separate file are unreliable from `file://`.
- Keep the detector a pure function (pixels in, lines out), so it can be
  tested in node with small synthetic images and no canvas.

## Suggested order

1. Reference points left out of the solve, with tests, no detection yet.
2. Detector as a pure function, with synthetic image tests.
3. Review screen: keep or discard, then add as one undo step.
4. Photo replacement and detecting again.

## Known bugs nearby

Found in an earlier review, when `main` was at `4f496e3`. Check whether they
are still there, and keep any fixes in separate commits:

- With the start marker away from the route and a line trace or wall align
  as the first move, the generated code has no drive to the route.
- Wall align rounds its exit heading to the nearest 90 degrees instead of
  using the wall's real angle (js/model/resolver.js).
