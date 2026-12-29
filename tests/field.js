/* ========================================================================
   field.js - Phase 7: field walls as fixed geometry, and wall_align
   trusting the geometry the user drew.

     node tests/field.js
   ======================================================================== */
'use strict';

const { loadApp, appFiles, makeRunner, assert, assertClose } = require('./harness');

const { check, report } = makeRunner('field + wall align');

function fresh() {
  const RP = loadApp(appFiles()).RP;
  ['render', 'updateLayerList', 'updateInfoPanel', 'updateInstructions',
   'updateConstraintPanel', 'updateRouteSelect', 'updateSideRouteList']
    .forEach(k => { RP[k] = function () {}; });
  RP.calibration = { pixelsPerMm: 2 };        // 2 px = 1 mm
  RP.imgNaturalW = 2000;
  RP.imgNaturalH = 1200;
  RP.scale = 1;
  RP.resetSketch();
  RP.undoStack = [];
  RP.redoStack = [];
  return RP;
}

// A line running at the right-hand wall, stopping 50 px short of it.
function approachRightWall(RP) {
  RP.createFieldBoundary();
  const lead = RP.addConstructionLine(1000, 600, 1950, 600);
  RP.setEditMode('route');
  const el = RP.addGeometryToRoute(lead.line.id);
  return { lead, el, route: RP.routes[0] };
}

function rightWallId(RP) {
  return RP.fieldLineIds().filter(id =>
    RP.constructionMeta[id].label === 'right wall')[0];
}

// ---- the constraint itself -------------------------------------------
check('point_line_distance holds a point off a line', () => {
  const RP = fresh();
  const S = RP.Sketch, sk = RP.sketch;
  const a = S.addPoint(sk, 0, 0), b = S.addPoint(sk, 100, 0);
  const p = S.addPoint(sk, 50, 12);
  const line = S.addLine(sk, a.id, b.id);
  S.addConstraint(sk, 'fix', [a.id]);
  S.addConstraint(sk, 'fix', [b.id]);
  S.addConstraint(sk, 'point_line_distance', [p.id, line.id], 40);
  const res = S.solve(sk);
  assert(res.ok, 'solve failed: ' + JSON.stringify(res));
  assertClose(p.y, 40, 1e-7, 'point should stand 40 off the line');
});

check('the distance is signed, so the point keeps its side', () => {
  const RP = fresh();
  const S = RP.Sketch, sk = RP.sketch;
  const a = S.addPoint(sk, 0, 0), b = S.addPoint(sk, 100, 0);
  const p = S.addPoint(sk, 50, -12);        // starts on the far side
  const line = S.addLine(sk, a.id, b.id);
  S.addConstraint(sk, 'fix', [a.id]);
  S.addConstraint(sk, 'fix', [b.id]);
  S.addConstraint(sk, 'point_line_distance', [p.id, line.id], -40);
  assert(S.solve(sk).ok, 'solve failed');
  assertClose(p.y, -40, 1e-7, 'negative target keeps it on that side');
});

check('point_on_line still behaves as distance zero', () => {
  const RP = fresh();
  const S = RP.Sketch, sk = RP.sketch;
  const a = S.addPoint(sk, 0, 0), b = S.addPoint(sk, 100, 0);
  const p = S.addPoint(sk, 50, 30);
  const line = S.addLine(sk, a.id, b.id);
  S.addConstraint(sk, 'fix', [a.id]);
  S.addConstraint(sk, 'fix', [b.id]);
  S.addConstraint(sk, 'point_on_line', [p.id, line.id]);
  assert(S.solve(sk).ok, 'solve failed');
  assertClose(p.y, 0, 1e-7, 'shared implementation must not have drifted');
});

// ---- field boundary ---------------------------------------------------
check('field boundary is four rigid walls', () => {
  const RP = fresh();
  const lines = RP.createFieldBoundary();
  assert(lines.length === 4, 'four walls');
  assert(RP.fieldLineIds().length === 4, 'all tagged as field geometry');
  const res = RP.solveSketch();
  assert(res.status === 'full', 'walls should be fully constrained, got ' + res.status);
  assert(res.dof === 0, 'no freedom left in the boundary');
});

check('field walls sit on the image bounds and are named', () => {
  const RP = fresh();
  RP.createFieldBoundary();
  const walls = {};
  RP.fieldLineIds().forEach(id => { walls[RP.constructionMeta[id].label] = id; });
  for (const n of ['top wall', 'right wall', 'bottom wall', 'left wall']) {
    assert(walls[n] !== undefined, 'missing ' + n);
  }
  const view = RP.lines.filter(l => l.id === walls['right wall'])[0];
  assertClose(view.x1, 2000, 1e-9, 'right wall on the image edge');
  assertClose(view.x2, 2000, 1e-9, 'right wall on the image edge');
});

check('adding the boundary twice replaces rather than duplicates', () => {
  const RP = fresh();
  RP.createFieldBoundary();
  RP.createFieldBoundary();
  assert(RP.fieldLineIds().length === 4, 'still four walls');
});

check('removing the boundary leaves no orphan geometry', () => {
  const RP = fresh();
  RP.createFieldBoundary();
  RP.removeFieldBoundary();
  assert(RP.fieldLineIds().length === 0, 'walls gone');
  assert(RP.Sketch.entityIds(RP.sketch).length === 0, 'corners gone too');
});

check('nearestFieldLine picks the wall actually being approached', () => {
  const RP = fresh();
  RP.createFieldBoundary();
  const p = RP.Sketch.addPoint(RP.sketch, 1950, 600);
  assert(RP.nearestFieldLine(p.id) === rightWallId(RP), 'expected the right wall');
});

// ---- wall_align -------------------------------------------------------
// A wall align says what the robot DOES at the end of a leg. It is not a
// reason to move where the leg ends — the drawing is trusted, exactly as
// it is for a line trace.
check('making a move a wall align does not move the geometry', () => {
  const RP = fresh();
  const { el, route, lead } = approachRightWall(RP);
  const before = { x: RP.sketch.entities[lead.p2.id].x, y: RP.sketch.entities[lead.p2.id].y };
  RP.selectedMoveId = el.id;
  RP.updateSelectedMove({ move: 'wall_align' });

  assertClose(RP.sketch.entities[lead.p2.id].x, before.x, 1e-9, 'x must not shift');
  assertClose(RP.sketch.entities[lead.p2.id].y, before.y, 1e-9, 'y must not shift');
  assert(!RP.wallConstraintFor(RP.sketch, lead.p2.id),
    'no constraint the user did not ask for');
  assert(RP.resolveRoute(route).ok, 'route still resolves');
});

check('reversing a wall align does not move it either', () => {
  const RP = fresh();
  const { el, lead } = approachRightWall(RP);
  RP.selectedMoveId = el.id;
  RP.updateSelectedMove({ move: 'wall_align' });
  RP.updateSelectedMove({ reverse: true });
  assertClose(RP.sketch.entities[lead.p2.id].x, 1950, 1e-9,
    'front/rear overhang is not the planner\'s business any more');
});

check('a point drawn onto a wall stays on the wall', () => {
  const RP = fresh();
  RP.createFieldBoundary();
  const wall = rightWallId(RP);
  const lead = RP.addConstructionLine(1000, 600, 2000, 600);
  RP.Sketch.addConstraint(RP.sketch, 'point_on_line', [lead.p2.id, wall]);
  RP.setEditMode('route');
  const el = RP.addGeometryToRoute(lead.line.id);

  RP.selectedMoveId = el.id;
  RP.updateSelectedMove({ move: 'wall_align' });

  const onLine = RP.Sketch.constraintsOn(RP.sketch, lead.p2.id)
    .filter(c => c.type === 'point_on_line' && c.refs[1] === wall);
  assert(onLine.length === 1, 'a constraint the user drew must survive');
  assert(RP.sketch.status !== 'conflict', 'and must not be fought with a second one');
  assertClose(RP.sketch.entities[lead.p2.id].x, 2000, 1e-6, 'left where it was drawn');
});

check('leaving wall_align leaves the sketch alone too', () => {
  const RP = fresh();
  const { el, lead } = approachRightWall(RP);
  // A distance-to-wall constraint the USER applied, as a pre-2026-08-30
  // project would also have.
  RP.Sketch.addConstraint(RP.sketch, 'point_line_distance',
    [lead.p2.id, rightWallId(RP)], -100);
  RP.selectedMoveId = el.id;
  RP.updateSelectedMove({ move: 'wall_align' });
  RP.updateSelectedMove({ move: 'forward' });
  assert(RP.wallConstraintFor(RP.sketch, lead.p2.id),
    'switching modes must never delete a constraint');
});

check('wall_align still generates its move', () => {
  const RP = fresh();
  const { el, route } = approachRightWall(RP);
  RP.selectedMoveId = el.id;
  RP.updateSelectedMove({ move: 'wall_align' });
  const code = RP.generateCode(route);
  assert(/wall_align/.test(code), 'expected a wall_align call, got:\n' + code);
});

// ---- which wall it squares against ------------------------------------
// Read out of the drawing for the simulator's benefit, never written back.
check('the wall is the nearest one to where the move ends', () => {
  const RP = fresh();
  const { el } = approachRightWall(RP);
  assert(RP.wallAlignTarget(RP.sketch, el) === rightWallId(RP),
    'the leg ends 50px from the right wall');
});

check('an explicit constraint names the wall instead of proximity', () => {
  const RP = fresh();
  RP.createFieldBoundary();
  const lead = RP.addConstructionLine(1000, 600, 1950, 600);
  const bottom = RP.fieldLineIds().filter(id =>
    RP.constructionMeta[id].label === 'bottom wall')[0];
  RP.Sketch.addConstraint(RP.sketch, 'point_line_distance', [lead.p2.id, bottom], -1200);
  RP.setEditMode('route');
  const el = RP.addGeometryToRoute(lead.line.id);
  assert(RP.wallAlignTarget(RP.sketch, el) === bottom,
    'a constraint the user drew says which wall this is about');
});

// ---- {expected_distance} ----------------------------------------------
// The leg AS DRAWN — so a real robot can slow down on approach instead of
// driving blind the whole way.
check('expected_distance is the drawn leg length', () => {
  const RP = fresh();
  const { el, route } = approachRightWall(RP);
  RP.selectedMoveId = el.id;
  RP.updateSelectedMove({ move: 'wall_align' });
  // 1000 -> 1950 at 2px/mm is 475mm.
  const code = RP.generateCode(route);
  assert(/expected_distance=475(\.0+)?/.test(code),
    'expected_distance should be the leg the user drew, got:\n' + code);
});

check('moving the geometry moves expected_distance with it', () => {
  const RP = fresh();
  const { el, route, lead } = approachRightWall(RP);
  RP.selectedMoveId = el.id;
  RP.updateSelectedMove({ move: 'wall_align' });
  RP.Sketch.addConstraint(RP.sketch, 'point_line_distance',
    [lead.p2.id, rightWallId(RP)], 160);         // 80mm off the right wall
  RP.solveSketch();
  RP.rebuildRouteViews();
  const code = RP.generateCode(route);
  assert(/expected_distance=420(\.0+)?/.test(code),
    'the drawing is the source of truth, got:\n' + code);
});

// ---- parameters on a wall align ----------------------------------------
// extra_args is an ordinary text parameter in the default templates: a
// user-typed string spliced verbatim, for whatever a robot API needs.
check('an empty extra_args fills in nothing', () => {
  const RP = fresh();
  const { el, route } = approachRightWall(RP);
  RP.selectedMoveId = el.id;
  RP.updateSelectedMove({ move: 'wall_align' });
  const code = RP.generateCode(route);
  assert(!/\{extra_args\}/.test(code), 'the placeholder itself must never leak into output');
  // Decimal places deliberately not pinned — see tests/action.js.
  assert(/wall_align\(reversed=False, power=200, expected_distance=475(\.0+)?\)/.test(code),
    'an empty value should vanish cleanly, got:\n' + code);
});

check('extra_args on a wall_align move is spliced into its own line only', () => {
  const RP = fresh();
  const { el, route } = approachRightWall(RP);
  RP.selectedMoveId = el.id;
  RP.updateSelectedMove({ move: 'wall_align' });
  RP.setSelectedParam('extra_args', ', blocking=True');
  const code = RP.generateCode(route);
  assert(/wall_align\([^)]*, blocking=True\)/.test(code),
    'expected the user text appended verbatim, got:\n' + code);
});

check('Wall align’s own speed default applies to wall aligns only', () => {
  const RP = fresh();
  const { el, route } = approachRightWall(RP);
  RP.selectedMoveId = el.id;
  RP.updateSelectedMove({ move: 'wall_align' });
  RP.findParam('wall_align', 'speed').default = '60';   // approach a wall slower than everything else
  const code = RP.generateCode(route);
  assert(/wall_align\(reversed=False, power=60,/.test(code),
    'wall_align should pick up its own default, got:\n' + code);
});

// ---- wall align ends square to its wall ---------------------------------
// A tilted wall, a leg driven into it at an angle, and a leg after it
function tiltedWall(RP) {
  const wall = RP.addConstructionLine(1500, 300, 1600, 900);       // ~80.5° in the photo
  const lead = RP.addConstructionLine(1000, 500, 1540, 560);
  const next = RP.addConstructionLine(1540, 560, 1540, 900);
  RP.Sketch.addConstraint(RP.sketch, 'coincident', [lead.line.p2, next.line.p1]);
  RP.setEditMode('route');
  const route = RP.routes[0];
  const el = RP.addMove(route.id, lead.line.id, { move: 'wall_align' });
  RP.addMove(route.id, next.line.id, { move: 'forward' });
  return { wall, lead, el, route };
}
function exitHeading(RP, route, el) {
  return RP.resolveTimeline(route).items.find(it => it.action === el).exitHeading;
}

check('a wall align ends square to its wall, not to the nearest 90°', () => {
  const RP = fresh();
  const { wall, el, route } = tiltedWall(RP);
  el.wallId = wall.line.id;
  const wallDeg = Math.atan2(600, 100) * 180 / Math.PI;        // 80.54°
  const want = (wallDeg - 90 + 360) % 360;                      // the normal it drives into
  assertClose(exitHeading(RP, route, el), want, 1e-6, 'square to the tilted wall');
});

check('reversing into the wall ends square to it the other way round', () => {
  const RP = fresh();
  const { wall, el, route } = tiltedWall(RP);
  el.wallId = wall.line.id;
  el.reverse = true;
  const wallDeg = Math.atan2(600, 100) * 180 / Math.PI;
  assertClose(exitHeading(RP, route, el), (wallDeg + 90) % 360, 1e-6, 'the normal nearer its (reversed) heading');
});

check('a picked wall wins over the nearest one, and a deleted one falls back', () => {
  const RP = fresh();
  RP.createFieldBoundary();
  const { wall, el } = tiltedWall(RP);
  const auto = RP.wallAlignTarget(RP.sketch, el);
  assert(auto !== wall.line.id, 'the drawn wall is not a field wall, so auto picks a field wall');
  el.wallId = wall.line.id;
  assert(RP.wallAlignTarget(RP.sketch, el) === wall.line.id, 'the picked wall');
  RP.removeConstructionLine(wall.line.id);
  assert(RP.wallAlignTarget(RP.sketch, el) === auto, 'gone: back to auto');
});

check('the turn after a wall align starts from the square heading', () => {
  const RP = fresh();
  const { wall, el, route } = tiltedWall(RP);
  el.wallId = wall.line.id;
  const code = RP.generateCode(route);
  const turns = (code.match(/turn_in_place\((-?[\d.]+)/g) || []).map(t => parseFloat(t.split('(')[1]));
  const wallDeg = Math.atan2(600, 100) * 180 / Math.PI;
  const exit = (wallDeg - 90 + 360) % 360;                      // 350.54°
  assert(turns.length === 1, 'one turn, got ' + JSON.stringify(turns));
  assertClose(Math.abs(turns[0]), Math.abs(RP.turnAngle(exit, 90)), 0.01, 'from square-to-wall onto the next leg (90°)');
});

check('picking a wall on the mat sets it on the move, one undo step', () => {
  const RP = fresh();
  const { wall, el, route } = tiltedWall(RP);
  RP.selectedActionId = el.id;
  RP.wallPick = el.id;
  const hit = RP.wallPickAt(1550, 600);
  assert(hit === wall.line.id, 'the line under the cursor, got ' + hit);
  const n = RP.undoStack.length;
  RP.finishWallPick(hit);
  assert(el.wallId === wall.line.id && RP.wallPick === null, 'set, and the pick is over');
  assert(RP.undoStack.length === n + 1, 'one undo step');
  RP.selectedActionId = el.id;
  RP.updateSelectedMove({ wallId: null });
  assert(el.wallId == null, 'Auto clears it');
});

if (!report()) process.exitCode = 1;
