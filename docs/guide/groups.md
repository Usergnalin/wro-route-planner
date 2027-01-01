# Geometry groups

Geometry is organised in groups, shown as columns in the **Geometry** panel
at the bottom.

## The columns

Each column is one group: its geometry listed as rows, with the tool's icon,
the number (the same as the tab on the canvas: L12, C4) and the length.

- **Click a group's name** to make it the **current group**: new geometry is
  drawn into it. The current group shows a pencil, and the sidebar says where
  you're drawing ("drawing into Landmarks").
- **Double-click the name** to rename it.
- **+** at the end adds a group.
- Hover a group's header for its eye (hide / show) and ✕ (delete). Deleting a
  group with geometry in it asks whether the geometry moves to Default or
  goes too.
- Drag the split between the Geometry panel and the one next to it to share
  the width.

Hover a row for its tools: the eye hides that piece, ✕ deletes it, and the
folder moves it into the current group. You can also drag rows into another
column; with several selected, all of them move.

A hidden group's geometry isn't drawn, snapped to, or checked for collisions.

## Default and Obstacles

Two groups always exist:

- **Default**: where geometry goes when nothing else is chosen. Deleting
  another group can send its geometry here.
- **Obstacles**: everything in it is an obstacle for the [collision
  check](simulation.md) and drawn in the obstacle colour. Move field walls
  in here if the robot must not touch them; they still count as field walls
  for wall aligns.

Neither can be deleted.

## Colours

The icon in front of a group's name shows the colour its geometry is drawn
in: the pencil for the current group, the cone for Obstacles, a dot for the
others. Without a colour of its own, a group shows what its geometry is
really drawn in: the solver's status colour for drawn geometry, purple for
mat lines, fainter for their edges.

**Click the icon** to give the group its own colour with the colour picker
(wheel, brightness, hex, RGB and HSV). It changes live; ✓ keeps it, ✕ or Esc
puts it back, **None** removes it. For Obstacles it changes the obstacle
colour in Config.

A group colour replaces the solver's status colour for that group's
geometry; selected and hovered geometry still show as such.
