# Generated code

The **Generated code** panel (bottom right; **Code** in the top bar shows or
hides it) is the route as code, one line per action. **Copy** puts it on the
clipboard. It updates with every edit.

The planner doesn't know your robot library. Every line comes from a
template you can change, so the output can be Python, C++, or anything else.

## Templates and parameters

**Config > Code & parameters** has a page per movement: Forward, Turn,
Curve, Wall align, Line trace · distance, Line trace · junctions and
Trigger. Each has:

- **The template**: the line of code, with placeholders in braces. Typing `{`
  lists what can go there. For example:

        bot.moveStraight({distance}, {.speed={speed}, .wait={wait}});

- **Built-ins**: values the planner works out from the route.

  | Built-in | What |
  |---|---|
  | `distance` | leg length in the output unit (negative when reversing) |
  | `angle` | turn angle in degrees, clockwise positive |
  | `radius` | curve radius (with a ramp: its tightest radius) |
  | `ramp` | a curve's share of the turn in its curvature ramps (0 = arc) |
  | `reversed` | whether the leg is driven backwards |
  | `expected_distance` | the leg length as drawn (wall align) |
  | `name` | a trigger's name |

- **Parameters**: your own values with a default, e.g. `speed`, `accel`,
  `wait`. Each has a type (number, text, true/false, or a choice from a
  list). Any move can override them in its panel in Route mode.

Turns have three templates, one per style: turn in place, pivot left, pivot
right. The pivots fall back to turn in place when empty.

## Output

The **Output** page sets what's common to all lines:

- **Comment prefix**: `//`, `#`...; used for the header and segment comments.
- **Unit**: mm, cm, m or in for distances and radii.
- **True/false style**: `True/False` (Python), `true/false` (C++, Java, JS...), `1/0` or `TRUE/FALSE`.

## What the code contains

- A header: the route's name, its length.
- One line per move, turn and trigger, in order. Turns that turn nothing are
  left out.
- `Segment <name>` comments where segments start.
- With segments left out (the check box on a segment's heading): a `PARTIAL
  ROUTE` note, and where the robot is assumed to start.

A route with a break doesn't generate code: the panel says where it breaks.
