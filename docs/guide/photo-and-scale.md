# The mat photo and scale

## Opening a photo

**File > Open image…**, or drop an image onto the window. With a project
already open, the planner asks what the image is for:

- **This project: replace the photo**: a better photo of the same mat. The
  geometry and the route stay where they are.
- **A new project**: start over with this mat.

A photo taken straight down and cropped to the mat's edges works best.

## Scale

The planner takes the photo's full width to be the mat's width, 2362 mm (the
standard WRO mat), and measures everything in millimetres from that. The
current scale is shown in the top bar (e.g. `7.87 px/mm`).

So crop the photo to the mat: a border of table around it makes every length
a little wrong.

## Muting the photo

A colourful mat can make thin geometry hard to see. **Config > Appearance >
Mat photo** turns down its saturation, contrast and brightness. Press **O**
(or the photo button next to Fit) to see the photo as taken for a moment.
The setting is saved with the project, and it never changes what Detect mat
lines finds.

## Detect mat lines

**Detect mat lines** in the left sidebar finds the mat's printed black lines
in the photo. It takes a few seconds, with a progress bar.

While you review the result:

- Click a piece on the canvas to leave it out, or put it back.
- **Include the lines’ edges** adds the outlines of the ink as well as the centre lines (on by default).
- Esc cancels.

What you keep becomes **reference geometry**:

- in the **Mat lines** and **Mat line edges** groups;
- drawn in the reference colour (purple by default);
- fixed in place, so snapping and constraining to it can't move it.

Detecting again updates them in place: constraints and route moves that use
them carry on.

To edit one, right-click it and choose **Convert to normal line**. It gets
free ends where it is and moves to the current group.

### The start area

Detection also looks for the RoboMission start area: the white square with a
black band, the same on every mat since 2023. It becomes a **Start area**
group.

It isn't found on older mats with a different design.

## Field walls

**Add field walls** puts four fixed lines along the photo's edges: the
mat's walls. Wall aligns square against them. Put them in the **Obstacles**
group if the collision check should count them too (see [Geometry
groups](groups.md)).
