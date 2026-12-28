/* ========================================================================
   pick-tabs.js - A tab on every line and curve, for picking between
   geometry that overlaps.

   Each visible line gets a small tab sticking out of its middle (a curve:
   out of its apex), on the side away from its value and badges. It's part
   of the line: drawn in the same outline and colour (render.js
   strokeOutlined), so a selected line's tab is yellow with it. Where two
   tabs would overlap - parallel lines close together, lines drawn on top
   of each other - the later one slides along its own geometry until it's
   clear. Hovering a tab highlights its geometry and shows its list name;
   clicking it selects it (shift adds or removes), like clicking the
   geometry.

   Tabs are sized on the mat (mm), so they shrink as you zoom out, capped
   so they don't get huge zoomed in. Config > Appearance turns them off.
   ======================================================================== */
var RP = window.RP || {};

RP._geoTabs = [];

var TAB_W_MM = 4.5;        // across: along the geometry
var TAB_D_MM = 13;         // out from the geometry
var TAB_D_MAX_PX = 13;     // zoomed in, no deeper than this on screen
var TAB_MIN_PX = 3;        // zoomed out to under this deep, no tabs at all

// The geometry list's name, short: Line 12 -> L12
RP.geoShortName = function(id) {
  var i;
  for (i = 0; i < RP.lines.length; i++) if (RP.lines[i].id === id) return 'L' + (i + 1);
  var sm = RP.smooths || [];
  for (i = 0; i < sm.length; i++) if (sm[i].id === id) return 'C' + (i + 1);
  return '?';
};

// Tab size in image units at the current zoom
RP.tabSize = function() {
  var s = RP.scale || 1;
  var ppm = (RP.calibration && RP.calibration.pixelsPerMm) || 1;
  var w = TAB_W_MM * ppm, d = TAB_D_MM * ppm;
  if (d * s > TAB_D_MAX_PX) { var k = TAB_D_MAX_PX / (d * s); w *= k; d *= k; }
  return { w: w, d: d };
};

// The geometry as a polyline with cumulative lengths, and the side its tab
// goes on: away from where RP.drawSketchOverlay puts the value and badges
function tabPath(kind, v) {
  var sk = RP.sketch, pts, side;
  if (kind === 'line') {
    pts = [{ x: v.x1, y: v.y1 }, { x: v.x2, y: v.y2 }];
    var dx = v.x2 - v.x1, dy = v.y2 - v.y1, L = Math.hypot(dx, dy) || 1;
    var nx = -dy / L, ny = dx / L;
    if (ny > 0) { nx = -nx; ny = -ny; }          // the annotation side ...
    side = { x: -nx, y: -ny };                   // ... and the other one
  } else {
    var e = sk.entities[v.id];
    if (!e) return null;
    pts = RP.Sketch.smoothPoints(sk, e, 32);
    if (pts.length < 2) return null;
    // Annotations go towards the corner point(s), the outside of the turn:
    // the tab goes inside it
    var vt = sk.entities[e.vertex], vt2 = e.vertex2 != null ? sk.entities[e.vertex2] : vt;
    var mid = pts[Math.floor(pts.length / 2)];
    var ox = (vt.x + vt2.x) / 2 - mid.x, oy = (vt.y + vt2.y) / 2 - mid.y, ol = Math.hypot(ox, oy) || 1;
    side = { x: -ox / ol, y: -oy / ol };
  }
  var cum = [0];
  for (var i = 0; i < pts.length - 1; i++)
    cum.push(cum[i] + Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y));
  return { pts: pts, cum: cum, len: cum[cum.length - 1], side: side };
}

// Point and direction at arc length s
function tabAt(path, s) {
  var n = path.pts.length;
  for (var i = 0; i < n - 1; i++) {
    if (s <= path.cum[i + 1] || i === n - 2) {
      var L = path.cum[i + 1] - path.cum[i], t = L > 1e-12 ? (s - path.cum[i]) / L : 0;
      var a = path.pts[i], b = path.pts[i + 1];
      var tx = L > 1e-12 ? (b.x - a.x) / L : 1, ty = L > 1e-12 ? (b.y - a.y) / L : 0;
      // The normal on the tab's side, here (a curve turns)
      var nx = -ty, ny = tx;
      if (nx * path.side.x + ny * path.side.y < 0) { nx = -nx; ny = -ny; }
      return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), tx: tx, ty: ty, nx: nx, ny: ny };
    }
  }
  return null;
}

// Do two tabs (rectangles from their anchor out along n) overlap, with a
// margin? Separating axes: each one's along and out directions.
function tabsOverlap(a, b, w, d, margin) {
  var ca = { x: a.x + a.nx * d / 2, y: a.y + a.ny * d / 2 };
  var cb = { x: b.x + b.nx * d / 2, y: b.y + b.ny * d / 2 };
  var hx = w / 2 + margin / 2, hy = d / 2 + margin / 2;
  var axes = [[a.tx, a.ty], [a.nx, a.ny], [b.tx, b.ty], [b.nx, b.ny]];
  for (var i = 0; i < 4; i++) {
    var ax = axes[i][0], ay = axes[i][1];
    var dist = Math.abs((cb.x - ca.x) * ax + (cb.y - ca.y) * ay);
    var ra = hx * Math.abs(a.tx * ax + a.ty * ay) + hy * Math.abs(a.nx * ax + a.ny * ay);
    var rb = hx * Math.abs(b.tx * ax + b.ty * ay) + hy * Math.abs(b.nx * ax + b.ny * ay);
    if (dist > ra + rb) return false;
  }
  return true;
}

// Where every tab goes. Each starts at the middle of its geometry; one that
// would overlap a tab already placed slides along its geometry, alternating
// either side of the middle, until it's clear. In mat units, so the layout
// holds as you zoom (until the size cap kicks in).
RP.layoutGeoTabs = function() {
  var out = [];
  if (!RP.sketch || RP.editMode === 'route' || !RP.display || RP.display.tabs === 'off') return out;
  var sz = RP.tabSize(), w = sz.w, d = sz.d, s = RP.scale || 1;
  if (d * s < TAB_MIN_PX) return out;
  var step = w * 1.8, margin = w * 0.5;
  var items = [];
  // Not on mat lines (reference geometry): hundreds of them, and the tabs
  // are for picking between the lines you drew
  RP.lines.forEach(function(l) { if (l.visible !== false && l.role !== RP.REFERENCE_ROLE) items.push({ kind: 'line', v: l }); });
  (RP.smooths || []).forEach(function(c) { if (c.visible !== false && c.role !== RP.REFERENCE_ROLE) items.push({ kind: 'smooth', v: c }); });
  // A grid of what's placed, so a busy mat doesn't go quadratic
  var cellSize = d * 2.5, grid = {};
  function near(p) {
    var gx = Math.floor(p.x / cellSize), gy = Math.floor(p.y / cellSize), list = [];
    for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) {
      var cell = grid[(gx + i) + ',' + (gy + j)];
      if (cell) list = list.concat(cell);
    }
    return list;
  }
  items.forEach(function(it) {
    var path = tabPath(it.kind, it.v);
    if (!path) return;
    var mid = path.len / 2, at = null;
    for (var k = 0; k <= 16 && !at; k++) {
      var off = Math.ceil(k / 2) * (k % 2 ? 1 : -1) * step;
      var sAt = mid + off;
      if (k && (sAt < w / 2 || sAt > path.len - w / 2)) continue;
      var p = tabAt(path, sAt);
      if (p && !near(p).some(function(o) { return tabsOverlap(p, o, w, d, margin); })) at = p;
    }
    if (!at) at = tabAt(path, mid);          // boxed in: overlap rather than vanish
    if (!at) return;
    var key = Math.floor(at.x / cellSize) + ',' + Math.floor(at.y / cellSize);
    (grid[key] = grid[key] || []).push(at);
    out.push({ id: it.v.id, x: at.x, y: at.y, tx: at.tx, ty: at.ty, nx: at.nx, ny: at.ny, w: w, d: d });
  });
  return out;
};

// Stroke a tab as a square-ended bar out of its line. grow: the outline
// pass, wider and a little longer than the fill.
RP.strokeTab = function(ctx, t, grow) {
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.lineWidth = t.w + 2 * grow;
  ctx.beginPath();
  ctx.moveTo(t.x, t.y);
  ctx.lineTo(t.x + t.nx * (t.d + grow), t.y + t.ny * (t.d + grow));
  ctx.stroke();
  ctx.restore();
};

// The tab at (ix, iy), or null. A couple of pixels generous.
RP.pickTabAt = function(ix, iy) {
  var s = RP.scale || 1, tabs = RP._geoTabs || [], slack = 2 / s;
  for (var i = tabs.length - 1; i >= 0; i--) {
    var t = tabs[i], dx = ix - t.x, dy = iy - t.y;
    var u = dx * t.tx + dy * t.ty, v = dx * t.nx + dy * t.ny;
    if (Math.abs(u) <= t.w / 2 + slack && v >= 0 && v <= t.d + slack) return t;
  }
  return null;
};

// The hovered tab's list name, beyond its end (the tabs themselves are
// drawn with their geometry, in render.js)
RP.drawGeoTabs = function(ctx) {
  var id = RP.canvasHoverId, tabs = RP._geoTabs || [], t = null;
  for (var i = 0; i < tabs.length; i++) if (tabs[i].id === id) t = tabs[i];
  if (!t) return;
  var s = RP.scale || 1, out = t.d + 9 / s;
  var lx = t.x + t.nx * out, ly = t.y + t.ny * out;
  ctx.save();
  ctx.font = 'bold ' + (11 / s) + 'px -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3.5 / s;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(RP.geoShortName(t.id), lx, ly);
  ctx.fillStyle = '#fff';
  ctx.fillText(RP.geoShortName(t.id), lx, ly);
  ctx.restore();
};
