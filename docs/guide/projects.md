# Projects and saving

A project is one `.json` file holding everything: the photo, the geometry,
the route, the robot's body, and all of Config. There is no account and
nothing is kept in the browser; the file is the project.

## Saving

- **Ctrl+S** (File > Save project) saves. The first time, it asks where.
- **Ctrl+Shift+S** (File > Save as…) saves to a different file.
- **File > Open project…** opens one. If there are unsaved changes, it asks
  first.

The chip in the top bar says where things stand: *Not saved*, *Saved*,
*Unsaved changes*, or a problem with the file. Click it to save.

### Autosave

In Chrome and Edge the planner can write straight to the project's file.
Once a project has a file, it saves a few seconds after each edit. **Config
> General > Autosave** switches this to "Only when I save".

Other browsers can't write to a file, so saving downloads a copy instead.

## The offline copy

**File > Download offline copy** gives the whole planner as one HTML file. It
works without internet: double-click it, or run it from a USB stick at the
competition. The File menu shows which version you have.

## Updates

The online planner is always the latest. Right after an update, your browser
may still have the old version for up to 10 minutes; **Ctrl+Shift+R** (a hard
reload) gets the new one straight away.
