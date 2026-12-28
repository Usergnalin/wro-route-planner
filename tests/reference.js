/* ========================================================================
   reference.js - Reference geometry: lines with LOCKED points (the mat's
   printed lines, js/model/line-detect.js), left out of the solve.

     node tests/reference.js
   ======================================================================== */
'use strict';

const { loadApp, appFiles, makeRunner, assert, assertClose } = require('./harness');

const { check, report } = makeRunner('reference geometry');

function fresh() {
  const RP = loadApp(appFiles()).RP;
  ['render', 'updateLayerList', 'updateInfoPanel', 'updateInstructions',
   'updateConstraintPanel', 'updateRouteSelect', 'updateSideRouteList']
    .forEach(k => { RP[k] = function () {}; });
  RP.calibration = { pixelsPerMm: 2 };
  RP.imgNaturalW = 4000;
  RP.imgNaturalH = 2000;
  RP.scale = 1;
  RP.resetSketch();
  RP.undoStack = [];
  RP.redoStack = [];
  return RP;
}
// A straight piece as the detector gives one (points are objects; pieces
// that meet share the same object)
const L = (x1, y1, x2, y2, extra) => Object.assign({ type: 'line', a: { x: x1, y: y1 }, b: { x: x2, y: y2 } }, extra || {});
const grid = (n) => {
  const segs = [];
  for (let i = 0; i < n; i++) segs.push(L(50 + (i % 30) * 120, 50 + Math.floor(i / 30) * 100, 150 + (i % 30) * 120, 90 + Math.floor(i / 30) * 100, { width: 20 }));
  return segs;
};

check('reference points are not unknowns: 400 mat lines cost the solve nothing', () => {
  const RP = fresh();
  const ids = RP.addReferenceLines(grid(400));
  assert(ids.length === 400, 'made ' + ids.length);
  RP.addConstructionLine(100, 1500, 400, 1500);
  const t0 = Date.now(); const res = RP.Sketch.solve(RP.sketch); const ms = Date.now() - t0;
  assert(res.n === 4, 'only the drawn line\'s 4 coordinates are unknowns, got ' + res.n);
  assert(res.dof === 4 && res.status === 'under', res.status + ' ' + res.dof);
  assert(ms < 50, 'took ' + ms + ' ms');
  assert(RP.constructionMeta[ids[0]].width === 20, 'measured width kept');
  assert(RP.findGroup(RP.constructionMeta[ids[0]].group).name === 'Mat lines', 'in their own group');
});

check('pieces that meet share one point; arcs become curves; edges go in their own group', () => {
  const RP = fresh(), sk = RP.sketch;
  const j = { x: 100, y: 0 };
  const ids = RP.addReferenceLines([{ type: 'line', a: { x: 0, y: 0 }, b: j }, { type: 'line', a: j, b: { x: 100, y: 100 } },
                                    { type: 'arc', a: j, v: { x: 200, y: 0 }, b: { x: 200, y: 100 }, colour: 'red', width: 20 }]);
  const a = sk.entities[ids[0]], b = sk.entities[ids[1]], c = sk.entities[ids[2]];
  assert(a.p2 === b.p1 && b.p1 === c.p1, 'one shared point for all three');
  assert(c.type === 'smooth' && sk.entities[c.vertex].locked, 'the arc is a curve with a locked corner point');
  assert(/red/.test(RP.constructionMeta[ids[2]].label || ''), 'its colour noted');
  const e = RP.addReferenceLines([L(0, 10, 100, 10)], 'edge');
  assert(RP.findGroup(RP.constructionMeta[e[0]].group).name === 'Mat line edges', 'edges in their own group');
  assert(RP.Sketch.solve(sk).n === 0, 'nothing to solve');
});

check('constrain drawn geometry to a reference line; refuse constraints between references only', () => {
  const RP = fresh(), S = RP.Sketch, sk = RP.sketch;
  const [r1, r2] = RP.addReferenceLines([L(0, 0, 200, 0), L(0, 100, 200, 100)]);
  const d = RP.addConstructionLine(10, 30, 120, 60);
  S.addConstraint(sk, 'coincident', [d.line.p1, sk.entities[r1].p1]);
  S.addConstraint(sk, 'point_on_line', [d.line.p2, r2]);
  const res = RP.solveSketch();
  assert(res.ok, JSON.stringify(res));
  assertClose(sk.entities[d.line.p1].x, 0, 1e-6, 'drawn end moved onto the mat point');
  assertClose(sk.entities[d.line.p2].y, 100, 1e-6, 'and onto the other mat line');
  assertClose(sk.entities[sk.entities[r1].p2].x, 200, 1e-12, 'the mat line did not move');
  let threw = null;
  try { S.addConstraint(sk, 'horizontal', [r1]); } catch (e) { threw = e; }
  assert(threw && /reference/.test(threw.message), 'between references only: refused');
  const ui = RP.applyConstraint && (RP.sketchSelection = [r1, r2], RP.applyConstraint('equal'));
  assert(!ui || !ui.ok, 'and from the UI too');
});

check('a reference point does not drag; drawings on the same mat line stay separate components', () => {
  const RP = fresh(), S = RP.Sketch, sk = RP.sketch;
  const [r] = RP.addReferenceLines([L(0, 0, 1000, 0)]);
  const a = RP.addConstructionLine(100, 50, 200, 80), b = RP.addConstructionLine(700, 50, 800, 80);
  S.addConstraint(sk, 'point_on_line', [a.line.p1, r]);
  S.addConstraint(sk, 'point_on_line', [b.line.p1, r]);
  RP.solveSketch();
  const lp = sk.entities[sk.entities[r].p1];
  S.dragPoint(sk, lp.id, 300, 300); S.endDrag(sk);
  assert(lp.x === 0 && lp.y === 0, 'did not move');
  const out = S.pointsOutsideComponent(sk, a.line.p2);
  assert(out.indexOf(b.line.p1) >= 0 && out.indexOf(b.line.p2) >= 0, 'the other drawing is outside the dragged one\'s component');
  const bx = sk.entities[b.line.p2].x;
  for (let i = 0; i < 5; i++) S.dragPoint(sk, a.line.p2, 250 + i * 10, 120);
  S.endDrag(sk);
  assert(sk.entities[b.line.p2].x === bx, 'the other drawing stayed put');
});

check('convert to a normal line: free ends where it was, same id, constraints to the mat stay', () => {
  const RP = fresh(), S = RP.Sketch, sk = RP.sketch;
  const k = { x: 200, y: 0 };
  const [r1, r2] = RP.addReferenceLines([{ type: 'line', a: { x: 0, y: 0 }, b: k }, { type: 'line', a: k, b: { x: 200, y: 200 } }]);
  const d = RP.addConstructionLine(195, 10, 100, 100);
  S.addConstraint(sk, 'coincident', [d.line.p1, sk.entities[r1].p2]);
  RP.solveSketch();
  const shared = sk.entities[r1].p2;
  assert(RP.convertReferenceLine(r1), 'converted');
  const e = sk.entities[r1];
  assert(e && !sk.entities[e.p1].locked && !sk.entities[e.p2].locked, 'its ends are free');
  assert(!RP.isReferenceLine(r1) && RP.isReferenceLine(r2), 'only that one');
  assert(sk.entities[shared] && sk.entities[shared].locked, 'the shared mat point stays for the other line and the constraint');
  assertClose(sk.entities[e.p2].x, 200, 1e-9, 'where it was');
  const res = RP.solveSketch();
  assert(res.ok && res.n === 8, 'now 2 lines of unknowns: ' + res.n);
});

check('locked survives saving, and an undo', () => {
  const RP = fresh();
  const [r] = RP.addReferenceLines([L(0, 0, 100, 0)]);
  const data = JSON.parse(JSON.stringify(RP.projectData()));
  const pts = Object.values(data.sketch.entities).filter(e => e.type === 'point');
  assert(pts.length === 2 && pts.every(p => p.locked === true), 'in the file');
  RP.pushHistory('x');
  RP.addConstructionLine(0, 50, 100, 50);
  RP.undo();
  assert(RP.sketch.entities[RP.sketch.entities[r].p1].locked === true, 'after undo');
});

check('detecting again: found again keeps its id (and moves); unused old ones go; used ones stay', () => {
  const RP = fresh(), S = RP.Sketch, sk = RP.sketch;
  const [a, b, c] = RP.addReferenceLines([L(0, 0, 400, 0), L(0, 200, 400, 200), L(0, 400, 400, 400)]);
  const d = RP.addConstructionLine(50, 220, 300, 260);
  S.addConstraint(sk, 'point_on_line', [d.line.p1, b]);
  RP.solveSketch();
  // the new photo: a moved by a few px, b gone (but constrained to), c gone, one new line
  const res = RP.replaceReferenceLines({ centres: [L(3, 2, 403, 2), L(0, 600, 400, 600)], edges: [] });
  assert(res.kept === 1 && res.added === 1 && res.removed === 1 && res.inUse === 1, JSON.stringify(res));
  assert(sk.entities[a] && sk.entities[sk.entities[a].p1].x === 3, 'a kept its id and moved');
  assert(sk.entities[b], 'b stays: a constraint uses it');
  assert(!sk.entities[c], 'c went');
});

if (!report()) process.exitCode = 1;
