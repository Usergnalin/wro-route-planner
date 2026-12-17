/* ========================================================================
   polyline.js - The Polyline tool: a chain of straights and curves drawn
   by clicking, like FreeCAD's sketcher polyline.

   Click a start, then click point after point. Each click ends a segment
   at that point and starts the next one there, joined (coincident). M
   switches the next segment between a straight and a curve (an arc, ramp
   0). Where a straight meets a curve the join is tangent, so the robot's
   path doesn't kink:
     - a curve after a straight leaves along it (smooth_tangent_at);
     - a straight after a curve leaves along the curve's end, as far as the
       click is along that direction (smooth_tangent_at);
     - a curve after a curve starts out tangent (not constrained - there is
       no line between them to hold it).
   Snapping and auto-constraints are the Line / Curve tools': onto ends
   (coincident), along lines, intersections, and - for a free straight -
   horizontal / vertical.
   Right-click, Esc, Enter or a double-click ends it and keeps what's
   drawn; clicking the first point again closes the loop. Then it's back to
   the default mode with the whole chain selected.
   ======================================================================== */
var RP = window.RP || {};

RP.poly = null;            // the polyline being drawn
RP.polyMode = 'line';      // 'line' | 'smooth' - the next segment, remembered

// Where a segment ends and which way it's heading there
function polyEnd(sk, poly) {
  if (!poly.prev) return { x: poly.start.x, y: poly.start.y, dir: null };
  var e = sk.entities[poly.prev.entId], p = sk.entities[poly.prev.pointId];
  if (!e || !p) return null;
  var from = e.type === 'line' ? sk.entities[e.p1]
           : sk.entities[e.vertex2 != null ? e.vertex2 : e.vertex];
  var dx = p.x - from.x, dy = p.y - from.y, n = Math.hypot(dx, dy);
  return { x: p.x, y: p.y, dir: n > 1e-9 ? { x: dx / n, y: dy / n } : null };
}

// What the next segment would be for a click at (x, y): kind, its far end
// and the curve's corner point if needed. Shared by the click and the
// preview, so what you see is what you get.
RP.polylinePlan = function(x, y, snap) {
  var sk = RP.sketch, poly = RP.poly;
  var end = polyEnd(sk, poly);
  if (!end) return null;
  var kind = poly.mode;
  var to = { x: x, y: y }, vertex = null, prevCurve = poly.prev && poly.prev.kind === 'smooth';
  if (kind === 'line' && prevCurve && end.dir) {
    // Leaves along the curve: as far as the click is in that direction
    var along = (x - end.x) * end.dir.x + (y - end.y) * end.dir.y;
    if (along <= 0) return null;
    to = { x: end.x + along * end.dir.x, y: end.y + along * end.dir.y };
    snap = null;
  }
  if (kind === 'smooth' && prevCurve && end.dir) {
    // Starts out along the curve before: the corner point where the legs
    // come out equal (an arc tangent there)
    var dx = x - end.x, dy = y - end.y, L2 = dx * dx + dy * dy;
    var al = dx * end.dir.x + dy * end.dir.y;
    if (al > 1e-6) {
      var t = L2 / (2 * al);
      vertex = { x: end.x + t * end.dir.x, y: end.y + t * end.dir.y };
    }
  }
  return { kind: kind, from: end, to: to, snap: snap, vertex: vertex };
};

// Where a click / the cursor snaps to. A free straight (not after a curve)
// also snaps to horizontal / vertical from the last end, like the Line
// tool - and then gets that constraint.
RP.polylineSnap = function(x, y) {
  var poly = RP.poly;
  if (poly && poly.mode === 'line' && !(poly.prev && poly.prev.kind === 'smooth')) {
    var end = polyEnd(RP.ensureSketch(), poly);
    if (end) return RP.computeSnap(x, y, { kind: 'line-end', anchor: { x: end.x, y: end.y } });
  }
  return RP.computeSnap(x, y, { kind: 'point' });
};

RP.polylineClick = function(x, y, clicks) {
  var sk = RP.ensureSketch();
  var snap = RP.polylineSnap(x, y);
  var at = snap || { x: x, y: y };
  if (!RP.poly) {
    RP.poly = { start: { x: at.x, y: at.y, snap: snap || null }, prev: null, made: [],
                firstPointId: null, mode: RP.polyMode, history: false };
    RP.render();
    return;
  }
  var poly = RP.poly;
  if (clicks >= 2 && poly.prev) { RP.finishPolyline(); return; }   // double-click ends it
  var plan = RP.polylinePlan(at.x, at.y, snap);
  if (!plan) return;
  if (Math.hypot(plan.to.x - plan.from.x, plan.to.y - plan.from.y) < 3 / (RP.scale || 1)) return;

  // Closing onto the first point?
  var find = RP.Sketch.coincidenceClusters(sk);
  var closing = poly.firstPointId != null && plan.snap && plan.snap.pointId != null &&
                find(plan.snap.pointId) === find(poly.firstPointId);

  if (!poly.history) { RP.pushHistory('Draw polyline'); poly.history = true; }
  var startSnap = poly.prev
    ? { kind: 'endpoint', pointId: poly.prev.pointId, x: plan.from.x, y: plan.from.y }
    : poly.start.snap;
  var endSnap = plan.snap && plan.snap.kind ? plan.snap : null;
  var ent;
  if (plan.kind === 'smooth') {
    var opts = { startSnap: startSnap, endSnap: endSnap };
    if (plan.vertex) opts.vertex = plan.vertex;
    var mc = RP.addConstructionSmooth(plan.from.x, plan.from.y, plan.to.x, plan.to.y, opts);
    ent = mc && mc.smooth;
  } else {
    var ml = RP.addConstructionLine(plan.from.x, plan.from.y, plan.to.x, plan.to.y,
                                    { startSnap: startSnap, endSnap: endSnap });
    ent = ml && ml.line;
  }
  if (!ent) return;
  // The joins are what makes it a polyline, not a guess: made even with
  // auto-constrain off (which only governs snapping, axes and tangency)
  var findJ = RP.Sketch.coincidenceClusters(sk), joined = false;
  if (poly.prev && findJ(ent.p1) !== findJ(poly.prev.pointId)) {
    RP.Sketch.addConstraint(sk, 'coincident', [ent.p1, poly.prev.pointId]);
    joined = true;
  }
  if (closing && findJ(ent.p2) !== findJ(poly.firstPointId)) {
    RP.Sketch.addConstraint(sk, 'coincident', [ent.p2, poly.firstPointId]);
    joined = true;
  }
  if (joined) RP.solveSketch();
  poly.made.push(ent.id);
  if (poly.firstPointId == null) poly.firstPointId = ent.p1;
  poly.prev = { entId: ent.id, pointId: ent.p2, kind: ent.type === 'smooth' ? 'smooth' : 'line' };
  if (closing) { RP.finishPolyline(); return; }
  if (RP.updateLayerList) RP.updateLayerList();
  RP.render();
};

RP.polylineToggleMode = function() {
  RP.polyMode = RP.polyMode === 'line' ? 'smooth' : 'line';
  if (RP.poly) RP.poly.mode = RP.polyMode;
  var hint = document.getElementById('sidebar-tool-hint');
  if (hint) hint.textContent = 'Next: ' + (RP.polyMode === 'line' ? 'straight' : 'curve') +
    ' (M switches) · right-click, Esc or Enter ends · click the first point to close';
  RP.render();
};

// End the polyline, keeping what's drawn. quiet: just drop it (the tool
// is being switched anyway).
RP.finishPolyline = function(quiet) {
  var made = RP.poly ? RP.poly.made.slice() : [];
  RP.poly = null;
  RP.hoverSnapPoint = null;
  if (quiet) return;
  RP.finishDrawing(made);
};

// Preview of the next segment, from the last end to the cursor
RP.drawPolylinePreview = function(ctx) {
  if (!RP.poly || !RP.lastMouseImg) return;
  var c = RP.hoverSnapPoint || RP.lastMouseImg;
  var plan = RP.polylinePlan(c.x, c.y, null);
  var s = RP.scale || 1;
  ctx.save();
  ctx.strokeStyle = '#888';
  ctx.lineWidth = 2 / s;
  ctx.setLineDash([4 / s, 4 / s]);
  ctx.beginPath();
  if (!plan) {
    ctx.restore();
    return;
  }
  ctx.moveTo(plan.from.x, plan.from.y);
  if (plan.kind === 'line') {
    ctx.lineTo(plan.to.x, plan.to.y);
  } else {
    // An arc from the last end to the cursor: tangent to the way in if
    // there is one, else the 90 degree default the Curve tool starts with
    var dx = plan.to.x - plan.from.x, dy = plan.to.y - plan.from.y;
    var h0;
    if (plan.from.dir) h0 = Math.atan2(plan.from.dir.y, plan.from.dir.x);
    else h0 = Math.atan2(dy, dx) + Math.PI / 4;   // the Curve tool's default corner
    var phi = Math.atan2(dy, dx) - h0;
    while (phi > Math.PI) phi -= 2 * Math.PI;
    while (phi <= -Math.PI) phi += 2 * Math.PI;
    var chord = Math.hypot(dx, dy);
    if (Math.abs(Math.sin(phi)) < 1e-6 || chord < 1e-9) {
      ctx.lineTo(plan.to.x, plan.to.y);
    } else {
      var sweep = 2 * phi, R = chord / (2 * Math.abs(Math.sin(phi)));
      var N = 32, step = R * Math.abs(sweep) / N, x = plan.from.x, y = plan.from.y;
      for (var i = 0; i < N; i++) {
        var h = h0 + sweep * (i + 0.5) / N;
        x += step * Math.cos(h); y += step * Math.sin(h);
        ctx.lineTo(x, y);
      }
    }
  }
  ctx.stroke();
  ctx.restore();
};
