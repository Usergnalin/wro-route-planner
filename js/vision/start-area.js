/* ========================================================================
   start-area.js - Find the RoboMission start area in a mat photo.

   Pure: pixels in, geometry out (no DOM), like js/vision/line-detect.js,
   and built as a factory so the same worker runs both.

     RP.StartArea.find({ data, width, height }, pxPerMm)
       -> null, or { outer: [4 corners], inner: [4 corners], centre, colour,
                     score }      corners clockwise from top-left, image px

   What it looks for. Every RoboMission mat has the same start area: a
   white 250 x 250 mm square (the robot's largest footprint) inside a frame
   ~11 mm wide, 272 mm across outside. Only the frame's colour changes from
   mat to mat. So: slide that frame over the photo (axis-aligned; the mat
   photo is straight) and score each place by
     - the frame band being one even colour, whatever colour,
     - that colour standing out from the white just inside it,
     - and from what is just outside,
   coarse (every 4 mm) then fine (every 0.5 mm) around the best; then each
   side's two edges are measured where the colour actually changes.
   ======================================================================== */
var RP = window.RP || {};

RP.startAreaFactory = function() {
  var MM = {
    inner: 250,          // the white square
    band: 11,            // the frame's width
    look: 3,             // how far inside / outside to sample
    minContrast: 60,     // frame vs inside and outside, in RGB distance
    maxSpread: 40        // most the frame's colour may vary (RGB std dev)
  };

  function find(img, s) {
    var W = img.width, H = img.height, d = img.data;
    var outer = MM.inner + 2 * MM.band;
    function px(xmm, ymm) {
      var x = Math.round(xmm * s), y = Math.round(ymm * s);
      if (x < 0 || y < 0 || x >= W || y >= H) return null;
      var i = (y * W + x) * 4;
      return [d[i], d[i + 1], d[i + 2]];
    }
    // Points along a square's sides, inset by `inset` mm from its outside,
    // for a square of side `side` with its top-left at (x, y)
    function ring(x, y, side, inset, n, out) {
      var a = inset, b = side - inset;
      for (var k = 0; k < n; k++) {
        var t = a + (b - a) * (k + 0.5) / n;
        out.push(px(x + t, y + a), px(x + b, y + t), px(x + side - t, y + b), px(x + a, y + side - t));
      }
      return out;
    }
    function stats(list) {
      var n = 0, m = [0, 0, 0];
      list.forEach(function(c) { if (c) { n++; m[0] += c[0]; m[1] += c[1]; m[2] += c[2]; } });
      if (n < list.length * 0.9) return null;
      m = m.map(function(v) { return v / n; });
      var v2 = 0;
      list.forEach(function(c) { if (c) v2 += (c[0] - m[0]) * (c[0] - m[0]) + (c[1] - m[1]) * (c[1] - m[1]) + (c[2] - m[2]) * (c[2] - m[2]); });
      return { mean: m, spread: Math.sqrt(v2 / n / 3) };
    }
    function dist(a, b) { return Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) + (a[2] - b[2]) * (a[2] - b[2])); }
    function score(x, y, n) {
      var band = stats(ring(x, y, outer, MM.band / 2, n, []));
      if (!band || band.spread > MM.maxSpread) return null;
      var inside = stats(ring(x, y, outer, MM.band + MM.look, n, []));
      var outside = stats(ring(x - MM.look, y - MM.look, outer + 2 * MM.look, 0, n, []));
      if (!inside || !outside) return null;
      var bright = (inside.mean[0] + inside.mean[1] + inside.mean[2]) / 3;
      var ci = dist(band.mean, inside.mean), co = dist(band.mean, outside.mean);
      if (bright < 150 || ci < MM.minContrast || co < MM.minContrast * 0.5) return null;
      return { v: Math.min(ci, co * 1.5) - 2 * band.spread - 0.5 * inside.spread, colour: band.mean };
    }

    var Wmm = W / s, Hmm = H / s, best = null;
    for (var y = 0; y + outer <= Hmm; y += 4) for (var x = 0; x + outer <= Wmm; x += 4) {
      var sc = score(x, y, 6);
      if (sc && (!best || sc.v > best.v)) best = { x: x, y: y, v: sc.v };
    }
    if (!best) return null;
    var fine = best;
    for (var fy = best.y - 4; fy <= best.y + 4; fy += 0.5) for (var fx = best.x - 4; fx <= best.x + 4; fx += 0.5) {
      var s2 = score(fx, fy, 16);
      if (s2 && s2.v > fine.v) fine = { x: fx, y: fy, v: s2.v, colour: s2.colour };
    }
    if (!fine.colour) {
      // the coarse pass's spot doesn't hold up on a closer look
      var again = score(fine.x, fine.y, 16);
      if (!again) return null;
      fine.colour = again.colour;
    }

    // Each side's edges where the colour really changes: along lines across
    // the side, the steps into and out of the frame colour
    var col = fine.colour;
    function near(c) { return c && dist(c, col) < MM.minContrast * 0.7; }
    function edgesAlong(xs, ys, dx, dy) {
      // from (xs, ys) step along (dx, dy) in 0.25 mm: first and last in-frame
      var first = null, last = null;
      for (var t = 0; t <= MM.band + 2 * MM.look + 2; t += 0.25) {
        if (near(px(xs + dx * t, ys + dy * t))) { if (first == null) first = t; last = t; }
      }
      return first == null ? null : { a: first, b: last + 0.25 };
    }
    var o = { x: fine.x, y: fine.y }, start = MM.look + 1, side = outer;
    function measure(which) {
      var outs = [], ins = [];
      for (var k = 1; k <= 9; k++) {
        var t = side * (0.15 + 0.07 * k), e;
        if (which === 'left') e = edgesAlong(o.x - start, o.y + t, 1, 0);
        else if (which === 'right') e = edgesAlong(o.x + side + start, o.y + t, -1, 0);
        else if (which === 'top') e = edgesAlong(o.x + t, o.y - start, 0, 1);
        else e = edgesAlong(o.x + t, o.y + side + start, 0, -1);
        if (e) { outs.push(e.a - start); ins.push(e.b - start); }
      }
      if (outs.length < 5) return { out: 0, in: MM.band };
      outs.sort(function(p, q) { return p - q; }); ins.sort(function(p, q) { return p - q; });
      return { out: outs[outs.length >> 1], in: ins[ins.length >> 1] };
    }
    var L = measure('left'), R = measure('right'), T = measure('top'), B = measure('bottom');
    var ox1 = o.x + L.out, ox2 = o.x + side - R.out, oy1 = o.y + T.out, oy2 = o.y + side - B.out;
    var ix1 = o.x + L.in, ix2 = o.x + side - R.in, iy1 = o.y + T.in, iy2 = o.y + side - B.in;
    function sq(x1, y1, x2, y2) { return [{ x: x1 * s, y: y1 * s }, { x: x2 * s, y: y1 * s }, { x: x2 * s, y: y2 * s }, { x: x1 * s, y: y2 * s }]; }
    return {
      outer: sq(ox1, oy1, ox2, oy2), inner: sq(ix1, iy1, ix2, iy2),
      centre: { x: (ix1 + ix2) / 2 * s, y: (iy1 + iy2) / 2 * s },
      colour: col.map(Math.round), score: fine.v,
      sizeMm: { outer: ((ox2 - ox1) + (oy2 - oy1)) / 2, inner: ((ix2 - ix1) + (iy2 - iy1)) / 2 }
    };
  }

  return { find: find, MM: MM };
};
RP.StartArea = RP.startAreaFactory();
