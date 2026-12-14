/* ========================================================================
   sketch.js - Unit tests for the constraint solver.

   Loads ONLY js/sketch/* — no core.js, no DOM. If these pass, the sketch
   layer is genuinely independent of the rest of the app.

     node tests/sketch.js
   ======================================================================== */
'use strict';

const { loadApp, SKETCH_FILES, makeRunner, assert, assertClose } = require('./harness');

const ctx = loadApp(SKETCH_FILES);
const RP = ctx.RP;
const S = RP.Sketch;
const { check, report } = makeRunner('sketch solver');

function dist(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }

// Sloppy quadrilateral + the constraints that should square it up to an
// axis-aligned 100 x 50 rectangle anchored at the origin.
function buildRect() {
  const sk = S.create();
  const p0 = S.addPoint(sk, 0, 0);
  const p1 = S.addPoint(sk, 100, 10);
  const p2 = S.addPoint(sk, 110, 60);
  const p3 = S.addPoint(sk, 5, 55);
  const top    = S.addLine(sk, p0.id, p1.id);
  const right  = S.addLine(sk, p1.id, p2.id);
  const bottom = S.addLine(sk, p2.id, p3.id);
  const left   = S.addLine(sk, p3.id, p0.id);
  S.addConstraint(sk, 'fix', [p0.id]);
  S.addConstraint(sk, 'horizontal', [top.id]);
  S.addConstraint(sk, 'horizontal', [bottom.id]);
  S.addConstraint(sk, 'vertical', [right.id]);
  S.addConstraint(sk, 'vertical', [left.id]);
  S.addConstraint(sk, 'distance', [top.id], 100);
  S.addConstraint(sk, 'distance', [left.id], 50);
  return { sk, p0, p1, p2, p3, top, right, bottom, left };
}

// ---- linear algebra --------------------------------------------------
check('luSolve solves a known 2x2', () => {
  const x = RP.LinAlg.luSolve([[2, 1], [1, 3]], [3, 5], 2);
  assertClose(x[0], 0.8, 1e-12, 'x');
  assertClose(x[1], 1.4, 1e-12, 'y');
});

check('luSolve returns null for a singular matrix', () => {
  assert(RP.LinAlg.luSolve([[1, 2], [2, 4]], [1, 2], 2) === null, 'expected null');
});

check('rank detects a dependent row', () => {
  assert(RP.LinAlg.rank([[1, 2], [2, 4], [1, 1]], 3, 2) === 2, 'expected rank 2');
});

// ---- entity / topology -----------------------------------------------
check('removeEntity cascades to dependents and constraints', () => {
  const sk = S.create();
  const a = S.addPoint(sk, 0, 0);
  const b = S.addPoint(sk, 10, 0);
  const line = S.addLine(sk, a.id, b.id);
  S.addConstraint(sk, 'horizontal', [line.id]);
  S.removeEntity(sk, a.id);
  assert(!S.get(sk, line.id), 'line should be removed with its endpoint');
  assert(S.constraintIds(sk).length === 0, 'constraint should be removed with its line');
  assert(!!S.get(sk, b.id), 'unrelated point should survive');
});

check('addConstraint rejects mismatched entity types', () => {
  const sk = S.create();
  const a = S.addPoint(sk, 0, 0);
  let threw = false;
  try { S.addConstraint(sk, 'horizontal', [a.id]); } catch (e) { threw = true; }
  assert(threw, 'horizontal on a point should throw');
});

// ---- core solving ----------------------------------------------------
check('rectangle solves to exact dimensions and is fully constrained', () => {
  const { sk, p0, p1, p2, p3 } = buildRect();
  const res = S.solve(sk);
  assert(res.ok, 'solve failed: ' + JSON.stringify(res));
  assert(res.status === 'full', 'expected status full, got ' + res.status);
  assert(res.dof === 0, 'expected dof 0, got ' + res.dof);
  assertClose(p0.x, 0, 1e-7, 'p0.x'); assertClose(p0.y, 0, 1e-7, 'p0.y');
  assertClose(p1.x, 100, 1e-6, 'p1.x'); assertClose(p1.y, 0, 1e-6, 'p1.y');
  assertClose(p2.x, 100, 1e-6, 'p2.x'); assertClose(p2.y, 50, 1e-6, 'p2.y');
  assertClose(p3.x, 0, 1e-6, 'p3.x'); assertClose(p3.y, 50, 1e-6, 'p3.y');
});

check('under-constrained sketch reports remaining DOF', () => {
  const sk = S.create();
  const a = S.addPoint(sk, 0, 0);
  const b = S.addPoint(sk, 100, 10);
  const line = S.addLine(sk, a.id, b.id);
  S.addConstraint(sk, 'horizontal', [line.id]);
  const res = S.solve(sk);
  assert(res.ok, 'solve failed');
  assert(res.status === 'under', 'expected under, got ' + res.status);
  // 4 params, 1 independent equation
  assert(res.dof === 3, 'expected dof 3, got ' + res.dof);
});

check('point_on_line projects the point onto the line', () => {
  const sk = S.create();
  const a = S.addPoint(sk, 0, 0);
  const b = S.addPoint(sk, 100, 0);
  const p = S.addPoint(sk, 50, 30);
  const line = S.addLine(sk, a.id, b.id);
  S.addConstraint(sk, 'fix', [a.id]);
  S.addConstraint(sk, 'fix', [b.id]);
  S.addConstraint(sk, 'point_on_line', [p.id, line.id]);
  const res = S.solve(sk);
  assert(res.ok, 'solve failed: ' + JSON.stringify(res));
  assertClose(p.y, 0, 1e-7, 'point should land on the line');
  assertClose(p.x, 50, 1e-2, 'projection should be perpendicular');
});

check('angle constrains a single line against +X', () => {
  const sk = S.create();
  const a = S.addPoint(sk, 0, 0);
  const b = S.addPoint(sk, 100, 0);
  const line = S.addLine(sk, a.id, b.id);
  S.addConstraint(sk, 'fix', [a.id]);
  S.addConstraint(sk, 'angle', [line.id], Math.PI / 4);
  const res = S.solve(sk);
  assert(res.ok, 'solve failed: ' + JSON.stringify(res));
  assertClose(Math.atan2(b.y - a.y, b.x - a.x), Math.PI / 4, 1e-7, 'line angle');
});

check('angle constrains two lines relative to each other', () => {
  const sk = S.create();
  const a1 = S.addPoint(sk, 0, 0), a2 = S.addPoint(sk, 100, 0);
  const b1 = S.addPoint(sk, 0, 50), b2 = S.addPoint(sk, 80, 60);
  const la = S.addLine(sk, a1.id, a2.id);
  const lb = S.addLine(sk, b1.id, b2.id);
  S.addConstraint(sk, 'fix', [a1.id]);
  S.addConstraint(sk, 'fix', [a2.id]);
  S.addConstraint(sk, 'fix', [b1.id]);
  S.addConstraint(sk, 'angle', [la.id, lb.id], Math.PI / 2);
  const res = S.solve(sk);
  assert(res.ok, 'solve failed: ' + JSON.stringify(res));
  const ux = a2.x - a1.x, uy = a2.y - a1.y;
  const vx = b2.x - b1.x, vy = b2.y - b1.y;
  assertClose(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy), Math.PI / 2, 1e-7, 'angle between');
});

check('distance works on a bare point pair', () => {
  const sk = S.create();
  const a = S.addPoint(sk, 0, 0);
  const b = S.addPoint(sk, 10, 0);
  S.addConstraint(sk, 'fix', [a.id]);
  S.addConstraint(sk, 'distance', [a.id, b.id], 250);
  const res = S.solve(sk);
  assert(res.ok, 'solve failed');
  assertClose(dist(a, b), 250, 1e-7, 'point-point distance');
});

check('heavily underdetermined system still converges quickly', () => {
  // Regression: one distance constraint on a near-horizontal line, plus
  // unrelated free geometry contributing null-space parameters. With
  // per-parameter (Marquardt) damping this stalls at maxIter, because the
  // damping amplifies the weakly-constrained y direction into a step of
  // hundreds of pixels. Uniform damping takes the minimum-norm step.
  const sk = S.create();
  const a = S.addPoint(sk, 0, 0);
  const b = S.addPoint(sk, 200, 8);
  const c = S.addPoint(sk, 200, 8);
  const d = S.addPoint(sk, 196, 120);
  const l1 = S.addLine(sk, a.id, b.id);
  S.addLine(sk, c.id, d.id);
  S.addConstraint(sk, 'distance', [l1.id], 100);

  const res = S.solve(sk);
  assert(res.ok, 'should converge: ' + JSON.stringify(res));
  assert(res.iterations <= 5, 'expected fast convergence, took ' + res.iterations);
  assertClose(dist(a, b), 100, 1e-6, 'constrained length');
});

// ---- diagnosis -------------------------------------------------------
check('duplicate constraint is reported as redundant, not conflicting', () => {
  const { sk, bottom } = buildRect();
  S.addConstraint(sk, 'horizontal', [bottom.id]);   // already horizontal
  const res = S.solve(sk);
  assert(res.ok, 'redundant sketch should still converge');
  assert(res.status === 'redundant', 'expected redundant, got ' + res.status);
});

check('contradictory dimensions are reported as conflicting', () => {
  const { sk, top } = buildRect();
  S.addConstraint(sk, 'distance', [top.id], 150);   // already 100
  const res = S.solve(sk);
  assert(!res.ok, 'expected failure to converge');
  assert(res.status === 'conflict', 'expected conflict, got ' + res.status);
});

// ---- conflictTol vs tol -------------------------------------------------
// An exactly-determined cluster (an arc tangent to a line at a point that
// is ALSO pinned by point_on_line, its other end coincident to a
// separately-tangent line, etc.) has zero slack: it can be solved to 10
// significant figures and STILL leave a residual a hair above a razor-
// thin tolerance, purely from float noise carried in from a save/load
// round-trip. That used to paint an already-solved sketch red forever.
check('a residual that misses the iteration tol but clears conflictTol is not a conflict', () => {
  const { sk, top } = buildRect();          // an ordinary, fully solvable system
  // tol: 0 is unreachable by construction (max|r| can never be negative),
  // so the OLD single-tolerance code — which classified using the same
  // value it iterated against — would have called this conflict no
  // matter how well solved the sketch actually was. conflictTol keeps its
  // normal default, so classification is unaffected by the impossible tol.
  const res = S.solve(sk, { tol: 0 });
  assert(res.residual < 1e-6, 'sketch should still solve to near machine precision, got ' + res.residual);
  assert(res.status !== 'conflict',
    'a sketch solved to float precision must not be conflict just because tol=0 is unreachable, got ' + res.status);
});

check('a genuine conflict is still caught even with a generous conflictTol', () => {
  const { sk, top } = buildRect();
  S.addConstraint(sk, 'distance', [top.id], 150);   // already 100 — really contradictory
  const res = S.solve(sk, { conflictTol: 1e-3 });   // far looser than the default
  assert(res.status === 'conflict',
    'a 50-unit mismatch must still read as conflict, got ' + res.status + ' (residual ' + res.residual + ')');
});

// ---- dragging --------------------------------------------------------
check('drag pulls a linkage along while holding its constraints', () => {
  const sk = S.create();
  const p0 = S.addPoint(sk, 0, 0);
  const p1 = S.addPoint(sk, 100, 0);
  const p2 = S.addPoint(sk, 200, 0);
  const l1 = S.addLine(sk, p0.id, p1.id);
  const l2 = S.addLine(sk, p1.id, p2.id);
  S.addConstraint(sk, 'fix', [p0.id]);
  S.addConstraint(sk, 'distance', [l1.id], 100);
  S.addConstraint(sk, 'distance', [l2.id], 100);

  const res = S.dragPoint(sk, p2.id, 100, 100);
  assert(res.ok, 'drag solve failed: ' + JSON.stringify(res));
  assertClose(p2.x, 100, 1e-9, 'dragged point stays under the cursor');
  assertClose(p2.y, 100, 1e-9, 'dragged point stays under the cursor');
  assertClose(dist(p0, p1), 100, 1e-6, 'first link length');
  assertClose(dist(p1, p2), 100, 1e-6, 'second link length');
  assertClose(p0.x, 0, 1e-9, 'anchor must not move');
  assertClose(p0.y, 0, 1e-9, 'anchor must not move');
});

check('a drag beyond reach lags the cursor without faulting the sketch', () => {
  const sk = S.create();
  const p0 = S.addPoint(sk, 0, 0);
  const p1 = S.addPoint(sk, 100, 0);
  const l1 = S.addLine(sk, p0.id, p1.id);
  S.addConstraint(sk, 'fix', [p0.id]);
  S.addConstraint(sk, 'distance', [l1.id], 100);

  const res = S.dragPoint(sk, p1.id, 500, 0);   // rigid link, cannot stretch
  // The cursor being unreachable says nothing about the sketch: these
  // constraints are perfectly consistent. Reporting conflict here painted
  // the whole sketch red for the rest of the drag.
  assert(res.status !== 'conflict',
    'a sketch that still solves must not be called conflicting, got ' + res.status);
  assert(res.laggedCursor === true, 'the drag should say it could not keep up');
  assert(isFinite(p1.x) && isFinite(p1.y), 'geometry must stay finite');
  assertClose(Math.hypot(p1.x - p0.x, p1.y - p0.y), 100, 1e-6,
    'the link keeps its length instead of stretching to the cursor');
});

check('a genuinely inconsistent sketch is still reported as conflicting', () => {
  const { sk, top } = buildRect();
  S.addConstraint(sk, 'distance', [top.id], 150);   // already pinned at 100
  const res = S.solve(sk);
  assert(!res.ok && res.status === 'conflict',
    'real conflicts must survive the drag fix, got ' + res.status);
});

// ---- entity-contributed equations ------------------------------------
check('a curve keeps its corner point equidistant from both ends', () => {
  const sk = S.create();
  const v = S.addPoint(sk, 100, 0);
  const a = S.addPoint(sk, 0, 0);
  const b = S.addPoint(sk, 100, 90);      // unequal legs on purpose
  S.addSmooth(sk, a.id, v.id, b.id, 0);
  S.addConstraint(sk, 'fix', [v.id]);
  S.addConstraint(sk, 'fix', [a.id]);
  const res = S.solve(sk);
  assert(res.ok, 'solve failed: ' + JSON.stringify(res));
  assertClose(dist(v, b), 100, 1e-7, 'equal legs');
});

// ---- equal ------------------------------------------------------------
check('equal makes two lines the same length', () => {
  const sk = S.create();
  const a = S.addPoint(sk, 0, 0), b = S.addPoint(sk, 100, 0);
  const c = S.addPoint(sk, 0, 50), d = S.addPoint(sk, 40, 50);
  const l1 = S.addLine(sk, a.id, b.id), l2 = S.addLine(sk, c.id, d.id);
  S.addConstraint(sk, 'fix', [a.id]);
  S.addConstraint(sk, 'fix', [b.id]);
  S.addConstraint(sk, 'fix', [c.id]);
  S.addConstraint(sk, 'equal', [l1.id, l2.id]);

  const res = S.solve(sk);
  assert(res.ok, 'solve failed: ' + JSON.stringify(res));
  assertClose(Math.hypot(d.x - c.x, d.y - c.y), 100, 1e-6,
    'the free line should have grown to match the pinned one');
});

check('smooth_equal makes two curves the same radius', () => {
  const sk = S.create();
  // a quarter arc of radius 100, and one of radius 40
  const p1 = S.addPoint(sk, 0, 0), v1 = S.addPoint(sk, 100, 0), p2 = S.addPoint(sk, 100, 100);
  const q1 = S.addPoint(sk, 400, 0), v2 = S.addPoint(sk, 440, 0), q2 = S.addPoint(sk, 440, 40);
  const a1 = S.addSmooth(sk, p1.id, v1.id, p2.id, 0);
  const a2 = S.addSmooth(sk, q1.id, v2.id, q2.id, 0);
  [p1, v1, p2, q1].forEach(p => S.addConstraint(sk, 'fix', [p.id]));
  S.addConstraint(sk, 'smooth_equal', [a1.id, a2.id]);
  const res2 = S.solve(sk);
  assert(res2.ok, 'solve failed: ' + JSON.stringify(res2));
  assertClose(S.smoothGeometry(sk, a2).radius, 100, 1e-6,
    'the second curve should have taken the first one\'s radius');
});

check('equal is symmetric — either line can be the one that moves', () => {
  const sk = S.create();
  const a = S.addPoint(sk, 0, 0), b = S.addPoint(sk, 40, 0);
  const c = S.addPoint(sk, 0, 50), d = S.addPoint(sk, 100, 50);
  const l1 = S.addLine(sk, a.id, b.id), l2 = S.addLine(sk, c.id, d.id);
  S.addConstraint(sk, 'fix', [a.id]);
  S.addConstraint(sk, 'fix', [c.id]);
  S.addConstraint(sk, 'fix', [d.id]);            // pin the LONG one this time
  S.addConstraint(sk, 'equal', [l1.id, l2.id]);

  assert(S.solve(sk).ok, 'solve failed');
  assertClose(Math.hypot(b.x - a.x, b.y - a.y), 100, 1e-6,
    'the short line should have grown instead');
});

check('equal refuses a line paired with a curve', () => {
  const sk = S.create();
  const a = S.addPoint(sk, 0, 0), b = S.addPoint(sk, 100, 0);
  const line = S.addLine(sk, a.id, b.id);
  const c = S.addPoint(sk, 300, 0), p = S.addPoint(sk, 340, 0), q = S.addPoint(sk, 340, 40);
  const arc = S.addSmooth(sk, c.id, p.id, q.id, 0);

  let threw = null;
  try { S.addConstraint(sk, 'equal', [line.id, arc.id]); } catch (e) { threw = e; }
  assert(threw !== null,
    'a length and a radius are not the same quantity; the pairing means nothing');
});

check('a chain of equals is reported as redundant, not conflicting', () => {
  // equal(A,B) + equal(B,C) + equal(A,C) is one equation too many, and it
  // is the natural way people reach for this constraint. It must not be
  // mistaken for a contradiction.
  const sk = S.create();
  const mk = (y) => {
    const p = S.addPoint(sk, 0, y), q = S.addPoint(sk, 60 + y, y);
    return S.addLine(sk, p.id, q.id);
  };
  const A = mk(0), B = mk(10), C = mk(20);
  S.addConstraint(sk, 'equal', [A.id, B.id]);
  S.addConstraint(sk, 'equal', [B.id, C.id]);
  S.addConstraint(sk, 'equal', [A.id, C.id]);

  const res = S.solve(sk);
  assert(res.ok, 'the sketch is satisfiable: ' + JSON.stringify(res));
  assert(res.status === 'redundant',
    'expected redundant, got ' + res.status);
});

// ---- iteration budget ------------------------------------------------
// `tol` is an absolute residual while coordinates are not, so on a
// large-coordinate sketch it is unreachable and the loop used to run its
// full budget on every solve — the single biggest cost in the app. These
// pin the exits that stop that, without weakening what "solved" means.

// A rectangle far from the origin, at the scale a competition mat uses.
function buildFarRect() {
  const sk = S.create();
  const O = 120000;
  const p0 = S.addPoint(sk, O, O);
  const p1 = S.addPoint(sk, O + 100, O + 10);
  const p2 = S.addPoint(sk, O + 110, O + 60);
  const p3 = S.addPoint(sk, O + 5, O + 55);
  const top    = S.addLine(sk, p0.id, p1.id);
  const right  = S.addLine(sk, p1.id, p2.id);
  const bottom = S.addLine(sk, p2.id, p3.id);
  const left   = S.addLine(sk, p3.id, p0.id);
  S.addConstraint(sk, 'horizontal', [top.id]);
  S.addConstraint(sk, 'horizontal', [bottom.id]);
  S.addConstraint(sk, 'vertical', [left.id]);
  S.addConstraint(sk, 'vertical', [right.id]);
  S.addConstraint(sk, 'distance', [top.id], 100);
  S.addConstraint(sk, 'distance', [left.id], 50);
  S.addConstraint(sk, 'fix', [p0.id]);
  return { sk, p0, p1, p3 };
}

check('a solve at mat scale still satisfies its constraints', () => {
  const { sk, p0, p1, p3 } = buildFarRect();
  const res = S.solve(sk);
  assert(res.ok, 'should solve: ' + JSON.stringify(res));
  assertClose(dist(sk.entities[p0.id], sk.entities[p1.id]), 100, 1e-6, 'width');
  assertClose(dist(sk.entities[p0.id], sk.entities[p3.id]), 50, 1e-6, 'height');
});

check('re-solving an already-solved sketch does not burn the iteration budget', () => {
  const { sk } = buildFarRect();
  S.solve(sk);
  const again = S.solve(sk, { maxIter: 60 });
  assert(again.ok, 'still solved: ' + JSON.stringify(again));
  assert(again.iterations <= 3,
    'a converged sketch should exit almost immediately, took ' + again.iterations);
});

check('the retry cap does not stop the solver reaching a real solution', () => {
  // Deliberately awful starting point: the rectangle is inside out.
  const sk = S.create();
  const p0 = S.addPoint(sk, 0, 0);
  const p1 = S.addPoint(sk, -80, 140);
  const p2 = S.addPoint(sk, 30, -90);
  const p3 = S.addPoint(sk, 190, 25);
  const top    = S.addLine(sk, p0.id, p1.id);
  const right  = S.addLine(sk, p1.id, p2.id);
  const bottom = S.addLine(sk, p2.id, p3.id);
  const left   = S.addLine(sk, p3.id, p0.id);
  S.addConstraint(sk, 'horizontal', [top.id]);
  S.addConstraint(sk, 'vertical', [right.id]);
  S.addConstraint(sk, 'horizontal', [bottom.id]);
  S.addConstraint(sk, 'vertical', [left.id]);
  S.addConstraint(sk, 'distance', [top.id], 100);
  S.addConstraint(sk, 'distance', [right.id], 50);
  S.addConstraint(sk, 'fix', [p0.id]);
  const res = S.solve(sk);
  assert(res.ok, 'should still converge from a bad start: ' + JSON.stringify(res));
  assertClose(dist(sk.entities[p0.id], sk.entities[p1.id]), 100, 1e-6, 'width');
  assertClose(dist(sk.entities[p1.id], sk.entities[p2.id]), 50, 1e-6, 'height');
});

check('a genuinely contradictory sketch is still reported as conflicting', () => {
  // The diminishing-returns exit only applies below conflictTol, so a real
  // contradiction must not be able to sneak out through it.
  const sk = S.create();
  const a = S.addPoint(sk, 0, 0), b = S.addPoint(sk, 100, 0);
  const line = S.addLine(sk, a.id, b.id);
  S.addConstraint(sk, 'distance', [line.id], 100);
  S.addConstraint(sk, 'distance', [line.id], 250);   // cannot be both
  const res = S.solve(sk);
  assert(!res.ok, 'contradiction must not be reported as solved');
  assert(res.status === 'conflict', 'expected conflict, got ' + res.status);
});

if (!report()) process.exitCode = 1;
