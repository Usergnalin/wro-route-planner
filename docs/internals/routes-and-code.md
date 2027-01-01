# Routes and code

## Actions

A route (`js/model/route.js`, `action.js`) is an ordered list of **actions**
(`route.actions`):

| Type | What |
|---|---|
| move | drive a piece of geometry (`entityId`), with a movement (`move`: forward, smooth, linetrace_dist, linetrace_junct, wall_align, teleport), `reverse`, `params` |
| turn | at a junction point: **auto** (kept in sync with the geometry by `RP.syncTurnActions`) or **fixed** (an angle the user typed) |
| checkpoint | a trigger: a named custom action (shown as "Trigger") |
| segment | a marker: a new segment starts here (name, visible, included) |

Moves only refer to geometry; the direction along each (`flip`) follows from
how they join (`RP.recomputeFlips`). The robot starts at the first move's
start, facing along it.

## Resolving

`RP.resolveRoute(route)` (`js/model/resolver.js`) checks the moves join up
and gives each one its ends in travel order, or an error saying where the
route breaks. `RP.resolveTimeline(route)` adds headings: each move's entry
and exit heading (a wall align exits square to its wall,
`RP.wallAlignTarget`), and each auto turn's next move.

## Steps

`RP.computeSteps(route)` (`js/output.js`) walks the timeline into steps:

- `forward`, `turn`, `smooth`, `linetrace`, `linetrace_junct`, `wall_align`,
  `checkpoint`, `teleport`;
- each with what its template needs (mm, degrees, radius...) and the
  `actionId` it came from, plus its `params`.

Excluded segments are dropped after the walk, so what's kept still has the
real headings.

## Code

`RP.renderStep` renders one step through its movement's template
(`js/model/params.js`: templates, built-ins, parameters and their defaults
in `RP.codeConfig`). `RP.generateCode(route)` adds the header and segment
comments.

`RP.generateCodeWithMap(route)` returns the same code and which action each
line came from: `{ code, actions: [{ line, id }] }`. The robot bridge client
(`js/ui/bridge.js`) sends both, so the bridge's times can be put back on the
actions.

## Simulation

`RP.simPoseTrack(route)` (`js/sim/pose.js`) turns the same timeline into a
dense list of robot poses, turns swept through. `js/sim/collision.js` places
the robot's body hull at each pose and tests it against the obstacle segments
(`RP.obstacleSegments()`), grouping hits into episodes. With drift, the hull
is inflated by the positional uncertainty, which wall aligns and line traces
reset.
