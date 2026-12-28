/* ========================================================================
   sparse.js - The sparse solve (js/sketch/linalg.js sparseNormal /
   sparseSymbolic / sparseFactor, and the solver's use of it for big
   sketches and drag projection). The other suites mostly build small
   sketches, which stay on the dense path; these check the sparse one
   against it.

     node tests/sparse.js
   ======================================================================== */
'use strict';

const { loadApp, appFiles, makeRunner, assert, assertClose } = require('./harness');

const { check, report } = makeRunner('sparse solve');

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

// A chain of joined, dimensioned lines with some H/V, angles and a curve:
// enough parameters to go sparse, with a redundant constraint in it.
function build(RP) {
  const S = RP.Sketch, sk = RP.sketch;
  const snap = (x, y) => RP.computeSnap(x, y, { kind: 'point' });
  let x = 100, y = 100, prev = null;
  const lines = [];
  for (let i = 0; i < 40; i++) {
    const nx = x + 40 + (i % 3) * 7, ny = y + ((i % 4) - 1.5) * 13;
    const m = RP.addConstructionLine(x, y, nx, ny, prev ? { startSnap: snap(x, y) } : {});
    lines.push(m.line);
    if (i % 5 === 0) S.addConstraint(sk, 'horizontal', [m.line.id]);
    if (i % 7 === 3) S.addConstraint(sk, 'distance', [m.line.id], 45);
    prev = m; x = nx; y = ny;
  }
  S.addConstraint(sk, 'fix', [lines[0].p1]);
  // the same length twice: redundant
  S.addConstraint(sk, 'distance', [lines[3].id], 45);
  RP.addConstructionSmooth(x, y, x + 60, y + 60, { startSnap: snap(x, y) });
  return lines;
}

function positions(sk) {
  const out = {};
  for (const id in sk.entities) if (sk.entities[id].type === 'point') out[id] = [sk.entities[id].x, sk.entities[id].y];
  return out;
}

check('sparse and dense solves agree on a big sketch', () => {
  const runs = [1e9, 0].map(min => {
    const RP = fresh();
    RP.Sketch.SPARSE_MIN = min;
    const lines = build(RP);
    RP.Sketch.addConstraint(RP.sketch, 'distance', [lines[12].id], 80);
    const res = RP.solveSketch();
    return { res, pts: positions(RP.sketch) };
  });
  const [dense, sparse] = runs;
  assert(sparse.res.n >= 80, 'big enough to go sparse: ' + sparse.res.n);
  assert(dense.res.status === sparse.res.status, dense.res.status + ' vs ' + sparse.res.status);
  assert(dense.res.rank === sparse.res.rank, 'same rank');
  let worst = 0;
  for (const id in dense.pts) worst = Math.max(worst, Math.abs(dense.pts[id][0] - sparse.pts[id][0]), Math.abs(dense.pts[id][1] - sparse.pts[id][1]));
  // Under-constrained, so the answer isn't unique: rounding in the free
  // directions settles each a whisker apart (1e-4 px seen)
  assert(worst < 1e-3, 'points differ by ' + worst);
  assert(dense.res.ok && sparse.res.ok, 'both solved: ' + JSON.stringify([dense.res, sparse.res]));
});

check('a drag on a big sketch: sparse follows the dense one', () => {
  const runs = [1e9, 0].map(min => {
    const RP = fresh();
    RP.Sketch.SPARSE_MIN = min;
    const lines = build(RP);
    RP.solveSketch();
    const sk = RP.sketch, pid = lines[20].p2, p = sk.entities[pid];
    for (let i = 0; i < 15; i++) RP.Sketch.dragPoint(sk, pid, p.x + 3, p.y - 2);
    RP.Sketch.endDrag(sk);
    return positions(sk);
  });
  let worst = 0;
  for (const id in runs[0]) worst = Math.max(worst, Math.abs(runs[0][id][0] - runs[1][id][0]), Math.abs(runs[0][id][1] - runs[1][id][1]));
  assert(worst < 1e-3, 'points differ by ' + worst);
});

check('LDLᵀ: solves an SPD system; drops a dependent row; refuses an indefinite one', () => {
  const RP = fresh(), LA = RP.LinAlg;
  // J: 3 rows over 4 unknowns, the third the sum of the first two
  const J = [[1, 2, 0, 0], [0, 1, 3, 0], [1, 3, 3, 0]];
  const r = [1, 2, 3];
  const sp = LA.sparseNormal(J, r, 3, 4), sym = LA.sparseSymbolic(sp, 4);
  const b = [1, -2, 0.5, 3];
  const x = LA.sparseSolve(sym, sp, 0.5, b);
  const A = LA.sparseToDense(sp, 0.5), xd = LA.luSolve(A, b, 4);
  for (let i = 0; i < 4; i++) assertClose(x[i], xd[i], 1e-12, 'matches dense, x' + i);
  // JJᵀ is singular (row 3 = row 1 + row 2): dropping keeps it solvable
  const JT = [[1, 0, 1], [2, 1, 3], [0, 3, 3], [0, 0, 0]];
  const sp2 = LA.sparseNormal(JT, [0, 0, 0, 0], 4, 3), sym2 = LA.sparseSymbolic(sp2, 3);
  const rhs = [1, 2, 3];                       // consistent: in the range
  const y = LA.sparseSolve(sym2, sp2, 0, rhs, 3e-15);
  assert(y, 'solved with the dependent row dropped');
  const Ad = LA.sparseToDense(sp2, 0);
  for (let i = 0; i < 3; i++) {
    let s = 0; for (let j = 0; j < 3; j++) s += Ad[i][j] * y[j];
    assertClose(s, rhs[i], 1e-9, 'and it satisfies the system, row ' + i);
  }
  assert(LA.sparseSolve(sym2, sp2, 0, rhs) === null, 'without dropping: refused (falls back to dense)');
});

check('the ordering is kept between solves of the same structure', () => {
  const RP = fresh();
  RP.Sketch.SPARSE_MIN = 0;
  build(RP);
  RP.solveSketch();
  let count = 0;
  const orig = RP.LinAlg.sparseSymbolic;
  RP.LinAlg.sparseSymbolic = function() { count++; return orig.apply(this, arguments); };
  RP.solveSketch();
  RP.solveSketch();
  assert(count === 0, 'recomputed ' + count + ' times');
});

if (!report()) process.exitCode = 1;
