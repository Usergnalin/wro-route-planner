# Sketch and solver

## Entities

`RP.sketch` (`js/sketch/sketch.js`) holds entities by id:

- **point**: `x`, `y`; `locked` points (reference geometry) never move.
- **line**: two point ids.
- **smooth** (`js/sketch/smooth.js`): a curve. An arc, or a smooth corner
  with raised-cosine curvature ramps, defined by its two ends and one or two
  corner points. `ramp` is the share of the turn in the ramps.

## Constraints

Registered in `js/sketch/constraints.js` and `smooth.js`, each a residual
function of the points it touches:

`coincident`, `point_on_line`, `point_on_smooth`, `distance`,
`point_line_distance`, `smooth_radius`, `angle`, `horizontal`, `vertical`,
`fix`, `equal`, `smooth_equal`, `smooth_tangent`, `smooth_tangent_at`.

The UI merges some under one button ([Sketch mode](../guide/sketch.md)):
Dimension picks `distance`, `point_line_distance`, `smooth_radius` or
`angle` from the selection, and so on (`RP.CONSTRAINT_MERGED` in
`js/ui/sketch-ui.js`). Dimensions can be a value or a range.

## The solver

`js/sketch/solver.js` is Levenberg–Marquardt over all free point
coordinates:

- it minimises the sum of squared residuals, with the Jacobian built from
  each constraint's derivatives;
- λ starts tiny (`RP.Sketch.LM_LAMBDA0 = 1e-12`) and grows ×10 per rejected
  step, so well-posed sketches converge in a few Gauss–Newton-like steps;
- from `RP.Sketch.SPARSE_MIN` (80) unknowns up, the normal equations are
  solved with a sparse LDLᵀ factorisation (`RP.LinAlg.sparse*`), with its
  symbolic analysis cached between solves, so a mat with hundreds of lines
  stays interactive;
- the degrees of freedom left (the status line's "5 DOF") come from the
  Jacobian's rank, computed sparsely too.

Dragging a point (`RP.Sketch.dragPoint`) slides it as far towards the
cursor as the constraints allow: the motion is projected onto the directions
the sketch permits, solved exactly there, and repeated as those directions
turn. The rest of the sketch follows.

## Status

`RP.solveSketch()` solves and records the result: under-constrained (DOF >
0), fully constrained, redundant (constraints that add nothing), or
conflicting (they can't all hold). Geometry is coloured by it in Sketch mode.
