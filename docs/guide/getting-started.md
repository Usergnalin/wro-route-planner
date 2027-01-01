# Getting started

This walks through a first route, from a photo of the mat to code you can
paste into your robot program. It takes a few minutes.

## 1. Open a photo of the mat

Open the planner ([online](https://usergnalin.github.io/wro-route-planner/)
or the offline copy) and choose **File > Open image…**, or drop an image file
onto the window.

Use a photo taken straight down, cropped to the mat. The planner takes the
photo's width to be the standard mat width, 2362 mm, so every length you see
is in millimetres from the start. [The mat photo and
scale](photo-and-scale.md) has more on this.

## 2. Find the mat's lines

Press **Detect mat lines** in the left sidebar. The planner finds the printed
black lines and the start area and shows them over the photo. Click any piece
you don't want to leave it out, then add them.

They become fixed, purple reference lines you can snap to and constrain to.
They don't move when you edit your own geometry.

## 3. Draw where the robot should go

You're in **Sketch** mode. Pick a tool in the left sidebar:

- **Line**: drag from one end to the other.
- **Curve**: an arc or a smooth corner, drawn by its two ends.
- **Polyline**: click point after point; **M** switches the next segment
  between straight and curved; Esc, Enter or right-click ends it.

Ends snap to points, lines and the mat's lines. With **Auto-constrain** on,
what you snap to becomes a constraint, so the geometry keeps its shape.

To make a line exactly 300 mm, select it (the default tool, after drawing)
and press **D** for a dimension. [Sketch mode](sketch.md) covers all the
constraints.

## 4. Build the route

Press **2** (or **Route** at the top) to switch to **Route** mode. Click the
lines and curves the robot should drive, in order. Each becomes a **move** in
the route list on the left, and the planner works out the turns at each
corner.

Select a move to change how it's driven (straight, line trace, wall align,
reversing) and its parameters (speed, acceleration...). Use **Turn**,
**Trigger** and **Split** under the list to add an extra turn, a custom
action or a new segment; hover them to see where they'd go, or drag them
into place. [Route mode](route.md) has the details.

## 5. Get the code

The **Generated code** panel at the bottom updates as you go. **Copy** it into
your robot program. The code comes from templates you can change for your
robot library in **Config > Code & parameters** ([Generated code](code.md)).

## 6. Save

Press **Ctrl+S** and pick a file. The project, photo included, is saved as one
`.json` file. In Chrome and Edge the planner keeps saving to that file as you
work ([Projects and saving](projects.md)).

## Next

- Draw your robot's body on the **Robot** drawing so the planner can check
  it against obstacles: [Robot and collisions](simulation.md).
- Connect a [robot bridge](../bridge/index.md) to see how long every move takes.
