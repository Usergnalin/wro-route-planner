/* ========================================================================
   sketch-ui.js - Constraint UI: selection, palette, badges, DOF readout.

   The solver is invisible to the user; this layer is what they actually
   judge. Modelled on FreeCAD's sketcher: select geometry, apply a
   constraint, watch the DOF counter fall to zero.

   Constraint VALUES are stored in sketch units (pixels / radians) but are
   always shown and entered in mm / degrees.
   ======================================================================== */
var RP = window.RP || {};

// Ordered so that two-line constraints (angle A->B) respect click order.
RP.sketchSelection = [];

RP.SKETCH_STATUS = {
  // color is for the canvas; tone is the panel's name for the same meaning.
  // Under-constrained geometry is plain white (outlined in black on the
  // canvas, so it reads on a busy mat); the other states tint it.
  empty:     { color: '#ffffff', tone: 'ok',   text: 'Empty' },
  under:     { color: '#ffffff', tone: 'ok',   text: 'Under-constrained' },
  full:      { color: '#66ccff', tone: 'info', text: 'Fully constrained' },
  redundant: { color: '#ffaa44', tone: 'warn', text: 'Redundant constraints' },
  conflict:  { color: '#ff4444', tone: 'bad',  text: 'Conflicting constraints' }
};

RP.sketchStatusInfo = function() {
  var sk = RP.sketch;
  var st = (sk && sk.status) || 'empty';
  var info = RP.SKETCH_STATUS[st] || RP.SKETCH_STATUS.empty;
  var text = info.text;
  if (st === 'under' && sk) text += ' (' + sk.dof + ' DOF)';
  return { status: st, color: info.color, tone: info.tone, text: text };
};

RP.sketchStatusColor = function() {
  return RP.sketchStatusInfo().color;
};

// ---- selection -------------------------------------------------------
RP.clearSketchSelection = function() {
  RP.sketchSelection = [];
};

RP.isSketchSelected = function(id) {
  return RP.sketchSelection.indexOf(id) >= 0;
};

RP.toggleSketchSelection = function(id, additive) {
  var at = RP.sketchSelection.indexOf(id);
  if (!additive) {
    RP.sketchSelection = (at >= 0 && RP.sketchSelection.length === 1) ? [] : [id];
    return;
  }
  if (at >= 0) RP.sketchSelection.splice(at, 1);
  else RP.sketchSelection.push(id);
};

// Distinct points belonging to visible geometry. Curve corner points are
// included because dragging them is how a curve is reshaped.
RP.sketchPoints = function() {
  var out = [], seen = {};
  function add(id, x, y) {
    if (seen[id]) return;
    seen[id] = 1;
    out.push({ id: id, x: x, y: y });
  }
  for (var i = 0; i < RP.lines.length; i++) {
    var l = RP.lines[i];
    if (l.visible === false) continue;
    add(l.p1, l.x1, l.y1);
    add(l.p2, l.x2, l.y2);
  }
  var sms = RP.smooths || [];
  for (var m = 0; m < sms.length; m++) {
    var smv = sms[m];
    if (smv.visible === false) continue;
    add(smv.p1, smv.x1, smv.y1);
    add(smv.p2, smv.x2, smv.y2);
    add(smv.vertex, smv.vx, smv.vy);
    if (smv.vertex2 != null) add(smv.vertex2, smv.v2x, smv.v2y);
  }
  for (var k = 0; k < RP.points.length; k++) {
    var sp = RP.points[k];
    if (sp.visible === false) continue;
    add(sp.id, sp.x, sp.y);
  }
  return out;
};

// Distance test against a curve, using its render polyline so it reuses the
// same point-to-segment maths as lines. Takes an ENTITY ID so both the
// sketch-mode and route-mode hit tests can share it.
RP.smoothHitDistSq = function(smoothEntityId, ix, iy) {
  var ent = RP.sketch && RP.sketch.entities[smoothEntityId];
  if (!ent || ent.type !== 'smooth') return Infinity;
  var pts = RP.Sketch.smoothPoints(RP.sketch, ent, 24);
  if (pts.length < 2) return Infinity;
  var best = Infinity;
  for (var i = 0; i < pts.length - 1; i++) {
    var d = RP.pointToSegDistSq(ix, iy, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y);
    if (d < best) best = d;
  }
  return best;
};

// Distance from a point to whatever geometry an element references —
// straight for lines, along the curve for curves.
RP.entityDistSq = function(sk, entityId, ix, iy) {
  var ent = sk && sk.entities[entityId];
  if (!ent) return Infinity;
  if (ent.type === 'smooth') return RP.smoothHitDistSq(entityId, ix, iy);
  var a = sk.entities[ent.p1], b = sk.entities[ent.p2];
  if (!a || !b) return Infinity;
  return RP.pointToSegDistSq(ix, iy, a.x, a.y, b.x, b.y);
};

// Points take priority over lines — they are the smaller target.
RP.sketchHitTest = function(ix, iy) {
  var pts = RP.sketchPoints();
  var best = null, bestD = Infinity;
  for (var i = 0; i < pts.length; i++) {
    var d = RP.screenDist(ix, iy, pts[i].x, pts[i].y);
    if (d < 12 && d < bestD) { bestD = d; best = { kind: 'point', id: pts[i].id }; }
  }
  if (best) return best;

  var threshSq = Math.pow(RP.snapThresholdImg(8), 2);
  var bestLine = null, bestLineD = Infinity;
  for (var j = 0; j < RP.lines.length; j++) {
    var l = RP.lines[j];
    if (l.visible === false) continue;
    var dSq = RP.pointToSegDistSq(ix, iy, l.x1, l.y1, l.x2, l.y2);
    if (dSq < threshSq && dSq < bestLineD) {
      bestLineD = dSq;
      bestLine = { kind: 'line', id: l.id };
    }
  }
  var smh = RP.smooths || [];
  for (var q = 0; q < smh.length; q++) {
    if (smh[q].visible === false) continue;
    var sSq = RP.smoothHitDistSq(smh[q].id, ix, iy);
    if (sSq < threshSq && sSq < bestLineD) {
      bestLineD = sSq;
      bestLine = { kind: 'smooth', id: smh[q].id };
    }
  }
  return bestLine;
};

// ---- constraint application -----------------------------------------
// Maps the current selection onto the ordered refs a constraint expects,
// or null when the selection does not fit.
RP.constraintRefsFor = function(type) {
  var sk = RP.sketch;
  if (!sk) return null;
  var pts = [], lns = [], sms = [];
  for (var i = 0; i < RP.sketchSelection.length; i++) {
    var e = sk.entities[RP.sketchSelection[i]];
    if (!e) continue;
    if (e.type === 'point') pts.push(e.id);
    else if (e.type === 'line') lns.push(e.id);
    else if (e.type === 'smooth') sms.push(e.id);
  }
  // Curves take only their own constraints
  if (sms.length) {
    if (type === 'point_on_smooth')
      return (pts.length === 1 && sms.length === 1 && !lns.length) ? [pts[0], sms[0]] : null;
    if (type === 'smooth_radius')
      return (sms.length === 1 && !pts.length && !lns.length) ? sms : null;
    if (type === 'smooth_tangent')
      return (lns.length === 1 && sms.length === 1 && !pts.length) ? [lns[0], sms[0]] : null;
    if (type === 'smooth_equal')
      return (sms.length === 2 && !pts.length && !lns.length) ? sms : null;
    return null;
  }
  switch (type) {
    case 'coincident':
      return (pts.length === 2 && lns.length === 0) ? pts : null;
    case 'point_on_line':
    case 'point_line_distance':
      return (pts.length === 1 && lns.length === 1) ? [pts[0], lns[0]] : null;
    case 'equal':
      return (lns.length === 2 && pts.length === 0) ? lns : null;
    case 'horizontal':
    case 'vertical':
      return (lns.length === 1 && pts.length === 0) ? lns : null;
    case 'fix':
      return (pts.length === 1 && lns.length === 0) ? pts : null;
    case 'distance':
      if (lns.length === 1 && pts.length === 0) return lns;
      if (pts.length === 2 && lns.length === 0) return pts;
      return null;
    case 'angle':
      if (lns.length >= 1 && lns.length <= 2 && pts.length === 0) return lns;
      return null;
  }
  return null;
};

// FreeCAD-style merged entry points. One button and one key stand in for a
// family of constraints, dispatched on whatever happens to be selected —
// "coincident" joins two points, sticks a point to a line, or a point to a
// curve; "dimension" is length, gap-to-a-line, radius, or angle between two
// lines. Only the ENTRY POINT is shared: the solver, the saved file, and
// the constraint list all still deal in the specific type, so nothing
// downstream (or in any existing caller) has to know these groups exist.
//
// Order inside each group is the dispatch order, so the more specific
// reading of an ambiguous selection has to come first. One line alone fits
// both "distance" (its length) and "angle" (to horizontal); length is the
// far commoner intent, so it wins here and "angle" keeps its own key for
// the other one.
// "align" is a third merged head (keyboard-only, matching FreeCAD's 'A'):
// horizontal and vertical accept the identical selection (one line), so
// selection shape can't disambiguate them the way it does for the other
// two heads above — instead it picks whichever the line is already
// closer to. Nobody selects a mostly-vertical line hoping to snap it flat.
RP.CONSTRAINT_MERGED = {
  coincident: ['coincident', 'point_on_line', 'point_on_smooth'],
  distance:   ['distance', 'point_line_distance', 'smooth_radius', 'angle'],
  align:      ['horizontal', 'vertical'],
  // A line and a curve; at a shared end applyConstraint makes it the corner
  // point on the line instead.
  tangent:    ['smooth_tangent'],
  equal:      ['equal', 'smooth_equal']
};

// The concrete constraint a merged type means for the current selection.
// Anything not a merged head — or a merged head whose selection fits none
// of its members — resolves to itself, so callers can resolve blindly.
RP.resolveConstraintType = function(type) {
  var group = RP.CONSTRAINT_MERGED[type];
  if (!group) return type;
  if (type === 'align') {
    var refs = RP.constraintRefsFor('horizontal'); // same shape as vertical
    if (!refs) return type;
    var sk = RP.sketch, line = sk.entities[refs[0]];
    var a = sk.entities[line.p1], b = sk.entities[line.p2];
    return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'horizontal' : 'vertical';
  }
  for (var i = 0; i < group.length; i++) {
    if (RP.constraintRefsFor(group[i])) return group[i];
  }
  return type;
};

RP.canApplyConstraint = function(type) {
  return RP.constraintRefsFor(RP.resolveConstraintType(type)) !== null;
};

// Current geometric value, used to pre-fill the dimension prompt.
RP.measureConstraint = function(type, refs) {
  var sk = RP.sketch;
  var a, b;
  if (type === 'point_line_distance') {
    var d = RP.Sketch.perpDistance(sk, refs[0], refs[1]);
    return d === null ? 0 : d;
  }
  if (type === 'smooth_radius') {
    var sg = RP.Sketch.smoothGeometry(sk, sk.entities[refs[0]]);
    return sg ? sg.radius : 0;
  }
  if (type === 'distance') {
    if (refs.length === 1) {
      var l = sk.entities[refs[0]];
      a = sk.entities[l.p1]; b = sk.entities[l.p2];
    } else {
      a = sk.entities[refs[0]]; b = sk.entities[refs[1]];
    }
    return Math.hypot(b.x - a.x, b.y - a.y);
  }
  if (type === 'angle') {
    var la = sk.entities[refs[0]];
    var ux = sk.entities[la.p2].x - sk.entities[la.p1].x;
    var uy = sk.entities[la.p2].y - sk.entities[la.p1].y;
    if (refs.length === 1) return Math.atan2(uy, ux);
    var lb = sk.entities[refs[1]];
    var vx = sk.entities[lb.p2].x - sk.entities[lb.p1].x;
    var vy = sk.entities[lb.p2].y - sk.entities[lb.p1].y;
    return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  }
  return 0;
};

// px <-> mm, radians <-> degrees
function isLengthConstraint(type) {
  return type === 'distance' || type === 'point_line_distance' || type === 'smooth_radius';
}
RP.constraintToDisplay = function(type, v) {
  if (isLengthConstraint(type)) return RP.calibration ? v / RP.calibration.pixelsPerMm : v;
  if (type === 'angle') return v * 180 / Math.PI;
  return v;
};
RP.constraintFromDisplay = function(type, v) {
  if (isLengthConstraint(type)) return RP.calibration ? v * RP.calibration.pixelsPerMm : v;
  if (type === 'angle') return v * Math.PI / 180;
  return v;
};
RP.constraintUnit = function(type) {
  if (isLengthConstraint(type)) return 'mm';
  if (type === 'angle') return '°';
  return '';
};

RP.formatConstraintValue = function(c) {
  var def = RP.Sketch.constraintDefs[c.type];
  if (!def || !def.hasValue) return '';
  var u = RP.constraintUnit(c.type);
  function d(v) { return RP.constraintToDisplay(c.type, v).toFixed(1); }
  if (RP.Sketch.isRange(c)) {
    var lo = c.min != null && isFinite(c.min), hi = c.max != null && isFinite(c.max);
    if (lo && hi) return d(c.min) + '–' + d(c.max) + u;
    return lo ? '≥ ' + d(c.min) + u : '≤ ' + d(c.max) + u;
  }
  return d(c.value) + u;
};

// A constraint's value as typed: a number (or numeric string) sets it; an
// object { range: true, min, max } (display units, either limit may be
// blank) holds it within a range; { range: false, value } sets it.
// -> { value, min, max } in sketch units, or { error }. `measured` (sketch
// units) fills a blank set value.
RP.parseConstraintSpec = function(type, spec, measured) {
  function num(v) {
    if (v === undefined || v === null || String(v).trim() === '') return null;
    var n = Number(v);
    return isFinite(n) ? RP.constraintFromDisplay(type, n) : NaN;
  }
  if (spec && typeof spec === 'object' && spec.range) {
    var lo = num(spec.min), hi = num(spec.max);
    if ((lo !== null && isNaN(lo)) || (hi !== null && isNaN(hi))) return { error: 'Limits must be numbers' };
    if (lo === null && hi === null) return { error: 'Give a minimum, a maximum or both' };
    if (lo !== null && hi !== null && lo > hi) return { error: 'The minimum is above the maximum' };
    var mid = (lo !== null && hi !== null) ? (lo + hi) / 2 : (lo !== null ? lo : hi);
    return { value: measured != null ? measured : mid, min: lo, max: hi };
  }
  var raw = (spec && typeof spec === 'object') ? spec.value : spec;
  var v = num(raw);
  if (v === null) v = measured;
  if (v == null || isNaN(v)) return { error: 'Value must be a number' };
  return { value: v, min: null, max: null };
};

function writeSpec(c, parsed) {
  c.value = parsed.value;
  if (parsed.min != null) c.min = parsed.min; else delete c.min;
  if (parsed.max != null) c.max = parsed.max; else delete c.max;
}

// displayValue omitted -> measure the current geometry.
// A user-added constraint that conflicts is KEPT (and shown red) so the
// conflict is visible and fixable; only auto-constraints roll back.
// Whichever of the curve's ends already sits on one of the line's ends, or
// null. Joined there, tangency is tangency AT that end.
RP.sharedTangentEnd = function(lineId, curveId) {
  var sk = RP.sketch;
  var line = sk.entities[lineId], cv = sk.entities[curveId];
  if (!line || !cv) return null;
  var find = RP.Sketch.coincidenceClusters(sk);
  var ends = [line.p1, line.p2].map(find);
  if (ends.indexOf(find(cv.p1)) >= 0) return cv.p1;
  if (ends.indexOf(find(cv.p2)) >= 0) return cv.p2;
  return null;
};

RP.applyConstraint = function(type, displayValue) {
  type = RP.resolveConstraintType(type);
  var refs = RP.constraintRefsFor(type);
  if (!refs) return { ok: false, message: 'Selection does not fit "' + type + '"' };

  // Tangency where the two already meet is tangency at that end: simpler
  // and better behaved than touching somewhere along the curve.
  if (type === 'smooth_tangent') {
    var atEnd = RP.sharedTangentEnd(refs[0], refs[1]);
    if (atEnd != null) { type = 'smooth_tangent_at'; refs = [refs[0], refs[1], atEnd]; }
  }
  var def = RP.Sketch.constraintDefs[type];
  var parsed = null;
  if (def.hasValue) {
    parsed = RP.parseConstraintSpec(type, displayValue, RP.measureConstraint(type, refs));
    if (parsed.error) return { ok: false, message: parsed.error };
  }

  RP.pushHistory('Add ' + type);
  var c;
  try {
    c = RP.Sketch.addConstraint(RP.sketch, type, refs, parsed ? parsed.value : undefined);
    if (parsed) writeSpec(c, parsed);
  } catch (err) {
    RP.undoStack.pop();
    return { ok: false, message: err.message };
  }
  var res = RP.solveSketch();
  RP.clearSketchSelection();
  RP.refreshSketchUI();
  return { ok: true, constraint: c, result: res };
};

RP.deleteConstraint = function(id) {
  if (!RP.sketch || !RP.sketch.constraints[id]) return false;
  RP.pushHistory('Delete constraint');
  RP.Sketch.removeConstraint(RP.sketch, id);
  RP.solveSketch();
  RP.refreshSketchUI();
  return true;
};

// displayValue: a number, or a spec as RP.parseConstraintSpec takes. A
// range keeps the current value as the one to go back to.
RP.setConstraintValue = function(id, displayValue) {
  var c = RP.sketch && RP.sketch.constraints[id];
  if (!c) return false;
  var parsed = RP.parseConstraintSpec(c.type, displayValue, c.value);
  if (parsed.error) return false;
  RP.pushHistory('Edit constraint');
  writeSpec(c, parsed);
  RP.solveSketch();
  RP.refreshSketchUI();
  return true;
};

// One selection: the canvas set (sketchSelection) drives the single
// highlighted row of the geometry list and the right-hand detail panel -
// the most recently picked line, curve or standalone point in it.
RP.syncListSelection = function() {
  var sk = RP.sketch;
  RP.selectedLineId = null;
  if (!sk) return;
  for (var i = RP.sketchSelection.length - 1; i >= 0; i--) {
    var id = RP.sketchSelection[i], e = sk.entities[id];
    if (!e) continue;
    if (e.type !== 'point' || (RP.constructionMeta[id] && RP.constructionMeta[id].role === RP.POINT_ROLE)) {
      RP.selectedLineId = id;
      return;
    }
  }
};

RP.refreshSketchUI = function() {
  if (RP.editMode !== 'route') RP.syncListSelection();
  if (RP.updateConstraintPanel) RP.updateConstraintPanel();
  if (RP.updateConstraintDetail) RP.updateConstraintDetail();
  if (RP.updateGeometryDetail) RP.updateGeometryDetail();
  if (RP.updateInfoPanel) RP.updateInfoPanel();
  if (RP.updateLayerList) RP.updateLayerList();
  if (RP.render) RP.render();
};

// ======================================================================
// ENTITY ANNOTATIONS
//
// One place decides everything drawn ABOUT an entity: its length text and
// its constraint badges. They used to be rendered by two unrelated bits
// of code at the same anchor and overlapped each other.
//
// A driving distance constraint does not get its own badge — it BOLDS the
// length text that is already there, which is both less clutter and a
// truer statement (the number is now driven rather than measured).
// ======================================================================
RP.selectedConstraintId = null;

RP.buildAnnotations = function() {
  var sk = RP.sketch;
  var ann = {};
  function ensure(id) {
    if (!ann[id]) ann[id] = { label: null, bold: false, driverId: null, badges: [] };
    return ann[id];
  }

  for (var i = 0; i < RP.lines.length; i++) {
    var l = RP.lines[i];
    if (l.visible === false) continue;
    if (l.label) ensure(l.id).label = l.label;
  }
  (RP.smooths || []).forEach(function(smv) {
    if (smv.visible !== false && smv.label) ensure(smv.id).label = smv.label;
  });

  var cids = RP.Sketch.constraintIds(sk);
  for (var k = 0; k < cids.length; k++) {
    var c = sk.constraints[cids[k]];
    if (!RP.Sketch.constraintDefs[c.type]) continue;
    // A driving dimension bolds the readout that is already there rather
    // than adding a second overlapping one: distance drives a line's
    // length, a curve's radius its radius.
    // A RANGE does not drive the number - it is still measured - so the
    // readout is marked as limited instead (RP.drawSketchOverlay).
    if ((c.type === 'distance' && c.refs.length === 1 || c.type === 'smooth_radius') && ann[c.refs[0]]) {
      var a = ensure(c.refs[0]);
      if (RP.Sketch.isRange(c)) a.ranged = true; else a.bold = true;
      a.driverId = c.id;
      continue;
    }
    ensure(c.refs[0]).badges.push({ id: c.id, type: c.type, value: c.value });
  }
  return ann;
};

// Canvas icons. Horizontal/vertical are drawn as short bars, matching the
// way CAD sketchers show them, rather than the letters H and V.
RP.drawConstraintIcon = function(ctx, type, x, y, size, color) {
  var h = size / 2;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = size * 0.22;
  ctx.lineCap = 'round';
  ctx.beginPath();
  switch (type) {
    case 'horizontal':
      ctx.moveTo(x - h, y); ctx.lineTo(x + h, y); ctx.stroke();
      break;
    case 'vertical':
      ctx.moveTo(x, y - h); ctx.lineTo(x, y + h); ctx.stroke();
      break;
    case 'coincident':
      ctx.arc(x, y, h * 0.55, 0, Math.PI * 2); ctx.fill();
      break;
    case 'fix':
      ctx.strokeRect(x - h * 0.6, y - h * 0.6, h * 1.2, h * 1.2);
      break;
    case 'point_on_line':
      ctx.moveTo(x - h, y + h * 0.5); ctx.lineTo(x + h, y + h * 0.5); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y - h * 0.3, h * 0.4, 0, Math.PI * 2); ctx.fill();
      break;
    case 'point_line_distance':
      ctx.moveTo(x - h, y + h); ctx.lineTo(x + h, y + h);
      ctx.moveTo(x, y + h); ctx.lineTo(x, y - h * 0.2); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y - h * 0.6, h * 0.35, 0, Math.PI * 2); ctx.fill();
      break;
    case 'angle':
      ctx.moveTo(x - h, y + h); ctx.lineTo(x + h, y + h);
      ctx.moveTo(x - h, y + h); ctx.lineTo(x + h * 0.6, y - h); ctx.stroke();
      break;
    case 'equal':
    case 'smooth_equal':
      ctx.moveTo(x - h, y - h * 0.4); ctx.lineTo(x + h, y - h * 0.4);
      ctx.moveTo(x - h, y + h * 0.4); ctx.lineTo(x + h, y + h * 0.4);
      ctx.stroke();
      break;
    case 'smooth_tangent':
    case 'smooth_tangent_at':
      // A circle resting on a line, which is what tangency looks like.
      ctx.moveTo(x - h, y + h * 0.75); ctx.lineTo(x + h, y + h * 0.75); ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y - h * 0.05, h * 0.72, 0, Math.PI * 2); ctx.stroke();
      break;
    default:
      ctx.restore();
      ctx.save();
      ctx.fillStyle = color;
      ctx.font = 'bold ' + size + 'px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', x, y);
      break;
  }
  ctx.restore();
};

RP.badgeHitTest = function(ix, iy) {
  var hits = RP._badgeHits || [];
  for (var i = 0; i < hits.length; i++) {
    var h = hits[i];
    if (RP.screenDist(ix, iy, h.x, h.y) < 11) return h.id;
  }
  return null;
};

RP.selectConstraint = function(id) {
  RP.selectedConstraintId = id;
  if (RP.updateConstraintPanel) RP.updateConstraintPanel();
  if (RP.updateConstraintDetail) RP.updateConstraintDetail();
  if (RP.render) RP.render();
};

RP.drawSketchOverlay = function(ctx) {
  RP._badgeHits = [];
  if (!RP.sketch || RP.editMode === 'route') return;
  var sk = RP.sketch;
  var s = RP.scale || 1;
  var fs = 12 / s;
  var i;

  // Point handles, so there is something to grab
  {
    var pts = RP.sketchPoints();
    for (i = 0; i < pts.length; i++) {
      var p = pts[i];
      var selP = RP.isSketchSelected(p.id);
      ctx.beginPath();
      ctx.arc(p.x, p.y, (selP ? 5 : 3.5) / s, 0, Math.PI * 2);
      ctx.fillStyle = selP ? '#ffee44' : '#88ddff';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.lineWidth = 1 / s;
      ctx.stroke();
    }
  }

  var ann = RP.buildAnnotations();
  var ids = Object.keys(ann);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (i = 0; i < ids.length; i++) {
    var eid = Number(ids[i]);
    var e = sk.entities[eid];
    if (!e) continue;
    var a = ann[eid];
    var ax, ay, nx, ny, tx, ty;

    if (e.type === 'line') {
      var p1 = sk.entities[e.p1], p2 = sk.entities[e.p2];
      if (!p1 || !p2) continue;
      ax = (p1.x + p2.x) / 2; ay = (p1.y + p2.y) / 2;
      var dx = p2.x - p1.x, dy = p2.y - p1.y;
      var len = Math.hypot(dx, dy) || 1;
      tx = dx / len; ty = dy / len;
      nx = -ty; ny = tx;
      if (ny > 0) { nx = -nx; ny = -ny; }   // keep annotations above the line
    } else if (e.type === 'smooth') {
      var spts = RP.Sketch.smoothPoints(sk, e, 16);
      if (spts.length < 2) continue;
      var smid = spts[Math.floor(spts.length / 2)];
      ax = smid.x; ay = smid.y;
      // Towards the corner point(s): the outside of the turn
      var vtx = sk.entities[e.vertex], vtx2 = e.vertex2 != null ? sk.entities[e.vertex2] : vtx;
      var ox = (vtx.x + vtx2.x) / 2, oy = (vtx.y + vtx2.y) / 2;
      var vl = Math.hypot(ox - ax, oy - ay) || 1;
      nx = (ox - ax) / vl; ny = (oy - ay) / vl;
      tx = -ny; ty = nx;
    } else if (e.type === 'point') {
      ax = e.x; ay = e.y;
      tx = 1; ty = 0; nx = 0.7; ny = -0.7;
    } else {
      continue;
    }

    var used = 0;
    if (a.label) {
      var lx = ax + nx * (13 / s), ly = ay + ny * (13 / s);
      ctx.font = (a.bold ? 'bold ' : '') + fs + 'px -apple-system, sans-serif';
      ctx.lineWidth = 3.5 / s;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      // A ranged readout is bracketed and blue: limited, still measured
      var text = a.ranged ? '⟨' + a.label + '⟩' : a.label;
      ctx.strokeText(text, lx, ly);
      ctx.fillStyle = a.bold ? '#ffd166' : (a.ranged ? '#8fd3ff' : '#9fe89f');
      ctx.fillText(text, lx, ly);
      if (a.driverId != null) {
        RP._badgeHits.push({ id: a.driverId, x: lx, y: ly });
        if (RP.selectedConstraintId === a.driverId) {
          ctx.beginPath();
          ctx.arc(lx, ly, 11 / s, 0, Math.PI * 2);
          ctx.strokeStyle = '#ffee44';
          ctx.lineWidth = 1.5 / s;
          ctx.stroke();
        }
      }
      used = 1;
    }

    if (a.badges.length) {
      var size = 9 / s;
      var gap = 15 / s;
      var off = (used ? 30 : 14) / s;
      var span = (a.badges.length - 1) * gap;
      for (var b = 0; b < a.badges.length; b++) {
        var badge = a.badges[b];
        var along = (b * gap) - span / 2;
        var bx = ax + nx * off + tx * along;
        var by = ay + ny * off + ty * along;
        var isSelB = RP.selectedConstraintId === badge.id;
        if (isSelB) {
          ctx.beginPath();
          ctx.arc(bx, by, 9 / s, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255,238,68,0.20)';
          ctx.fill();
          ctx.strokeStyle = '#ffee44';
          ctx.lineWidth = 1.5 / s;
          ctx.stroke();
        }
        RP.drawConstraintIcon(ctx, badge.type, bx, by, size, isSelB ? '#ffee44' : '#ffd166');
        RP._badgeHits.push({ id: badge.id, x: bx, y: by });
      }
    }
  }
  ctx.restore();
};

// ---- side panel ------------------------------------------------------
// Same icon vocabulary as the canvas: short bars for horizontal/vertical
// rather than the letters H and V.
RP.CONSTRAINT_ICON_SVG = {
  horizontal:    '<svg viewBox="0 0 16 16"><line x1="2" y1="8" x2="14" y2="8"/></svg>',
  vertical:      '<svg viewBox="0 0 16 16"><line x1="8" y1="2" x2="8" y2="14"/></svg>',
  coincident:    '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="3.2" fill="currentColor" stroke="none"/></svg>',
  point_on_line: '<svg viewBox="0 0 16 16"><line x1="2" y1="11" x2="14" y2="11"/>' +
                 '<circle cx="8" cy="5.5" r="2.4" fill="currentColor" stroke="none"/></svg>',
  distance:      '<svg viewBox="0 0 16 16"><line x1="3" y1="8" x2="13" y2="8"/>' +
                 '<line x1="3" y1="4" x2="3" y2="12"/><line x1="13" y1="4" x2="13" y2="12"/></svg>',
  angle:         '<svg viewBox="0 0 16 16"><line x1="3" y1="13" x2="14" y2="13"/>' +
                 '<line x1="3" y1="13" x2="13" y2="4"/></svg>',
  fix:           '<svg viewBox="0 0 16 16"><rect x="4.5" y="4.5" width="7" height="7"/></svg>',
  point_line_distance:
                 '<svg viewBox="0 0 16 16"><line x1="2" y1="13" x2="14" y2="13"/>' +
                 '<line x1="8" y1="13" x2="8" y2="6"/>' +
                 '<circle cx="8" cy="4" r="2" fill="currentColor" stroke="none"/></svg>',
  point_on_smooth: '<svg viewBox="0 0 16 16"><path d="M2 12 A 7 7 0 0 1 14 12" fill="none"/>' +
                 '<circle cx="8" cy="5" r="2" fill="currentColor" stroke="none"/></svg>',
  smooth_radius: '<svg viewBox="0 0 16 16"><path d="M2 12 A 7 7 0 0 1 14 12" fill="none"/>' +
                 '<line x1="8" y1="12" x2="13" y2="8"/></svg>',
  equal:         '<svg viewBox="0 0 16 16"><path d="M3 6h10M3 10h10"/></svg>',
  smooth_equal:  '<svg viewBox="0 0 16 16"><path d="M3 6h10M3 10h10"/></svg>',
  smooth_tangent: '<svg viewBox="0 0 16 16"><circle cx="8" cy="10" r="4.5"/>' +
                 '<line x1="1" y1="4" x2="15" y2="4"/></svg>',
  smooth_tangent_at: '<svg viewBox="0 0 16 16"><circle cx="8" cy="9" r="4.5"/>' +
                 '<path d="M1 14h14"/><circle cx="8" cy="14" r="1.6" fill="currentColor"/></svg>',
  tangent:       '<svg viewBox="0 0 16 16"><circle cx="8" cy="10" r="4.5"/>' +
                 '<line x1="1" y1="4" x2="15" y2="4"/></svg>'
};

RP.constraintIconHTML = function(type) {
  var svg = RP.CONSTRAINT_ICON_SVG[type];
  if (!svg) return '<span>?</span>';
  return svg.replace('<svg ', '<svg class="cicon" ');
};

RP.constraintSummary = function(c) {
  var def = RP.Sketch.constraintDefs[c.type];
  var label = (def && def.label) || c.type;
  if (def && def.hasValue) label += '  ' + RP.formatConstraintValue(c);
  return label;
};

// Right panel: actions for the selected geometry - the drive axis's
// direction, and a curve's ramp and corner points.
RP.updateGeometryDetail = function() {
  var section = document.getElementById('geometry-detail-section');
  var host = document.getElementById('geometry-detail');
  if (!section || !host) return;

  var sk = RP.sketch;
  var sel = (sk && RP.sketchSelection.length === 1) ? sk.entities[RP.sketchSelection[0]] : null;

  // The drive axis gets its own panel: which end is the nose is the one
  // thing about it that is not visible from its geometry, and redrawing
  // the line to swap them would be an absurd way to say "the other way".
  var selMeta = sel ? RP.constructionMeta[sel.id] : null;
  if (RP.editMode !== 'route' && selMeta && selMeta.role === RP.DRIVE_ROLE) {
    section.style.display = '';
    var ext = RP.robotExtentsMm ? RP.robotExtentsMm() : null;
    host.innerHTML =
      '<div class="ap-row"><span>Turning centre</span><span>' +
        (selMeta.flipped ? 'line end' : 'line start') + '</span></div>' +
      (ext
        ? '<div class="ap-row"><span>Reach ahead</span><span>' + ext.front.toFixed(1) + ' mm</span></div>' +
          '<div class="ap-row"><span>Reach behind</span><span>' + ext.rear.toFixed(1) + ' mm</span></div>' +
          '<div class="ap-row"><span>Body</span><span>' + ext.length.toFixed(1) + ' × ' + ext.width.toFixed(1) + ' mm</span></div>'
        : '') +
      '<div class="ap-actions"><button id="geo-flip-drive" class="sidebar-small-btn">' + RP.icon('reverse') + 'Reverse forward direction</button></div>' +
      '<div class="sidebar-hint">The robot pivots about this line\'s start and drives towards its end. ' +
      'Reach ahead/behind are measured from that pivot and are what wall align stands off by.</div>';
    var fb = document.getElementById('geo-flip-drive');
    if (fb) fb.addEventListener('click', function() {
      RP.pushHistory('Flip drive axis');
      RP.flipDriveAxis();
      RP.refreshSketchUI();
    });
    return;
  }

  // A curve: its ramp, the one thing about its shape that is not a point
  // you can drag, and one or two corner points. Picked with either the
  // Constrain or Select tool.
  var smSel = (sel && sel.type === 'smooth') ? sel : null;
  if (!smSel && sk && !RP.sketchSelection.length && RP.selectedLineId != null) {
    var picked = sk.entities[RP.selectedLineId];
    if (picked && picked.type === 'smooth') smSel = picked;
  }
  if (RP.editMode !== 'route' && smSel) {
    section.style.display = '';
    RP.renderSmoothDetail(host, smSel);
    return;
  }

  section.style.display = 'none';
  host.innerHTML = '';
};

// Right panel for a curve: ramp (slider + number), what it gives - turn,
// radius, length - and one or two corner points. Dragging the slider
// updates the curve live; letting go makes it one undo step.
RP.renderSmoothDetail = function(host, sm) {
  var sk = RP.sketch;
  var g = RP.Sketch.smoothGeometry(sk, sm);
  var f = RP.Sketch.smoothRamp(sm);
  var two = sm.vertex2 != null;
  var canJoin = two && g && Math.abs(g.sweep) < RP.CURVE_JOIN_BELOW;
  function mm(px) { return RP.constructionLabel(0, 0, px, 0); }
  host.innerHTML =
    '<label class="ap-row"><span>Ramp</span>' +
      '<input type="number" id="geo-smooth-ramp" min="0" max="1" step="0.05" value="' + f.toFixed(2) + '"></label>' +
    '<input type="range" id="geo-smooth-ramp-slider" min="0" max="1" step="0.05" value="' + f + '" ' +
      'style="width:100%;margin:2px 0 8px" title="0 = an arc ... 1 = all ramp">' +
    '<div class="ap-row"><span>Turn</span><span id="geo-smooth-turn">' +
      (g ? Math.abs(g.sweep * 180 / Math.PI).toFixed(1) + '°' : '-') + '</span></div>' +
    '<div class="ap-row"><span>' + (f > 0 ? 'Tightest radius' : 'Radius') + '</span><span id="geo-smooth-r">' +
      (g ? mm(g.radius) : '-') + '</span></div>' +
    '<div class="ap-row"><span>Length</span><span id="geo-smooth-len">' + (g ? mm(g.length) : '-') + '</span></div>' +
    '<div class="ap-actions"><button id="geo-curve-corners" class="sidebar-small-btn"' +
      (canJoin || two === false ? '' : ' disabled') + '>' +
      (two ? 'One corner point' : 'Two corner points') + '</button></div>' +
    '<div class="sidebar-hint">Ramp is the share of the turn spent easing in and out: ' +
    '0 = an arc, 1 = all ramp (smoothest). The ends and corner points stay put; ' +
    'drag a corner point to change the curve itself. ' +
    (two ? 'Two corner points: the curve is split half way round, so it can turn past 180° ' +
           '(a U-turn) and the edge between them is its middle tangent. ' +
           (canJoin ? '' : 'Back to one corner point only under ' + Math.round(RP.CURVE_JOIN_BELOW * 180 / Math.PI) + '°.')
         : 'One corner point: where its start and end tangents cross. ' +
           'Two lets it turn past 180°.') + '</div>';

  var cornersBtn = document.getElementById('geo-curve-corners');
  if (cornersBtn) cornersBtn.addEventListener('click', function() {
    RP.pushHistory(two ? 'Curve: one corner point' : 'Curve: two corner points');
    var ok = two ? RP.joinCurve(sm.id) : RP.splitCurve(sm.id);
    if (!ok) RP.undoStack.pop();
    RP.refreshSketchUI();
  });

  var slider = document.getElementById('geo-smooth-ramp-slider');
  var num = document.getElementById('geo-smooth-ramp');
  var startRamp = null;       // the ramp before a live slider drag began

  function showNumbers() {
    var gg = RP.Sketch.smoothGeometry(sk, sm);
    var r = document.getElementById('geo-smooth-r'), l = document.getElementById('geo-smooth-len');
    if (r) r.textContent = gg ? mm(gg.radius) : '-';
    if (l) l.textContent = gg ? mm(gg.length) : '-';
  }
  function commit(v) {
    var to = Math.min(1, Math.max(0, Number(v)));
    if (!isFinite(to)) return;
    var from = startRamp != null ? startRamp : RP.Sketch.smoothRamp(sm);
    startRamp = null;
    // Undo has to capture the ramp from BEFORE any live preview
    RP.setSmoothRamp(sm.id, from);
    if (Math.abs(to - from) < 1e-9) { RP.refreshSketchUI(); return; }
    RP.pushHistory('Curve ramp');
    RP.setSmoothRamp(sm.id, to);
    RP.refreshSketchUI();
  }
  if (slider) {
    slider.addEventListener('input', function() {
      if (startRamp == null) startRamp = RP.Sketch.smoothRamp(sm);
      RP.setSmoothRamp(sm.id, this.value);
      if (num) num.value = Number(this.value).toFixed(2);
      showNumbers();
      if (RP.render) RP.render();
    });
    slider.addEventListener('change', function() { commit(this.value); });
  }
  if (num) num.addEventListener('change', function() { commit(this.value); });
};

// Right panel: detail for whichever constraint is selected.
RP.updateConstraintDetail = function() {
  var section = document.getElementById('constraint-detail-section');
  var host = document.getElementById('constraint-detail');
  if (!section || !host) return;
  var sk = RP.sketch;
  var c = (sk && RP.selectedConstraintId != null) ? sk.constraints[RP.selectedConstraintId] : null;
  section.style.display = (RP.editMode === 'route') ? 'none' : '';
  if (!c) {
    host.innerHTML = '<div class="sidebar-hint">Click a constraint on the canvas or in the list</div>';
    return;
  }
  var def = RP.Sketch.constraintDefs[c.type];
  var html = '<div class="ap-row"><span>' + RP.constraintIconHTML(c.type) + ' ' +
             ((def && def.label) || c.type) + '</span></div>';
  if (def && def.hasValue) {
    var ranged = RP.Sketch.isRange(c), u = RP.constraintUnit(c.type);
    var dv = function(v) { return (v == null || !isFinite(v)) ? '' : RP.constraintToDisplay(c.type, v).toFixed(2); };
    html += '<div class="ap-row cd-mode" role="radiogroup">' +
              '<label><input type="radio" name="cd-mode" value="value"' + (ranged ? '' : ' checked') + '>Set value</label>' +
              '<label><input type="radio" name="cd-mode" value="range"' + (ranged ? ' checked' : '') + '>Range</label></div>';
    if (ranged) {
      html += '<label class="ap-row"><span>Minimum (' + u + ')</span><input type="number" id="cd-min" step="any" ' +
                'placeholder="none" value="' + dv(c.min) + '"></label>' +
              '<label class="ap-row"><span>Maximum (' + u + ')</span><input type="number" id="cd-max" step="any" ' +
                'placeholder="none" value="' + dv(c.max) + '"></label>' +
              '<div class="ap-row"><span>Now</span><span>' + RP.constraintToDisplay(c.type, RP.measureConstraint(c.type, c.refs)).toFixed(2) + ' ' + u + '</span></div>';
    } else {
      html += '<label class="ap-row"><span>Value (' + u + ')</span>' +
              '<input type="number" id="cd-value" step="0.1" value="' + dv(c.value) + '"></label>';
    }
  }
  html += '<div class="ap-actions"><button id="cd-del" class="sidebar-small-btn danger">' + RP.icon('trash') + 'Delete constraint</button></div>';
  host.innerHTML = html;

  var valEl = document.getElementById('cd-value');
  if (valEl) valEl.addEventListener('change', function() {
    RP.setConstraintValue(c.id, this.value);
  });
  var minEl = document.getElementById('cd-min'), maxEl = document.getElementById('cd-max');
  function applyRange() {
    if (!RP.setConstraintValue(c.id, { range: true, min: minEl.value, max: maxEl.value })) {
      RP.updateConstraintDetail();     // put back what it was
    }
  }
  if (minEl) minEl.addEventListener('change', applyRange);
  if (maxEl) maxEl.addEventListener('change', applyRange);
  Array.prototype.forEach.call(host.querySelectorAll('input[name="cd-mode"]'), function(r) {
    r.addEventListener('change', function() {
      if (this.value === 'range') {
        // Start from +-10% around where it is now
        var now = RP.constraintToDisplay(c.type, RP.measureConstraint(c.type, c.refs));
        var d = Math.max(Math.abs(now) * 0.1, 1);
        RP.setConstraintValue(c.id, { range: true, min: now - d, max: now + d });
      } else {
        RP.setConstraintValue(c.id, { range: false, value: RP.constraintToDisplay(c.type, RP.measureConstraint(c.type, c.refs)) });
      }
      RP.updateConstraintDetail();
    });
  });
  var delEl = document.getElementById('cd-del');
  if (delEl) delEl.addEventListener('click', function() {
    RP.deleteConstraint(c.id);
    RP.selectedConstraintId = null;
    RP.updateConstraintDetail();
  });
};

// The PALETTE (left) only makes sense with the constrain tool active; the
// LIST (bottom panel) is informational and shows for all of Sketch mode.
RP.updateConstraintPanel = function() {
  var section = document.getElementById('constraint-section');
  if (section) {
    var visible = RP.editMode !== 'route';   // the default mode, always there in Sketch
    section.style.display = visible ? '' : 'none';
    if (visible) {
      var info = RP.sketchStatusInfo();
      var dofEl = document.getElementById('constraint-dof');
      if (dofEl) {
        dofEl.textContent = info.text;
        RP.setTone(dofEl, info.tone);
      }
      var selEl = document.getElementById('constraint-selection');
      if (selEl) {
        var n = RP.sketchSelection.length;
        selEl.textContent = n === 0 ? 'Nothing selected' :
          (n + ' selected — shift-click to add');
      }
      var btns = document.querySelectorAll('.constraint-btn[data-constraint]');
      for (var i = 0; i < btns.length; i++) {
        var ok = RP.canApplyConstraint(btns[i].dataset.constraint);
        btns[i].disabled = !ok;
        btns[i].classList.toggle('enabled', ok);
      }
    }
  }
  RP.updateConstraintList();
};

RP.updateConstraintList = function() {
  var list = document.getElementById('constraint-list');
  if (!list) return;
  list.innerHTML = '';
  if (RP.editMode === 'route') return;
  var sk = RP.sketch;
  var cids = sk ? RP.Sketch.constraintIds(sk) : [];
  if (cids.length === 0) {
    var empty = document.createElement('div');
    empty.className = 'sidebar-hint';
    empty.textContent = 'No constraints yet';
    list.appendChild(empty);
    return;
  }
  for (var k = 0; k < cids.length; k++) {
    (function(c) {
      var row = document.createElement('div');
      // Selecting here highlights the badge on the canvas, and vice versa.
      row.className = 'layer-item' + (RP.selectedConstraintId === c.id ? ' active' : '');

      var glyph = document.createElement('span');
      glyph.className = 'constraint-glyph';
      glyph.innerHTML = RP.constraintIconHTML(c.type);

      var lbl = document.createElement('span');
      lbl.className = 'layer-item-label';
      lbl.textContent = RP.constraintSummary(c);
      lbl.title = lbl.textContent;

      var del = document.createElement('button');
      del.className = 'layer-del-btn';
      del.innerHTML = RP.icon('close');
      del.title = 'Delete constraint';
      del.onclick = function(e) {
        e.stopPropagation();
        if (RP.selectedConstraintId === c.id) RP.selectedConstraintId = null;
        RP.deleteConstraint(c.id);
        RP.updateConstraintDetail();
      };

      row.onclick = function() {
        RP.selectConstraint(RP.selectedConstraintId === c.id ? null : c.id);
      };

      row.appendChild(glyph);
      row.appendChild(lbl);
      row.appendChild(del);
      list.appendChild(row);
    })(sk.constraints[cids[k]]);
  }
};

// The value dialog: our own, not the browser's prompt(), so a value can
// be a set number or a RANGE (radio buttons switch). One at a time.
//   opts: { title, unit, value, range (bool), min, max, allowRange }
//         - numbers in display units, min / max may be null
//   onOk(spec): spec as RP.parseConstraintSpec takes; return
//         { ok, message } - a failure keeps the dialog open with the message.
//   onCancel(): optional.
RP.openValueDialog = function(opts, onOk, onCancel) {
  RP.closeValueDialog();
  var fmt = function(v) { return (v == null || !isFinite(v)) ? '' : String(Number(Number(v).toFixed(3))); };
  var back = document.createElement('div');
  back.id = 'value-backdrop';
  var dlg = document.createElement('div');
  dlg.id = 'value-dialog';
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('aria-modal', 'true');
  var unit = opts.unit ? ' <small>(' + opts.unit + ')</small>' : '';
  dlg.innerHTML =
    '<h3>' + (opts.title || 'Value') + '</h3>' +
    (opts.allowRange !== false
      ? '<div class="vd-mode" role="radiogroup">' +
          '<label><input type="radio" name="vd-mode" value="value"' + (opts.range ? '' : ' checked') + '>Set value</label>' +
          '<label><input type="radio" name="vd-mode" value="range"' + (opts.range ? ' checked' : '') + '>Range</label>' +
        '</div>'
      : '') +
    '<div class="vd-fields vd-value"><label><span>Value' + unit + '</span>' +
      '<input type="number" step="any" id="vd-value" value="' + fmt(opts.value) + '"></label></div>' +
    '<div class="vd-fields vd-range"><label><span>Minimum' + unit + '</span>' +
      '<input type="number" step="any" id="vd-min" value="' + fmt(opts.min) + '" placeholder="none"></label>' +
      '<label><span>Maximum' + unit + '</span>' +
      '<input type="number" step="any" id="vd-max" value="' + fmt(opts.max) + '" placeholder="none"></label>' +
      '<div class="vd-hint">Free to move anywhere in between - drag to try it out. ' +
      'Leave one blank for "at least" or "at most".</div></div>' +
    '<div class="vd-msg" role="alert"></div>' +
    '<div class="vd-actions"><button type="button" class="pill-btn vd-cancel">Cancel</button>' +
      '<button type="button" class="pill-btn primary vd-ok">OK</button></div>';
  document.body.appendChild(back);
  document.body.appendChild(dlg);

  var valEl = dlg.querySelector('#vd-value'), minEl = dlg.querySelector('#vd-min'),
      maxEl = dlg.querySelector('#vd-max'), msg = dlg.querySelector('.vd-msg');
  function isRange() {
    var r = dlg.querySelector('input[name="vd-mode"][value="range"]');
    return !!(r && r.checked);
  }
  function show() {
    var range = isRange();
    dlg.classList.toggle('is-range', range);
    // Switching to a range around the current value: +-10% to start from
    if (range && minEl.value === '' && maxEl.value === '' && valEl.value !== '') {
      var v = Number(valEl.value), d = Math.max(Math.abs(v) * 0.1, 1);
      minEl.value = fmt(v - d); maxEl.value = fmt(v + d);
    }
    var f = range ? minEl : valEl;
    f.focus(); f.select();
  }
  function ok() {
    var spec = isRange() ? { range: true, min: minEl.value, max: maxEl.value }
                         : { range: false, value: valEl.value };
    var res = onOk(spec);
    if (res && res.ok === false) { msg.textContent = res.message || 'Not applied'; return; }
    RP.closeValueDialog();
  }
  function cancel() { RP.closeValueDialog(); if (onCancel) onCancel(); }
  Array.prototype.forEach.call(dlg.querySelectorAll('input[name="vd-mode"]'), function(r) {
    r.addEventListener('change', show);
  });
  dlg.querySelector('.vd-ok').addEventListener('click', ok);
  dlg.querySelector('.vd-cancel').addEventListener('click', cancel);
  back.addEventListener('mousedown', cancel);
  // Keys stay in the dialog: Enter applies, Escape cancels, and nothing
  // reaches the canvas shortcuts behind it.
  dlg.addEventListener('keydown', function(e) {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); ok(); }
    else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
  });
  show();
};

RP.closeValueDialog = function() {
  ['value-dialog', 'value-backdrop'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  });
};

// The dialog for a constraint's value: a new one (type + the current
// selection) or an existing one (c). Applies on OK.
function constraintDialogOpts(type, measured, c) {
  var def = RP.Sketch.constraintDefs[type];
  var d = function(v) { return (v == null || !isFinite(v)) ? null : RP.constraintToDisplay(type, v); };
  var range = !!c && RP.Sketch.isRange(c);
  return {
    title: (def.label || type) + (c ? '' : ''),
    unit: RP.constraintUnit(type),
    value: d(c ? c.value : measured),
    range: range,
    min: range ? d(c.min) : null,
    max: range ? d(c.max) : null
  };
}

// Prompted variant used by the palette buttons and keyboard shortcuts.
// With a value it opens the value dialog and applies on OK, returning
// { ok: true, pending: true } straight away.
RP.promptConstraint = function(type) {
  type = RP.resolveConstraintType(type);
  var refs = RP.constraintRefsFor(type);
  if (!refs) return { ok: false, message: 'Selection does not fit "' + type + '"' };
  var def = RP.Sketch.constraintDefs[type];
  if (!def.hasValue) return RP.applyConstraint(type);
  RP.openValueDialog(constraintDialogOpts(type, RP.measureConstraint(type, refs), null), function(spec) {
    return RP.applyConstraint(type, spec);
  });
  return { ok: true, pending: true };
};

// Edit an existing constraint's value or range in the dialog.
RP.editConstraintValue = function(id) {
  var c = RP.sketch && RP.sketch.constraints[id];
  var def = c && RP.Sketch.constraintDefs[c.type];
  if (!def || !def.hasValue) return false;
  RP.openValueDialog(constraintDialogOpts(c.type, c.value, c), function(spec) {
    var done = RP.setConstraintValue(id, spec);
    if (!done) return { ok: false, message: RP.parseConstraintSpec(c.type, spec, c.value).error || 'Not applied' };
    RP.updateConstraintDetail();
    return { ok: true };
  });
  return true;
};

RP.wireConstraintPanel = function() {
  var btns = document.querySelectorAll('.constraint-btn[data-constraint]');
  for (var i = 0; i < btns.length; i++) {
    (function(btn) {
      btn.innerHTML = RP.constraintIconHTML(btn.dataset.constraint);
      btn.addEventListener('click', function() {
        var res = RP.promptConstraint(btn.dataset.constraint);
        if (res && !res.ok && !res.cancelled && res.message) alert(res.message);
      });
    })(btns[i]);
  }
  var auto = document.getElementById('btn-auto-constrain');
  if (auto) {
    auto.addEventListener('click', function() {
      RP.autoConstrain = !RP.autoConstrain;
      auto.classList.toggle('active', RP.autoConstrain);
      auto.setAttribute('aria-pressed', RP.autoConstrain ? 'true' : 'false');
    });
  }
  RP.updateConstraintPanel();
};

// ======================================================================
// DRAWING TOOLS ARE ONE-SHOT (like FreeCAD's sketcher)
// ======================================================================
// A drawing tool ends after one item: back to the default mode with what it
// made selected, ready to constrain.
RP.finishDrawing = function(ids) {
  RP.setTool('constrain');
  RP.sketchSelection = (ids || []).filter(function(id) { return RP.sketch && RP.sketch.entities[id]; });
  RP.refreshSketchUI();
};

// Esc / right-click with a tool and nothing drawn: back to the default mode
RP.cancelDrawing = function() {
  RP.lineDrawing = false;
  RP.lineDrawStart = null;
  RP.hoverSnapPoint = null;
  var w = RP.dom && RP.dom.wrap;
  if (w && w.classList) w.classList.remove('drawing-route');
  RP.setTool('constrain');
};

// Points a drag of pointId must not snap onto: its own coincidence
// cluster and every point of geometry built on it.
RP.dragOwnPoints = function(pointId) {
  var sk = RP.sketch, own = {};
  var find = RP.Sketch.coincidenceClusters(sk), key = find(pointId);
  RP.Sketch.entityIds(sk).forEach(function(id) {
    var e = sk.entities[id];
    if (!e) return;
    if (e.type === 'point') { if (find(id) === key) own[id] = true; return; }
    var pts = RP.Sketch.pointsOf(sk, id);
    var mine = pts.some(function(q) { return find(q) === key; });
    if (mine) pts.forEach(function(q) { own[q] = true; });
  });
  return own;
};

// Delete: the selected lines, curves and standalone points (a line's own
// end goes with its line). -> true if anything was deleted.
RP.deleteSelectedGeometry = function() {
  var sk = RP.sketch;
  if (!sk || !RP.sketchSelection.length) return false;
  var ids = RP.sketchSelection.filter(function(id) {
    var e = sk.entities[id];
    if (!e) return false;
    if (e.type !== 'point') return true;
    return !!(RP.constructionMeta[id] && RP.constructionMeta[id].role === RP.POINT_ROLE);
  });
  if (!ids.length) return false;
  ids.forEach(function(id) { if (sk.entities[id]) RP.removeConstructionLine(id); });
  RP.clearSketchSelection();
  RP.refreshSketchUI();
  return true;
};
