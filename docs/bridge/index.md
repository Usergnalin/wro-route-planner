# Robot bridge

A **robot bridge** is a small program that runs next to your robot's code.
The planner asks it two things:

- **How long does this route take?** The bridge runs the generated code
  however it can (ideally your real robot library, with the motors
  simulated) and says how long each action takes.
- **Put this on the robot.** **Send to robot** hands it the code, and it puts
  it into your robot program and builds or uploads it.

The planner knows nothing about your robot. Everything robot-specific lives
in the bridge, which you write for your own robot library. It talks to the
planner over a small HTTP [protocol](protocol.md); [Writing one](example.md)
has a complete starting point.

Without a bridge nothing changes: it's optional.

## Using one

1. Start your bridge. It listens on your computer, e.g. on port 8340.
2. In the planner: **Config > General > Robot bridge**, enter its address
   (`localhost:8340`) and press **Connect**. It shows the bridge's name and
   what its times can be trusted for.
3. Go to Route mode.

A moment after each change to the route, its code goes to the bridge and the
times come back:

- each action's time is at the right of its row in the route list;
- the route's total is in the status line above the list, with a … while a
  newer estimate is on its way.

Some times come with a mark:

| Mark | Meaning |
|---|---|
| `~0.90 s` | a guess: it depends on what the sensors see (e.g. a line follow to a junction) |
| grey | not yet checked against the real robot |
| `—` | left out (that line doesn't build for the robot), or it never ran |
| ⚠ in the status line | a warning; its tooltip says what (e.g. the program ends with moves still queued) |

**Send to robot** (the Generated code panel's header) asks first, then shows
what the bridge did: written and built, or uploaded.

The bridge's address is saved with the project, and **Estimate times after
each change** can be switched off.

## A bridge on another computer

The online planner is an https page, and browsers only let an https page call
plain http on `localhost`. To use a bridge that runs on another machine,
tunnel it so it is `localhost` here:

    ssh -L 8340:localhost:8340 thatmachine

and connect to `localhost:8340`.

## Ours

The bridge for the WRO2027 robot (in its own repository) compiles the real
robot library for the PC and runs the route on simulated motors, with the
motor model taken from the robot's calibration. Its straights and pivots are
within about 3% of the real robot's times. That's the idea: the closer a
bridge stays to the robot's real code, the better its times.
