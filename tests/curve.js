/* ========================================================================
   curve.js - Curves: arcs and smooth corners as one sketch entity with one
   or two corner points (js/sketch/smooth.js). Replaces the old arc suite:
   old arcs are converted on load, and the drag / tangency robustness the
   arc suite pinned down is checked again here on curves.

     node tests/curve.js
   ======================================================================== */
'use strict';

const { loadApp, appFiles, makeRunner, assert, assertClose } = require('./harness');

const { check, report } = makeRunner('curves');

function fresh() {
  const RP = loadApp(appFiles()).RP;
  ['render', 'updateLayerList', 'updateInfoPanel', 'updateInstructions',
   'updateConstraintPanel', 'updateRouteSelect', 'updateSideRouteList']
    .forEach(k => { RP[k] = function () {}; });
  RP.calibration = { pixelsPerMm: 2 };
  RP.imgNaturalW = 2000;
  RP.imgNaturalH = 1200;
  RP.scale = 1;
  RP.resetSketch();
  RP.undoStack = [];
  RP.redoStack = [];
  return RP;
}

const deg = r => r * 180 / Math.PI;
const endSnap = pointId => ({ kind: 'endpoint', pointId });
function heading(p, q) { return Math.atan2(q.y - p.y, q.x - p.x); }
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }
function lineLen(RP, id) {
  const L = RP.sketch.entities[id], a = RP.sketch.entities[L.p1], b = RP.sketch.entities[L.p2];
  return Math.hypot(b.x - a.x, b.y - a.y);
}

// Two parallel horizontal lines, and a curve drawn from the end of one to
// the start of the other: a U-turn.
function uTurn(RP) {
  const S = RP.Sketch;
  const A = RP.addConstructionLine(0, 100, 300, 100);
  const B = RP.addConstructionLine(300, 300, 0, 300);
  S.addConstraint(RP.sketch, 'horizontal', [A.line.id]);
  S.addConstraint(RP.sketch, 'horizontal', [B.line.id]);
  const m = RP.addConstructionSmooth(300, 100, 300, 300,
    { startSnap: endSnap(A.line.p2), endSnap: endSnap(B.line.p1) });
  return { A, B, m, sm: m.smooth };
}

// ---- the shape ----------------------------------------------------------
check('two corner points on the unit arc: leg = mid = tan(theta/4)', () => {
  const RP = fresh();
  [1.0, Math.PI / 2, Math.PI, 4.0, 5.5].forEach(th => {
    const h = RP.Sketch.smoothUnitHalf(th, 0);
    assertClose(h.leg, Math.tan(th / 4), 1e-4, 'leg at theta ' + th);
    assertClose(h.mid, Math.tan(th / 4), 1e-4, 'mid at theta ' + th);
  });
});

check('smoothControls and shapeOf are inverses, one and two corner points', () => {
  const RP = fresh();
  const a = { x: 50, y: 80 };
  [[0.7, 0, false], [-1.9, 0.5, false], [Math.PI, 0, true], [-4.2, 1, true], [5.9, 0.3, true]].forEach(([sw, f, two]) => {
    const c = RP.Sketch.smoothControls(a, 0.4, sw, 120, f, two);
    const co = two ? [a.x, a.y, c.vertex.x, c.vertex.y, c.vertex2.x, c.vertex2.y, c.end.x, c.end.y]
                   : [a.x, a.y, c.vertex.x, c.vertex.y, c.end.x, c.end.y];
    const s = RP.Sketch.smoothShapeOf(co, f);
    assert(s, 'shape for sweep ' + sw);
    assertClose(s.sweep, sw, 1e-9, 'sweep ' + sw);
    assertClose(s.R, 120, 1e-6, 'radius for sweep ' + sw);
    assertClose(s.h0, 0.4, 1e-9, 'start heading');
  });
});

// ---- U-turns and beyond -------------------------------------------------
check('a curve between two opposite parallel lines is a U-turn with two corner points', () => {
  const RP = fresh();
  const { A, B, m, sm } = uTurn(RP);
  const sk = RP.sketch, g = RP.Sketch.smoothGeometry(sk, sm);
  assert(m.vertex2, 'two corner points');
  assertClose(Math.abs(g.sweep), Math.PI, 1e-6, '180 degrees');
  assertClose(g.radius, 100, 1e-6, 'radius = half the gap');
  assert(m.tangents.length === 2, 'tangent to both lines');
  assert(Math.abs(RP.Sketch.perpDistance(sk, sm.vertex, A.line.id)) < 1e-6, 'first corner point on line A');
  assert(Math.abs(RP.Sketch.perpDistance(sk, sm.vertex2, B.line.id)) < 1e-6, 'second corner point on line B');
  const pts = RP.Sketch.smoothPoints(sk, sm, 400);
  assert(Math.abs(angDiff(heading(pts[0], pts[1]), 0)) < 0.01, 'leaves along line A');
  const n = pts.length - 1;
  assert(Math.abs(angDiff(heading(pts[n - 1], pts[n]), Math.PI)) < 0.01, 'arrives along line B');
});

check('a U-turn takes a radius and a ramp, and the second line follows', () => {
  const RP = fresh();
  const { A, B, sm } = uTurn(RP);
  const sk = RP.sketch;
  RP.Sketch.addConstraint(sk, 'smooth_radius', [sm.id], 80);
  let res = RP.solveSketch();
  assert(res.status !== 'conflict', 'solves: ' + res.status);
  assertClose(RP.Sketch.smoothGeometry(sk, sm).radius, 80, 1e-6, 'radius 80');
  assertClose(sk.entities[B.line.p1].y - sk.entities[A.line.p2].y, 160, 1e-6, 'gap = 2R for an arc');
  RP.setSmoothRamp(sm.id, 1);
  res = RP.solveSketch();
  const g = RP.Sketch.smoothGeometry(sk, sm);
  assert(res.status !== 'conflict', 'solves with a ramp: ' + res.status);
  assertClose(g.radius, 80, 1e-6, 'still tightest radius 80');
  assertClose(Math.abs(g.sweep), Math.PI, 1e-6, 'still 180 degrees');
});

check('the apex edge can be put on a line: how far the U reaches', () => {
  const RP = fresh();
  const { sm } = uTurn(RP);
  const sk = RP.sketch, S = RP.Sketch;
  const wall = RP.addConstructionLine(420, 0, 420, 400);
  S.addConstraint(sk, 'vertical', [wall.line.id]);
  S.addConstraint(sk, 'fix', [wall.p1.id]);
  S.addConstraint(sk, 'point_on_line', [sm.vertex, wall.line.id]);
  S.addConstraint(sk, 'point_on_line', [sm.vertex2, wall.line.id]);
  const res = RP.solveSketch();
  assert(res.status !== 'conflict', 'solves: ' + res.status);
  const pts = RP.Sketch.smoothPoints(sk, sm, 400);
  const reach = Math.max.apply(null, pts.map(p => p.x));
  assertClose(reach, 420, 0.05, 'the curve just touches the wall');
});

check('a curve can turn well past 180 degrees', () => {
  const RP = fresh();
  const S = RP.Sketch, sk = RP.sketch;
  const m = RP.addConstructionSmooth(0, 0, 100, 100, {});
  RP.splitCurve(m.smooth.id);
  const e = sk.entities[m.smooth.id];
  const ctl = S.smoothControls({ x: 0, y: 0 }, 0, deg2rad(270), 100, 0, true);
  // Drag the corner points and end to a 270 degree loop
  [[e.vertex, ctl.vertex], [e.vertex2, ctl.vertex2], [e.p2, ctl.end]].forEach(([id, q]) => {
    sk.entities[id].x = q.x; sk.entities[id].y = q.y;
  });
  const res = RP.solveSketch();
  const g = S.smoothGeometry(sk, e);
  assert(res.status !== 'conflict', 'solves: ' + res.status);
  assertClose(deg(Math.abs(g.sweep)), 270, 1e-6, '270 degrees');
  assertClose(g.length, 100 * deg2rad(270), 1e-6, 'arc length');
});
function deg2rad(d) { return d * Math.PI / 180; }

// ---- one <-> two corner points --------------------------------------------
check('splitting keeps the curve exactly; joining gets it back', () => {
  const RP = fresh();
  const m = RP.addConstructionSmooth(100, 100, 300, 300, { ramp: 0.6 });
  const sk = RP.sketch, S = RP.Sketch;
  const g0 = S.smoothGeometry(sk, m.smooth);
  assert(RP.splitCurve(m.smooth.id), 'split');
  const e = sk.entities[m.smooth.id];
  assert(e.vertex2 != null, 'now two corner points');
  const g1 = S.smoothGeometry(sk, e);
  assertClose(g1.sweep, g0.sweep, 1e-6, 'same turn');
  assertClose(g1.radius, g0.radius, 1e-3, 'same radius');
  assert(RP.joinCurve(m.smooth.id), 'join');
  const g2 = S.smoothGeometry(sk, e);
  assert(e.vertex2 == null, 'one corner point again');
  assertClose(g2.radius, g0.radius, 1e-3, 'same radius');
  assert(!Object.keys(sk.entities).some(id => sk.entities[id].type === 'point' && !RP.sketchPointInUse(sk, Number(id)) &&
    !RP.constructionMeta[id]), 'no orphaned corner point');
});

check('splitting a tangent corner moves the end tangency to the new corner point', () => {
  const RP = fresh();
  const A = RP.addConstructionLine(0, 100, 300, 100);
  const B = RP.addConstructionLine(400, 200, 400, 500);
  RP.Sketch.addConstraint(RP.sketch, 'horizontal', [A.line.id]);
  RP.Sketch.addConstraint(RP.sketch, 'vertical', [B.line.id]);
  const m = RP.addConstructionSmooth(300, 100, 400, 200,
    { startSnap: endSnap(A.line.p2), endSnap: endSnap(B.line.p1) });
  RP.splitCurve(m.smooth.id);
  const sk = RP.sketch, e = sk.entities[m.smooth.id];
  assert(Math.abs(RP.Sketch.perpDistance(sk, e.vertex, A.line.id)) < 1e-6, 'first on A');
  assert(Math.abs(RP.Sketch.perpDistance(sk, e.vertex2, B.line.id)) < 1e-6, 'second on B');
  assert(sk.status !== 'conflict' && sk.status !== 'redundant', 'clean: ' + sk.status);
  RP.joinCurve(m.smooth.id);
  assert(Math.abs(RP.Sketch.perpDistance(sk, e.vertex, B.line.id)) < 1e-6, 'joined: on B');
  assert(Math.abs(RP.Sketch.perpDistance(sk, e.vertex, A.line.id)) < 1e-6, 'and on A');
  assert(sk.status !== 'conflict' && sk.status !== 'redundant', 'clean: ' + sk.status);
});

check('a U-turn cannot be joined to one corner point', () => {
  const RP = fresh();
  const { sm } = uTurn(RP);
  assert(RP.joinCurve(sm.id) === false, 'refused');
  assert(RP.sketch.entities[sm.id].vertex2 != null, 'still two corner points');
});

// ---- constraints ----------------------------------------------------------
check('smooth_tangent: a line touching the curve part way along', () => {
  const RP = fresh();
  const S = RP.Sketch, sk = RP.sketch;
  const m = RP.addConstructionSmooth(0, 0, 200, 200, { vertex: { x: 200, y: 0 } });
  S.addConstraint(sk, 'fix', [m.p1.id]);
  S.addConstraint(sk, 'fix', [m.p2.id]);
  const L = RP.addConstructionLine(300, -50, 300, 400);
  S.addConstraint(sk, 'smooth_tangent', [L.line.id, m.smooth.id]);
  S.addConstraint(sk, 'vertical', [L.line.id]);
  const res = RP.solveSketch();
  assert(res.status !== 'conflict', 'solves: ' + res.status);
  const pts = S.smoothPoints(sk, m.smooth, 400);
  // the curve's farthest x touches the line
  const x = sk.entities[L.line.p1].x;
  const reach = Math.max.apply(null, pts.map(p => p.x));
  assertClose(reach, x, 0.05, 'touches the line');
});

check('smooth_equal makes two curves the same radius', () => {
  const RP = fresh();
  const S = RP.Sketch, sk = RP.sketch;
  const a = RP.addConstructionSmooth(0, 0, 100, 100, {});
  const b = RP.addConstructionSmooth(400, 0, 600, 200, {});
  S.addConstraint(sk, 'smooth_radius', [a.smooth.id], 70);
  S.addConstraint(sk, 'smooth_equal', [a.smooth.id, b.smooth.id]);
  const res = RP.solveSketch();
  assert(res.status !== 'conflict', 'solves: ' + res.status);
  assertClose(S.smoothGeometry(sk, b.smooth).radius, 70, 1e-6, 'same radius');
});

check('the constraint buttons: tangent at a shared end is tangency at that end', () => {
  const RP = fresh();
  const L = RP.addConstructionLine(0, 0, 200, 0);
  const m = RP.addConstructionSmooth(200, 0, 300, 100, { startSnap: endSnap(L.line.p2) });
  const sk = RP.sketch;
  // drawn from a line end: already tangent
  assert(Math.abs(RP.Sketch.perpDistance(sk, m.smooth.vertex, L.line.id)) < 1e-6, 'auto tangent');
  // remove it and add it back through the Tangent button
  m.tangents.forEach(c => RP.Sketch.removeConstraint(sk, c.id));
  RP.sketchSelection = [L.line.id, m.smooth.id];
  assert(RP.canApplyConstraint('tangent'), 'tangent offered for a line and a curve');
  const r = RP.applyConstraint('tangent');
  assert(r.ok && r.constraint.type === 'smooth_tangent_at', 'became ' + (r.constraint && r.constraint.type));
  assert(r.constraint.refs[2] === m.smooth.p1, 'at the end they share');
  assert(Math.abs(RP.Sketch.perpDistance(sk, m.smooth.vertex, L.line.id)) < 1e-6, 'tangent again');
  RP.sketchSelection = [m.smooth.id, RP.addConstructionSmooth(500, 0, 600, 100, {}).smooth.id];
  assert(RP.resolveConstraintType('equal') === 'smooth_equal', 'equal on two curves');
  RP.sketchSelection = [m.smooth.id];
  assert(RP.resolveConstraintType('distance') === 'smooth_radius', 'dimension on a curve is its radius');
});

// ---- lines drawn from a curve end ----------------------------------------
// A curve with every point pinned, so only the new line can move.
function lineOffCurve(RP, offsetDeg, len) {
  const S = RP.Sketch;
  const m = RP.addConstructionSmooth(0, 0, 0, 200, { vertex: { x: -100, y: 100 } });
  [m.p1, m.vertex, m.p2].forEach(p => S.addConstraint(RP.sketch, 'fix', [p.id]));
  RP.solveSketch();
  const end = RP.sketch.entities[m.smooth.p1], v = RP.sketch.entities[m.smooth.vertex];
  // 0 deg = at right angles to the tangent there: as far from tangent as it gets
  const base = Math.atan2(end.y - v.y, end.x - v.x) + (offsetDeg + 90) * Math.PI / 180;
  const made = RP.addConstructionLine(
    end.x, end.y, end.x + Math.cos(base) * len, end.y + Math.sin(base) * len,
    { startSnap: endSnap(m.smooth.p1) });
  return { m, made };
}

check('a line drawn away from a curve end is made tangent, keeping its length', () => {
  for (const off of [0, 30, 60, 120, 150, 200, 260, 300]) {
    const RP = fresh();
    const { m, made } = lineOffCurve(RP, off, 175);
    const sk = RP.sketch;
    assert(made.tangents.length === 1, 'tangent added at ' + off);
    assertClose(lineLen(RP, made.line.id), 175, 1e-6, 'length kept at ' + off);
    assert(Math.abs(RP.Sketch.perpDistance(sk, m.smooth.vertex, made.line.id)) < 1e-6, 'tangent at ' + off);
    assert(!RP.Sketch.constraintIds(sk).some(id => sk.constraints[id].type === 'fix' &&
      [made.line.p1, made.line.p2].indexOf(sk.constraints[id].refs[0]) >= 0), 'no steering pins left behind');
  }
});

check('a line folded back over the curve is an error of pi, not a solution', () => {
  const RP = fresh();
  const { m, made } = lineOffCurve(RP, 0, 175);
  const sk = RP.sketch, S = RP.Sketch;
  const c = made.tangents[0];
  assert(c.type === 'smooth_tangent_at', 'oriented tangency');
  // Fold the line back: its far end to the other side of the curve end
  const L = sk.entities[made.line.id], p = sk.entities[L.p1], q = sk.entities[L.p2];
  q.x = 2 * p.x - q.x; q.y = 2 * p.y - q.y;
  const plan = S.buildPlan(sk), idx = S.buildIndex(sk), params = [];
  idx.pids.forEach(id => params.push(sk.entities[id].x, sk.entities[id].y));
  const g = S.makeAccess(sk, idx, params), r = [];
  S.constraintDefs.smooth_tangent_at.residual(g, c, r, 0);
  assertClose(Math.abs(r[0]), Math.PI, 1e-9, 'folded = pi off');
  assert(Math.abs(S.perpDistance(sk, m.smooth.vertex, made.line.id)) < 1e-6, 'although the corner point is still on it');
});

check('autoConstrain off suppresses the tangent', () => {
  const RP = fresh();
  RP.autoConstrain = false;
  const m = RP.addConstructionSmooth(0, 0, 100, 100, {});
  const made = RP.addConstructionLine(0, 0, -50, -80, { startSnap: endSnap(m.smooth.p1) });
  assert(made.tangents.length === 0, 'no tangent');
});

// ---- old arcs ---------------------------------------------------------------
// An old-format sketch: an arc entity (centre + ends) with constraints.
function oldArcSketch(sweepDeg, ccw) {
  const R = 100, c = { x: 300, y: 300 }, a0 = 0.3;
  const a1 = a0 + (ccw ? 1 : -1) * sweepDeg * Math.PI / 180;
  const P = a => ({ x: c.x + R * Math.cos(a), y: c.y + R * Math.sin(a) });
  const p1 = P(a0), p2 = P(a1);
  // the line tangent at p1, running into it
  const t = a0 + (ccw ? 1 : -1) * Math.PI / 2;
  return {
    entities: {
      1: { id: 1, type: 'point', x: c.x, y: c.y },
      2: { id: 2, type: 'point', x: p1.x, y: p1.y },
      3: { id: 3, type: 'point', x: p2.x, y: p2.y },
      4: { id: 4, type: 'arc', center: 1, p1: 2, p2: 3, ccw: ccw },
      5: { id: 5, type: 'point', x: p1.x - 150 * Math.cos(t), y: p1.y - 150 * Math.sin(t) },
      6: { id: 6, type: 'point', x: p1.x, y: p1.y },
      7: { id: 7, type: 'line', p1: 5, p2: 6 }
    },
    constraints: {
      1: { id: 1, type: 'radius', refs: [4], value: R },
      2: { id: 2, type: 'coincident', refs: [6, 2] },
      3: { id: 3, type: 'tangent_at', refs: [7, 4, 2], orient: 0 }
    },
    nextEntityId: 8, nextConstraintId: 4, charLength: 100
  };
}

check('old arcs load as curves: same circle, one corner point up to 150, two beyond', () => {
  [[60, true], [140, false], [180, false], [250, true]].forEach(([sw, ccw]) => {
    const RP = fresh();
    RP.loadSketchFrom({ sketch: oldArcSketch(sw, ccw), construction: { 4: { visible: true }, 7: { visible: true } } });
    const sk = RP.sketch, e = sk.entities[4];
    assert(e.type === 'smooth' && e.ramp === 0, 'curve with ramp 0');
    assert((e.vertex2 != null) === (sw > 150), sw + ': corner points');
    assert(!sk.entities[1], 'centre point gone');
    const res = RP.solveSketch();
    assert(res.status !== 'conflict' && res.status !== 'redundant', sw + ': solves cleanly, ' + res.status);
    const g = RP.Sketch.smoothGeometry(sk, e);
    assertClose(Math.abs(deg(g.sweep)), sw, 1e-6, 'sweep ' + sw);
    assert((g.sweep > 0) === ccw, 'same direction');
    assertClose(g.radius, 100, 1e-6, 'radius');
    const types = RP.Sketch.constraintIds(sk).map(id => sk.constraints[id].type).sort();
    assert(JSON.stringify(types) === JSON.stringify(['coincident', 'smooth_radius', 'smooth_tangent_at']),
      'constraints carried over: ' + types);
    assert(RP.smooths.length === 1, 'listed as a curve');
  });
});

check('old route arc moves drive the curve, and generate curve code', () => {
  const RP = fresh();
  RP.loadSketchFrom({ sketch: oldArcSketch(90, true), construction: { 4: { visible: true, role: 'route' } } });
  RP.routes = [{ id: 1, name: 'R', visible: true,
    actions: [{ id: 1, type: 'move', entityId: 4, move: 'arc', flip: false, reverse: false }] }];
  RP.nextActionId = 2;
  assert(RP.migrateArcMoves() === 1, 'one move converted');
  RP.normalizeAllActionParams();
  const steps = RP.computeSteps(RP.routes[0]);
  const st = steps.find(s => s.kind === 'smooth');
  assert(st, 'a curve step');
  assertClose(Math.abs(st.angle), 90, 1e-6, 'angle');
  assertClose(st.radiusMm, 50, 1e-6, 'radius in mm');
  assert(st.ramp === 0, 'ramp 0');
});

check('legacy sagitta arcs migrate straight to curves', () => {
  const RP = fresh();
  const route = { id: 1, name: 'Legacy', visible: true, nodes: [], segments: [] };
  RP.routes = [route];
  route.nodes.push({ id: 1, x: 200, y: 200 }, { id: 2, x: 600, y: 200 });
  route.segments.push({ id: 1, fromNodeId: 1, toNodeId: 2, direction: 'forward', mode: 'arc', sagitta: 200 });
  RP.migrateRoutesToActions();
  const mv = RP.routes[0].actions.find(a => a.type === 'move');
  const e = RP.sketch.entities[mv.entityId];
  assert(e.type === 'smooth', 'a curve, got ' + e.type);
  assert(mv.move === 'smooth', 'driven as a curve');
  const g = RP.Sketch.smoothGeometry(RP.sketch, e);
  // chord 400, sagitta 200: a semicircle of radius 200
  assertClose(Math.abs(deg(g.sweep)), 180, 1e-6, 'semicircle');
  assertClose(g.radius, 200, 1e-6, 'radius');
});

// ---- dragging -------------------------------------------------------------
// line - curve - line, tangent at both curve ends, like the old arc chain.
function chain(RP) {
  const sk = () => RP.sketch;
  const l1 = RP.addConstructionLine(0, 300, 200, 300);
  const a = RP.addConstructionSmooth(200, 300, 350, 200,
    { startSnap: RP.computeSnap(200, 300, { kind: 'point' }) });
  const e2 = sk().entities[a.p2.id];
  const l2 = RP.addConstructionLine(e2.x, e2.y, e2.x + 60, e2.y - 200,
    { startSnap: RP.computeSnap(e2.x, e2.y, { kind: 'point' }) });
  return { l1, a, l2 };
}
// Which way each line runs off its curve end: +1 away from the corner
// point (as drawn), -1 folded back over the curve.
function chainHealth(RP, g) {
  const sk = RP.sketch, E = id => sk.entities[id];
  const cv = E(g.a.smooth.id);
  function away(line, end, corner) {
    const L = E(line.line.id), p = E(end), v = E(corner);
    const far = Math.hypot(E(L.p1).x - p.x, E(L.p1).y - p.y) > Math.hypot(E(L.p2).x - p.x, E(L.p2).y - p.y) ? E(L.p1) : E(L.p2);
    return Math.sign((far.x - p.x) * (p.x - v.x) + (far.y - p.y) * (p.y - v.y));
  }
  return {
    l1: lineLen(RP, g.l1.line.id), l2: lineLen(RP, g.l2.line.id),
    dir: [away(g.l1, cv.p1, cv.vertex), away(g.l2, cv.p2, cv.vertex2 != null ? cv.vertex2 : cv.vertex)],
    ok: !!RP.Sketch.smoothGeometry(sk, cv)
  };
}

check('the chain is tangent at both curve ends', () => {
  const RP = fresh();
  const g = chain(RP);
  const sk = RP.sketch, cv = sk.entities[g.a.smooth.id];
  assert(Math.abs(RP.Sketch.perpDistance(sk, cv.vertex, g.l1.line.id)) < 1e-6, 'start');
  assert(Math.abs(RP.Sketch.perpDistance(sk, cv.vertex, g.l2.line.id)) < 1e-6, 'end');
  assert(sk.status !== 'conflict', sk.status);
});

check('dragging the free curve end round the chain never collapses, breaks or goes red', () => {
  for (const radius of [120, 250]) {
    const RP = fresh();
    const g = chain(RP);
    const S = RP.Sketch, sk = RP.sketch;
    S.addConstraint(sk, 'fix', [g.a.p1.id]);
    S.solve(sk);
    const d0 = chainHealth(RP, g).dir;
    const p = sk.entities[g.a.p2.id], x0 = p.x, y0 = p.y;
    for (let i = 1; i <= 72; i++) {
      const t = i / 72 * 2 * Math.PI;
      const res = S.dragPoint(sk, g.a.p2.id, x0 + radius * Math.sin(t), y0 - radius * (1 - Math.cos(t)));
      const h = chainHealth(RP, g);
      assert(res.status !== 'conflict', 'r=' + radius + ' step ' + i + ' went red');
      assert(h.l1 > 1 && h.l2 > 1, 'r=' + radius + ' step ' + i + ' collapsed a line');
      assert(h.ok, 'r=' + radius + ' step ' + i + ' broke the curve');
      assert(h.dir[0] === d0[0] && h.dir[1] === d0[1], 'r=' + radius + ' step ' + i + ' folded a line back');
    }
    S.endDrag(sk);
  }
});

check('random drags of every point in the chain never fault it', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let moves = 0;
  for (let trial = 0; trial < 12; trial++) {
    const RP = fresh();
    const g = chain(RP);
    const S = RP.Sketch, sk = RP.sketch, E = id => sk.entities[id];
    S.addConstraint(sk, 'fix', [g.a[trial % 2 ? 'p2' : 'p1'].id]);
    S.solve(sk);
    const d0 = chainHealth(RP, g).dir;
    const pts = [g.a.p1.id, g.a.p2.id, g.a.vertex.id, g.l1.p1.id, g.l2.p2.id];
    for (let d = 0; d < 5; d++) {
      const pid = pts[Math.floor(rnd() * pts.length)];
      let x = E(pid).x, y = E(pid).y;
      for (let s = 0; s < 25; s++) {
        x += (rnd() - 0.5) * 40; y += (rnd() - 0.5) * 40;
        const res = S.dragPoint(sk, pid, x, y);
        moves++;
        const h = chainHealth(RP, g);
        assert(res.status !== 'conflict', 'trial ' + trial + ' went red');
        assert(h.l1 > 1 && h.l2 > 1, 'trial ' + trial + ' collapsed a line');
        assert(h.ok, 'trial ' + trial + ' broke the curve');
        assert(h.dir[0] === d0[0] && h.dir[1] === d0[1], 'trial ' + trial + ' folded a line back');
      }
      S.endDrag(sk);
    }
  }
  assert(moves === 1500, 'ran ' + moves + ' moves');
});

check('a free curve flips by dragging its corner point across the chord', () => {
  const RP = fresh();
  const S = RP.Sketch, sk = RP.sketch;
  const m = RP.addConstructionSmooth(100, 300, 500, 300, { vertex: { x: 300, y: 200 } });
  const v = sk.entities[m.smooth.vertex];
  for (let y = 200; y <= 400; y += 10) {
    const res = S.dragPoint(sk, v.id, 300, y);
    assert(!res.laggedCursor, 'held back at y=' + y);
    assertClose(v.y, y, 1e-6, 'corner point follows the cursor');
  }
  S.endDrag(sk);
  const g = S.smoothGeometry(sk, m.smooth);
  assert(g.sweep < 0, 'turns the other way now');
  // and back in one jump
  S.dragPoint(sk, v.id, 300, 200);
  S.endDrag(sk);
  assert(S.smoothGeometry(sk, m.smooth).sweep > 0, 'flipped back in one move');
});

check('dragging a U-turn corner point keeps it a curve and tangent', () => {
  const RP = fresh();
  const { A, sm } = uTurn(RP);
  const S = RP.Sketch, sk = RP.sketch;
  S.addConstraint(sk, 'fix', [A.p1.id]);
  S.solve(sk);
  const v = sk.entities[sm.vertex];
  const x0 = v.x;
  for (let i = 1; i <= 20; i++) {
    const res = S.dragPoint(sk, sm.vertex, x0 + i * 6, 100);
    assert(res.status !== 'conflict', 'step ' + i + ' went red');
    assert(S.smoothGeometry(sk, sm), 'step ' + i + ' broke the curve');
  }
  S.endDrag(sk);
  assertClose(Math.abs(deg(S.smoothGeometry(sk, sm).sweep)), 180, 1e-4, 'still a U-turn');
});

// ---- in the app -----------------------------------------------------------
check('a curve is a route move, driven as a curve only', () => {
  const RP = fresh();
  const m = RP.addConstructionSmooth(100, 100, 300, 300, {});
  assert(JSON.stringify(RP.movesForEntity('smooth')) === JSON.stringify(['smooth', 'teleport']), 'moves offered');
  const route = RP.createRoute ? RP.createRoute('R') : null;
  if (route) {
    const el = RP.addMove(route.id, m.smooth.id);
    assert(el && el.move === 'smooth', 'a curve move');
  }
});

check('deleting a curve takes its corner points with it', () => {
  const RP = fresh();
  const { sm } = uTurn(RP);
  const sk = RP.sketch, v1 = sm.vertex, v2 = sm.vertex2;
  RP.removeConstructionLine(sm.id);
  assert(!sk.entities[sm.id] && !sk.entities[v1] && !sk.entities[v2], 'gone with its corner points');
});

check('corner points are draggable sketch points and snap targets', () => {
  const RP = fresh();
  const { sm } = uTurn(RP);
  const ids = RP.sketchPoints().map(p => p.id);
  assert(ids.indexOf(sm.vertex) >= 0 && ids.indexOf(sm.vertex2) >= 0, 'both corner points draggable');
  const v2 = RP.sketch.entities[sm.vertex2];
  const snap = RP.computeSnap(v2.x + 1, v2.y, { kind: 'point' });
  assert(snap && snap.pointId === sm.vertex2, 'second corner point is a snap target');
});

check('on a mat-sized sketch, a point held to a line slides along it instead of sticking', () => {
  // A curve tangent to a 6 mm vertical stub off a fixed wall: its corner
  // point can only move up and down. Dragged sideways, it must still slide
  // the up / down part of the way rather than stop dead (the drag used to
  // throw most of these moves away).
  const RP = fresh();
  RP.calibration = { pixelsPerMm: 7.874 };
  const S = RP.Sketch, sk = RP.sketch, E = id => sk.entities[id];
  const snap = (x, y) => RP.computeSnap(x, y, { kind: 'point' });
  const wall = RP.addConstructionLine(9386, 9000, 9386, 7010);
  S.addConstraint(sk, 'fix', [wall.p1.id]); S.addConstraint(sk, 'fix', [wall.p2.id]);
  const stub = RP.addConstructionLine(9386, 7010, 9386, 6961, { startSnap: snap(9386, 7010) });
  S.addConstraint(sk, 'vertical', [stub.line.id]);
  const cv = RP.addConstructionSmooth(9386, 6961, 13237, 4215, { startSnap: snap(9386, 6961) });
  const line = RP.addConstructionLine(13237, 4215, 16000, 5000, { startSnap: snap(13237, 4215) });
  S.addConstraint(sk, 'distance', [line.line.id], 3000);
  RP.solveSketch();
  let seed = 9; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let stuck = 0, n = 0;
  for (const pid of [cv.vertex.id, cv.p2.id, line.p2.id]) {
    for (let i = 0; i < 40; i++) {
      const p = E(pid), bx = p.x, by = p.y, a = rnd() * 2 * Math.PI;
      const res = S.dragPoint(sk, pid, bx + 20 * Math.cos(a), by + 20 * Math.sin(a)); n++;
      assert(res.status !== 'conflict', 'went red');
      if (Math.hypot(p.x - bx, p.y - by) < 1e-6) stuck++;
    }
    S.endDrag(sk);
  }
  assert(stuck <= 3, stuck + ' of ' + n + ' drag steps did not move at all');
  const v = E(cv.vertex.id);
  assertClose(v.x, 9386, 1e-4, 'the corner point stayed on the stub\'s line');
});

check('deleting a curve a route drives drops its drawn segment, keeps the move', () => {
  const RP = fresh();
  const m = RP.addConstructionSmooth(100, 100, 300, 300, {});
  RP.setEditMode('route');
  const mv = RP.addGeometryToRoute(m.smooth.id);
  const route = RP.getActiveRoute();
  assert(route.segments.some(sg => sg.entityId === m.smooth.id), 'drawn while it exists');
  RP.setEditMode('sketch');
  RP.removeConstructionLine(m.smooth.id);
  assert(!route.segments.some(sg => sg.entityId === m.smooth.id), 'no segment left pointing at it');
  assert(RP.moveActions(route).some(a => a.id === mv.id), 'the move stays');
  assert(/missing geometry/.test(RP.resolveRoute(route).message || ''), 'and is reported as missing');
  assert(RP.Sketch.smoothPoints(RP.sketch, undefined, 8).length === 0, 'a missing curve draws as nothing');
});

if (!report()) process.exitCode = 1;
