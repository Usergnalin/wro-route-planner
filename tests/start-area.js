/* ========================================================================
   start-area.js - Finding the RoboMission start area (js/vision/
   start-area.js) on synthetic mats: a 250 mm white square in an ~11 mm
   frame of any colour, wherever it is.

     node tests/start-area.js
   ======================================================================== */
'use strict';

const { loadApp, appFiles, SKETCH_FILES, makeRunner, assert, assertClose } = require('./harness');

const SA = loadApp(SKETCH_FILES.concat(['js/vision/start-area.js'])).RP.StartArea;
const { check, report } = makeRunner('start area');

// A mat at 1 px/mm: a background colour, rectangles drawn on it
function mat(W, H, bg) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { data.set(bg, i * 4); data[i * 4 + 3] = 255; }
  const img = { width: W, height: H, data };
  img.rect = (x, y, w, h, c) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (i >= 0 && j >= 0 && i < W && j < H) data.set(c, (j * W + i) * 4); };
  img.frame = (x, y, colour) => {      // 272 mm outside, 11 mm band, white inside, some "logo" ink
    img.rect(x, y, 272, 272, colour);
    img.rect(x + 11, y + 11, 250, 250, [252, 252, 250]);
    img.rect(x + 40, y + 60, 180, 30, [20, 20, 20]);
    img.rect(x + 30, y + 150, 200, 40, [250, 170, 30]);
  };
  return img;
}
const corner = (r) => [r.outer[0].x, r.outer[0].y];

check('the SQ3 layout: a blue frame near the bottom-left corner of a green mat', () => {
  const img = mat(900, 600, [100, 140, 70]);
  img.rect(300, 0, 600, 300, [150, 150, 150]);                  // some other mat
  img.frame(50, 280, [35, 63, 142]);
  const r = SA.find(img, 1);
  assert(r, 'found');
  assertClose(r.outer[0].x, 50, 1, 'outer left'); assertClose(r.outer[0].y, 280, 1, 'outer top');
  assertClose(r.sizeMm.inner, 250, 1.5, 'inner 250 mm');
  assertClose(r.sizeMm.outer, 272, 1.5, 'outer 272 mm');
  assert(r.colour[2] > 120 && r.colour[0] < 60, 'its colour: ' + r.colour);
});

check('any frame colour, anywhere: red on grey, green on white, black on blue', () => {
  [[[200, 30, 40], [160, 160, 160], 500, 40], [[30, 150, 60], [245, 245, 245], 120, 300], [[15, 15, 15], [40, 90, 170], 600, 300]].forEach(([fc, bg, x, y]) => {
    const img = mat(950, 650, bg);
    img.frame(x, y, fc);
    const r = SA.find(img, 1);
    assert(r && Math.abs(corner(r)[0] - x) < 1.5 && Math.abs(corner(r)[1] - y) < 1.5, 'frame ' + fc + ' at ' + [x, y] + ': ' + (r && corner(r)));
  });
});

check('at 2 px/mm the answer is in image pixels', () => {
  const img1 = mat(800, 500, [110, 150, 80]); img1.frame(100, 100, [35, 63, 142]);
  const img2 = mat(1600, 1000, [110, 150, 80]);
  img2.rect = ((r) => (x, y, w, h, c) => r(x * 2, y * 2, w * 2, h * 2, c))(img2.rect);
  img2.frame(100, 100, [35, 63, 142]);
  const r = SA.find(img2, 2);
  assert(r, 'found');
  assertClose(r.outer[0].x, 200, 2, 'x in px'); assertClose(r.sizeMm.inner, 250, 1.5, 'still 250 mm');
});

check('not a frame: a coloured block with nothing white inside; a mat with no start area', () => {
  const img = mat(900, 600, [235, 235, 235]);
  img.rect(100, 100, 272, 272, [35, 63, 142]);                   // solid block
  img.rect(500, 150, 200, 200, [200, 40, 40]);                   // too small
  assert(SA.find(img, 1) === null, 'nothing');
  const img2 = mat(900, 600, [235, 235, 235]);
  img2.rect(100, 100, 272, 272, [35, 63, 142]); img2.frame(550, 250, [200, 40, 40]);
  const r = SA.find(img2, 1);
  assert(r && Math.abs(corner(r)[0] - 550) < 1.5, 'the real one beside a solid block: ' + (r && corner(r)));
});

check('as sketch geometry: outer, inner and the centre cross, locked, in "Start area"; found again keeps ids', () => {
  const RP = loadApp(appFiles()).RP;
  ['render', 'updateLayerList', 'updateInfoPanel', 'updateInstructions', 'updateConstraintPanel', 'updateRouteSelect', 'updateSideRouteList'].forEach(k => { RP[k] = function () {}; });
  RP.calibration = { pixelsPerMm: 1 }; RP.imgNaturalW = 900; RP.imgNaturalH = 600; RP.scale = 1; RP.resetSketch();
  const sq = (x, y, w) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + w }, { x, y: y + w }];
  const sa = { outer: sq(50, 280, 272), inner: sq(61, 291, 250), centre: { x: 186, y: 416 } };
  const res = RP.replaceReferenceLines({ centres: [], edges: [], start: RP.startAreaPieces(sa) });
  assert(res.added === 10, 'outer 4 + inner 4 + cross 2: ' + res.added);
  const g = RP.groups.find(x => x.name === 'Start area');
  const ids = RP.entitiesInGroup(g.id);
  assert(ids.length === 10, 'in its group');
  const e = RP.sketch.entities[ids[0]];
  assert(RP.sketch.entities[e.p1].locked, 'locked');
  const sa2 = { outer: sq(51, 281, 272), inner: sq(62, 292, 250), centre: { x: 187, y: 417 } };
  const res2 = RP.replaceReferenceLines({ centres: [], edges: [], start: RP.startAreaPieces(sa2) });
  assert(res2.kept === 10 && res2.added === 0, 'found again: ' + JSON.stringify(res2));
  const res3 = RP.replaceReferenceLines({ centres: [], edges: [] });
  assert(res3.kept === 0 && RP.entitiesInGroup(g.id).length === 10, 'left alone when not asked about');
});

if (!report()) process.exitCode = 1;
