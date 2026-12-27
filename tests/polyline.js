/* ========================================================================
   polyline.js - The Polyline tool and one-shot drawing (js/ui/polyline.js,
   RP.finishDrawing / RP.deleteSelectedGeometry in js/ui/sketch-ui.js).

     node tests/polyline.js
   ======================================================================== */
'use strict';

const { loadApp, appFiles, makeRunner, assert, assertClose } = require('./harness');

const { check, report } = makeRunner('polyline + default mode');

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
  RP.setTool('constrain');
  return RP;
}
const dir = (sk, P, Q) => Math.atan2(sk.entities[Q].y - sk.entities[P].y, sk.entities[Q].x - sk.entities[P].x);

check('the default mode is no drawing tool', () => {
  const RP = fresh();
  assert(RP.activeTool === 'constrain', RP.activeTool);
  RP.setTool('select');
  assert(RP.activeTool === 'constrain', 'the old Select tool is the default mode');
});

check('a polyline: straight, curve (M), straight - joined and tangent where a curve meets a straight', () => {
  const RP = fresh();
  RP.setTool('polyline');
  RP.polylineClick(100, 300, 1);
  RP.polylineClick(400, 300, 1);           // straight
  RP.polylineToggleMode();
  RP.polylineClick(600, 450, 1);           // curve, leaving along the straight
  RP.polylineToggleMode();
  RP.polylineClick(650, 700, 1);           // straight, leaving along the curve
  RP.finishPolyline();
  const sk = RP.sketch;
  assert(RP.activeTool === 'constrain', 'back to the default mode');
  const ents = RP.sketchSelection.map(id => sk.entities[id]);
  assert(JSON.stringify(ents.map(e => e.type)) === JSON.stringify(['line', 'smooth', 'line']), 'chain selected: ' + ents.map(e => e.type));
  const [l1, cv, l2] = ents;
  const find = RP.Sketch.coincidenceClusters(sk);
  assert(find(l1.p2) === find(cv.p1) && find(cv.p2) === find(l2.p1), 'joined end to end');
  assertClose(dir(sk, l1.p1, l1.p2), dir(sk, cv.p1, cv.vertex), 1e-6, 'curve leaves along the first straight');
  assertClose(dir(sk, cv.vertex, cv.p2), dir(sk, l2.p1, l2.p2), 1e-6, 'second straight leaves along the curve');
  const tan = RP.Sketch.constraintIds(sk).filter(id => sk.constraints[id].type === 'smooth_tangent_at');
  assert(tan.length === 2, 'both joins held tangent, got ' + tan.length);
  assert(sk.status !== 'conflict', sk.status);
  assert(RP.undoStack.length === 1, 'one undo step for the whole polyline');
});

check('clicking the first point again closes the loop and ends it', () => {
  const RP = fresh();
  RP.setTool('polyline');
  RP.polylineClick(100, 100, 1);
  RP.polylineClick(400, 100, 1);
  RP.polylineClick(400, 400, 1);
  const first = RP.sketch.entities[RP.poly.firstPointId];
  RP.polylineClick(first.x + 1, first.y + 1, 1);   // snaps onto it
  assert(!RP.poly && RP.activeTool === 'constrain', 'ended');
  const sk = RP.sketch, ids = RP.sketchSelection;
  assert(ids.length === 3, 'three sides');
  const find = RP.Sketch.coincidenceClusters(sk);
  assert(find(sk.entities[ids[2]].p2) === find(sk.entities[ids[0]].p1), 'closed');
});

check('a double-click ends it; a click on the same spot adds nothing', () => {
  const RP = fresh();
  RP.setTool('polyline');
  RP.polylineClick(100, 100, 1);
  RP.polylineClick(300, 100, 1);
  RP.polylineClick(300, 100, 2);
  assert(!RP.poly && RP.sketchSelection.length === 1, 'one segment, ended');
});

check('one-shot: a drawn line ends the tool with it selected; Delete removes the selection', () => {
  const RP = fresh();
  RP.setTool('construction');
  const m = RP.addConstructionLine(0, 0, 200, 0);
  RP.finishDrawing([m.line.id]);
  assert(RP.activeTool === 'constrain' && RP.sketchSelection[0] === m.line.id, 'selected in the default mode');
  RP.syncListSelection();
  assert(RP.selectedLineId === m.line.id, 'and in the geometry list');
  assert(RP.deleteSelectedGeometry(), 'deleted');
  assert(!RP.sketch.entities[m.line.id] && RP.sketchSelection.length === 0, 'gone, nothing selected');
});

check('a drag never snaps onto the dragged point\'s own geometry', () => {
  const RP = fresh();
  const m = RP.addConstructionLine(0, 0, 200, 0);
  const own = RP.dragOwnPoints(m.line.p2);
  assert(own[m.line.p1] && own[m.line.p2], 'both ends of its line');
  const other = RP.addConstructionLine(0, 100, 200, 100);
  assert(!own[other.line.p1], 'not other geometry');
});

check('going to Route mode ends the drawing tool, keeping a polyline drawn so far', () => {
  const RP = fresh();
  RP.setTool('polyline');
  RP.polylineClick(100, 100, 1);
  RP.polylineClick(300, 100, 1);
  RP.setEditMode('route');
  assert(RP.activeTool === 'constrain', 'tool ended: ' + RP.activeTool);
  assert(!RP.poly, 'no polyline in progress');
  assert(RP.lines.length === 1, 'the segment drawn is kept');
  RP.setEditMode('sketch');
  RP.setTool('construction');
  RP.lineDrawing = true; RP.lineDrawStart = { x: 0, y: 0, snap: null };
  RP.setEditMode('route');
  assert(RP.activeTool === 'constrain' && !RP.lineDrawing, 'a line tool too');
});

check('auto-constraints: a near-horizontal straight snaps flat and gets horizontal; joins are coincident', () => {
  const RP = fresh();
  RP.setTool('polyline');
  RP.polylineClick(100, 300, 1);
  RP.polylineClick(400, 301, 1);            // a pixel off horizontal
  RP.polylineClick(402, 600, 1);            // a couple off vertical
  RP.finishPolyline();
  const sk = RP.sketch, [a, b] = RP.sketchSelection.map(id => sk.entities[id]);
  const on = (type, id) => RP.Sketch.constraintIds(sk).some(c => sk.constraints[c].type === type && sk.constraints[c].refs[0] === id);
  assert(on('horizontal', a.id), 'first straight horizontal');
  assert(on('vertical', b.id), 'second straight vertical');
  assertClose(sk.entities[a.p1].y, sk.entities[a.p2].y, 1e-6, 'flat');
  const find = RP.Sketch.coincidenceClusters(sk);
  assert(find(a.p2) === find(b.p1), 'joined');
});

check('auto-constraints off: nothing guessed, but still joined (and closed)', () => {
  const RP = fresh();
  RP.autoConstrain = false;
  RP.setTool('polyline');
  RP.polylineClick(100, 300, 1);
  RP.polylineClick(400, 301, 1);
  RP.polylineClick(402, 600, 1);
  const first = RP.sketch.entities[RP.poly.firstPointId];
  RP.polylineClick(first.x, first.y, 1);
  const sk = RP.sketch, ents = RP.sketchSelection.map(id => sk.entities[id]);
  assert(!RP.Sketch.constraintIds(sk).some(c => sk.constraints[c].type === 'horizontal'), 'no horizontal');
  const find = RP.Sketch.coincidenceClusters(sk);
  assert(ents.length === 3, 'three segments');
  assert(find(ents[0].p2) === find(ents[1].p1) && find(ents[1].p2) === find(ents[2].p1), 'joined');
  assert(find(ents[2].p2) === find(ents[0].p1), 'closed');
});

check('display settings: badges and values on hover / on select', () => {
  const RP = fresh();
  const a = RP.addConstructionLine(0, 0, 200, 0).line;
  const b = RP.addConstructionLine(0, 100, 200, 100).line;
  RP.sketchSelection = [a.id]; RP.applyConstraint('distance');
  RP.sketchSelection = [b.id]; RP.applyConstraint('horizontal');
  RP.rebuildLines();
  RP.sketchSelection = [];
  RP.selectedLineId = null;
  const shown = () => {
    const ann = RP.buildAnnotations(), out = {};
    for (const id in ann) out[id] = { label: !!ann[id].label, badges: ann[id].badges.length };
    return out;
  };
  RP.setDisplay('badges', 'always'); RP.setDisplay('values', 'always');
  let s = shown();
  assert(s[a.id].label && s[b.id].badges === 1, 'always: everything');
  RP.setDisplay('values', 'select');
  RP.setDisplay('badges', 'select');
  s = shown();
  assert(!s[a.id].label && !s[b.id].label && !s[b.id].badges, 'on select, nothing selected: nothing');
  assert(RP.sketch.constraints[Object.keys(RP.sketch.constraints).find(k => RP.sketch.constraints[k].type === 'distance')], 'the dimension is still there');
  assert(s[a.id].badges === 0, 'a hidden value does not turn into a badge');
  RP.sketchSelection = [b.id];
  s = shown();
  assert(s[b.id].label && s[b.id].badges === 1 && !s[a.id].label, 'the selected line only');
  RP.sketchSelection = [];
  RP.canvasHoverId = a.id;
  assert(!shown()[a.id].label, 'hover does nothing in on select');
  RP.setDisplay('values', 'hover');
  assert(shown()[a.id].label && !shown()[b.id].label, 'on hover: the hovered line');
  RP.setDisplay('values', 'nonsense');
  assert(RP.display.values === 'hover', 'bad values ignored');
});

check('tabs: one on every line, in the middle; overlapping ones slide apart', () => {
  const RP = fresh();
  RP.editMode = 'sketch';
  const lone = RP.addConstructionLine(0, 400, 300, 400).line;
  const a = RP.addConstructionLine(100, 0, 100, 300).line;
  const b = RP.addConstructionLine(104, 0, 104, 300).line;     // 4 px beside a
  const c = RP.addConstructionLine(100, 0, 100, 300).line;     // right on top of a
  RP.rebuildLines();
  const tabs = RP.layoutGeoTabs();
  assert(tabs.length === 4, 'one each, got ' + tabs.length);
  const t = id => tabs.find(x => x.id === id);
  assertClose(t(lone.id).x, 150, 1e-6, 'a lone line: its tab in the middle');
  assertClose(t(a.id).y, 150, 1e-6, 'the first of the pile keeps the middle');
  for (let i = 0; i < tabs.length; i++)
    for (let j = i + 1; j < tabs.length; j++)
      assert(Math.hypot(tabs[i].x - tabs[j].x, tabs[i].y - tabs[j].y) > tabs[i].w, 'tabs ' + i + ' and ' + j + ' on top of each other');
  assertClose(t(b.id).x, 104, 1e-6, 'a moved tab stays on its own line');
  RP._geoTabs = tabs;
  const tb = t(b.id);
  const hit = RP.pickTabAt(tb.x + tb.nx * 3, tb.y + tb.ny * 3);
  assert(hit && hit.id === b.id, 'hit test');
  assert(RP.geoShortName(b.id) === 'L3', RP.geoShortName(b.id));
  const big = RP.tabSize().d * RP.scale;          // on screen
  RP.scale = 0.2;
  assert(RP.tabSize().d * RP.scale < big, 'smaller on screen zoomed out');
  assertClose(RP.tabSize().d, 13 * 2, 1e-9, 'on the mat: 13 mm at 2 px/mm');
  RP.scale = 1;
  RP.setDisplay('tabs', 'off');
  assert(RP.layoutGeoTabs().length === 0, 'hidden');
  RP.setDisplay('tabs', 'on');
  RP.editMode = 'route';
  assert(RP.layoutGeoTabs().length === 0, 'not in route mode');
});

if (!report()) process.exitCode = 1;
