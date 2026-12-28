/* ========================================================================
   core.js - State, DOM refs, geometry, snap, undo/redo, zoom/pan
   WRO RoboMission Senior 2026 - Route Planner
   ======================================================================== */
var RP = window.RP || {};

// ======================================================================
// DOM REFERENCES
// ======================================================================
RP.dom = {};
RP.dom.canvas = document.getElementById('canvas');
RP.dom.ctx = RP.dom.canvas.getContext('2d');
RP.dom.wrap = document.getElementById('canvas-wrap');
RP.dom.fileInput = document.getElementById('file-input');
RP.dom.imageInfo = document.getElementById('image-info');
RP.dom.calibStatus = document.getElementById('calib-status');
RP.dom.zoomHint = document.getElementById('zoom-hint');
RP.dom.sidePanels = document.getElementById('side-panels');
RP.dom.instrList = document.getElementById('instr-list');
RP.dom.instrTotal = document.getElementById('instr-total');
RP.dom.codeOutput = document.getElementById('code-output');
// (Saved Routes panel removed — there is only one route.)
RP.dom.routeSelect = document.getElementById('route-select');
RP.dom.robotOverlay = document.getElementById('robot-overlay');
RP.dom.robotBackdrop = document.getElementById('robot-backdrop');
RP.dom.btnRobotClose = document.getElementById('btn-robot-close');
RP.dom.infoTool = document.getElementById('info-tool');
RP.dom.infoSnap = document.getElementById('info-snap');
RP.dom.infoHover = document.getElementById('info-hover');
RP.dom.infoClick = document.getElementById('info-click');
RP.dom.infoLines = document.getElementById('info-lines');
RP.dom.infoRoutes = document.getElementById('info-routes');
RP.dom.infoCalibStatus = document.getElementById('info-calib-status');
RP.dom.routeWpCount = document.getElementById('route-wp-count');

RP.dom.btnZoomIn = document.getElementById('btn-zoom-in');
RP.dom.btnZoomOut = document.getElementById('btn-zoom-out');
RP.dom.btnFit = document.getElementById('btn-fit');
RP.dom.btnSnap = document.getElementById('btn-snap');
RP.dom.btnSidebarSnap = document.getElementById('btn-sidebar-snap');
RP.dom.btnRobotConfig = document.getElementById('btn-robot-config');
RP.dom.btnDelRoute = document.getElementById('btn-del-route');
RP.dom.btnNewRoute = document.getElementById('btn-new-route');
RP.dom.btnSaveProject = document.getElementById('btn-save-project');
RP.dom.btnOpenProject = document.getElementById('btn-open-project');
RP.dom.btnInstrToggle = document.getElementById('btn-instr-toggle');
RP.dom.btnUndo = document.getElementById('btn-undo');
RP.dom.btnRedo = document.getElementById('btn-redo');
RP.dom.btnClearAll = document.getElementById('btn-clear-all');
RP.dom.btnRecalibrate = document.getElementById('btn-recalibrate');
RP.dom.btnCopyInstr = document.getElementById('btn-copy-instr');
RP.dom.btnCopyCode = document.getElementById('btn-copy-code');
RP.dom.btnSetStart = document.getElementById('btn-set-start');
RP.dom.btnClearStart = document.getElementById('btn-clear-start');
// Tool buttons are not cached: they are bound and highlighted through
// their data-tool attribute, so nothing needs a handle on them by id.

// ======================================================================
// STATE
// ======================================================================
RP.img = null;
RP.imgDataUrl = null;
RP.offsetX = 0;
RP.offsetY = 0;
RP.scale = 1;
RP.minScale = 0.01;
RP.maxScale = 500;
RP.imgNaturalW = 0;
RP.imgNaturalH = 0;

// Calibration
RP.calibration = null;

// Lines (construction lines only now): [{ id, x1, y1, x2, y2, type: 'construction', label }]
// Read-only VIEW over the sketch layer, rebuilt by RP.rebuildLines().
// Line ids are sketch entity ids — there is no separate line id space.
RP.lines = [];
RP.smooths = [];  // sibling view for curves - arcs and smooth corners (js/sketch/smooth.js)
RP.points = [];   // standalone points — reference marks, not endpoints

// Routes: { id, name, nodes: [{x,y,id,isCheckpoint,checkpointName}], segments: [{id,fromNodeId,toNodeId,direction,mode,...}], visible }
RP.routes = [];
RP.activeRouteId = null;
RP.nextWpId = 1;    // shared id counter for nodes
RP.nextSegId = 1;   // segment id counter
RP.nextRouteId = 1;

// Active tool: 'construction' | 'route'
RP.activeTool = 'constrain';
// The old route CREATION tools spoke the node/segment model, which is now
// a derived read-only view. Their handlers are gone and their job belongs
// to Route mode; this guard stops a stale save or a bookmarked call from
// selecting a tool that no longer does anything.
RP.ROUTE_EDIT_LOCKED = true;
RP.LOCKED_TOOLS = { route: 1, freehand: 1, checkpoint: 1 };

RP.TOOL_LABELS = {
  construction: 'Line', select: 'Select', smooth: 'Curve', polyline: 'Polyline',
  point: 'Point', constrain: 'Select'
};

// Code configuration — see RP.CODE_CONFIG_FIELDS below, defined further
// down this file, for the actual field list and RP.codeConfig's value.

// State for interaction
RP.isDragging = false;
RP.dragStartX = 0;
RP.dragStartY = 0;
RP.dragStartOffX = 0;
RP.dragStartOffY = 0;
RP.lineDrawing = false;
RP.lineDrawStart = null;
RP.elementDrag = null;
RP.sketchDrag = null;   // { pointId, moved } while dragging in constrain mode
RP.startMarkerPlacing = false;
RP.startMarkerPlacingHeading = false;
RP.startMarkerPlacedPoint = null;
RP.hoverSnapPoint = null;
RP.snapEnabled = true;
RP.ctrlHeld = false;     // Track Ctrl key state
RP.instructionsVisible = true;

// Undo/Redo
RP.MAX_HISTORY = 80;
RP.undoStack = [];
RP.redoStack = [];

// Robot config
RP.DEFAULT_ROBOT_CONFIG = {
  // mm of positional uncertainty gained per mm driven. 0 = model off,
  // which is the default on purpose: this number is a property of one
  // robot on one surface, and only its driver can measure it. Inventing a
  // plausible default would silently inflate every collision warning.
  driftPerMm: 0,
  startPos: null,
  startHeading: 0
};
// ----------------------------------------------------------------------
// Code config — what generated code looks like. Saved in each project.
//
// Two parts. RP.CODE_CONFIG_FIELDS are the plain project-wide settings,
// one <input>/<select> each, read and written by walking this table (see
// RP.updateCodeConfigFromUI/UI in config.js and the listener setup in
// events.js). RP.MOVEMENTS, below, is everything per movement: its
// template(s) and its own parameter list.
//
// kind controls how a field's raw control value becomes a stored value:
//   'text'   - blank in the UI falls back to `default`
//   'choice' - one of `options`; anything else falls back to `default`
RP.BOOL_STYLES = {
  'True/False': ['True', 'False'],     // Python
  'true/false': ['true', 'false'],     // C, C++, Java, JS, Rust...
  '1/0':        ['1', '0'],
  'TRUE/FALSE': ['TRUE', 'FALSE']
};
RP.CODE_CONFIG_FIELDS = [
  { key: 'commentPrefix', id: 'code-comment',    kind: 'text',   default: '#' },
  { key: 'defaultUnit',   id: 'code-unit',       kind: 'text',   default: 'mm' },
  // How every true/false value is spelled — parameters and the built-in
  // {reversed} alike. One per project, because a project targets one
  // language.
  { key: 'boolStyle',     id: 'code-bool-style', kind: 'choice', default: 'True/False',
    options: Object.keys(RP.BOOL_STYLES) }
];

// Movements. `key` is also the RP.computeSteps() step kind it renders.
//
// builtins are values MEASURED from the drawing (or, for {name}, typed on
// the checkpoint itself). They are read-only and cannot be shadowed by a
// parameter: a parameter called "radius" would let the code disagree
// with the curve that was drawn.
//
// templates: the first is the movement's own; any others are variants
// that fall back to it when left blank (a turn's pivot styles).
//
// params: { name, type: 'number'|'text'|'bool'|'choice', default, options }
// `default` is stored as text for number/text/choice and as true/false/''
// for bool. An empty default fills in nothing.
RP.BUILTINS = {
  distance:          'Leg length in the output unit (negative when driving backwards)',
  angle:             'Turn angle in degrees, clockwise positive',
  radius:            'Curve radius in the output unit (with a ramp: its tightest radius), always positive',
  ramp:              'Curve: share of the turn in the curvature ramps (0 = an arc, 1 = all ramp)',
  reversed:          'Whether this leg is driven backwards',
  expected_distance: 'Leg length as drawn, for slowing on approach',
  name:              'The trigger’s name'
};
RP.MOVEMENTS = [
  { key: 'forward', label: 'Forward', builtins: ['distance', 'reversed'],
    templates: [{ key: 'template', label: 'Forward' }] },
  { key: 'turn', label: 'Turn', builtins: ['angle'],
    templates: [{ key: 'template',   label: 'Turn in place' },
                { key: 'pivotLeft',  label: 'Pivot left',  fallback: true },
                { key: 'pivotRight', label: 'Pivot right', fallback: true }] },
  // A curve (js/sketch/smooth.js): an arc (ramp 0) or a smooth corner.
  // {angle} is the chassis turn, clockwise positive; {radius} its
  // (tightest) radius, always positive; {ramp} its shape; {reversed}
  // whether it is driven backwards. The key stays 'smooth' for old saves.
  { key: 'smooth', label: 'Curve', builtins: ['angle', 'radius', 'ramp', 'distance', 'reversed'],
    templates: [{ key: 'template', label: 'Curve' }] },
  { key: 'wall_align', label: 'Wall align', builtins: ['reversed', 'expected_distance'],
    templates: [{ key: 'template', label: 'Wall align' }] },
  { key: 'linetrace', label: 'Line trace · distance', builtins: ['distance', 'reversed'],
    templates: [{ key: 'template', label: 'Line trace · distance' }] },
  { key: 'linetrace_junct', label: 'Line trace · junctions', builtins: ['reversed'],
    templates: [{ key: 'template', label: 'Line trace · junctions' }] },
  // 'checkpoint' is the saved key; it's called a Trigger in the UI (it
  // runs a custom action at that point of the route)
  { key: 'checkpoint', label: 'Trigger', builtins: ['name'],
    templates: [{ key: 'template', label: 'Trigger' }] }
];
RP.MOVEMENT_BY_KEY = {};
RP.MOVEMENTS.forEach(function(m) { RP.MOVEMENT_BY_KEY[m.key] = m; });

// A new project's movements. Shaped like the old fixed templates, so it
// doubles as a worked example of parameters: a shared-looking `speed` that
// is really one per movement, and an `extra_args` text slot.
RP.DEFAULT_MOVEMENTS = (function() {
  function num(n, d) { return { name: n, type: 'number', default: String(d) }; }
  var speed = num('speed', 200);
  var extra = { name: 'extra_args', type: 'text', default: '' };
  return {
    forward:         { template: 'robot.move_distance({distance}, power={speed}{extra_args})', params: [speed, extra] },
    turn:            { template: 'robot.turn_in_place({angle}, power={speed}{extra_args})', pivotLeft: '', pivotRight: '',
                       params: [speed, extra] },
    smooth:          { template: 'robot.curve(angle={angle}, radius={radius}, ramp={ramp}, reversed={reversed}, speed={speed})',
                       params: [speed] },
    wall_align:      { template: 'robot.wall_align(reversed={reversed}, power={speed}, expected_distance={expected_distance}{extra_args})',
                       params: [speed, extra] },
    linetrace:       { template: 'line_trace_distance({distance}, {speed}{extra_args})', params: [speed, extra] },
    linetrace_junct: { template: 'line_trace_until_junctions({junctions}, {speed}{extra_args})',
                       params: [num('junctions', 1), speed, extra] },
    checkpoint:      { template: 'if callable({name}): {name}({extra_args})', params: [extra] }
  };
})();

RP.DEFAULT_CODE_CONFIG_VALUES = {};
RP.CODE_CONFIG_FIELDS.forEach(function(f) { RP.DEFAULT_CODE_CONFIG_VALUES[f.key] = f.default; });
RP.DEFAULT_CODE_CONFIG_VALUES.movements = RP.DEFAULT_MOVEMENTS;

RP.freshRobotConfig = function() { return JSON.parse(JSON.stringify(RP.DEFAULT_ROBOT_CONFIG)); };
RP.freshCodeConfig = function() { return JSON.parse(JSON.stringify(RP.DEFAULT_CODE_CONFIG_VALUES)); };
RP.codeConfig = RP.freshCodeConfig();
RP.robotConfig = {
  driftPerMm: 0,
  startPos: null,
  startHeading: 0
};
RP.robotOverlayVisible = false;

// Extra-turn entries may be a plain number (legacy) or { deg, speed } object.
RP.extraTurnDeg = function(t) { return (t && typeof t === 'object') ? Number(t.deg) : Number(t); };
RP.extraTurnSpeed = function(t) {
  if (t && typeof t === 'object' && t.speed !== undefined && t.speed !== null && t.speed !== '') {
    var v = Number(t.speed);
    return isFinite(v) && v > 0 ? v : null;
  }
  return null;
};

// Debounce
RP.resizeTimer = null;

// Selected line (from layer list, for resolving overlapping line picks)
RP.selectedLineId = null;

// Which list row the cursor is over. Purely a preview of what clicking
// would select, so it is deliberately transient: never saved, never
// pushed to undo, and cleared whenever the cursor leaves the row. Rows
// set these on mouseenter/mouseleave and re-render the CANVAS only —
// rebuilding the list's DOM on hover would destroy the very row the
// cursor is on.
RP.hoverGeoId = null;      // geometry list (lines, arcs, points)
RP.hoverActionId = null;   // route action list (moves, turns, checkpoints)

// Hover reads as a slightly softened version of the selection colour it
// previews, so it is obviously "about to be selected" rather than a third
// state. It has to survive being drawn over a bright photo of a
// competition mat, so it stays close to opaque — much below this and the
// preview simply is not visible on a light background.
// ---- mat photo adjustment (Config > Appearance) -------------------------
// A busy, colourful mat competes with the geometry drawn on it. These
// mute it: saturation and contrast down, brightness down (or up), in
// percent of the photo as taken. Drawn as fills over the photo with blend
// modes (RP.drawMatAdjust) rather than as an adjusted copy - a mat photo
// runs to ~170 Mpx, too big to copy, and blends cost next to nothing per
// frame. Saved with the project; O (or the top-bar button) flips to the
// photo as taken for a moment.
RP.MAT_ADJUST_LIMITS = { saturation: [0, 100], contrast: [30, 100], brightness: [20, 150] };
RP.matAdjust = { saturation: 100, contrast: 100, brightness: 100 };
RP.matOriginal = false;

RP.setMatAdjust = function(saved) {
  Object.keys(RP.MAT_ADJUST_LIMITS).forEach(function(k) {
    var lim = RP.MAT_ADJUST_LIMITS[k], v = saved ? Number(saved[k]) : 100;
    RP.matAdjust[k] = isFinite(v) ? Math.max(lim[0], Math.min(lim[1], Math.round(v))) : 100;
  });
};
RP.matAdjusted = function() {
  var a = RP.matAdjust;
  return a.saturation !== 100 || a.contrast !== 100 || a.brightness !== 100;
};

// Over the photo just drawn (image coordinates, w x h)
RP.drawMatAdjust = function(ctx, w, h) {
  if (RP.matOriginal || !RP.matAdjusted()) return;
  var a = RP.matAdjust;
  ctx.save();
  function fill(mode, alpha, colour) {
    if (alpha <= 0) return;
    ctx.globalCompositeOperation = mode;
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, w, h);
  }
  fill('saturation', 1 - a.saturation / 100, '#808080');     // a grey's saturation: none
  fill('source-over', 1 - a.contrast / 100, '#808080');      // towards mid grey
  if (a.brightness < 100) fill('source-over', 1 - a.brightness / 100, '#000000');
  else fill('screen', (a.brightness - 100) / 100, '#ffffff');
  ctx.restore();
};

// ---- drawing preferences (Config > General) ------------------------------
// lineMode: how Line and Curve are drawn - 'drag' from one end to the other,
// or 'click' the start, then the end. edgePan: while drawing (or dragging a
// point) the end is held to the view, and nearing an edge pans that way
// (js/ui/edge-pan.js). Saved with the project.
RP.drawPrefs = { lineMode: 'drag', edgePan: true };
RP.setDrawPrefs = function(saved) {
  RP.drawPrefs.lineMode = saved && saved.lineMode === 'click' ? 'click' : 'drag';
  RP.drawPrefs.edgePan = !(saved && saved.edgePan === false);
  if (RP.syncDrawPrefControls) RP.syncDrawPrefControls();
};

// ---- gliding scroll ----------------------------------------------------
// Lists scroll smoothly to a selection. A list rebuilt mid-glide (a second
// refresh right after the first) puts its scroll back and would cut the
// glide short, so each glide's target is kept for a moment and the rebuild
// carries it on. key names the box across rebuilds; prop is 'top' / 'left'.
RP._glides = {};
RP.glideTo = function(key, box, prop, to) {
  RP._glides[key + ':' + prop] = { to: to, until: Date.now() + 800 };
  if (box.scrollTo) { var o = { behavior: 'smooth' }; o[prop] = to; box.scrollTo(o); }
  else box[prop === 'top' ? 'scrollTop' : 'scrollLeft'] = to;
};
// Glide box so el is in view (vertically, or horizontally for 'left'), by
// where both are on screen - nothing to get wrong about padding or which
// ancestor offsets are measured from. Already in view: nothing.
RP.glideIntoView = function(key, box, el, prop, pad) {
  if (!box || !el || !el.getBoundingClientRect) return;
  pad = pad || 0;
  var b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
  if (prop === 'left') {
    var l0 = b.left + box.clientLeft, l1 = l0 + box.clientWidth;
    if (r.left < l0) RP.glideTo(key, box, 'left', box.scrollLeft + r.left - l0 - pad);
    else if (r.right > l1) RP.glideTo(key, box, 'left', box.scrollLeft + r.right - l1 + pad);
    return;
  }
  var t0 = b.top + box.clientTop, t1 = t0 + box.clientHeight;
  if (r.top < t0) RP.glideTo(key, box, 'top', box.scrollTop + r.top - t0 - pad);
  else if (r.bottom > t1) RP.glideTo(key, box, 'top', box.scrollTop + r.bottom - t1 + pad);
};
RP.resumeGlide = function(key, box, prop) {
  var g = RP._glides[key + ':' + prop];
  if (!g || Date.now() > g.until || !box.scrollTo) return;
  var o = { behavior: 'smooth' }; o[prop] = g.to; box.scrollTo(o);
};

// ---- colours (Config > Appearance) -------------------------------------
// Every colour the canvas uses for geometry and routes, set by hex code and
// saved with the project. Sketch colours say what the solver thinks; route
// colours say how a leg is driven - kept apart (Sketch mode shows only the
// first). Faded and darker variants are worked out from these.
RP.COLOR_DEFS = [
  { group: 'Sketch', key: 'geoUnder',     label: 'Under-constrained', def: '#ffffff' },
  { group: 'Sketch', key: 'geoFull',      label: 'Fully constrained', def: '#66ccff' },
  { group: 'Sketch', key: 'geoRedundant', label: 'Redundant',         def: '#ffaa44' },
  { group: 'Sketch', key: 'geoConflict',  label: 'Conflicting',       def: '#ff4444' },
  { group: 'Sketch', key: 'geoSelected',  label: 'Selected',          def: '#ffee44' },
  { group: 'Sketch', key: 'geoHover',     label: 'Hovered',           def: '#ffee44' },
  { group: 'Sketch', key: 'fieldWall',    label: 'Field walls',       def: '#bebecd' },
  { group: 'Sketch', key: 'obstacle',     label: 'Obstacles',         def: '#ff5a5a' },
  { group: 'Sketch', key: 'driveAxis',    label: 'Drive axis',        def: '#33e0ff' },
  { group: 'Sketch', key: 'reference',    label: 'Mat lines (reference)', def: '#c79bff' },
  { group: 'Route',  key: 'routeForward',   label: 'Forward',      def: '#44aaff' },
  { group: 'Route',  key: 'routeReverse',   label: 'Reversing',    def: '#ff8844' },
  { group: 'Route',  key: 'routeLineTrace', label: 'Line trace',   def: '#44ff88' },
  { group: 'Route',  key: 'routeWallAlign', label: 'Wall align',   def: '#e0e0e0' },
  { group: 'Route',  key: 'routeTeleport',  label: 'Teleport',     def: '#ffaa00' },
  { group: 'Route',  key: 'routeSelected',  label: 'Selected leg', def: '#ffd966' }
];
RP.colors = {};

// '#rgb' or '#rrggbb' (the # optional) -> '#rrggbb', or null
RP.parseHex = function(v) {
  var m = String(v == null ? '' : v).trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(m)) m = m[0] + m[0] + m[1] + m[1] + m[2] + m[2];
  return /^[0-9a-f]{6}$/.test(m) ? '#' + m : null;
};
// The same colour at an opacity, or darkened by a factor (0..1)
RP.colorAlpha = function(hex, a) {
  var n = parseInt(hex.slice(1), 16);
  return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
};
RP.colorShade = function(hex, k) {
  var n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255];
  return '#' + c.map(function(x) { return ('0' + Math.round(x * k).toString(16)).slice(-2); }).join('');
};

// Set colours from a saved table (missing or invalid keys: the default)
RP.setColors = function(saved) {
  RP.COLOR_DEFS.forEach(function(d) {
    RP.colors[d.key] = (saved && RP.parseHex(saved[d.key])) || d.def;
  });
  // Hover is the hover colour a shade see-through, as it always was
  RP.HOVER_GEO_COLOR = RP.colorAlpha(RP.colors.geoHover, 0.85);
  RP.HOVER_ROUTE_COLOR = RP.colorAlpha(RP.colors.routeSelected, 0.85);
};
RP.setColors(null);

// Last mouse position
RP.lastMouseImg = { x: 0, y: 0 };

// Mouse state
RP.mouseDownClient = { x: 0, y: 0 };
RP.mouseMovedSinceDown = false;

// Touch state
RP.lastTouchDist = 0;
RP.lastTouchCenter = null;
RP.touchPanStart = null;

// ======================================================================
// CANVAS SIZING
// ======================================================================
RP.resizeCanvas = function() {
  var rect = RP.dom.wrap.getBoundingClientRect();
  var dpr = window.devicePixelRatio || 1;
  RP.dom.canvas.width = rect.width * dpr;
  RP.dom.canvas.height = rect.height * dpr;
  RP.dom.canvas.style.width = rect.width + 'px';
  RP.dom.canvas.style.height = rect.height + 'px';
  RP.dom.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  RP.render();
};

RP.getCanvasSize = function() {
  var rect = RP.dom.wrap.getBoundingClientRect();
  return { w: rect.width, h: rect.height };
};

// ======================================================================
// COORDINATE TRANSFORMS
// ======================================================================
RP.screenToImage = function(sx, sy) {
  var rect = RP.dom.wrap.getBoundingClientRect();
  return {
    x: (sx - rect.left - RP.offsetX) / RP.scale,
    y: (sy - rect.top - RP.offsetY) / RP.scale
  };
};

RP.imageToScreen = function(ix, iy) {
  return {
    x: ix * RP.scale + RP.offsetX,
    y: iy * RP.scale + RP.offsetY
  };
};

RP.screenDist = function(ix1, iy1, ix2, iy2) {
  var s1 = RP.imageToScreen(ix1, iy1);
  var s2 = RP.imageToScreen(ix2, iy2);
  return Math.hypot(s2.x - s1.x, s2.y - s1.y);
};

RP.snapThresholdImg = function(pxScreen) {
  return pxScreen / RP.scale;
};

// ======================================================================
// GEOMETRY HELPERS
// ======================================================================
RP.dist = function(x1, y1, x2, y2) { return Math.hypot(x2 - x1, y2 - y1); };
RP.angleRad = function(x1, y1, x2, y2) { return Math.atan2(y2 - y1, x2 - x1); };
RP.toDeg = function(r) { return ((r * 180 / Math.PI) % 360 + 360) % 360; };
RP.turnAngle = function(aDeg, bDeg) {
  var d = (bDeg - aDeg) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
};
RP.pointToSegDistSq = function(px, py, x1, y1, x2, y2) {
  var dx = x2 - x1, dy = y2 - y1;
  var lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return (px - x1) * (px - x1) + (py - y1) * (py - y1);
  var t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  var cx = x1 + t * dx, cy = y1 + t * dy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
};
RP.perpendicularProject = function(px, py, x1, y1, x2, y2) {
  var dx = x2 - x1, dy = y2 - y1;
  var lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return null;
  var t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  if (t < 0 || t > 1) return null;
  return { x: x1 + t * dx, y: y1 + t * dy };
};
RP.segIntersect = function(x1, y1, x2, y2, x3, y3, x4, y4) {
  var d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (Math.abs(d) < 1e-10) return null;
  var t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / d;
  var u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / d;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return { x: x1 + t * (x2 - x1), y: y1 + t * (y2 - y1) };
  }
  return null;
};

// ======================================================================
// 90-DEGREE ANGLE SNAP
// ======================================================================
RP.snap90 = function(ix, iy, ox, oy) {
  var dx = ix - ox;
  var dy = iy - oy;
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return { x: ix, y: iy };
  var angDeg = RP.toDeg(Math.atan2(dy, dx));
  var targets = [0, 90, 180, 270];
  var best = targets[0];
  var bestDiff = 999;
  for (var ti = 0; ti < targets.length; ti++) {
    var t = targets[ti];
    var diff = Math.abs(angDeg - t);
    if (diff > 180) diff = 360 - diff;
    if (diff < bestDiff) { bestDiff = diff; best = t; }
  }
  if (bestDiff <= 4) {
    var snapRad = best * Math.PI / 180;
    var len = Math.hypot(dx, dy);
    return { x: ox + len * Math.cos(snapRad), y: oy + len * Math.sin(snapRad) };
  }
  return { x: ix, y: iy };
};

// ======================================================================
// SNAP SYSTEM
// ----------------------------------------------------------------------
// Snap targets are ALWAYS only construction-line features. Route
// waypoints and route segments are NEVER snap targets. This is the
// single source of truth used by hover-indicator, start-of-drag, and
// end-of-drag (both for construction lines and route lines).
//
//   - kind: 'point'    -> hover / start-of-drag.
//                          Priority: endpoint+intersection > along-line.
//   - kind: 'line-end' -> end-of-drag (requires anchor).
//                          Priority: endpoint+intersection > 90deg > along-line.
//
// Ctrl held disables snap entirely (matches the sidebar hint).
// excludeLineIdx lets a line endpoint drag skip its own line so it
// doesn't self-snap.
// ======================================================================
RP.SNAP_SCREEN_RADIUS = 15;

RP.computeSnap = function(ix, iy, opts) {
  if (!RP.snapEnabled) return null;
  if (RP.ctrlHeld) return null;
  opts = opts || {};
  var kind = opts.kind || 'point';
  var anchor = opts.anchor || null;
  var excludeLineIdx = (typeof opts.excludeLineIdx === 'number') ? opts.excludeLineIdx : -1;

  var thresh = RP.snapThresholdImg(RP.SNAP_SCREEN_RADIUS);
  var threshSq = thresh * thresh;

  // ---------- PRIORITY 1: precise construction points ----------
  // (endpoints and intersections - both are "start/end of construction
  //  line" features in the geometric sense)
  var bestPt = null, bestPtSq = Infinity;

  // Endpoints
  function considerPoint(x, y, pointId) {
    var dx = ix - x, dy = iy - y;
    var dSq = dx * dx + dy * dy;
    if (dSq < threshSq && dSq < bestPtSq) {
      bestPtSq = dSq;
      bestPt = { x: x, y: y, kind: 'endpoint', pointId: pointId };
    }
  }
  for (var li = 0; li < RP.lines.length; li++) {
    if (li === excludeLineIdx) continue;
    var l = RP.lines[li];
    if (l.visible === false) continue;   // hidden means out of the way entirely
    considerPoint(l.x1, l.y1, l.p1);
    considerPoint(l.x2, l.y2, l.p2);
  }
  // Curve ends, so a line can be drawn away from where a curve finishes, and
  // corner points (where its tangents meet - a real corner on the mat,
  // worth measuring to).
  var smSnap = RP.smooths || [];
  for (var ssi = 0; ssi < smSnap.length; ssi++) {
    var ssm = smSnap[ssi];
    if (ssm.visible === false) continue;
    considerPoint(ssm.x1, ssm.y1, ssm.p1);
    considerPoint(ssm.x2, ssm.y2, ssm.p2);
    considerPoint(ssm.vx, ssm.vy, ssm.vertex);
    if (ssm.vertex2 != null) considerPoint(ssm.v2x, ssm.v2y, ssm.vertex2);
  }
  // Standalone points exist to be snapped to — that is the whole job.
  for (var spi2 = 0; spi2 < RP.points.length; spi2++) {
    var spt = RP.points[spi2];
    if (spt.visible === false) continue;
    considerPoint(spt.x, spt.y, spt.id);
  }

  // Intersections (still a "precise" construction-line feature). One in
  // snapping range lies on both lines, so both are in range themselves:
  // pair up only the lines near the cursor, not every line with every
  // other (hundreds of mat lines made that ~30 ms a mouse move).
  var nearL = [];
  for (var i = 0; i < RP.lines.length; i++) {
    if (i === excludeLineIdx || RP.lines[i].visible === false) continue;
    var ln = RP.lines[i];
    if (RP.pointToSegDistSq(ix, iy, ln.x1, ln.y1, ln.x2, ln.y2) <= threshSq) nearL.push(ln);
  }
  for (var ni = 0; ni < nearL.length; ni++) {
    for (var nj = ni + 1; nj < nearL.length; nj++) {
      var a = nearL[ni], b = nearL[nj];
      var p = RP.segIntersect(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1, b.x2, b.y2);
      if (!p) continue;
      var ddx = ix - p.x, ddy = iy - p.y;
      var dSq = ddx * ddx + ddy * ddy;
      if (dSq < threshSq && dSq < bestPtSq) { bestPtSq = dSq; bestPt = { x: p.x, y: p.y, kind: 'intersection', lineIds: [a.id, b.id] }; }
    }
  }

  // Returned as-is so callers also get the snapped feature's identity
  // (pointId / lineIds), which is what auto-constraints are derived from.
  if (bestPt) return bestPt;

  // ---------- PRIORITY 2: 90deg from anchor (line-end only) ----------
  // The 90deg snap is only valid when we already know the start of the
  // line we are drawing. It produces a candidate; we then check whether
  // that candidate also projects onto a construction line and prefer the
  // projected version (handled by along-line below).
  var ninetyPt = null;
  if (kind === 'line-end' && anchor) {
    var snapped = RP.snap90(ix, iy, anchor.x, anchor.y);
    if (snapped.x !== ix || snapped.y !== iy) {
      ninetyPt = { x: snapped.x, y: snapped.y, kind: '90deg' };
    }
  }
  if (ninetyPt) return ninetyPt;

  // ---------- PRIORITY 3: along a construction line (perpendicular projection) ----------
  var bestProj = null, bestProjSq = Infinity, bestProjLineId = null;
  for (var li2 = 0; li2 < RP.lines.length; li2++) {
    if (li2 === excludeLineIdx) continue;
    var l2 = RP.lines[li2];
    if (l2.visible === false) continue;
    var proj = RP.perpendicularProject(ix, iy, l2.x1, l2.y1, l2.x2, l2.y2);
    if (!proj) continue;
    var pdx = ix - proj.x, pdy = iy - proj.y;
    var pSq = pdx * pdx + pdy * pdy;
    if (pSq < threshSq && pSq < bestProjSq) { bestProjSq = pSq; bestProj = proj; bestProjLineId = l2.id; }
  }
  if (bestProj) return { x: bestProj.x, y: bestProj.y, kind: 'along-line', lineId: bestProjLineId };

  return null;
};

// Screen-space distance from a point to the nearest node of the active
// route. ANY node can be a drag anchor for a new segment.
RP.ROUTE_CONTINUE_SCREEN_RADIUS = 20;

// ======================================================================
// UNDO / REDO
// ======================================================================
RP.snapshotState = function() {
  return {
    // Both sketch documents, plus which was active — see RP.serializeAllDocs.
    docs: RP.serializeAllDocs(),
    // By reference: a photo is only ever swapped whole, never edited.
    photo: RP.img ? { img: RP.img, url: RP.imgDataUrl, w: RP.imgNaturalW, h: RP.imgNaturalH } : null,
    routes: RP.serializeRoutes ? RP.serializeRoutes() : JSON.parse(JSON.stringify(RP.routes)),
    activeRouteId: RP.activeRouteId,
    nextActionId: RP.nextActionId,
    nextWpId: RP.nextWpId,
    nextSegId: RP.nextSegId,
    nextRouteId: RP.nextRouteId,
    calibration: RP.calibration ? JSON.parse(JSON.stringify(RP.calibration)) : null,
    robotConfig: JSON.parse(JSON.stringify(RP.robotConfig)),
    codeConfig: JSON.parse(JSON.stringify(RP.codeConfig))
  };
};

RP.restoreState = function(s) {
  // Deep-clone on the way out so the live state can't ever share refs
  // with anything still sitting in the undo/redo stacks (defense in depth
  // against future refactors).
  // Restored positions are already consistent, so the sketch is NOT
  // re-solved here — that would be free to pick a different valid
  // configuration and quietly move geometry on undo.
  if (s.docs) {
    RP.restoreAllDocs(s.docs);
  } else {
    // Snapshot from before the robot document existed: mat only.
    RP.deserializeSketch(s.sketch);
    RP.constructionMeta = JSON.parse(JSON.stringify(s.construction || {}));
    RP.rebuildLines();
  }
  if (s.photo) {
    RP.img = s.photo.img;
    RP.imgDataUrl = s.photo.url;
    RP.imgNaturalW = s.photo.w;
    RP.imgNaturalH = s.photo.h;
  }
  RP.routes = JSON.parse(JSON.stringify(s.routes));
  RP.activeRouteId = s.activeRouteId;
  RP.nextActionId = s.nextActionId || RP.nextActionId || 1;
  RP.nextWpId = s.nextWpId;
  RP.nextSegId = s.nextSegId || 1;
  RP.nextRouteId = s.nextRouteId;
  RP.calibration = s.calibration ? JSON.parse(JSON.stringify(s.calibration)) : null;
  RP.robotConfig = JSON.parse(JSON.stringify(s.robotConfig));
  RP.codeConfig = JSON.parse(JSON.stringify(s.codeConfig));
  // Migrate restored routes in case the snapshot pre-dates the
  // direction field (no-op otherwise).
  if (RP.migrateAllRoutes) RP.migrateAllRoutes();
  if (RP.migrateRoutesToActions) RP.migrateRoutesToActions();
  // nodes/segments are derived views and are not persisted, so they must
  // be rebuilt before anything reads them.
  if (RP.rebuildRouteViews) RP.rebuildRouteViews();
  // Validate the route-mode selection against restored state; clear if stale.
  if (RP.selectedActionId != null) {
    var restored = RP.getActiveRoute ? RP.getActiveRoute() : null;
    if (!restored || !RP.findAction(restored, RP.selectedActionId)) {
      RP.selectedActionId = null;
    }
  }
  RP.updateRouteSelect();
  RP.updateSideRouteList();
  RP.updateRobotUI();
  RP.updateCodeConfigUI();
  // The action list and the selected action's panel are built from the
  // routes just replaced; without this they kept showing pre-undo values.
  if (RP.editMode === 'route' && RP.refreshRouteUI) RP.refreshRouteUI();
};

RP.pushHistory = function(desc) {
  RP.undoStack.push({ desc: desc, state: RP.snapshotState() });
  if (RP.undoStack.length > RP.MAX_HISTORY) RP.undoStack.shift();
  RP.redoStack = [];
};

RP.undo = function() {
  if (RP.undoStack.length === 0) return;
  var cur = RP.snapshotState();
  var prev = RP.undoStack.pop();
  RP.redoStack.push({ desc: prev.desc, state: cur });
  RP.restoreState(prev.state);
  RP.render();
};

RP.redo = function() {
  if (RP.redoStack.length === 0) return;
  var cur = RP.snapshotState();
  var next = RP.redoStack.pop();
  RP.undoStack.push({ desc: next.desc, state: cur });
  RP.restoreState(next.state);
  RP.render();
};

// ======================================================================
// ZOOM / PAN
// ======================================================================
RP.zoomAt = function(factor, sx, sy) {
  if (!RP.img) return;
  var size = RP.getCanvasSize();
  var cx = sx !== undefined ? sx : size.w / 2;
  var cy = sy !== undefined ? sy : size.h / 2;
  var newScale = Math.min(RP.maxScale, Math.max(RP.minScale, RP.scale * factor));
  if (newScale === RP.scale) return;
  factor = newScale / RP.scale;
  RP.offsetX = cx - factor * (cx - RP.offsetX);
  RP.offsetY = cy - factor * (cy - RP.offsetY);
  RP.scale = newScale;
  RP.render();
};

RP.resetView = function() {
  if (!RP.img) return;
  var size = RP.getCanvasSize();
  var iw = RP.imgNaturalW;
  var ih = RP.imgNaturalH;
  var pad = 40;
  var availW = size.w - pad * 2, availH = size.h - pad * 2;
  RP.scale = Math.min(availW / iw, availH / ih);
  RP.scale = Math.max(RP.minScale, Math.min(RP.maxScale, RP.scale));
  RP.offsetX = (size.w - iw * RP.scale) / 2;
  RP.offsetY = (size.h - ih * RP.scale) / 2;
  RP.render();
};

// ======================================================================
// TOOL SWITCHING
// (single source of truth - events.js used to have its own copy)
// ======================================================================
RP.setTool = function(tool) {
  if (RP.ROUTE_EDIT_LOCKED && RP.LOCKED_TOOLS[tool]) {
    var lockHint = document.getElementById('sidebar-tool-hint');
    if (lockHint) lockHint.textContent = 'Route editing lives in Route mode now';
    return;
  }
  if (tool === 'arc') tool = 'smooth';   // arcs are curves now
  // No tool picked = the default mode: select, drag, constrain, pan. Its
  // key stays 'constrain'; 'select' (the old separate tool) is the same.
  if (!tool || tool === 'select') tool = 'constrain';
  if (RP.finishPolyline && RP.poly && tool !== 'polyline') RP.finishPolyline(true);
  RP.activeTool = tool;
  // Update top-bar tool buttons and sidebar tool buttons in one pass.
  var btns = document.querySelectorAll('.tool-btn[data-tool], .sidebar-tool-btn[data-tool]');
  for (var i = 0; i < btns.length; i++) {
    btns[i].classList.toggle('active', btns[i].dataset.tool === tool);
  }
  // Update sidebar hint.
  var hint = document.getElementById('sidebar-tool-hint');
  if (hint) {
    var clickMode = RP.drawPrefs && RP.drawPrefs.lineMode === 'click';
    if (tool === 'construction') hint.textContent = (clickMode ? 'Click the start, then the end' : 'Drag to draw a line') + ' · Esc / right-click / its button again cancels';
    else if (tool === 'point') hint.textContent = 'Click to place a reference point · Esc / right-click / its button again cancels';
    else if (tool === 'smooth') hint.textContent = (clickMode ? 'Click one end, then the other' : 'Drag from one end to the other') + ' · between two line ends it joins them smoothly · Esc / right-click / its button again cancels';
    else if (tool === 'polyline') hint.textContent = 'Click point after point · M: straight / curve · right-click, Esc, Enter or its button again ends · click the first point to close';
    else if (tool === 'constrain') hint.textContent = 'Click to select · shift-click adds · drag points to move · drag empty space to pan · Del deletes';
  }
  // Cancel any in-progress drawing when switching tools.
  RP.lineDrawing = false;
  RP.lineDrawStart = null;
  RP.hoverSnapPoint = null;
  // A drawing tool starts from a clean selection; back in the default mode
  // the selection is kept (a finished drawing selects what it made).
  if (tool !== 'constrain' && RP.clearSketchSelection) { RP.clearSketchSelection(); RP.selectedLineId = null; }
  if (RP.updateConstraintPanel) RP.updateConstraintPanel();
  RP.updateInfoPanel();
  RP.render();
};

// ======================================================================
// INFO PANEL
// ======================================================================
RP.updateInfoPanel = function() {
  if (!RP.dom.infoTool) return;
  // (A ternary chain here used to label the arc tool "Checkpoint".)
  RP.dom.infoTool.textContent = (RP.editMode === 'route')
    ? 'Route mode'
    : (RP.TOOL_LABELS[RP.activeTool] || RP.activeTool);
  RP.dom.infoSnap.textContent = RP.snapEnabled ? 'On' : 'Off';
  RP.dom.infoLines.textContent = RP.lines.length;
  var dofEl = document.getElementById('info-dof');
  if (dofEl && RP.sketchStatusInfo) {
    var si = RP.sketchStatusInfo();
    dofEl.textContent = si.text;
    RP.setTone(dofEl, si.tone);
  }
  // One route, so the useful count is how many moves it has.
  var theRoute = RP.getActiveRoute ? RP.getActiveRoute() : null;
  RP.dom.infoRoutes.textContent = theRoute ? RP.moveActions(theRoute).length : 0;
  RP.dom.infoCalibStatus.textContent = RP.calibration
    ? RP.calibration.pixelsPerMm.toFixed(4) + ' px/mm'
    : 'Not set';
  if (RP.dom.routeWpCount) {
    var r = RP.getActiveRoute();
    RP.dom.routeWpCount.textContent = r ? (r.nodes ? r.nodes.length : 0) + ' nodes' : 'No active route';
  }
};

// ======================================================================
// ROBOT / CODE CONFIG MODAL
// (single entry point so the backdrop and the button state cannot drift
//  out of sync with the dialog)
// ======================================================================
RP.setRobotOverlay = function(open) {
  RP.robotOverlayVisible = !!open;
  if (RP.dom.robotOverlay) RP.dom.robotOverlay.classList.toggle('visible', RP.robotOverlayVisible);
  if (RP.dom.robotBackdrop) RP.dom.robotBackdrop.classList.toggle('visible', RP.robotOverlayVisible);
  if (RP.dom.btnRobotConfig) RP.dom.btnRobotConfig.classList.toggle('active', RP.robotOverlayVisible);
  if (RP.robotOverlayVisible) {
    if (RP.updateRobotUI) RP.updateRobotUI();
    if (RP.updateCodeConfigUI) RP.updateCodeConfigUI();
  }
};

// ======================================================================
// togglePanel - exposed globally for onclick in HTML
// ======================================================================
window.togglePanel = function(el) {
  // The chevron in the header turns via CSS off this class.
  el.classList.toggle('collapsed');
};
