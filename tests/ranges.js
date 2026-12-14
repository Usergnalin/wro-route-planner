/* ========================================================================
   ranges.js - Constraint values held within a range (c.min / c.max)
   instead of set: js/sketch/solver.js (RP.Sketch.rangedDef) and the value
   handling in js/ui/sketch-ui.js.

     node tests/ranges.js
   ======================================================================== */
'use strict';

const { loadApp, appFiles, makeRunner, assert, assertClose } = require('./harness');

const { check, report } = makeRunner('ranges');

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
function len(RP, id) {
  const L = RP.sketch.entities[id], a = RP.sketch.entities[L.p1], b = RP.sketch.entities[L.p2];
  return Math.hypot(b.x - a.x, b.y - a.y);
}

// A horizontal line, fixed at its start, length ranged 100..300 px
// (50..150 mm), free end at 400 px.
function ranged(RP, min, max) {
  const S = RP.Sketch, sk = RP.sketch;
  const L = RP.addConstructionLine(0, 0, 400, 0);
  S.addConstraint(sk, 'fix', [L.p1.id]);
  S.addConstraint(sk, 'horizontal', [L.line.id]);
  RP.sketchSelection = [L.line.id];
  const r = RP.applyConstraint('distance', { range: true, min: min, max: max });
  return { L, r, c: r.constraint };
}

check('a length outside its range is pulled to the nearer limit', () => {
  const RP = fresh();
  const { L, r, c } = ranged(RP, 50, 150);
  assert(r.ok, r.message);
  assert(RP.Sketch.isRange(c), 'stored as a range');
  assertClose(c.min, 100, 1e-9, 'min in px'); assertClose(c.max, 300, 1e-9, 'max in px');
  assertClose(len(RP, L.line.id), 300, 1e-6, 'pulled down to the maximum');
});

check('inside its range it leaves the line where it is, and removes no freedom', () => {
  const RP = fresh();
  const S = RP.Sketch, sk = RP.sketch;
  const L = RP.addConstructionLine(0, 0, 200, 0);
  S.addConstraint(sk, 'fix', [L.p1.id]);
  S.addConstraint(sk, 'horizontal', [L.line.id]);
  const before = S.solve(sk);
  RP.sketchSelection = [L.line.id];
  RP.applyConstraint('distance', { range: true, min: 50, max: 150 });
  const res = S.solve(sk);
  assertClose(len(RP, L.line.id), 200, 1e-9, 'untouched');
  assert(res.status === 'under', 'not redundant, not full: ' + res.status);
  assert(res.dof === before.dof, 'same freedom: ' + res.dof + ' vs ' + before.dof);
});

check('dragging moves freely inside the range and stops at its limits', () => {
  const RP = fresh();
  const S = RP.Sketch, sk = RP.sketch;
  const { L } = ranged(RP, 50, 150);
  const end = L.p2.id;
  S.dragPoint(sk, end, 220, 0);
  assertClose(len(RP, L.line.id), 220, 1e-6, 'free inside');
  for (let x = 220; x <= 500; x += 20) {
    const res = S.dragPoint(sk, end, x, 0);
    assert(res.status !== 'conflict', 'never red: x=' + x);
  }
  assertClose(len(RP, L.line.id), 300, 1e-3, 'held at the maximum');
  for (let x = 300; x >= -50; x -= 20) S.dragPoint(sk, end, x, 0);
  S.endDrag(sk);
  assertClose(len(RP, L.line.id), 100, 1e-3, 'held at the minimum');
});

check('one-sided: "at least" and "at most"', () => {
  let RP = fresh();
  let g = ranged(RP, 250, '');
  assert(g.c.max === undefined, 'no maximum');
  assertClose(len(RP, g.L.line.id), 500, 1e-6, 'pushed up to at least 250 mm');
  RP = fresh();
  g = ranged(RP, '', 100);
  assertClose(len(RP, g.L.line.id), 200, 1e-6, 'pulled down to at most 100 mm');
});

check('a range that contradicts a set value is a conflict', () => {
  const RP = fresh();
  const { L } = ranged(RP, 50, 150);
  RP.Sketch.addConstraint(RP.sketch, 'distance', [L.line.id], 400);   // 200 mm
  const res = RP.Sketch.solve(RP.sketch);
  assert(res.status === 'conflict', 'got ' + res.status);
});

check('a set value inside a range on the same line is fine', () => {
  const RP = fresh();
  const { L } = ranged(RP, 50, 150);
  RP.Sketch.addConstraint(RP.sketch, 'distance', [L.line.id], 240);   // 120 mm
  const res = RP.Sketch.solve(RP.sketch);
  assert(res.ok && res.status !== 'redundant', 'got ' + res.status);
  assertClose(len(RP, L.line.id), 240, 1e-6, 'the set value wins');
});

check('angle and curve radius ranges', () => {
  const RP = fresh();
  const S = RP.Sketch, sk = RP.sketch;
  const a = RP.addConstructionLine(0, 0, 200, 0);
  const b = RP.addConstructionLine(0, 0, 0, 200);
  S.addConstraint(sk, 'fix', [a.p1.id]); S.addConstraint(sk, 'fix', [a.p2.id]);
  S.addConstraint(sk, 'coincident', [a.p1.id, b.p1.id]);
  RP.sketchSelection = [a.line.id, b.line.id];
  RP.applyConstraint('angle', { range: true, min: 30, max: 60 });
  const B = sk.entities[b.p2.id];
  const ang = Math.atan2(B.y, B.x) * 180 / Math.PI;
  assertClose(ang, 60, 1e-6, 'angle pulled to 60');

  const m = RP.addConstructionSmooth(500, 0, 700, 200, {});
  RP.sketchSelection = [m.smooth.id];
  assert(RP.resolveConstraintType('distance') === 'smooth_radius', 'radius');
  const r = RP.applyConstraint('smooth_radius', { range: true, min: '', max: 60 });
  assert(r.ok, r.message);
  assertClose(S.smoothGeometry(sk, m.smooth).radius, 120, 1e-6, 'radius at most 60 mm');
});

check('switching between set value and range', () => {
  const RP = fresh();
  const { L, c } = ranged(RP, 50, 150);
  assert(RP.setConstraintValue(c.id, { range: false, value: 80 }), 'to a value');
  assert(!RP.Sketch.isRange(c), 'no longer a range');
  assertClose(len(RP, L.line.id), 160, 1e-6, 'set to 80 mm');
  assert(RP.setConstraintValue(c.id, { range: true, min: 90, max: '' }), 'back to a range');
  assertClose(len(RP, L.line.id), 180, 1e-6, 'at least 90 mm');
  assertClose(c.value, 160, 1e-9, 'keeps the value to go back to');
  assert(RP.setConstraintValue(c.id, 70), 'a plain number still works');
  assert(!RP.Sketch.isRange(c) && Math.abs(len(RP, L.line.id) - 140) < 1e-6, 'set to 70 mm');
});

check('bad ranges are refused with a reason', () => {
  const RP = fresh();
  const L = RP.addConstructionLine(0, 0, 400, 0);
  RP.sketchSelection = [L.line.id];
  let r = RP.applyConstraint('distance', { range: true, min: 150, max: 50 });
  assert(!r.ok && /above/.test(r.message), r.message);
  r = RP.applyConstraint('distance', { range: true, min: '', max: '' });
  assert(!r.ok && /minimum|maximum/.test(r.message), r.message);
  r = RP.applyConstraint('distance', { range: true, min: 'x', max: 5 });
  assert(!r.ok, 'not a number');
  assert(RP.Sketch.constraintIds(RP.sketch).length === 0, 'nothing added');
});

check('labels: the list says the range, the readout is marked limited', () => {
  const RP = fresh();
  const { L, c } = ranged(RP, 50, 150);
  assert(RP.formatConstraintValue(c) === '50.0–150.0mm', RP.formatConstraintValue(c));
  RP.setConstraintValue(c.id, { range: true, min: 50, max: '' });
  assert(RP.formatConstraintValue(c) === '≥ 50.0mm', RP.formatConstraintValue(c));
  const ann = RP.buildAnnotations();
  assert(ann[L.line.id].ranged && !ann[L.line.id].bold, 'limited, not driven');
});

check('ranges survive save / load and undo', () => {
  const RP = fresh();
  const { L, c } = ranged(RP, 50, 150);
  const doc = RP._docFromData(RP._serializeDoc(RP.getDoc(RP.DOC_MAT)));
  const c2 = doc.sketch.constraints[c.id];
  assert(c2.min === c.min && c2.max === c.max, 'saved');
  RP.setConstraintValue(c.id, 100);
  RP.undo();
  const c3 = RP.sketch.constraints[c.id];
  assert(RP.Sketch.isRange(c3), 'undo brings the range back');
  assertClose(len(RP, L.line.id), 300, 1e-6);
});

check('random drags with ranges never go red', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const RP = fresh();
  const S = RP.Sketch, sk = RP.sketch;
  // a line - curve - line chain with ranged lengths and radius
  const l1 = RP.addConstructionLine(0, 300, 200, 300);
  const a = RP.addConstructionSmooth(200, 300, 350, 200, { startSnap: RP.computeSnap(200, 300, { kind: 'point' }) });
  const e2 = sk.entities[a.p2.id];
  const l2 = RP.addConstructionLine(e2.x, e2.y, e2.x + 60, e2.y - 200,
    { startSnap: RP.computeSnap(e2.x, e2.y, { kind: 'point' }) });
  S.addConstraint(sk, 'fix', [l1.p1.id]);
  const lim = (id, min, max) => { RP.sketchSelection = [id]; return RP.applyConstraint(RP.resolveConstraintType('distance'), { range: true, min, max }); };
  lim(l1.line.id, 60, 140); lim(a.smooth.id, 40, 120); lim(l2.line.id, 50, '');
  const pts = [a.vertex.id, a.p2.id, l2.p2.id];
  for (let t = 0; t < 200; t++) {
    const pid = pts[t % pts.length], q = sk.entities[pid];
    const res = S.dragPoint(sk, pid, q.x + (rnd() - 0.5) * 60, q.y + (rnd() - 0.5) * 60);
    assert(res.status !== 'conflict', 'step ' + t + ' went red');
    if (t % 25 === 24) S.endDrag(sk);
  }
  S.endDrag(sk);
  const L1 = len(RP, l1.line.id) / 2, R = S.smoothGeometry(sk, sk.entities[a.smooth.id]).radius / 2;
  assert(L1 >= 60 - 1e-3 && L1 <= 140 + 1e-3, 'line kept in range: ' + L1);
  assert(R >= 40 - 1e-3 && R <= 120 + 1e-3, 'radius kept in range: ' + R);
});

if (!report()) process.exitCode = 1;
