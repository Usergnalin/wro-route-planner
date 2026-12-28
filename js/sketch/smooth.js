/* ========================================================================
   smooth.js (sketch layer) - Curves: arcs and smooth corners in one entity.

   A curve's curvature rises from 0 to 1/R along a raised cosine, holds
   1/R, and falls back the same way:

       k(s) = (1/R) (1 - cos(pi s / Lt)) / 2     on each ramp (length Lt)

   `ramp` (0..1) is the share of the turn taken by the two ramps: 0 = a
   circular arc (the default), 1 = all ramp, no constant-radius part. For a
   turn theta:

       Lt = ramp * |theta| * R          each ramp
       L  = (1 + ramp) * |theta| * R    whole curve

   With a ramp it starts and ends straight, so a robot can drive it exactly
   from and into straights. The robot library's bot.curve(angle, radius,
   {.ramp}) is the same shape - lib/Bot/src/Bot.cpp baseK/baseAngle in the
   WRO2027 repo; change both together.

   ENTITY: pure topology over points, so it is constrained like anything
   else. The defining points are its ends and CORNER POINTS - where its
   tangents meet - not a centre:

       { type: 'smooth', p1, vertex, p2, ramp }              one corner point
       { type: 'smooth', p1, vertex, vertex2, p2, ramp }     two corner points

   One corner point: `vertex` is where the start and end tangents meet, so
   a line through p1 and the vertex is tangent at p1 (tangency is just
   point_on_line; the oriented form, smooth_tangent_at, is what tangency
   tools make). Turns up to just under 180 degrees.

   Two corner points: the curve is split where its heading has turned half
   the total (the apex, for a symmetric curve). `vertex` is where the start
   tangent meets the tangent there, `vertex2` where that tangent meets the
   end tangent. Each half turns under 180 degrees, so the whole curve can
   turn up to just under 360 - a U-turn is two 90 degree halves, and the
   edge vertex -> vertex2 is the apex tangent (constrain it to set how far
   the U reaches).

   Internal equations (entityDefs.smooth), all in ratio form so different
   start / end ramps would only change the ratios:
       one corner point:   |vertex - p1| = |vertex - p2|
       two corner points:  |vertex - p1| = |vertex2 - p2|,
                           |vertex2 - p1| = |vertex - p2|   (equal halves),
                           |vertex2 - vertex| = 2 * rho(theta) * leg
   Everything else - the turn, the tightest radius R, the length - is
   derived. ramp is a fixed property, not solved for.

   The type key stays 'smooth' (save files, movement templates); the UI
   calls it a Curve. Old arc entities are converted on load
   (RP.Sketch.convertArcs).
   ======================================================================== */
var RP = window.RP || {};
RP.Sketch = RP.Sketch || {};

RP.Sketch.SMOOTH_DEFAULT_RAMP = 0;
// Turns above this get two corner points when made from scratch (one
// corner point flies off towards infinity as the turn nears 180).
RP.Sketch.SMOOTH_SPLIT_ABOVE = 150 * Math.PI / 180;

function sJ(J, row, col, v) { if (col >= 0) J[row][col] += v; }

// Heading change (>= 0) from the start to s along a curve of turn |theta|
// and tightest radius 1. Closed form of the raised-cosine integral.
RP.Sketch.smoothUnitAngle = function(thetaAbs, ramp, s) {
  var Lt = ramp * thetaAbs, L = (1 + ramp) * thetaAbs;
  if (Lt <= 0) return Math.min(Math.max(s, 0), L);
  function up(u) { return u / 2 - Lt / (2 * Math.PI) * Math.sin(Math.PI * u / Lt); }
  if (s <= Lt) return up(Math.max(s, 0));
  if (s >= L - Lt) return (L - Lt) - up(Math.max(L - s, 0));
  return Lt / 2 + (s - Lt);
};

// Point at distance s along the unit curve (start at the origin heading +x,
// turning towards +y). A fixed number of steps per call keeps it smooth in
// theta for finite differences.
RP.Sketch.smoothUnitPoint = function(thetaAbs, ramp, s, steps) {
  // Composite Simpson on the exact heading: error ~ s^5 / n^4, so ~1e-10
  // at the default 96 steps, and the same function of theta whatever the
  // step count asks for - the shape and its inverse agree.
  var n = Math.max(2, (steps || 96) + ((steps || 96) % 2)), ds = s / n, x = 0, y = 0;
  for (var i = 0; i <= n; i++) {
    var w = (i === 0 || i === n) ? 1 : (i % 2 ? 4 : 2);
    var h = RP.Sketch.smoothUnitAngle(thetaAbs, ramp, i * ds);
    x += w * Math.cos(h);
    y += w * Math.sin(h);
  }
  return { x: x * ds / 3, y: y * ds / 3 };
};

// Distance from the start to the vertex (where the end tangents meet) on
// the unit curve, one corner point. The vertex is on the start tangent
// (the x axis); the end tangent leaves the end point at angle theta.
RP.Sketch.smoothUnitLeg = function(thetaAbs, ramp, steps) {
  var e = RP.Sketch.smoothUnitPoint(thetaAbs, ramp, (1 + ramp) * thetaAbs, steps || 256);
  var t = Math.tan(thetaAbs);
  if (Math.abs(thetaAbs - Math.PI / 2) < 1e-12) return e.x;
  return e.x - e.y / t;
};

// Two corner points on the unit curve: `leg` = start to the first corner
// point (along the start tangent), `mid` = that corner point to the split
// point (half the apex edge, for a symmetric curve).
RP.Sketch.smoothUnitHalf = function(thetaAbs, ramp, steps) {
  var M = RP.Sketch.smoothUnitPoint(thetaAbs, ramp, (1 + ramp) * thetaAbs / 2, steps || 256);
  var phi = thetaAbs / 2;
  var x1 = Math.abs(phi - Math.PI / 2) < 1e-12 ? M.x : M.x - M.y / Math.tan(phi);
  return { leg: x1, mid: Math.hypot(M.x - x1, M.y) };
};

function rampOf(e) {
  var f = e && e.ramp != null ? Number(e.ramp) : RP.Sketch.SMOOTH_DEFAULT_RAMP;
  return isFinite(f) ? Math.min(1, Math.max(0, f)) : RP.Sketch.SMOOTH_DEFAULT_RAMP;
}
RP.Sketch.smoothRamp = rampOf;

// Shape from raw coordinates c: [ax, ay, vx, vy, bx, by] (one corner
// point) or [ax, ay, v1x, v1y, v2x, v2y, bx, by] (two). sweep is signed in
// canvas atan2 terms, R the tightest radius. null when degenerate.
function shapeOf(c, ramp, steps) {
  var n = c.length / 2 - 1;                // edges of the corner polygon
  var h = [], d = [];
  for (var i = 0; i < n; i++) {
    var dx = c[2 * i + 2] - c[2 * i], dy = c[2 * i + 3] - c[2 * i + 1];
    d.push(Math.hypot(dx, dy));
    if (d[i] < 1e-9) return null;
    h.push(Math.atan2(dy, dx));
  }
  var sweep = 0, sign = 0;
  for (var j = 1; j < n; j++) {
    var a = wrapPi(h[j] - h[j - 1]);
    if (Math.abs(a) < 1e-6 || Math.abs(a) > Math.PI - 1e-3) return null;
    var sg = a > 0 ? 1 : -1;
    if (sign && sg !== sign) return null;  // both halves must turn the same way
    sign = sg;
    sweep += a;
  }
  var th = Math.abs(sweep), R, rho = null;
  if (n === 2) {
    var leg = RP.Sketch.smoothUnitLeg(th, ramp, steps);
    if (!(leg > 1e-9)) return null;
    R = (d[0] + d[1]) / 2 / leg;
  } else {
    var half = RP.Sketch.smoothUnitHalf(th, ramp, steps);
    if (!(half.leg > 1e-9)) return null;
    R = (d[0] + d[2]) / 2 / half.leg;
    rho = half.mid / half.leg;
  }
  return { h0: h[0], sweep: sweep, theta: th, R: R, d: d, rho: rho,
           length: (1 + ramp) * th * R, ramp: ramp };
}
RP.Sketch.smoothShapeOf = shapeOf;

// The curve's defining points in order (ends and corner points), and
// their coordinates as a flat list.
function defPts(e) {
  return e.vertex2 != null ? [e.p1, e.vertex, e.vertex2, e.p2] : [e.p1, e.vertex, e.p2];
}
RP.Sketch.smoothDefPoints = defPts;
function coordsOf(sk, e) {
  var ids = defPts(e), out = [];
  for (var i = 0; i < ids.length; i++) {
    var q = sk.entities[ids[i]];
    if (!q) return null;
    out.push(q.x, q.y);
  }
  return out;
}

// Resolved geometry of a curve: { start, vertex, vertex2 (or null), end,
// h0 (start heading), sweep (signed), radius (tightest), length, ramp } or
// null.
RP.Sketch.smoothGeometry = function(sk, e) {
  if (!e || e.type !== 'smooth') return null;
  var c = coordsOf(sk, e);
  if (!c) return null;
  var f = rampOf(e);
  var s = shapeOf(c, f);
  if (!s) return null;
  var two = c.length === 8;
  return { start: { x: c[0], y: c[1] }, vertex: { x: c[2], y: c[3] },
           vertex2: two ? { x: c[4], y: c[5] } : null,
           end: { x: c[c.length - 2], y: c[c.length - 1] },
           h0: s.h0, sweep: s.sweep, radius: s.R, length: s.length, ramp: f };
};

// Unit-curve point at distance s, placed in the sketch: start a, heading
// h0, signed sweep, radius R.
function place(ax, ay, h0, sweep, R, p) {
  var sg = sweep >= 0 ? 1 : -1;
  var cs = Math.cos(h0), sn = Math.sin(h0);
  var lx = p.x * R, ly = sg * p.y * R;
  return { x: ax + lx * cs - ly * sn, y: ay + lx * sn + ly * cs };
}

// Point on the curve at fraction u (0..1) of its length, from raw coords.
function curveAt(c, ramp, u, steps) {
  var s = shapeOf(c, ramp);
  if (!s) return null;
  var p = RP.Sketch.smoothUnitPoint(s.theta, ramp, u * (1 + ramp) * s.theta, steps || 128);
  return place(c[0], c[1], s.h0, s.sweep, s.R, p);
}

// Corner points (and the end) of a curve starting at a with heading h0,
// turning `sweep` (signed) with tightest radius R: two corner points when
// `two`, else one. The inverse of shapeOf - used to draw, split, join and
// convert old arcs.
RP.Sketch.smoothControls = function(a, h0, sweep, R, ramp, two) {
  var th = Math.abs(sweep);
  var endU = RP.Sketch.smoothUnitPoint(th, ramp, (1 + ramp) * th, 512);
  var end = place(a.x, a.y, h0, sweep, R, endU);
  var h1 = h0 + sweep;
  if (!two) {
    var leg = RP.Sketch.smoothUnitLeg(th, ramp, 512) * R;
    return { vertex: { x: a.x + leg * Math.cos(h0), y: a.y + leg * Math.sin(h0) }, vertex2: null, end: end };
  }
  var hl = RP.Sketch.smoothUnitHalf(th, ramp, 512).leg * R;
  return { vertex: { x: a.x + hl * Math.cos(h0), y: a.y + hl * Math.sin(h0) },
           vertex2: { x: end.x - hl * Math.cos(h1), y: end.y - hl * Math.sin(h1) },
           end: end };
};

// Polyline along the curve from p1 to p2, endpoints pinned exactly (the
// last few microns of integration are mapped away by a similarity about p1).
RP.Sketch.smoothPoints = function(sk, e, steps) {
  if (!e || e.type !== 'smooth') return [];
  var g = RP.Sketch.smoothGeometry(sk, e);
  if (!g) {
    var ids = defPts(e), out = [];
    for (var k = 0; k < ids.length; k++) {
      var q = sk.entities[ids[k]];
      if (!q) return [];
      out.push({ x: q.x, y: q.y });
    }
    return out;
  }
  steps = Math.max(2, steps | 0);
  var th = Math.abs(g.sweep), sg = g.sweep >= 0 ? 1 : -1, f = g.ramp;
  var L = (1 + f) * th, sub = 8, n = steps * sub, ds = L / n;
  var x = 0, y = 0, raw = [{ x: 0, y: 0 }];
  for (var i = 0; i < n; i++) {
    var h = g.h0 + sg * RP.Sketch.smoothUnitAngle(th, f, (i + 0.5) * ds);
    x += Math.cos(h) * ds * g.radius;
    y += Math.sin(h) * ds * g.radius;
    if ((i + 1) % sub === 0) raw.push({ x: x, y: y });
  }
  var a = g.start, b = g.end;
  var ex = raw[raw.length - 1].x, ey = raw[raw.length - 1].y;
  var tx = b.x - a.x, ty = b.y - a.y, d2 = ex * ex + ey * ey;
  var cr = (tx * ex + ty * ey) / d2, ci = (ty * ex - tx * ey) / d2;
  var pts = raw.map(function(p) { return { x: a.x + p.x * cr - p.y * ci, y: a.y + p.x * ci + p.y * cr }; });
  pts[0] = { x: a.x, y: a.y };
  pts[pts.length - 1] = { x: b.x, y: b.y };
  return pts;
};

// ---- internal equations ----------------------------------------------
// Reading / perturbing the defining points for finite differences.
function readPts(g, e) {
  var ids = defPts(e), out = [];
  for (var i = 0; i < ids.length; i++) { out.push(g.px(ids[i])); out.push(g.py(ids[i])); }
  return out;
}
function fdStep(g) {
  return 1e-4 * ((g.sk && g.sk.charLength) || 100);
}
// Column of coordinate k (x, y, x, y, ...) of the entity's defining points.
function colOf(g, ids, k) {
  return (k % 2 === 0) ? g.cx(ids[k >> 1]) : g.cy(ids[k >> 1]);
}
// d f(coords) / d coords by central differences, added into row `row`.
function fdInto(g, ids, pts, J, row, f) {
  var h = fdStep(g);
  for (var k = 0; k < pts.length; k++) {
    var col = colOf(g, ids, k);
    if (col < 0) continue;
    var up = pts.slice(), dn = pts.slice();
    up[k] += h; dn[k] -= h;
    var fu = f(up), fd = f(dn);
    if (fu != null && fd != null) J[row][col] += (fu - fd) / (2 * h);
  }
}
function cornerDist(c, i, j) { return Math.hypot(c[2 * i] - c[2 * j], c[2 * i + 1] - c[2 * j + 1]); }

// The apex edge against the legs (two corner points). When the shape is
// degenerate it falls back to the arc's ratio, so the row stays continuous.
function apexResidual(c, ramp) {
  var s = shapeOf(c, ramp);
  var rho = s ? s.rho : 1;
  var leg = (cornerDist(c, 0, 1) + cornerDist(c, 2, 3)) / 2;
  return cornerDist(c, 1, 2) - 2 * rho * leg;
}

// d|P - Q| into the columns of P (+) and Q (-), scaled.
function distJ(g, J, row, P, Q, scale) {
  var dx = g.px(P) - g.px(Q), dy = g.py(P) - g.py(Q), n = Math.hypot(dx, dy);
  if (n < 1e-12) return;
  dx = dx / n * scale; dy = dy / n * scale;
  sJ(J, row, g.cx(P), dx);  sJ(J, row, g.cy(P), dy);
  sJ(J, row, g.cx(Q), -dx); sJ(J, row, g.cy(Q), -dy);
}
function distG(g, P, Q) { return Math.hypot(g.px(P) - g.px(Q), g.py(P) - g.py(Q)); }

RP.Sketch.entityDefs.smooth = {
  equations: function(e) { return e.vertex2 != null ? 3 : 1; },
  weight: 'position',
  residual: function(g, e, r, row) {
    if (e.vertex2 == null) {
      r[row] = distG(g, e.p1, e.vertex) - distG(g, e.p2, e.vertex);
      return;
    }
    r[row] = distG(g, e.p1, e.vertex) - distG(g, e.p2, e.vertex2);
    r[row + 1] = distG(g, e.p1, e.vertex2) - distG(g, e.p2, e.vertex);
    r[row + 2] = apexResidual(readPts(g, e), rampOf(e));
  },
  jacobian: function(g, e, J, row) {
    if (e.vertex2 == null) {
      distJ(g, J, row, e.p1, e.vertex, 1);
      distJ(g, J, row, e.p2, e.vertex, -1);
      return;
    }
    distJ(g, J, row, e.p1, e.vertex, 1);
    distJ(g, J, row, e.p2, e.vertex2, -1);
    distJ(g, J, row + 1, e.p1, e.vertex2, 1);
    distJ(g, J, row + 1, e.p2, e.vertex, -1);
    var f = rampOf(e);
    fdInto(g, defPts(e), readPts(g, e), J, row + 2, function(c) { return apexResidual(c, f); });
  }
};

// Nearest point on the curve to (px, py): fraction u and the point, plus
// the unit normal (left of travel) there. Coarse samples, then a shrinking
// search around the best one.
//
// The hot path of point_on_smooth, which runs on every solver step, so:
// the shape is worked out once rather than per point (it's a 256-step
// integral of its own); the coarse samples come from one walk along the
// curve rather than 49 integrals from its start (they only pick where the
// search starts); and the search doesn't re-evaluate the middle it already
// has. The points the search compares are the same 128-step ones as before.
function nearestOnCurve(c, ramp, px, py) {
  var s = shapeOf(c, ramp);
  if (!s) return null;
  var L = (1 + ramp) * s.theta, sg = s.sweep >= 0 ? 1 : -1;
  var cs = Math.cos(s.h0), sn = Math.sin(s.h0);
  function d2(q) { return (q.x - px) * (q.x - px) + (q.y - py) * (q.y - py); }
  function at(u) {
    var p = RP.Sketch.smoothUnitPoint(s.theta, ramp, u * L, 128);
    var lx = p.x * s.R, ly = sg * p.y * s.R;
    return { x: c[0] + lx * cs - ly * sn, y: c[1] + lx * sn + ly * cs };
  }
  var N = 48, SUB = 4, ds = L / (N * SUB), best = 0, bestD = Infinity, ux = 0, uy = 0;
  for (var i = 0; i <= N; i++) {
    if (i > 0) {
      for (var k = 0; k < SUB; k++) {
        var h = RP.Sketch.smoothUnitAngle(s.theta, ramp, ((i - 1) * SUB + k + 0.5) * ds);
        ux += Math.cos(h) * ds; uy += Math.sin(h) * ds;
      }
    }
    var lx0 = ux * s.R, ly0 = sg * uy * s.R;
    var dq = d2({ x: c[0] + lx0 * cs - ly0 * sn, y: c[1] + lx0 * sn + ly0 * cs });
    if (dq < bestD) { bestD = dq; best = i; }
  }
  var u = best / N, du = 1 / N, dM = d2(at(u));
  for (var it = 0; it < 12; it++) {
    var uL = Math.max(0, u - du), uR = Math.min(1, u + du);
    var dL = d2(at(uL)), dR = d2(at(uR));
    if (dL < dM && dL <= dR) { u = uL; dM = dL; } else if (dR < dM) { u = uR; dM = dR; }
    du /= 2;
  }
  var p = at(u);
  var hs = s.h0 + sg * RP.Sketch.smoothUnitAngle(s.theta, ramp, u * L);
  return { u: u, x: p.x, y: p.y, nx: -Math.sin(hs), ny: Math.cos(hs) };
}

// point_on_smooth's residual and Jacobian ask for the same nearest point in
// a row (the solver assembles both at one spot): keep the last one per
// constraint. A WeakMap, so nothing lands on the saved constraint.
var nearestMemo = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
function nearestFor(con, c, ramp, px, py) {
  var key = c.join(',') + ',' + ramp + ',' + px + ',' + py;
  var m = nearestMemo && nearestMemo.get(con);
  if (m && m.key === key) return m.near;
  var near = nearestOnCurve(c, ramp, px, py);
  if (nearestMemo) nearestMemo.set(con, { key: key, near: near });
  return near;
}

// Signed distance from (px, py) to the curve defined by coords c, measured
// at fraction u along it (u held fixed, for finite differences).
function signedDistAt(c, ramp, u, px, py, nx, ny) {
  var q = curveAt(c, ramp, u, 128);
  return q ? (px - q.x) * nx + (py - q.y) * ny : null;
}

// point_on_smooth(point, curve) - the point sits on the curve, anywhere
// along its length.
RP.Sketch.registerConstraint('point_on_smooth', {
  label: 'Point on curve',
  glyph: '◡',
  equations: 1,
  weight: 'position',
  accepts: function(e) { return e.length === 2 && e[0] && e[0].type === 'point' && e[1] && e[1].type === 'smooth'; },
  residual: function(g, c, r, row) {
    var sm = g.ent(c.refs[1]), p = c.refs[0];
    var near = nearestFor(c, readPts(g, sm), rampOf(sm), g.px(p), g.py(p));
    r[row] = near ? (g.px(p) - near.x) * near.nx + (g.py(p) - near.y) * near.ny : 0;
  },
  jacobian: function(g, c, J, row) {
    var sm = g.ent(c.refs[1]), p = c.refs[0];
    var f = rampOf(sm), pts = readPts(g, sm);
    var px = g.px(p), py = g.py(p);
    var near = nearestFor(c, pts, f, px, py);
    if (!near) return;
    // The point itself: the normal. The curve's points: how the distance at
    // that same fraction changes (the nearest point's own shift doesn't
    // change the distance to first order).
    sJ(J, row, g.cx(p), near.nx);
    sJ(J, row, g.cy(p), near.ny);
    fdInto(g, defPts(sm), pts, J, row, function(cc) {
      return signedDistAt(cc, f, near.u, px, py, near.nx, near.ny);
    });
  }
});

// smooth_radius(curve, value) - its tightest radius (an arc's radius), in
// sketch px.
function radiusOf(c, f) { var s = shapeOf(c, f); return s ? s.R : null; }
RP.Sketch.registerConstraint('smooth_radius', {
  label: 'Radius',
  glyph: 'R',
  equations: 1,
  weight: 'position',
  hasValue: true,
  accepts: function(e) { return e.length === 1 && e[0] && e[0].type === 'smooth'; },
  residual: function(g, c, r, row) {
    var sm = g.ent(c.refs[0]);
    var R = radiusOf(readPts(g, sm), rampOf(sm));
    r[row] = R != null ? R - c.value : 0;
  },
  jacobian: function(g, c, J, row) {
    var sm = g.ent(c.refs[0]), f = rampOf(sm);
    fdInto(g, defPts(sm), readPts(g, sm), J, row, function(cc) { return radiusOf(cc, f); });
  }
});

// smooth_equal(curve, curve) - the same tightest radius.
RP.Sketch.registerConstraint('smooth_equal', {
  label: 'Equal radius',
  glyph: '=',
  equations: 1,
  weight: 'position',
  accepts: function(e) { return e.length === 2 && e[0] && e[0].type === 'smooth' && e[1] && e[1].type === 'smooth'; },
  residual: function(g, c, r, row) {
    var A = g.ent(c.refs[0]), B = g.ent(c.refs[1]);
    var ra = radiusOf(readPts(g, A), rampOf(A)), rb = radiusOf(readPts(g, B), rampOf(B));
    r[row] = (ra != null && rb != null) ? ra - rb : 0;
  },
  jacobian: function(g, c, J, row) {
    var A = g.ent(c.refs[0]), B = g.ent(c.refs[1]);
    var fa = rampOf(A), fb = rampOf(B);
    fdInto(g, defPts(A), readPts(g, A), J, row, function(cc) { return radiusOf(cc, fa); });
    fdInto(g, defPts(B), readPts(g, B), J, row, function(cc) {
      var v = radiusOf(cc, fb); return v == null ? null : -v;
    });
  }
});

// smooth_tangent(line, curve) - the line touches the curve somewhere along
// it (not necessarily at an end - for that, the corner point on the line is
// simpler). The curve's closest approach to the line, measured on the side
// it started on, is zero. `side` is captured when made.
function lineFrame(ax, ay, bx, by) {
  var dx = bx - ax, dy = by - ay, n = Math.hypot(dx, dy);
  if (n < 1e-12) return null;
  return { ax: ax, ay: ay, nx: -dy / n, ny: dx / n };
}
function touchSamples(c, ramp, N) {
  var out = [];
  for (var i = 0; i <= N; i++) out.push(curveAt(c, ramp, i / N, 96));
  return out;
}
// Closest approach: { u, d } with d = side * signed distance, minimised.
function closestApproach(c, ramp, lf, side) {
  var N = 48, pts = touchSamples(c, ramp, N);
  if (!pts[0]) return null;
  function dAt(q) { return side * ((q.x - lf.ax) * lf.nx + (q.y - lf.ay) * lf.ny); }
  var best = 0, bestD = Infinity;
  for (var i = 0; i <= N; i++) { var d = dAt(pts[i]); if (d < bestD) { bestD = d; best = i; } }
  var u = best / N, du = 1 / N;
  for (var it = 0; it < 12; it++) {
    var uL = Math.max(0, u - du), uR = Math.min(1, u + du);
    var dL = dAt(curveAt(c, ramp, uL, 128)), dR = dAt(curveAt(c, ramp, uR, 128));
    var dM = dAt(curveAt(c, ramp, u, 128));
    if (dL < dM && dL <= dR) u = uL; else if (dR < dM) u = uR;
    du /= 2;
  }
  return { u: u, d: dAt(curveAt(c, ramp, u, 128)) };
}
RP.Sketch.registerConstraint('smooth_tangent', {
  label: 'Tangent',
  glyph: 'T',
  equations: 1,
  weight: 'position',
  accepts: function(e) {
    return e.length === 2 && e[0] && e[0].type === 'line' && e[1] && e[1].type === 'smooth';
  },
  init: function(c, sk) {
    var line = sk.entities[c.refs[0]], sm = sk.entities[c.refs[1]];
    var a = sk.entities[line.p1], b = sk.entities[line.p2];
    var cc = coordsOf(sk, sm), f = rampOf(sm);
    var lf = lineFrame(a.x, a.y, b.x, b.y);
    c.side = 1;
    if (!lf || !cc) return;
    // The side the bulk of the curve is on
    var pts = touchSamples(cc, f, 16), sum = 0;
    for (var i = 0; i < pts.length; i++) {
      if (pts[i]) sum += (pts[i].x - lf.ax) * lf.nx + (pts[i].y - lf.ay) * lf.ny;
    }
    c.side = sum < 0 ? -1 : 1;
  },
  residual: function(g, c, r, row) {
    var line = g.ent(c.refs[0]), sm = g.ent(c.refs[1]);
    var lf = lineFrame(g.px(line.p1), g.py(line.p1), g.px(line.p2), g.py(line.p2));
    var ca = lf && closestApproach(readPts(g, sm), rampOf(sm), lf, c.side || 1);
    r[row] = ca ? ca.d : 0;
  },
  jacobian: function(g, c, J, row) {
    var line = g.ent(c.refs[0]), sm = g.ent(c.refs[1]);
    var f = rampOf(sm), side = c.side || 1, pts = readPts(g, sm);
    var L = [g.px(line.p1), g.py(line.p1), g.px(line.p2), g.py(line.p2)];
    var lf = lineFrame(L[0], L[1], L[2], L[3]);
    var ca = lf && closestApproach(pts, f, lf, side);
    if (!ca) return;
    // At the closest approach u held fixed (it is a minimum along u).
    function along(cc, LL) {
      var q = curveAt(cc, f, ca.u, 128), fr = lineFrame(LL[0], LL[1], LL[2], LL[3]);
      return (q && fr) ? side * ((q.x - fr.ax) * fr.nx + (q.y - fr.ay) * fr.ny) : null;
    }
    fdInto(g, defPts(sm), pts, J, row, function(cc) { return along(cc, L); });
    fdInto(g, [line.p1, line.p2], L, J, row, function(LL) { return along(pts, LL); });
  }
});

// smooth_tangent_at(line, curve, end) - the line runs smoothly into the
// curve AT one of its ends (end = the curve's p1 or p2): the line's
// direction and the curve's tangent there - towards / from the corner point
// next to that end - agree, to within `orient` (0 or pi, captured when made).
// With the end on the line (coincident, usually) that puts the corner point
// on the line too.
//
// Oriented, like the old arcs' endpoint tangency (modelled on FreeCAD's):
// a line folded back over the curve is an error of pi, not a solution, so
// the solver steers away from it - which "corner point on the line" alone
// cannot say. A degenerate line or leg has no direction and must not read
// as satisfied (collapsing it would be the cheapest way to zero the row),
// so it is a right angle's error.
function tangentAtVectors(g, c) {
  var line = g.ent(c.refs[0]), cv = g.ent(c.refs[1]), atStart = c.refs[2] === cv.p1;
  var P = atStart ? cv.p1 : cv.p2;
  var V = atStart ? cv.vertex : (cv.vertex2 != null ? cv.vertex2 : cv.vertex);
  var dx = g.px(line.p2) - g.px(line.p1), dy = g.py(line.p2) - g.py(line.p1);
  // travel direction along the curve at that end
  var tx = atStart ? g.px(V) - g.px(P) : g.px(P) - g.px(V);
  var ty = atStart ? g.py(V) - g.py(P) : g.py(P) - g.py(V);
  return { line: line, P: P, V: V, atStart: atStart, dx: dx, dy: dy, tx: tx, ty: ty };
}
function tangentAtAngle(v) {
  return Math.atan2(v.dx * v.ty - v.dy * v.tx, v.dx * v.tx + v.dy * v.ty);
}
RP.Sketch.smoothTangentOrient = function(sk, c) {
  var g = { px: function(id) { return sk.entities[id].x; }, py: function(id) { return sk.entities[id].y; },
            ent: function(id) { return sk.entities[id]; } };
  return Math.abs(tangentAtAngle(tangentAtVectors(g, c))) > Math.PI / 2 ? Math.PI : 0;
};
RP.Sketch.registerConstraint('smooth_tangent_at', {
  label: 'Tangent',
  glyph: 'T',
  equations: 1,
  weight: 'angle',
  accepts: function(e) {
    return e.length === 3 && e[0] && e[0].type === 'line' && e[1] && e[1].type === 'smooth' &&
           e[2] && e[2].type === 'point' && (e[2].id === e[1].p1 || e[2].id === e[1].p2);
  },
  init: function(c, sk) { c.orient = RP.Sketch.smoothTangentOrient(sk, c); },
  residual: function(g, c, r, row) {
    var v = tangentAtVectors(g, c);
    if (Math.hypot(v.dx, v.dy) < 1e-9 || Math.hypot(v.tx, v.ty) < 1e-9) { r[row] = Math.PI / 2; return; }
    r[row] = wrapPi(tangentAtAngle(v) - (c.orient || 0));
  },
  jacobian: function(g, c, J, row) {
    var v = tangentAtVectors(g, c);
    var qd = v.dx * v.dx + v.dy * v.dy, qt = v.tx * v.tx + v.ty * v.ty;
    if (qd < 1e-18 || qt < 1e-18) return;
    // f = phi(t) - phi(d); dphi(w) = (w.x dw.y - w.y dw.x) / |w|^2
    sJ(J, row, g.cx(v.line.p2), v.dy / qd);  sJ(J, row, g.cy(v.line.p2), -v.dx / qd);
    sJ(J, row, g.cx(v.line.p1), -v.dy / qd); sJ(J, row, g.cy(v.line.p1), v.dx / qd);
    // t = V - P at the start, P - V at the end
    var hd = v.atStart ? v.V : v.P, tl = v.atStart ? v.P : v.V;
    sJ(J, row, g.cx(hd), -v.ty / qt); sJ(J, row, g.cy(hd), v.tx / qt);
    sJ(J, row, g.cx(tl), v.ty / qt);  sJ(J, row, g.cy(tl), -v.tx / qt);
  }
});

// ---- old arcs -> curves ------------------------------------------------
// Arcs were a centre plus two ends. Each becomes a curve with ramp 0 - the
// same circle - with one corner point up to SMOOTH_SPLIT_ABOVE and two
// beyond. It keeps the arc's id and ends, so routes and metadata still
// point at it; the centre point goes. Constraints are carried over:
//   radius               -> smooth_radius
//   point_on_arc         -> point_on_smooth
//   tangent_at(line, ..) -> smooth_tangent_at (the same, on the curve)
//   tangent(line, arc)   -> smooth_tangent_at where the line meets an end,
//                           else smooth_tangent
//   equal(arc, arc)      -> smooth_equal
// Anything on the centre point is dropped (there is no centre any more).
// Returns the number of arcs converted.
RP.Sketch.convertArcs = function(sk) {
  var ids = RP.Sketch.entityIds(sk), arcs = {}, n = 0;
  for (var i = 0; i < ids.length; i++) {
    var e = sk.entities[ids[i]];
    if (e && e.type === 'arc') arcs[e.id] = e;
  }
  for (var id in arcs) {
    var arc = arcs[id];
    var cen = sk.entities[arc.center], a = sk.entities[arc.p1], b = sk.entities[arc.p2];
    var made = null;
    if (cen && a && b) made = RP.Sketch.smoothFromArc(sk, cen, a, b, !!arc.ccw);
    var sm = { id: arc.id, type: 'smooth', p1: arc.p1, p2: arc.p2, ramp: 0 };
    if (made) {
      sm.vertex = made.vertex;
      if (made.vertex2 != null) sm.vertex2 = made.vertex2;
    } else {
      // Degenerate: a 90 degree corner over the chord, to be fixed by hand
      var pv = RP.Sketch.addPoint(sk, (a.x + b.x) / 2 - (b.y - a.y) / 2, (a.y + b.y) / 2 + (b.x - a.x) / 2);
      sm.vertex = pv.id;
    }
    sk.entities[arc.id] = sm;
    arc._sm = sm;
    n++;
  }
  // Constraints on the arcs
  var find = RP.Sketch.coincidenceClusters(sk);
  // The curve end that is on the line - one of its ends, or held on it by
  // point_on_line - or null. Tangent there means tangent AT that end.
  function sharedEnd(line, cv) {
    if (!line || line.type !== 'line') return null;
    var ends = [find(line.p1), find(line.p2)];
    for (var q in sk.constraints) {
      var pc = sk.constraints[q];
      if (pc.type === 'point_on_line' && pc.refs[1] === line.id) ends.push(find(pc.refs[0]));
    }
    if (ends.indexOf(find(cv.p1)) >= 0) return cv.p1;
    if (ends.indexOf(find(cv.p2)) >= 0) return cv.p2;
    return null;
  }
  var cids = RP.Sketch.constraintIds(sk);
  for (var k = 0; k < cids.length; k++) {
    var c = sk.constraints[cids[k]];
    var hits = c.refs.filter(function(r) { return arcs[r]; });
    if (!hits.length) continue;
    var A = arcs[hits[0]];
    var repl = null;
    if (c.type === 'radius') repl = { type: 'smooth_radius', refs: [A.id], value: c.value };
    else if (c.type === 'point_on_arc') repl = { type: 'point_on_smooth', refs: c.refs.slice() };
    else if (c.type === 'equal' && hits.length === 2) repl = { type: 'smooth_equal', refs: c.refs.slice() };
    else if (c.type === 'tangent' || c.type === 'tangent_at') {
      // Joined at an end (always so for tangent_at): that end's corner point
      // on the line. Otherwise touching somewhere along it.
      var sm2 = A._sm, line = sk.entities[c.refs[0]];
      var at = c.type === 'tangent_at' ? c.refs[2] : sharedEnd(line, sm2);
      if (at != null) {
        var endId = (find(at) === find(sm2.p1)) ? sm2.p1 : sm2.p2;
        repl = { type: 'smooth_tangent_at', refs: [c.refs[0], A.id, endId] };
      } else {
        repl = { type: 'smooth_tangent', refs: c.refs.slice() };
      }
    }
    delete sk.constraints[c.id];
    if (repl) {
      try { RP.Sketch.addConstraint(sk, repl.type, repl.refs, repl.value); } catch (err) { /* dropped */ }
    }
  }
  // The centres go, with anything still on them
  for (var id2 in arcs) {
    var cid = arcs[id2].center;
    delete arcs[id2]._sm;
    if (cid == null || !sk.entities[cid]) continue;
    var used = RP.Sketch.entityIds(sk).some(function(eid) {
      var o = sk.entities[eid];
      return o && o.type !== 'point' && RP.Sketch.referencesEntity(o, cid);
    });
    if (!used) RP.Sketch.removeEntity(sk, cid);
  }
  return n;
};

RP.Sketch.hasArcs = function(sk) {
  for (var id in sk.entities) if (sk.entities[id] && sk.entities[id].type === 'arc') return true;
  return false;
};

// Corner points for the arc around centre cen from a to b (ccw = increasing
// angle in canvas terms), added to the sketch. -> { vertex, vertex2 } ids,
// or null when degenerate.
RP.Sketch.smoothFromArc = function(sk, cen, a, b, ccw) {
  var R = Math.hypot(a.x - cen.x, a.y - cen.y);
  if (R < 1e-9) return null;
  var a0 = Math.atan2(a.y - cen.y, a.x - cen.x), a1 = Math.atan2(b.y - cen.y, b.x - cen.x);
  var TAU = 2 * Math.PI, d = ((a1 - a0) % TAU + TAU) % TAU;
  var sweep = ccw ? d : d - TAU;
  if (Math.abs(sweep) < 1e-6 || Math.abs(sweep) > TAU - 1e-3) return null;
  var h0 = a0 + (sweep >= 0 ? 1 : -1) * Math.PI / 2;
  var two = Math.abs(sweep) > RP.Sketch.SMOOTH_SPLIT_ABOVE;
  var ctl = RP.Sketch.smoothControls(a, h0, sweep, R, 0, two);
  var v1 = RP.Sketch.addPoint(sk, ctl.vertex.x, ctl.vertex.y);
  var v2 = two ? RP.Sketch.addPoint(sk, ctl.vertex2.x, ctl.vertex2.y) : null;
  return { vertex: v1.id, vertex2: v2 ? v2.id : null };
};
