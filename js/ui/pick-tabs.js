/* ========================================================================
   pick-tabs.js - Picking one of several overlapping lines / curves.

   With no tool, rest the cursor where 2 or more lines, curves or points are
   within reach and each gets a small tab with its geometry-list name ("L12",
   "C4", "P2"), sitting on that geometry near the cursor. Tabs slide along
   their own geometry until they don't overlap, so even lines drawn on top
   of each other get one each. Hovering a tab highlights its geometry;
   clicking it selects it (shift adds), like clicking the geometry.

   The layout is frozen while the cursor stays near where they opened or on
   a tab, so they don't jump around as you reach for one. Moving away, a
   press anywhere else, zooming or a tool closes them.
   ======================================================================== */
var RP = window.RP || {};

RP.pickTabs = null;        // { ax, ay, tabs: [{ id, label, x, y, w, h }], hover }

var PICK_REACH = 10;       // px: what counts as "under the cursor"
var PICK_DWELL = 180;      // ms of rest before they open
var PICK_KEEP = 36;        // px from where they opened that keeps them up
var TAB_H = 17, TAB_STEP = 22, TAB_FONT = 'bold 11px -apple-system, sans-serif';

// The geometry list's name, short: Line 12 -> L12
RP.geoShortName = function(id) {
  var i;
  for (i = 0; i < RP.lines.length; i++) if (RP.lines[i].id === id) return 'L' + (i + 1);
  var sm = RP.smooths || [];
  for (i = 0; i < sm.length; i++) if (sm[i].id === id) return 'C' + (i + 1);
  for (i = 0; i < RP.points.length; i++) if (RP.points[i].id === id) return RP.points[i].name || ('P' + (i + 1));
  return '?';
};

// A path to slide a tab along: the geometry as a polyline (image coords),
// with where along it (s, image units) its nearest point to (ix, iy) is
function pickPath(kind, view, ix, iy) {
  var pts;
  if (kind === 'line') pts = [{ x: view.x1, y: view.y1 }, { x: view.x2, y: view.y2 }];
  else if (kind === 'smooth') pts = RP.Sketch.smoothPoints(RP.sketch, RP.sketch.entities[view.id], 48);
  else {
    // A point: a short horizontal run through it
    var r = 4 * TAB_STEP / (RP.scale || 1);
    pts = [{ x: view.x - r, y: view.y }, { x: view.x + r, y: view.y }];
  }
  if (!pts || pts.length < 2) return null;
  var best = Infinity, bestS = 0, acc = 0, cum = [0];
  for (var i = 0; i < pts.length - 1; i++) {
    var a = pts[i], b = pts[i + 1];
    var dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
    var t = L > 1e-12 ? Math.max(0, Math.min(1, ((ix - a.x) * dx + (iy - a.y) * dy) / (L * L))) : 0;
    var d = Math.hypot(a.x + t * dx - ix, a.y + t * dy - iy);
    if (d < best) { best = d; bestS = acc + t * L; }
    acc += L;
    cum.push(acc);
  }
  return { pts: pts, cum: cum, len: acc, s0: bestS, dist: best };
}

function pathAt(path, s) {
  if (s < 0 || s > path.len) return null;
  for (var i = 0; i < path.pts.length - 1; i++) {
    if (s <= path.cum[i + 1] || i === path.pts.length - 2) {
      var L = path.cum[i + 1] - path.cum[i], t = L > 1e-12 ? (s - path.cum[i]) / L : 0;
      var a = path.pts[i], b = path.pts[i + 1];
      return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
    }
  }
  return null;
}

// Everything within reach of (ix, iy), nearest first
RP.pickCandidates = function(ix, iy) {
  var reach = PICK_REACH / (RP.scale || 1), out = [];
  function consider(kind, v) {
    if (v.visible === false) return;
    var p = pickPath(kind, v, kind === 'point' ? v.x : ix, kind === 'point' ? v.y : iy);
    if (!p) return;
    var d = kind === 'point' ? Math.hypot(v.x - ix, v.y - iy) : p.dist;
    if (d < reach) out.push({ id: v.id, kind: kind, path: p, d: d });
  }
  RP.lines.forEach(function(l) { consider('line', l); });
  (RP.smooths || []).forEach(function(s) { consider('smooth', s); });
  RP.points.forEach(function(p) { consider('point', p); });
  out.sort(function(a, b) { return a.d - b.d; });
  return out;
};

var measureCtx = null;
function tabWidth(text) {
  if (!measureCtx && typeof document !== 'undefined' && document.createElement) {
    var c = document.createElement('canvas');
    measureCtx = c.getContext && c.getContext('2d');
  }
  if (measureCtx) { measureCtx.font = TAB_FONT; return Math.ceil(measureCtx.measureText(text).width) + 10; }
  return text.length * 7 + 10;
}

// Lay the tabs out for a rest at (ix, iy); null when there's nothing to
// choose between (under 2 candidates, or a point handle - those win anyway)
RP.openPickTabs = function(ix, iy) {
  RP.pickTabs = null;
  var hit = RP.sketchHitTest(ix, iy);
  if (hit && hit.kind === 'point' && !RP.points.some(function(p) { return p.id === hit.id; })) return null;
  var cands = RP.pickCandidates(ix, iy);
  if (cands.length < 2) return null;
  var s = RP.scale || 1, placed = [];
  function clashes(x, y, w) {
    // In screen px. Keep clear of each other and of the cursor itself.
    var sx = (x - ix) * s, sy = (y - iy) * s;
    if (Math.abs(sx) < w / 2 + 4 && Math.abs(sy) < TAB_H / 2 + 4) return true;
    return placed.some(function(t) {
      return Math.abs((x - t.x) * s) < (w + t.w) / 2 + 3 && Math.abs((y - t.y) * s) < (TAB_H + t.h) / 2 + 2;
    });
  }
  cands.forEach(function(c) {
    var label = RP.geoShortName(c.id), w = tabWidth(label), at = null;
    // Out from the nearest point, alternating sides, along the geometry
    for (var k = 1; k <= 12 && !at; k++) {
      var off = Math.ceil(k / 2) * (k % 2 ? 1 : -1) * TAB_STEP / s;
      var q = pathAt(c.path, c.path.s0 + off);
      if (q && !clashes(q.x, q.y, w)) at = q;
    }
    if (!at) {
      // Nowhere free on it (short, or boxed in): stack beside the cursor
      for (var j = 1; j < 20 && !at; j++) {
        var y = iy + j * (TAB_H + 3) / s;
        if (!clashes(ix + 24 / s, y, w)) at = { x: ix + 24 / s, y: y };
      }
    }
    if (at) placed.push({ id: c.id, label: label, x: at.x, y: at.y, w: w, h: TAB_H });
  });
  RP.pickTabs = { ax: ix, ay: iy, tabs: placed, hover: null };
  return RP.pickTabs;
};

RP.closePickTabs = function() {
  if (pickTimer) { clearTimeout(pickTimer); pickTimer = null; }
  if (!RP.pickTabs) return;
  RP.pickTabs = null;
  if (RP.render) RP.render();
};

// The tab at (ix, iy), or null
RP.pickTabAt = function(ix, iy) {
  var pt = RP.pickTabs, s = RP.scale || 1;
  if (!pt) return null;
  for (var i = pt.tabs.length - 1; i >= 0; i--) {
    var t = pt.tabs[i];
    if (Math.abs((ix - t.x) * s) <= t.w / 2 && Math.abs((iy - t.y) * s) <= t.h / 2) return t;
  }
  return null;
};

// Still inside what keeps them open?
function pickKeep(ix, iy) {
  var pt = RP.pickTabs, s = RP.scale || 1;
  if (Math.hypot(ix - pt.ax, iy - pt.ay) * s < PICK_KEEP) return true;
  return pt.tabs.some(function(t) {
    return Math.abs((ix - t.x) * s) <= t.w / 2 + 8 && Math.abs((iy - t.y) * s) <= t.h / 2 + 8;
  });
}

// Mouse move with no tool and no button down. Returns the geometry to
// treat as hovered (a hovered tab's, else the usual hit test).
var pickTimer = null, pickRest = null;
RP.pickTabsMove = function(ix, iy) {
  var s = RP.scale || 1;
  if (RP.pickTabs) {
    if (pickKeep(ix, iy)) {
      var t = RP.pickTabAt(ix, iy), h = t ? t.id : null;
      if (h !== RP.pickTabs.hover) { RP.pickTabs.hover = h; RP.render(); }
      if (t) return t.id;
      var g0 = RP.sketchHitTest(ix, iy);
      return g0 ? g0.id : null;
    }
    RP.closePickTabs();
  }
  // Wait for the cursor to rest before opening any
  if (!pickRest || Math.hypot(ix - pickRest.x, iy - pickRest.y) * s > 4) {
    pickRest = { x: ix, y: iy };
    if (pickTimer) clearTimeout(pickTimer);
    pickTimer = setTimeout(function() {
      pickTimer = null;
      if (RP.activeTool !== 'constrain' || RP.editMode === 'route' || RP.isDragging ||
          RP.sketchDrag || RP.pressPick || !RP.lastMouseImg) return;
      var m = RP.lastMouseImg;
      if (Math.hypot(m.x - pickRest.x, m.y - pickRest.y) * (RP.scale || 1) > 4) return;
      if (RP.openPickTabs(m.x, m.y)) RP.render();
    }, PICK_DWELL);
  }
  var g = RP.sketchHitTest(ix, iy);
  return g ? g.id : null;
};

RP.drawPickTabs = function(ctx) {
  var pt = RP.pickTabs;
  if (!pt || RP.editMode === 'route') return;
  var s = RP.scale || 1;
  ctx.save();
  ctx.font = TAB_FONT.replace('11px', (11 / s) + 'px');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  pt.tabs.forEach(function(t) {
    var sel = RP.isSketchSelected(t.id) || RP.selectedLineId === t.id;
    var hov = pt.hover === t.id;
    var w = t.w / s, h = t.h / s, r = h / 2;
    var x0 = t.x - w / 2, y0 = t.y - h / 2;
    ctx.beginPath();
    ctx.moveTo(x0 + r, y0);
    ctx.arcTo(x0 + w, y0, x0 + w, y0 + h, r);
    ctx.arcTo(x0 + w, y0 + h, x0, y0 + h, r);
    ctx.arcTo(x0, y0 + h, x0, y0, r);
    ctx.arcTo(x0, y0, x0 + w, y0, r);
    ctx.closePath();
    ctx.fillStyle = hov ? (RP.HOVER_GEO_COLOR || '#66ccff') : (sel ? '#ffee44' : 'rgba(20,20,26,0.92)');
    ctx.fill();
    ctx.lineWidth = 1.2 / s;
    ctx.strokeStyle = sel ? '#ffee44' : 'rgba(255,255,255,0.85)';
    ctx.stroke();
    ctx.fillStyle = (hov || sel) ? '#111' : '#fff';
    ctx.fillText(t.label, t.x, t.y + 0.5 / s);
  });
  ctx.restore();
};
