# WRO Route Planner

Plan a WRO RoboMission run on a photo of the competition mat, and get the
robot's code for it.

You draw the geometry you want the robot to follow: lines, curves and
reference points snapped to the mat's printed lines. You constrain it like a
CAD sketch, so a 300 mm straight stays 300 mm. Then you string it into a
route of moves, turns and triggers. The planner writes the code for your
robot library, checks the robot's body against obstacles along the way, and,
with a [robot bridge](bridge/index.md), tells you how long every move takes.

[Open the planner](https://usergnalin.github.io/wro-route-planner/){ .md-button .md-button--primary }
[Download the offline copy](https://github.com/Usergnalin/wro-route-planner/releases/latest/download/wro-planner.html){ .md-button }

The offline copy is the whole planner in one HTML file. It works without
internet, from a laptop at the competition or a USB stick.

![The planner with a route on the 2026 mat](assets/planner.png)

## Where to start

- **New here?** [Getting started](guide/getting-started.md) goes from a photo
  to generated code in a few minutes.
- **Looking something up?** The guide has a page per area: [the mat photo and
  scale](guide/photo-and-scale.md), [Sketch mode](guide/sketch.md),
  [groups](guide/groups.md), [Route mode](guide/route.md), [the robot and
  collisions](guide/simulation.md), [generated code](guide/code.md),
  [saving](guide/projects.md), [Config](guide/config.md) and [keyboard
  shortcuts](guide/shortcuts.md).
- **Connecting your robot's code?** [Robot bridge](bridge/index.md) explains
  what the planner expects from a bridge, and how to write one for your own
  robot library.
- **Working on the planner itself?** [How it works](internals/architecture.md)
  covers the code. AI agents start at `AGENTS.md` in the repository.

## What it is not

The planner doesn't drive your robot and doesn't know your robot library. It
generates text from templates you can edit, so it works with Python, C++ or
anything else. Times and "Send to robot" come from a bridge, which is
something you write for your own robot.
