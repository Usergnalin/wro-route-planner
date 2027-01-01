# Robot and collisions

The planner sweeps the robot's body along the route, turns included, and
flags where it would hit an obstacle.

## The robot's body

Switch the **Drawing** to **Robot** (top of the left sidebar) and draw the
robot's outline from above, with lines and curves, at its real size.

Then right-click a line and choose **Set as drive axis**: its start is the
robot's turning centre (between the wheels), and it points forwards. Without
a drive axis there's nothing to place the body by, so the check doesn't run.

**Config > General > Body & drift** shows what the planner measured from the
body: how far it reaches ahead of and behind the turning centre, and its size.

## Obstacles

Everything in the **Obstacles** group of the Mat drawing is an obstacle:
drawn lines and curves, and field walls or mat lines you move in there. See
[Geometry groups](groups.md). Hidden geometry doesn't count.

## The result

In Route mode the **Simulation** card on the right says what it found:

- **No collisions**; or
- each collision, with where it happened. Clicking one selects the move.

Collisions are drawn on the mat where they happen.

## Drift

A real robot is never exactly where the plan says. **Drift** (Config >
General > Body & drift) adds an uncertainty that grows with distance driven,
in mm per mm; the body is swept that much bigger.

- A **wall align** resets the uncertainty towards its wall.
- A **line trace** resets it sideways (and a junction trace in both
  directions).
- A near miss that only hits because of the uncertainty is marked as a
  possible, not certain, collision.

0 turns drift off. Measure it on your own robot; a guessed number would make
every warning meaningless.
