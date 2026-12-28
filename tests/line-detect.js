/* ========================================================================
   line-detect.js - The mat line detector (js/model/line-detect.js) on
   synthetic images: thick black lines on a light mat, with the edge cases
   it has to get right.

     node tests/line-detect.js
   ======================================================================== */
'use strict';

const { loadApp, SKETCH_FILES, makeRunner, assert } = require('./harness');
const path = require('path');

const ctx = loadApp(SKETCH_FILES.concat(['js/model/line-detect.js']));
const RP = ctx.RP;
const { check, report } = makeRunner('line detection');

// A light mat, ink drawn as thick strokes, rectangles and arcs
function canvas(W, H, bg) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { data[i * 4] = bg[0]; data[i * 4 + 1] = bg[1]; data[i * 4 + 2] = bg[2]; data[i * 4 + 3] = 255; }
  const img = { width: W, height: H, data };
  img.dot = (x, y, c) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= H) return; const p = (y * W + x) * 4; data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; };
  img.stroke = (x1, y1, x2, y2, w, c = [20, 20, 25]) => {
    const L = Math.hypot(x2 - x1, y2 - y1), r = w / 2;
    const minx = Math.min(x1, x2) - r - 1, maxx = Math.max(x1, x2) + r + 1, miny = Math.min(y1, y2) - r - 1, maxy = Math.max(y1, y2) + r + 1;
    for (let y = Math.floor(miny); y <= maxy; y++) for (let x = Math.floor(minx); x <= maxx; x++) {
      const t = Math.max(0, Math.min(1, ((x + .5 - x1) * (x2 - x1) + (y + .5 - y1) * (y2 - y1)) / (L * L)));
      // square ends, like printed tape
      const px = x1 + t * (x2 - x1), py = y1 + t * (y2 - y1);
      const along = ((x + .5 - x1) * (x2 - x1) + (y + .5 - y1) * (y2 - y1)) / L;
      if (along < 0 || along > L) continue;
      if (Math.hypot(x + .5 - px, y + .5 - py) <= r) img.dot(x, y, c);
    }
  };
  img.rect = (x, y, w, h, c) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) img.dot(i, j, c); };
  img.arc = (cx, cy, R, a0, a1, w) => { for (let a = a0; a <= a1; a += 0.002) for (let k = -w / 2; k <= w / 2; k += 0.5) img.dot(cx + (R + k) * Math.cos(a), cy + (R + k) * Math.sin(a), [20, 20, 25]); };
  return img;
}
const near = (s, x1, y1, x2, y2, tol) =>
  (Math.hypot(s.x1 - x1, s.y1 - y1) < tol && Math.hypot(s.x2 - x2, s.y2 - y2) < tol) ||
  (Math.hypot(s.x1 - x2, s.y1 - y2) < tol && Math.hypot(s.x2 - x1, s.y2 - y1) < tol);
const find = (segs, x1, y1, x2, y2, tol = 5) => segs.filter(s => near(s, x1, y1, x2, y2, tol));

check('straight lines: one centreline each, at the middle of the ink, with its width', () => {
  const img = canvas(400, 300, [235, 235, 230]);
  img.stroke(40, 60, 360, 60, 8);           // horizontal
  img.stroke(200, 100, 200, 260, 8);        // vertical
  img.stroke(40, 280, 160, 110, 6);         // a slant, not snapped to 0/90
  const { segments } = RP.detectLines(img);
  assert(segments.length === 3, 'found ' + segments.length + ': ' + JSON.stringify(segments));
  const h = find(segments, 40, 60, 360, 60, 6)[0];
  assert(h, 'horizontal at y=60');
  assert(Math.abs(h.y1 - 60) < 1 && Math.abs(h.y2 - 60) < 1, 'on the centreline: ' + h.y1);
  assert(h.width > 6 && h.width < 10, 'width ~8: ' + h.width);
  const sl = find(segments, 40, 280, 160, 110, 6)[0];
  assert(sl, 'the slant');
  const ang = Math.atan2(sl.y2 - sl.y1, sl.x2 - sl.x1) * 180 / Math.PI, want = Math.atan2(110 - 280, 160 - 40) * 180 / Math.PI;
  assert(Math.abs(((ang - want + 540) % 180) - 0) < 2 || Math.abs(((ang - want + 540) % 180) - 180) < 2, 'its angle kept: ' + ang);
});

check('T, + and L junctions: ends meet at one shared point', () => {
  const img = canvas(400, 400, [240, 240, 240]);
  img.stroke(40, 80, 360, 80, 8);           // T bar
  img.stroke(200, 80, 200, 200, 8);         // T stem
  img.stroke(40, 300, 360, 300, 8);         // + across
  img.stroke(120, 230, 120, 370, 8);        // + down
  img.stroke(260, 230, 260, 300, 8);        // L down to the + bar (another T)
  const { segments } = RP.detectLines(img);
  const ends = [];
  segments.forEach(s => { ends.push([s.x1, s.y1]); ends.push([s.x2, s.y2]); });
  const at = (x, y) => ends.filter(e => Math.hypot(e[0] - x, e[1] - y) < 8);
  const tee = at(200, 80);
  assert(tee.length === 3, 'T: 3 ends at the junction, got ' + tee.length);
  assert(tee.every(e => e[0] === tee[0][0] && e[1] === tee[0][1]), 'at exactly the same point');
  const plus = at(120, 300);
  assert(plus.length === 4 && plus.every(e => e[0] === plus[0][0] && e[1] === plus[0][1]), '+: 4 ends, one point: ' + JSON.stringify(plus));
});

check('a short break (glare, a game object) is bridged; a printed gap is not', () => {
  const img = canvas(500, 200, [235, 235, 235]);
  img.stroke(30, 50, 220, 50, 8); img.stroke(236, 50, 470, 50, 8);        // 16 px break
  img.stroke(30, 150, 200, 150, 8); img.stroke(300, 150, 470, 150, 8);    // 100 px gap
  const { segments } = RP.detectLines(img);
  assert(find(segments, 30, 50, 470, 50, 7).length === 1, 'short break joined: ' + JSON.stringify(segments));
  assert(find(segments, 30, 150, 200, 150, 7).length === 1 && find(segments, 300, 150, 470, 150, 7).length === 1, 'long gap kept');
});

check('not lines: text-sized marks, dark coloured areas, the photo\'s edge; curves are skipped, not chopped', () => {
  const img = canvas(500, 400, [235, 235, 235]);
  img.stroke(60, 60, 440, 60, 8);                                        // the one real line
  for (let i = 0; i < 6; i++) img.rect(80 + i * 20, 120, 10, 14, [25, 25, 25]);   // "text"
  img.rect(250, 150, 120, 80, [30, 60, 150]);                            // dark blue area
  img.rect(0, 0, 500, 3, [10, 10, 10]);                                  // photo border
  img.arc(150, 320, 60, Math.PI * 1.05, Math.PI * 1.95, 8);              // an arc
  const { segments, stats } = RP.detectLines(img);
  assert(find(segments, 60, 60, 440, 60, 6).length === 1, 'the line');
  assert(segments.length === 1, 'nothing else: ' + JSON.stringify(segments) + ' ' + JSON.stringify(stats));
  assert(stats.curves >= 1, 'the arc counted as a curve');
});

check('a corner with no junction (an L, and a zig-zag) stays as straight pieces', () => {
  const img = canvas(400, 300, [235, 235, 235]);
  img.stroke(40, 40, 300, 40, 8); img.stroke(296, 40, 296, 250, 8);        // L
  img.stroke(40, 120, 120, 200, 8); img.stroke(116, 200, 200, 120, 8); img.stroke(196, 120, 260, 200, 8);   // zig-zag
  const { segments, stats } = RP.detectLines(img);
  assert(find(segments, 40, 40, 296, 40, 8).length === 1 && find(segments, 296, 40, 296, 250, 8).length === 1, 'the L: ' + JSON.stringify(segments));
  assert(stats.curves === 0, 'nothing taken for a curve: ' + JSON.stringify(stats));
  assert(segments.length === 5, 'L + zig-zag = 5 pieces, got ' + segments.length + ': ' + JSON.stringify(segments.map(s => [s.x1, s.y1, s.x2, s.y2].map(Math.round))));
});

check('darkness: a lighter grey line comes and goes with the cutoff', () => {
  const img = canvas(300, 200, [235, 235, 235]);
  img.stroke(30, 100, 270, 100, 8, [120, 120, 120]);
  assert(RP.detectLines(img, { darkness: 90 }).segments.length === 0, 'not at 90');
  assert(RP.detectLines(img, { darkness: 140 }).segments.length === 1, 'found at 140');
});

check('in stages (what the page runs between redraws): the same result', () => {
  const img = canvas(300, 200, [235, 235, 235]);
  img.stroke(30, 100, 270, 100, 8);
  const it = RP.detectLinesSteps(img), stages = [];
  let r;
  while (!(r = it.next()).done) stages.push(r.value);
  assert(stages.length >= 6, 'yields between stages: ' + stages.join(', '));
  assert(JSON.stringify(r.value) === JSON.stringify(RP.detectLines(img)), 'same as in one go');
});

check('a full-mat-sized image (2000 x 970) in reasonable time', () => {
  const img = canvas(2000, 970, [230, 228, 220]);
  for (let i = 0; i < 20; i++) img.stroke(40 + i * 95, 40, 40 + i * 95, 930, 10);
  for (let j = 0; j < 9; j++) img.stroke(40, 60 + j * 105, 1960, 60 + j * 105, 10);
  const t0 = Date.now(), res = RP.detectLines(img), ms = Date.now() - t0;
  assert(res.segments.length > 100, 'a grid: ' + res.segments.length + ' pieces');
  assert(ms < 4000, 'took ' + ms + ' ms');
});

if (!report()) process.exitCode = 1;
