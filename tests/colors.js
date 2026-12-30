/* ========================================================================
   colors.js - Colour maths for the picker (js/ui/color-picker.js) and
   geometry groups' own colours (js/model/construction.js).

     node tests/colors.js
   ======================================================================== */
'use strict';

const { loadApp, appFiles, makeRunner, assert, assertClose } = require('./harness');

const { check, report } = makeRunner('colours');

function fresh() {
  const RP = loadApp(appFiles()).RP;
  ['render', 'updateLayerList', 'updateInfoPanel', 'updateInstructions'].forEach(k => { RP[k] = function () {}; });
  RP.calibration = { pixelsPerMm: 2 };
  RP.resetSketch();
  RP.undoStack = [];
  RP.redoStack = [];
  return RP;
}

check('hex -> RGB -> HSV -> RGB -> hex comes back the same', () => {
  const RP = fresh();
  ['#87d7ff', '#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#123456', '#808080'].forEach(h => {
    const c = RP.hexToRgb(h);
    const v = RP.rgbToHsv(c[0], c[1], c[2]);
    const back = RP.hsvToRgb(v[0], v[1], v[2]);
    assert(RP.rgbToHex(back[0], back[1], back[2]) === h, h + ' came back as ' + RP.rgbToHex(back[0], back[1], back[2]));
  });
});

check('HSV of the picture’s colour: H 200, S 0.47, V 1', () => {
  const RP = fresh();
  const v = RP.rgbToHsv(135, 215, 255);
  assertClose(v[0], 200, 0.5, 'hue');
  assertClose(v[1], 0.47, 0.01, 'saturation');
  assertClose(v[2], 1, 1e-9, 'value');
});

check('a group can have its own colour; Obstacles keeps the configured one', () => {
  const RP = fresh();
  const g = RP.addGroup('Blocks');
  assert(RP.groupColor(g.id) === null, 'none to start with');
  RP.setGroupColor(g.id, '#F80');
  assert(RP.groupColor(g.id) === '#ff8800', 'set and normalised: ' + RP.groupColor(g.id));
  RP.setGroupColor(g.id, '');
  assert(RP.groupColor(g.id) === null && !('color' in g), 'cleared');
  const ob = RP.ensureObstacleGroup();
  ob.color = '#00ff00';
  assert(RP.groupColor(ob.id) === null, 'Obstacles ignores one');
});

check('a group colour is saved with the project and undone like any edit', () => {
  const RP = fresh();
  const g = RP.addGroup('Blocks');
  RP.pushHistory('Group colour');
  RP.setGroupColor(g.id, '#123456');
  const saved = RP.projectData().groups.filter(x => x.id === g.id)[0];
  assert(saved && saved.color === '#123456', 'in the project data');
  RP.undo();
  assert(RP.groupColor(RP.findGroup(g.id) ? g.id : -1) === null, 'undone');
});

check('without a colour of its own, a group shows what its geometry is drawn in', () => {
  const RP = fresh();
  RP.addReferenceLines([{ a: { x: 0, y: 0 }, b: { x: 100, y: 0 } }], 'centre');
  RP.addReferenceLines([{ a: { x: 0, y: 10 }, b: { x: 100, y: 10 } }], 'edge');
  const views = RP.lines.concat(RP.smooths || []);
  const of = name => { const g = RP.groups.filter(x => x.name === name)[0]; return views.filter(v => v.group === g.id); };
  assert(RP.groupDefaultColor(of('Mat lines')) === RP.colorAlpha(RP.colors.reference, 1), 'mat lines: the reference colour');
  assert(RP.groupDefaultColor(of('Mat line edges')) === RP.colorAlpha(RP.colors.reference, 0.55), 'edges: fainter');
  assert(RP.groupDefaultColor([]) === (RP.sketchStatusColor ? RP.sketchStatusColor() : '#ffffff'), 'drawn: the status colour');
});

check('field walls put in Obstacles are obstacles too, and still field walls', () => {
  const RP = fresh();
  RP.imgNaturalW = 2000; RP.imgNaturalH = 1000;
  RP.createFieldBoundary();
  const walls = RP.fieldLineIds();
  assert(walls.length === 4, 'four walls');
  const before = RP.obstacleSegments().length;
  RP.setGeometryGroupMany(walls, RP.ensureObstacleGroup().id);
  assert(RP.obstacleSegments().length === before + 4, 'the collision check sees them: ' + RP.obstacleSegments().length);
  assert(RP.fieldLineIds().length === 4, 'wall aligns still find them');
});

if (!report()) process.exitCode = 1;
