# Project file

A project is saved as one JSON file (`RP.projectText()` in `js/persist.js`),
currently `version: "6.0"`. Top-level fields:

| Field | What |
|---|---|
| `version`, `name` | format version, project name |
| `imageData` | the mat photo, as a data URL |
| `imageSize` | the mat's size in project pixels (`w`, `h`) |
| `calibration` | `{ pixelsPerMm }` |
| `sketch` | the mat's sketch: entities and constraints |
| `construction` | the mat's meta per entity id: `role`, `group`, `visible`, `label`, `refKind`... |
| `groups`, `nextGroupId` | the mat's groups: `id`, `name`, `visible`, `color`, `isDefault` / `isObstacles` |
| `robotDoc` | the robot drawing: its own sketch, construction and groups |
| `routes`, `activeRouteId` | routes and their `actions` |
| `robotConfig` | `driftPerMm` |
| `codeConfig` | comment prefix, unit, true/false style, and per movement its templates and parameters |
| `autosave`, `display`, `colors`, `matAdjust`, `drawing`, `bridge`, `hotkeys` | settings (Config) |
| `nextIds` | id counters |

Older files are brought up to date when they're opened (the `migrate*`
functions), so a file from an older planner still opens. Settings missing
from a file get their defaults.
