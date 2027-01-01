# Sketch mode

Sketch mode (**1**, or **Sketch** at the top) is where you draw the geometry
the route will use. It works like a CAD sketch: geometry is held in place by
constraints, and a solver keeps them all true as you edit.

## The tools

With no tool picked you're in the default tool: select, move and constrain.

| Tool | How |
|---|---|
| **Line** | Drag from one end to the other (or click, click; see below). |
| **Curve** | An arc or a smooth corner, drawn by its two ends. Its corner point(s) shape it. |
| **Polyline** | Click point after point. **M** switches the next segment between straight and curved. Esc, Enter or right-click ends it, keeping what's drawn. |
| **Point** | Click to place a reference point. |

After drawing, the planner goes back to the default tool.

**Config > General > Drawing** changes two things:
- **Line and curve:** "Drag from start to end" or "Click the start, then the
  end". A drag still works in click mode.
- **Pan at the view's edge:** while you draw or drag a point, the end you're
  placing stays inside the view, and taking the cursor to an edge pans.

## Snapping

Ends snap to points, line ends, midpoints, intersections, other lines and the
mat's reference lines. Hold **Ctrl** to turn snapping off while you draw, or
use the **Snap** switch.

With **Auto-constrain** on (below the constraint buttons), what an end snaps
to becomes a constraint: coincident, on a line, tangent, horizontal or
vertical.

## Selecting and editing

- Click to select; Shift-click adds or removes.
- Drag a point to move it; the solver moves whatever is connected.
- Drag empty space to pan; scroll to zoom; arrow keys pan too.
- **Delete** removes the selected geometry, or the selected constraint.
- Right-click geometry for more: delete, move to the current group, set as
  the drive axis (Robot drawing), convert a mat line to a normal line.

Where lines overlap, a small **tab** sticks out of the middle of each line
and curve. Tabs slide apart so each one can be hovered and clicked.
**Config > Appearance** hides them.

## Constraints

Select geometry, then press a constraint button or its key:

| Constraint | Key | Select |
|---|---|---|
| Coincident | C | 2 points, or a point and a line / curve |
| Dimension | D | a line (length), 2 points, a point and a line, a curve (radius), or 2 lines (angle) |
| Horizontal or vertical | A | a line: whichever it's closer to |
| Horizontal | H | a line |
| Vertical | V | a line |
| Angle | N | 1 line (to horizontal) or 2 lines |
| Lock | L | a point |
| Tangent | T | a line and a curve |
| Equal | E | 2 lines, or 2 curves |

The keys can be changed in [Config > Controls](shortcuts.md).

Dimensions and angles ask for a value: a set number, or a **range** (a
minimum and/or maximum). A range lets the solver move the geometry within it.

The **Constraints** panel at the bottom shows every constraint as a tile.
Hovering one highlights what it constrains, clicking selects it (so you can
change its value or delete it).

### Is it fully constrained?

The sidebar shows the sketch's state, e.g. *Under-constrained (5 DOF)*: how
many ways the geometry can still move. Geometry is coloured by it:

| Colour (default) | Meaning |
|---|---|
| White | Under-constrained: it can still move |
| Blue | Fully constrained |
| Orange | Redundant: a constraint repeats what others already say |
| Red | Conflicting: constraints that can't all be true |

The colours can be changed in **Config > Appearance**. Constraint badges and
values (lengths, radii) show always, on hover or when selected; that's also set
in Config > Appearance.

## Mat and Robot drawings

The **Drawing** switch at the top of the sidebar picks what you're drawing:

- **Mat**: the field, the geometry routes use, and obstacles.
- **Robot**: the robot's body, used by the collision check (see [Robot and
  collisions](simulation.md)).

Route mode only works on the Mat drawing.
