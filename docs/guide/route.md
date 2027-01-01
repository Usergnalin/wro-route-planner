# Route mode

Route mode (**2**, or **Route** at the top) turns the geometry into a route:
a list of **actions** the robot carries out in order. It only refers to the
geometry; nothing you do here changes the sketch.

![The route list with times from a robot bridge](../assets/route-list.png){ width="260" align=right }

## Building the route

Click the lines and curves the robot should drive. Each becomes a **move**,
added where it connects to the route. The direction along each piece follows
from how they join: every move starts where the one before it ended.
**Reverse** (under the list) walks the whole route the other way.

The robot starts where the first move starts, facing along it.

At every corner the planner adds a **turn** to face the next move. Turns
that turn nothing aren't shown in the list.

If two moves don't meet, the route has a **break**: a red ring on the
canvas and a "Route breaks here" row in the list, with the gap. Join the two
ends in Sketch mode to close it. A break in the same spot with a gap of 0 mm
means the ends touch but aren't joined by a constraint.

## The action list

The left sidebar lists the route: moves (with their tool's icon, number and
length), turns, triggers and segment headings. Click a row to select it;
hover a row to see it on the canvas. Hover for its tray: the eye hides a
move's line on the canvas, ✕ removes the action (the geometry stays).

With a [robot bridge](../bridge/index.md) connected, each action's time is at
the right of its row and the route's total is under the title.

## Editing an action

Select an action (in the list, or click it on the canvas; a corner for its
turn) and its panel opens on the right.

**A move:**

- **Move**: how the geometry is driven.
  - A line can be **Straight**, **Line trace (dist)**, **Line trace (junct)**,
    **Wall align** or **Teleport**.
  - A curve is a **Curve** or a **Teleport**.
- **Drive**: forwards or backwards (reversing along the same line).
- **On canvas**: show or hide the move's line.
- **Trigger**: a name to run a trigger when the move ends.
- **Parameters**: the movement's parameters (speed, accel...), from
  [Config > Code & parameters](code.md). A value you set here wins over the
  default; ↶ puts the default back.
- ↑ ↓ move it earlier or later; **Remove** takes it out of the route.

**A turn:** at a corner, its angle is **Derived** from the geometry or
**Typed** (a number of degrees you set); an extra turn is always typed. Its **Style**: spin in place, pivot on the left wheel or the
right; each has its own code template.

### Wall align

A wall align drives into a wall to square up against it. It ends where you
drew its end, and afterwards the robot faces square to the wall it aligned
against.

Its panel names the **Wall**, highlighted on the mat while it's selected.
That's the wall a constraint on its end point names, or else the nearest
field wall ("auto"). **Pick**, then click any line on the mat, to choose
another; **Auto** goes back.

## Turns, triggers and splits

The buttons under the list add actions in front of the selected one, or at
the end when nothing is selected:

- **Turn**: an extra turn by a set angle.
- **Trigger**: a point where a custom action runs (e.g. lower the arm). It
  becomes a call in the code.
- **Split**: starts a new **segment**.
- **Reverse**: the whole route the other way.

Hover a button to see where it would go: a ghost on the mat and a dashed row
in the list. **Drag** a button onto the mat (it snaps to the nearest
junction) or into the list (between rows) to put it somewhere else.

## Segments

Segments split a long route into named parts, e.g. "Start", "Loop",
"Return". Each segment's heading row has:

- an eye: show or hide the segment on the canvas;
- a check box: include it in the generated code or leave it out (for testing
  part of a run);
- double-click to rename; ✕ removes the boundary, merging it into the segment
  above.

Leaving a segment out makes the code say it's a partial route, and where the
robot has to be when it starts.
