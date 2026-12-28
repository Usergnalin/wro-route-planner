/* ========================================================================
   line-detect.js - The mat line detector (js/vision/line-detect.js) on
   synthetic mats: 20 mm black lines on white, at the 2 px/mm it is run at.

     node tests/line-detect.js
   ======================================================================== */
'use strict';

const { loadApp, SKETCH_FILES, makeRunner, assert } = require('./harness');

const RP = loadApp(SKETCH_FILES.concat(['js/vision/line-detect.js'])).RP;
const { check, report } = makeRunner('line detection');
const S = 2;   // px per mm

function mat(wmm, hmm) {
  const W = wmm * S, H = hmm * S, data = new Uint8ClampedArray(W * H * 4).fill(245);
  const img = { width: W, height: H, data };
  const dot = (x, y) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= H) return; const p = (y * W + x) * 4; data[p] = data[p + 1] = data[p + 2] = 18; };
  // a straight stroke, coordinates in mm, square ends
  img.stroke = (x1, y1, x2, y2, wmm2 = 20) => {
    const L = Math.hypot(x2 - x1, y2 - y1), r = wmm2 / 2;
    for (let y = Math.min(y1, y2) - r - 1; y <= Math.max(y1, y2) + r + 1; y += 0.5 / S) for (let x = Math.min(x1, x2) - r - 1; x <= Math.max(x1, x2) + r + 1; x += 0.5 / S) {
      const along = ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / L;
      if (along < 0 || along > L) continue;
      const px = x1 + along / L * (x2 - x1), py = y1 + along / L * (y2 - y1);
      if (Math.hypot(x - px, y - py) <= r) dot(x * S, y * S);
    }
  };
  // a ring section, every pixel tested, so its edges are as clean as a print
  img.arc = (cx, cy, R, a0, a1, wmm2 = 20) => {
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
      const x = (px + 0.5) / S - cx, y = (py + 0.5) / S - cy, r = Math.hypot(x, y), a = Math.atan2(y, x);
      if (Math.abs(r - R) <= wmm2 / 2 && a >= a0 && a <= a1) dot(px, py);
    }
  };
  return img;
}
const mm = (p) => ({ x: p.x / S, y: p.y / S });
const near = (g, x1, y1, x2, y2, tol) => {
  const a = mm(g.a), b = mm(g.b);
  return (Math.hypot(a.x - x1, a.y - y1) < tol && Math.hypot(b.x - x2, b.y - y2) < tol) ||
         (Math.hypot(a.x - x2, a.y - y2) < tol && Math.hypot(b.x - x1, b.y - y1) < tol);
};

check('a straight line: one centre, on the middle of the ink, about 20 mm wide, with edges', () => {
  const img = mat(400, 200);
  img.stroke(40, 100, 360, 100);
  const f = RP.LineDetect.detect(img, S);
  assert(f.centres.length === 1, 'centres: ' + f.centres.length);
  const c = f.centres[0];
  assert(c.type === 'line' && near(c, 40, 100, 360, 100, 12), 'where it is: ' + JSON.stringify([mm(c.a), mm(c.b)]));
  assert(Math.abs(mm(c.a).y - 100) < 1 && Math.abs(mm(c.b).y - 100) < 1, 'on the centreline');
  assert(c.width > 15 && c.width < 25, 'width ' + c.width);
  assert(f.edges.length >= 2, 'its edges too: ' + f.edges.length);
});

check('a T junction: three pieces meeting at the very same point object', () => {
  const img = mat(400, 300);
  img.stroke(40, 80, 360, 80);
  img.stroke(200, 80, 200, 260);
  const f = RP.LineDetect.detect(img, S);
  assert(f.centres.length === 3, 'split at the junction: ' + f.centres.length);
  const ends = []; f.centres.forEach(g => ends.push(g.a, g.b));
  const at = ends.filter(p => Math.hypot(p.x / S - 200, p.y / S - 80) < 15);
  assert(at.length === 3 && at.every(p => p === at[0]), 'one shared point: ' + at.length);
});

check('a curve comes out as arcs (real curves), joined end to end', () => {
  const img = mat(500, 400);
  img.stroke(40, 80, 250, 80);
  img.arc(250, 230, 150, -Math.PI / 2, 0);
  img.stroke(400, 230, 400, 370);
  const f = RP.LineDetect.detect(img, S);
  const arcs = f.centres.filter(g => g.type === 'arc');
  // The fitter keeps each arc short (a quarter circle comes out as several),
  // but they are curves, not a chain of straight bits
  assert(arcs.length >= 1, 'arcs: ' + arcs.length + ' of ' + f.centres.length);
  const counts = new Map(); f.centres.forEach(g => [g.a, g.b].forEach(p => counts.set(p, (counts.get(p) || 0) + 1)));
  const loose = [...counts.values()].filter(n => n === 1).length;
  assert(loose === 2, 'one chain with two loose ends, got ' + loose);
});

check('a factory, so a worker can be built from its source', () => {
  assert(typeof RP.lineDetectFactory === 'function', 'factory');
  const src = 'var RP = {}; RP.LineDetect = (' + RP.lineDetectFactory.toString() + ')(); RP.LineDetect;';
  const LD = new Function(src + ' return RP.LineDetect;')();
  assert(typeof LD.detect === 'function', 'stands alone, nothing from outside');
});

if (!report()) process.exitCode = 1;
