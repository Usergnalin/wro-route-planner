# Writing a bridge

A bridge is any program that answers the [protocol](protocol.md). Below is a
complete one in Python, standard library only, about 100 lines. It works with
any template; its times are deliberately naive, a starting point to replace.

[Download example_bridge.py](example_bridge.py){ .md-button }

## Run it

    python3 example_bridge.py

Then in the planner: **Config > General > Robot bridge**, address
`localhost:8340`, **Connect**. Times appear in the route list, and **Send to
robot** writes the code to `route.txt`.

## The code

```python
--8<-- "bridge/example_bridge.py"
```

## Making it yours

**Estimates.** `estimate_line()` guesses from the first number on each line.
A real bridge should know your robot:

- **Best:** run your actual robot library on the PC with the motors
  simulated, and time each command. Then the planning, speed profiles and
  stopping logic are exactly the robot's. Our bridge does this: it builds the
  C++ robot library for the PC against stand-in motors and reads each move's
  time from the library's own markers.
- **Good:** a model of your library's motion (acceleration, top speed, turn
  rate, settle time), fitted against timed runs of the real robot.
- Flag anything that depends on the sensors (`"flags": ["guess"]`), and say
  in `/info`'s `notes` what the times can be trusted for.

**Lines that don't run.** If you compile or interpret the code, time what
works, put the rest in `skipped` with the error, and don't fail the whole
estimate.

**Speed.** The planner asks after every change. Cache answers by code, and
keep an estimate to a second or two.

**Deploy.** Write the code where your robot program picks it up (e.g. between
two marker comments in your main file), build, and only upload when asked to
(our bridge uploads only when started with `--upload`). If the build fails,
put the program back as it was.
