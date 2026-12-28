/* ========================================================================
   line-detect.js - Find the printed line-following lines in a mat photo.

   (Written by another session on real mats; brought in unchanged apart
   from the factory wrapper.)

   Pure: pixels in, geometry out. No DOM, no sketch, no app state, so it
   runs headless in the tests. RP.replaceReferenceLines
   (js/model/construction.js) turns the result into sketch geometry, and
   js/ui/line-review.js runs it (in a worker) and shows it for review.

     RP.LineDetect.detect({ data, width, height }, pxPerMm)
       -> { centres: [seg], edges: [seg] }      coordinates in image pixels

     seg: { type: 'line', a, b } | { type: 'arc', a, v, b }     points {x, y}
          (v: where the arc's end tangents meet - the sketch's own Curve)
     a centre also carries
          width    mm across the line
          colour   'black' | 'red' | 'orange' | 'yellow' | 'green' | 'blue'
          bridge   true for a stretch across a coloured square, where there
                   is no line under the robot
          noWhite  true where neither side has white beside it

   Centrelines are SPLIT at every junction, so each piece is one leg a route
   can use, and pieces that meet share the exact same end point object.

   How it works, in mm throughout so the photo's resolution drops out:
     1. black mask; hairline gaps closed, thin artwork (paving joints)
        opened away, blobs too fat to be a line removed
     2. thinned to a one-pixel skeleton -> a graph of junctions and paths
     3. each path cut at its corners, each piece fitted as a line or arcs
     4. lines re-measured from the mask (the middle of its two sides), then
        met at corners and junctions, run out to where the ink ends
     5. components with no white track beside them dropped (black boxes,
        shadows, wall holders)
     6. coloured stop bars, coloured squares, coloured lines
     7. outlines: the same fitting, on the mask's contours

   The cases it is built around, all on real mats: crossings, square
   corners, T junctions and stop bars, bars wider than the white, curves
   and curved forks, a coloured square on the line, coloured stop bars,
   lines ending at the start area, loose alignment bars, 60 mm bars, black
   shapes that are not lines, coloured diagonals (Future Engineers).
   ======================================================================== */
var RP = window.RP || {};

// A factory, so a background worker can be built from this very source
// (js/ui/line-review.js): the detector takes a few seconds on a full mat.
RP.lineDetectFactory = function() {
  var MM = {
    gap: 3.2,          // seams this wide between two black shapes are closed
    thin: 9,           // anything narrower than this is artwork
    fat: 76,           // anything wider is a zone, not a line
    minWidth: 13,      // narrowest line
    white: 4,          // how far outside the ink to look for white
    track: 2.5,        // times its width: the least length of a lone line
    bridge: 135,       // longest coloured square a line is carried across
    straight: 0.7,     // most a piece may bow and still be a straight line
    curve: 0.8         // most a fitted arc may miss by
  };

  // ---- small vector helpers -------------------------------------------
  function hyp(ax, ay, bx, by) { return Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by)); }
  function dist(a, b) { return hyp(a.x, a.y, b.x, b.y); }
  function unit(x, y) { var l = Math.sqrt(x * x + y * y) || 1; return { x: x / l, y: y / l }; }
  function angleBetween(u, v) { return Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y))); }
  function neg(u) { return { x: -u.x, y: -u.y }; }

  // ---- 1. the mask ------------------------------------------------------
  // How bright paper white is in this photo, so a dim one still works
  function whiteLevel(img) {
    var d = img.data, hist = new Uint32Array(256), n = 0;
    var step = 4 * Math.max(1, Math.floor(img.width * img.height / 200000));
    for (var i = 0; i < d.length; i += step) {
      hist[Math.min(d[i], d[i + 1], d[i + 2])]++; n++;
    }
    for (var v = 255, seen = 0; v > 0; v--) { seen += hist[v]; if (seen > n * 0.002) return Math.max(v, 150); }
    return 255;
  }

  // The light on a real photo falls off across the mat, so white is a smooth
  // surface, not a number: a quadratic laid over the brightest thing in each
  // tile, letting go, round by round, of tiles with no white in them.
  // -> { w, h, size, v }: the white level per tile
  function lightField(img) {
    var top = whiteLevel(img), size = Math.max(8, Math.round(60 * img.s)), d = img.data;
    var w = Math.ceil(img.width / size), h = Math.ceil(img.height / size), tiles = [], x, y, k;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var hist = new Uint16Array(256), n = 0, st = Math.max(1, size >> 5);
      for (var py = y * size; py < Math.min(img.height, (y + 1) * size); py += st)
        for (var px = x * size; px < Math.min(img.width, (x + 1) * size); px += st) {
          var i = 4 * (py * img.width + px);
          hist[Math.min(d[i], d[i + 1], d[i + 2])]++; n++;
        }
      for (var v = 255, seen = 0; v > 0; v--) { seen += hist[v]; if (seen > n * 0.04) break; }
      if (v > top * 0.35) tiles.push({ x: x / w - 0.5, y: y / h - 0.5, v: v });
    }
    function basis(q) { return [1, q.x, q.y, q.x * q.x, q.x * q.y, q.y * q.y]; }
    function at(c, q) { var b = basis(q), t = 0; for (var j = 0; j < 6; j++) t += c[j] * b[j]; return t; }
    var c = [top, 0, 0, 0, 0, 0], use = tiles;
    for (var round = 0; round < 12 && use.length > 20; round++) {
      var A = [], r, j;
      for (r = 0; r < 6; r++) { A.push([0, 0, 0, 0, 0, 0, 0]); A[r][r] = r ? use.length * 1e-4 : 1e-9; }
      use.forEach(function(q) { var b = basis(q); for (r = 0; r < 6; r++) { for (j = 0; j < 6; j++) A[r][j] += b[r] * b[j]; A[r][6] += b[r] * q.v; } });
      for (r = 0; r < 6; r++) for (k = 0; k < 6; k++) if (k !== r) { var f = A[k][r] / A[r][r]; for (j = r; j < 7; j++) A[k][j] -= f * A[r][j]; }
      c = A.map(function(row, q) { return row[6] / row[q]; });
      var next = tiles.filter(function(q) { return q.v > at(c, q) * 0.97; });
      if (next.length < Math.max(20, tiles.length * 0.08)) break;
      use = next;
    }
    var out = new Float32Array(w * h);
    for (y = 0; y < h; y++) for (x = 0; x < w; x++)
      out[y * w + x] = Math.max(top * 0.35, Math.min(top, at(c, { x: x / w - 0.5, y: y / h - 0.5 })));
    return { w: w, h: h, size: size, v: out };
  }
  function whiteAt(img, px, py) {
    var L = img.light;
    return L.v[Math.floor(py / L.size) * L.w + Math.floor(px / L.size)];
  }

  // Chamfer distance (3-4, so thirds of a pixel) to the nearest pixel whose
  // mask value is `to`. Outside the image counts as neither.
  function distanceTo(mask, w, h, to) {
    // Plain comparisons, no Math.min: this is where the time goes
    var D = new Uint16Array(w * h), INF = 60000, x, y, i, v, q;
    for (y = 0, i = 0; y < h; y++) for (x = 0; x < w; x++, i++) {
      if (mask[i] === to) continue;
      v = INF;
      if (x > 0) { q = D[i - 1] + 3; if (q < v) v = q; }
      if (y > 0) {
        q = D[i - w] + 3; if (q < v) v = q;
        if (x > 0) { q = D[i - w - 1] + 4; if (q < v) v = q; }
        if (x < w - 1) { q = D[i - w + 1] + 4; if (q < v) v = q; }
      }
      D[i] = v;
    }
    for (y = h - 1, i = w * h - 1; y >= 0; y--) for (x = w - 1; x >= 0; x--, i--) {
      v = D[i];
      if (!v) continue;
      if (x < w - 1) { q = D[i + 1] + 3; if (q < v) v = q; }
      if (y < h - 1) {
        q = D[i + w] + 3; if (q < v) v = q;
        if (x < w - 1) { q = D[i + w + 1] + 4; if (q < v) v = q; }
        if (x > 0) { q = D[i + w - 1] + 4; if (q < v) v = q; }
      }
      D[i] = v;
    }
    return D;
  }
  function grow(mask, w, h, r) {
    var D = distanceTo(mask, w, h, 1), out = new Uint8Array(w * h);
    for (var i = 0; i < out.length; i++) out[i] = D[i] <= r * 3 ? 1 : 0;
    return out;
  }
  function shrink(mask, w, h, r) {
    var D = distanceTo(mask, w, h, 0), out = new Uint8Array(w * h);
    for (var i = 0; i < out.length; i++) out[i] = D[i] > r * 3 ? 1 : 0;
    return out;
  }
  // Drop anything narrower than 2r. Shrinking and growing alone rounds every
  // corner off (by 0.41 r), so the corners are put back from the original,
  // less its hairlines.
  function open(mask, w, h, r) {
    var fine = grow(shrink(mask, w, h, r / 4), w, h, r / 4);
    var near = grow(shrink(mask, w, h, r), w, h, r * 1.5);
    for (var i = 0; i < near.length; i++) near[i] = near[i] && fine[i] ? 1 : 0;
    return near;
  }
  function cleanMask(mask, w, h, s) {
    mask = shrink(grow(mask, w, h, MM.gap * s / 2), w, h, MM.gap * s / 2);
    mask = open(mask, w, h, MM.thin * s / 2);
    // Zones: what survives shrinking by more than half the widest line,
    // put back to size (and a little over, for its corners)
    var core = shrink(mask, w, h, MM.fat * s / 2), any = false, i;
    for (i = 0; i < core.length && !any; i++) any = !!core[i];
    if (any) {
      var zone = grow(core, w, h, MM.fat * s / 2 * 1.12), rest = new Uint8Array(w * h);
      for (i = 0; i < rest.length; i++) rest[i] = mask[i] && !zone[i] ? 1 : 0;
      mask = open(rest, w, h, MM.thin * s / 2);
    }
    return mask;
  }

  // Connected pieces (4-neighbour); specks are cleared from the mask
  function label(mask, w, h, minArea) {
    var L = new Int32Array(w * h), out = [null], stack = [];
    for (var i0 = 0; i0 < mask.length; i0++) {
      if (!mask[i0] || L[i0]) continue;
      var id = out.length, px = [], x0 = w, x1 = 0, y0 = h, y1 = 0;
      L[i0] = id; stack.push(i0);
      while (stack.length) {
        var i = stack.pop(), x = i % w, y = (i - x) / w;
        px.push(i);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && mask[i - 1] && !L[i - 1]) { L[i - 1] = id; stack.push(i - 1); }
        if (x < w - 1 && mask[i + 1] && !L[i + 1]) { L[i + 1] = id; stack.push(i + 1); }
        if (y > 0 && mask[i - w] && !L[i - w]) { L[i - w] = id; stack.push(i - w); }
        if (y < h - 1 && mask[i + w] && !L[i + w]) { L[i + w] = id; stack.push(i + w); }
      }
      if (px.length < minArea) { for (var k = 0; k < px.length; k++) { mask[px[k]] = 0; L[px[k]] = -1; } px = null; }
      out.push(px ? { id: id, px: px, x0: x0, y0: y0, x1: x1, y1: y1 } : null);
    }
    return { L: L, comps: out.filter(Boolean) };
  }

  // ---- 2. skeleton (Guo-Hall) and its graph ---------------------------
  // Worked on a padded copy; the image border is replicated outwards by the
  // pad so a line running off the mat keeps its middle right to the edge
  // (its end forks into its corners out there, and that part is dropped).
  // Guo-Hall and not Zhang-Suen, which can thin a 45 degree line to nothing.
  function skeleton(comp, L, w, h, pad) {
    var W = comp.x1 - comp.x0 + 1 + 2 * pad, H = comp.y1 - comp.y0 + 1 + 2 * pad;
    var ox = comp.x0 - pad, oy = comp.y0 - pad, S = new Uint8Array(W * H), live = [], x, y, i, k;
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      if (!x || !y || x === W - 1 || y === H - 1) continue;
      var sx = Math.min(w - 1, Math.max(0, x + ox)), sy = Math.min(h - 1, Math.max(0, y + oy));
      if (L[sy * w + sx] === comp.id) { S[y * W + x] = 1; live.push(y * W + x); }
    }
    var changed = true;
    while (changed) {
      changed = false;
      for (var pass = 0; pass < 2; pass++) {
        var kill = [];
        for (k = 0; k < live.length; k++) {
          i = live[k];
          var n = S[i - W], ne = S[i - W + 1], e = S[i + 1], se = S[i + W + 1],
              so = S[i + W], sw = S[i + W - 1], we = S[i - 1], nw = S[i - W - 1];
          var C = (!n && (ne || e) ? 1 : 0) + (!e && (se || so) ? 1 : 0) +
                  (!so && (sw || we) ? 1 : 0) + (!we && (nw || n) ? 1 : 0);
          if (C !== 1) continue;
          var N1 = (nw | n) + (ne | e) + (se | so) + (sw | we), N2 = (n | ne) + (e | se) + (so | sw) + (we | nw);
          var N = N1 < N2 ? N1 : N2;
          if (N < 2 || N > 3) continue;
          if (pass === 0 ? ((so | sw | (nw ? 0 : 1)) & we) : ((n | ne | (se ? 0 : 1)) & e)) continue;
          kill.push(i);
        }
        for (k = 0; k < kill.length; k++) S[kill[k]] = 0;
        if (kill.length) { changed = true; live = live.filter(function(q) { return S[q]; }); }
      }
    }
    live = live.filter(function(q) {
      var qx = q % W + ox, qy = (q - q % W) / W + oy;
      if (qx >= 0 && qy >= 0 && qx < w && qy < h) return true;
      S[q] = 0;
      return false;
    });
    // Thinning leaves two-pixel stairs, which read as junctions
    live = live.filter(function(q) {
      var n = S[q - W], e = S[q + 1], so = S[q + W], we = S[q - 1];
      var ne = S[q - W + 1], se = S[q + W + 1], sw = S[q + W - 1], nw = S[q - W - 1];
      if ((n && e && !sw && !(so || we)) || (e && so && !nw && !(n || we)) ||
          (so && we && !ne && !(n || e)) || (we && n && !se && !(so || e))) { S[q] = 0; return false; }
      return true;
    });
    return { S: S, W: W, ox: ox, oy: oy, live: live };
  }

  function graphOf(sk) {
    var S = sk.S, W = sk.W, nb = [-W, 1, W, -1, -W + 1, W + 1, W - 1, -W - 1];
    var nodeAt = {}, nodes = [], paths = [];
    function pt(i) { var x = i % W; return { x: x + sk.ox + 0.5, y: (i - x) / W + sk.oy + 0.5 }; }
    function near(i) { return nb.map(function(d) { return i + d; }).filter(function(j) { return S[j]; }); }
    var deg = {};
    sk.live.forEach(function(i) { deg[i] = near(i).length; });
    // Junction pixels come in clumps: one node each clump
    sk.live.forEach(function(i) {
      if (deg[i] === 2 || nodeAt[i] !== undefined) return;
      var id = nodes.length, px = [i];
      nodeAt[i] = id;
      if (deg[i] > 2) for (var k = 0; k < px.length; k++) near(px[k]).forEach(function(j) {
        if (deg[j] > 2 && nodeAt[j] === undefined) { nodeAt[j] = id; px.push(j); }
      });
      var c = { x: 0, y: 0 };
      px.forEach(function(q) { var p = pt(q); c.x += p.x / px.length; c.y += p.y / px.length; });
      nodes.push({ id: id, x: c.x, y: c.y, px: px });
    });
    var used = {};
    nodes.forEach(function(n) {
      n.px.forEach(function(start) {
        near(start).forEach(function(j) {
          if (nodeAt[j] === n.id || used[j]) return;
          if (nodeAt[j] !== undefined) {                       // node touching node
            if (nodeAt[j] > n.id) paths.push({ a: n.id, b: nodeAt[j], pts: [pt(start), pt(j)] });
            return;
          }
          var pts = [pt(start)], prev = start, cur = j;
          for (;;) {
            used[cur] = true; pts.push(pt(cur));
            var nx = near(cur).filter(function(q) { return q !== prev && !used[q]; });
            var end = nx.filter(function(q) { return nodeAt[q] !== undefined && !(nodeAt[q] === n.id && pts.length < 4); });
            if (end.length) { pts.push(pt(end[0])); paths.push({ a: n.id, b: nodeAt[end[0]], pts: pts }); return; }
            nx = nx.filter(function(q) { return nodeAt[q] === undefined; });
            if (!nx.length) return;
            prev = cur; cur = nx[0];
          }
        });
      });
    });
    // A closed loop has no nodes at all: give it one
    sk.live.forEach(function(i) {
      if (used[i] || nodeAt[i] !== undefined) return;
      var pts = [pt(i)], cur = i;
      used[i] = true;
      for (;;) {
        var nx = near(cur).filter(function(q) { return !used[q] && nodeAt[q] === undefined; });
        if (!nx.length) break;
        cur = nx[0]; used[cur] = true; pts.push(pt(cur));
      }
      if (pts.length < 8) return;
      nodes.push({ id: nodes.length, x: pts[0].x, y: pts[0].y, px: [i] });
      pts.push(pts[0]);
      paths.push({ a: nodes.length - 1, b: nodes.length - 1, pts: pts });
    });
    return { nodes: nodes, paths: paths };
  }
  function pathLength(pts) { var l = 0; for (var i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]); return l; }

  // ---- 3. fitting --------------------------------------------------------
  // Even spacing along a polyline
  function resample(pts, step) {
    var out = [pts[0]], acc = 0;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], d = dist(a, b);
      while (acc + d >= step) {
        var t = (step - acc) / d;
        a = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
        out.push(a); d = dist(a, b); acc = 0;
      }
      acc += d;
    }
    if (dist(out[out.length - 1], pts[pts.length - 1]) > step * 0.3) out.push(pts[pts.length - 1]);
    return out;
  }
  // Total least squares line, pointing the way the points run
  function fitLine(pts) {
    var n = pts.length, mx = 0, my = 0, xx = 0, xy = 0, yy = 0, i;
    for (i = 0; i < n; i++) { mx += pts[i].x; my += pts[i].y; }
    mx /= n; my /= n;
    for (i = 0; i < n; i++) { var dx = pts[i].x - mx, dy = pts[i].y - my; xx += dx * dx; xy += dx * dy; yy += dy * dy; }
    var th = 0.5 * Math.atan2(2 * xy, xx - yy), u = { x: Math.cos(th), y: Math.sin(th) };
    var a = pts[0], b = pts[n - 1];
    if (u.x * (b.x - a.x) + u.y * (b.y - a.y) < 0) u = neg(u);
    var dev = 0;
    for (i = 0; i < n; i++) dev = Math.max(dev, Math.abs((pts[i].x - mx) * u.y - (pts[i].y - my) * u.x));
    return { p: { x: mx, y: my }, u: u, dev: dev };
  }
  // Mats are drawn square: a line within `tol` of an axis is on it
  function squareUp(f, tol) {
    if (Math.abs(f.u.y) < tol) f.u = { x: f.u.x < 0 ? -1 : 1, y: 0 };
    else if (Math.abs(f.u.x) < tol) f.u = { x: 0, y: f.u.y < 0 ? -1 : 1 };
    return f;
  }
  function meet(p, u, q, v) {
    var den = u.x * v.y - u.y * v.x;
    if (Math.abs(den) < 0.05) return null;
    var t = ((q.x - p.x) * v.y - (q.y - p.y) * v.x) / den;
    return { x: p.x + t * u.x, y: p.y + t * u.y };
  }
  function along(p, u, q) { var t = (q.x - p.x) * u.x + (q.y - p.y) * u.y; return { x: p.x + t * u.x, y: p.y + t * u.y }; }

  // Where a path turns sharply: heading over `win` before against after,
  // leaving out `skip` either side (a skeleton rounds its corners off).
  // Points are 1 mm apart.
  function corners(pts, closed, win, skip, minTurn) {
    var n = pts.length, turn = new Array(n), i, out = [];
    function at(k) { return closed ? pts[((k % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, k))]; }
    for (i = 0; i < n; i++) {
      turn[i] = 0;
      if (!closed && (i < skip + 3 || i > n - 4 - skip)) continue;
      var a = at(i - skip - win), b = at(i - skip), c = at(i + skip), d = at(i + skip + win);
      if (dist(a, b) < 2 || dist(c, d) < 2) continue;
      turn[i] = angleBetween(unit(b.x - a.x, b.y - a.y), unit(d.x - c.x, d.y - c.y));
    }
    var reach = Math.max(4, Math.round((win + skip) * 0.6));
    for (i = 0; i < n; i++) {
      if (turn[i] < minTurn) continue;
      // The middle of the plateau, not its first sample
      var lo = i, hi = i;
      while (hi + 1 < n && turn[hi + 1] >= minTurn) hi++;
      var top = 0, sum = 0, cnt = 0, k;
      for (k = lo; k <= hi; k++) top = Math.max(top, turn[k]);
      if (hi - lo <= 2 * reach + 2 * win) {
        for (k = lo; k <= hi; k++) if (turn[k] > top - 0.09) { sum += k; cnt++; }
        out.push(Math.round(sum / cnt));
      } else {                                    // several corners running together
        for (k = lo; k <= hi; k++) {
          var best = true;
          for (var q = -reach; q <= reach && best; q++) {
            var o = k + q;
            if (o >= 0 && o < n && (turn[o] > turn[k] || (turn[o] === turn[k] && q < 0))) best = false;
          }
          if (best) out.push(k);
        }
      }
      i = hi;
    }
    return out;
  }

  // Two arcs (or one, or a line) from P heading t0 to Q heading t1, each as
  // the sketch draws it: ends and the corner point their tangents share.
  function biarc(P, t0, Q, t1) {
    var vx = Q.x - P.x, vy = Q.y - P.y, vv = vx * vx + vy * vy;
    if (vv < 1e-9) return [];
    var tx = t0.x + t1.x, ty = t0.y + t1.y, vt = vx * tx + vy * ty;
    var den = 2 * (1 - (t0.x * t1.x + t0.y * t1.y)), d;
    if (den < 1e-9) d = vv / (4 * Math.max(1e-9, vx * t1.x + vy * t1.y));
    else d = (-vt + Math.sqrt(vt * vt + den * vv)) / den;
    if (!isFinite(d) || d <= 0 || d > 4 * Math.sqrt(vv)) return [{ type: 'line', a: P, b: Q }];
    var v1 = { x: P.x + d * t0.x, y: P.y + d * t0.y }, v2 = { x: Q.x - d * t1.x, y: Q.y - d * t1.y };
    var J = { x: (v1.x + v2.x) / 2, y: (v1.y + v2.y) / 2 };
    return [{ type: 'arc', a: P, v: v1, b: J }, { type: 'arc', a: J, v: v2, b: Q }];
  }
  function segPoints(g) {
    if (g.type === 'line') return [g.a, g.b];
    var out = [], a = g.a, v = g.v, b = g.b;
    // An arc is a rational quadratic: weight = sin(half the corner angle)
    var h = angleBetween(unit(v.x - a.x, v.y - a.y), unit(b.x - v.x, b.y - v.y)) / 2, wt = Math.cos(h);
    for (var i = 0; i <= 12; i++) {
      var t = i / 12, B0 = (1 - t) * (1 - t), B1 = 2 * t * (1 - t) * wt, B2 = t * t, S = B0 + B1 + B2;
      out.push({ x: (B0 * a.x + B1 * v.x + B2 * b.x) / S, y: (B0 * a.y + B1 * v.y + B2 * b.y) / S });
    }
    return out;
  }
  function segDist(p, a, b) {
    var dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
    var t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
    return hyp(p.x, p.y, a.x + t * dx, a.y + t * dy);
  }
  function miss(pts, segs) {
    var poly = [];
    segs.forEach(function(g) { poly = poly.concat(segPoints(g)); });
    var worst = 0;
    for (var i = 0; i < pts.length; i++) {
      var d = Infinity;
      for (var k = 1; k < poly.length; k++) d = Math.min(d, segDist(pts[i], poly[k - 1], poly[k]));
      if (d > worst) worst = d;
    }
    return worst;
  }
  // An arc too flat to tell from a straight is a straight
  function flatten(segs, tol) {
    return segs.map(function(g) {
      if (g.type !== 'arc') return g;
      var m = segPoints(g)[6];
      return segDist(m, g.a, g.b) < tol ? { type: 'line', a: g.a, b: g.b } : g;
    });
  }
  function tangentAt(pts, i, r) {
    var a = pts[Math.max(0, i - r)], b = pts[Math.min(pts.length - 1, i + r)];
    return unit(b.x - a.x, b.y - a.y);
  }
  // The heading at a point of a curve, from the parabola through its
  // neighbours: unlike a chord it is right at the ends too, where all the
  // neighbours are on one side.
  function headingAt(pts, i, r) {
    var lo = Math.max(0, i - r), hi = Math.min(pts.length - 1, i + r);
    if (i - lo < 4) hi = Math.min(pts.length - 1, i + 2 * r); else if (hi - i < 4) lo = Math.max(0, i - 2 * r);
    var u = unit(pts[hi].x - pts[lo].x, pts[hi].y - pts[lo].y), s = [0, 0, 0, 0, 0], t = [0, 0, 0];
    for (var k = lo; k <= hi; k++) {
      var dx = pts[k].x - pts[i].x, dy = pts[k].y - pts[i].y;
      var x = (dx * u.x + dy * u.y) / r, y = (dy * u.x - dx * u.y) / r, q = 1;
      for (var e = 0; e < 5; e++) { s[e] += q; if (e < 3) t[e] += q * y; q *= x; }
    }
    // normal equations for y = c0 + c1 x + c2 x^2; only c1 is wanted
    var det = s[0] * (s[2] * s[4] - s[3] * s[3]) - s[1] * (s[1] * s[4] - s[3] * s[2]) + s[2] * (s[1] * s[3] - s[2] * s[2]);
    if (Math.abs(det) < 1e-9) return u;
    var c1 = (s[0] * (t[1] * s[4] - s[3] * t[2]) - t[0] * (s[1] * s[4] - s[3] * s[2]) + s[2] * (s[1] * t[2] - t[1] * s[2])) / det;
    return unit(u.x - c1 * u.y, u.y + c1 * u.x);
  }

  // One corner-free piece, points 1 mm apart -> lines and arcs, smoothly
  // joined. t0 / t1 fix the headings at its ends when given.
  // Cut into the fewest equal parts that follow it closely enough.
  function fitCurve(pts, t0, t1, tol) {
    var n = pts.length;
    t0 = t0 || headingAt(pts, 0, 20); t1 = t1 || headingAt(pts, n - 1, 20);
    var most = Math.max(1, Math.floor(n / 30)), segs;
    for (var k = 1; k <= most; k++) {
      segs = [];
      var from = 0, t = t0;
      for (var i = 1; i <= k; i++) {
        var to = Math.round((n - 1) * i / k), u = i === k ? t1 : headingAt(pts, to, 20);
        segs = segs.concat(biarc(pts[from], t, pts[to], u));
        from = to; t = u;
      }
      if (miss(pts, segs) <= tol) break;
    }
    return flatten(segs, 0.25);
  }
  function smoothPts(pts, r) {
    return pts.map(function(p, i) {
      var k = Math.min(r, i, pts.length - 1 - i), x = 0, y = 0;
      for (var j = -k; j <= k; j++) { x += pts[i + j].x; y += pts[i + j].y; }
      return { x: x / (2 * k + 1), y: y / (2 * k + 1) };
    });
  }
  // The longest straight runs in a corner-free piece, so "straight, bend,
  // straight" comes out as that and not as very flat arcs
  function straightRuns(pts, minLen, tol) {
    var runs = [], n = pts.length, i = 0;
    while (i + minLen < n) {
      if (fitLine(pts.slice(i, i + minLen + 1)).dev > tol * 0.5) { i += 4; continue; }
      var j = i + minLen;
      while (j < n - 1 && fitLine(pts.slice(i, Math.min(n, j + 9))).dev <= tol * 0.5) j = Math.min(n - 1, j + 8);
      runs.push([i, j]); i = j + 1;
    }
    return runs;
  }
  // -> { straight: fit } or { segs }
  function fitPiece(pts) {
    var f = fitLine(pts);
    if (f.dev > MM.straight && pts.length < 120) {
      // A short one knocked off by artwork touching it: straight if all but
      // a few of its points agree
      var off = pts.map(function(p) { return { p: p, d: Math.abs((p.x - f.p.x) * f.u.y - (p.y - f.p.y) * f.u.x) }; });
      var cutoff = off.map(function(o) { return o.d; }).sort(function(a, b) { return a - b; })[Math.floor(pts.length * 0.8)];
      var kept = off.filter(function(o) { return o.d <= cutoff; }).map(function(o) { return o.p; });
      var f2 = kept.length > 5 ? fitLine(kept) : f;
      if (f2.dev <= MM.straight * 0.6) f = f2;
    }
    if (f.dev <= MM.straight) return { straight: squareUp(f, pts.length > 60 ? 0.009 : 0.02), pts: pts };
    var sm = smoothPts(pts, 5), runs = straightRuns(sm, 90, MM.straight), segs = [], at = 0, t = null, from = sm[0];
    runs.forEach(function(r) {
      var fr = squareUp(fitLine(sm.slice(r[0], r[1] + 1)), 0.009);
      var A = along(fr.p, fr.u, sm[r[0]]), B = along(fr.p, fr.u, sm[r[1]]);
      if (r[0] - at > 12) {
        var mid = sm.slice(at, r[0] + 1); mid[0] = from; mid[mid.length - 1] = A;
        segs = segs.concat(fitCurve(mid, t, fr.u, MM.curve));
      } else if (at > 0) A = from;
      segs.push({ type: 'line', a: A, b: B });
      at = r[1]; t = fr.u; from = B;
    });
    if (at < sm.length - 12 || !segs.length) {
      var tail = sm.slice(at); tail[0] = from;
      segs = segs.concat(fitCurve(tail, t, null, MM.curve));
    }
    // Pieces share their joints exactly
    for (var i = 1; i < segs.length; i++) segs[i].a = segs[i - 1].b;
    return { segs: segs, pts: pts };
  }
  function pieceEnd(pc, end) {       // point and OUTWARD heading at an end
    if (pc.straight) {
      var q = pc.pts[end ? pc.pts.length - 1 : 0];
      return { p: along(pc.straight.p, pc.straight.u, q), u: end ? pc.straight.u : neg(pc.straight.u) };
    }
    var g = pc.segs[end ? pc.segs.length - 1 : 0];
    if (g.type === 'line') return end ? { p: g.b, u: unit(g.b.x - g.a.x, g.b.y - g.a.y) } : { p: g.a, u: unit(g.a.x - g.b.x, g.a.y - g.b.y) };
    return end ? { p: g.b, u: unit(g.b.x - g.v.x, g.b.y - g.v.y) } : { p: g.a, u: unit(g.a.x - g.v.x, g.a.y - g.v.y) };
  }
  // The same piece with its ends moved to A and B
  function finish(pc, A, B) {
    if (pc.straight) return dist(A, B) < 0.5 ? [] : [{ type: 'line', a: A, b: B }];
    var segs = pc.segs.map(function(g) { return { type: g.type, a: g.a, v: g.v, b: g.b }; });
    var f = segs[0], l = segs[segs.length - 1];
    if (f.type === 'line') f.a = A; else if (dist(f.a, A) > 2.5) segs.unshift({ type: 'line', a: A, b: f.a });
    if (l.type === 'line') l.b = B; else if (dist(l.b, B) > 2.5) segs.push({ type: 'line', a: l.b, b: B });
    if (f.type !== 'line' && segs[0] === f) segs[0] = rebase(f, 'a', A);
    if (l.type !== 'line' && segs[segs.length - 1] === l) segs[segs.length - 1] = rebase(segs[segs.length - 1], 'b', B);
    return segs;
  }
  // Move one end of an arc a hair, keeping it an arc (both legs equal)
  function rebase(g, k, P) {
    var o = { type: 'arc', a: g.a, v: g.v, b: g.b };
    o[k] = P;
    return trueArc(o);
  }
  function trueArc(g) {
    var mx = (g.a.x + g.b.x) / 2, my = (g.a.y + g.b.y) / 2, c = unit(g.b.x - g.a.x, g.b.y - g.a.y);
    var h = (g.v.x - mx) * -c.y + (g.v.y - my) * c.x;
    return { type: 'arc', a: g.a, v: { x: mx - c.y * h, y: my + c.x * h }, b: g.b };
  }

  // ---- the ink, looked at in mm -----------------------------------------
  function Ink(mask, w, h, s, img) {
    this.m = mask; this.w = w; this.h = h; this.s = s; this.img = img;
  }
  Ink.prototype.has = function(x, y) {
    var px = Math.floor(x * this.s), py = Math.floor(y * this.s);
    if (px < 0 || py < 0 || px >= this.w || py >= this.h) return false;
    return !!this.m[py * this.w + px];
  };
  Ink.prototype.inside = function(p) { return p.x > 0 && p.y > 0 && p.x * this.s < this.w && p.y * this.s < this.h; };
  // How far the ink runs from p in direction u (mm, to the quarter pixel)
  Ink.prototype.run = function(p, u, max) {
    var st = 0.25 / this.s, t = 0;
    while (t < max && this.has(p.x + u.x * (t + st), p.y + u.y * (t + st))) t += st;
    return t;
  };
  // -> { r, g, b } or null off the photo
  Ink.prototype.colour = function(x, y) {
    var im = this.img, px = Math.floor(x * im.s), py = Math.floor(y * im.s);
    if (px < 0 || py < 0 || px >= im.width || py >= im.height) return null;
    var i = 4 * (py * im.width + px);
    return { r: im.data[i], g: im.data[i + 1], b: im.data[i + 2] };
  };
  Ink.prototype.isWhite = function(x, y) {
    var c = this.colour(x, y);
    if (!c) return false;
    var white = whiteAt(this.img, Math.floor(x * this.img.s), Math.floor(y * this.img.s));
    var lo = Math.min(c.r, c.g, c.b), hi = Math.max(c.r, c.g, c.b);
    return lo > white * 0.82 && hi - lo < 34;
  };
  // Straight again, from the middle of the ink's two sides; also how wide,
  // and how much of it has white beside it
  Ink.prototype.measure = function(pts) {
    var mids = [], ws = [], both = 0, one = 0, left = 0, right = 0, n = 0;
    for (var i = 0; i < pts.length; i += 2) {
      var u = tangentAt(pts, i, 6), nrm = { x: -u.y, y: u.x };
      var p = pts[i];
      if (!this.has(p.x, p.y)) continue;
      var a = this.run(p, nrm, 60), b = this.run(p, neg(nrm), 60);
      ws.push(a + b);
      mids.push({ x: p.x + nrm.x * (a - b) / 2, y: p.y + nrm.y * (a - b) / 2, w: a + b });
      var wa = this.isWhite(p.x + nrm.x * (a + MM.white), p.y + nrm.y * (a + MM.white));
      var wb = this.isWhite(p.x - nrm.x * (b + MM.white), p.y - nrm.y * (b + MM.white));
      n++; if (wa && wb) both++; if (wa || wb) one++; if (wa) left++; if (wb) right++;
    }
    ws.sort(function(x, y) { return x - y; });
    var med = ws.length ? ws[ws.length >> 1] : 0;
    var kept = mids.filter(function(q) { return Math.abs(q.w - med) < Math.max(1.5, med * 0.12); });
    return { width: med, mids: kept, steady: mids.length ? kept.length / mids.length : 0,
             both: n ? both / n : 0, one: n ? one / n : 0, side: n ? Math.max(left, right) / n : 0 };
  };

  // ---- 4. one component -> centre segments -------------------------------
  function traceComponent(comp, L, w, h, s, ink) {
    var g = graphOf(skeleton(comp, L, w, h, 3 + Math.ceil(comp.x0 && comp.y0 && comp.x1 < w - 1 && comp.y1 < h - 1 ? 0 : MM.fat / 2 * s))), k;
    g.nodes.forEach(function(n) { n.x /= s; n.y /= s; n.paths = []; });
    g.paths.forEach(function(p) { p.pts = p.pts.map(function(q) { return { x: q.x / s, y: q.y / s }; }); });
    function radiusAt(p) {
      var best = 60;
      for (var a = 0; a < 8; a++) {
        var u = { x: Math.cos(a * Math.PI / 8), y: Math.sin(a * Math.PI / 8) };
        best = Math.min(best, (ink.run(p, u, 60) + ink.run(p, neg(u), 60)) / 2);
      }
      return best;
    }
    // Radius of the biggest disc of ink centred there
    function discAt(p) {
      var best = 60;
      for (var a = 0; a < 16; a++) best = Math.min(best, ink.run(p, { x: Math.cos(a * Math.PI / 8), y: Math.sin(a * Math.PI / 8) }, 60));
      return best;
    }
    function link() {
      g.nodes.forEach(function(n) { n.paths = []; });
      g.paths.forEach(function(p) { g.nodes[p.a].paths.push(p); g.nodes[p.b].paths.push(p); });
    }
    // Whiskers into a bar's corners: shorter than the ink is wide there
    link();
    var atEdge = function(n) { var m = 1.5 / s + 1; return n.x < m || n.y < m || n.x * s > w - m * s || n.y * s > h - m * s; };
    for (var round = 0; round < 3; round++) {
      var cut = g.paths.filter(function(p) {
        var A = g.nodes[p.a], B = g.nodes[p.b];
        if (p.a === p.b) return pathLength(p.pts) < 6;
        var leaf = A.paths.length === 1 ? A : (B.paths.length === 1 ? B : null), hub = leaf === A ? B : A;
        if (!leaf || hub.paths.length < 3 || atEdge(leaf)) return false;
        return pathLength(p.pts) < discAt(hub) * 1.5 + 1.5;
      });
      if (!cut.length) break;
      // Never all of a node's whiskers' trunks at once: a stubby bar is one
      g.paths = g.paths.filter(function(p) { return cut.indexOf(p) < 0; });
      link(); mergeThrough();
    }
    // Two junctions closer than the ink is wide are one (a crossing thins
    // to a pair)
    for (var again = true; again;) {
      again = false;
      for (k = 0; k < g.paths.length; k++) {
        var p = g.paths[k];
        if (p.a === p.b) continue;
        var A = g.nodes[p.a], B = g.nodes[p.b];
        if (A.paths.length < 3 || B.paths.length < 3) continue;
        if (pathLength(p.pts) > Math.min(radiusAt(A), radiusAt(B)) * 1.3) continue;
        A.x = (A.x + B.x) / 2; A.y = (A.y + B.y) / 2;
        g.paths.splice(k, 1);
        g.paths.forEach(function(q) { if (q.a === B.id) q.a = A.id; if (q.b === B.id) q.b = A.id; });
        link(); again = true; break;
      }
    }
    // Two paths left at a node are one path
    function mergeThrough() {
      for (var go = true; go;) {
        go = false;
        for (var i = 0; i < g.nodes.length && !go; i++) {
          var n = g.nodes[i];
          if (n.paths.length !== 2 || n.paths[0] === n.paths[1]) continue;
          var p1 = n.paths[0], p2 = n.paths[1];
          var f = p1.b === n.id ? p1.pts : p1.pts.slice().reverse(), r = p2.a === n.id ? p2.pts : p2.pts.slice().reverse();
          var np = { a: p1.b === n.id ? p1.a : p1.b, b: p2.a === n.id ? p2.b : p2.a, pts: f.concat(r) };
          g.paths = g.paths.filter(function(q) { return q !== p1 && q !== p2; });
          g.paths.push(np); link(); go = true;
        }
      }
    }
    mergeThrough();

    g.paths.forEach(function(p) { p.pts = resample(p.pts, 1); p.trim = [0, 0]; p.head = [null, null]; });

    // How far along a path from a node the ink is back to its normal width
    function cleanFrom(p, end) {
      var pts = end ? p.pts.slice().reverse() : p.pts, m = [], i;
      for (i = 0; i < pts.length; i += 2) m.push(2 * radiusAt(pts[i]));
      var norm = m.slice().sort(function(a, b) { return a - b; })[m.length >> 1];
      norm = Math.min(norm, 26);
      for (i = 0; i < m.length; i++) if (m[i] < norm * 1.09) return Math.min(pts.length - 1, i * 2 + 2);
      return Math.min(pts.length - 1, 12);
    }
    g.nodes.forEach(function(n) {
      if (n.paths.length < 3) return;
      var ends = [];
      n.paths.forEach(function(p) {
        if (p.a === n.id) ends.push({ p: p, e: 0 });
        if (p.b === n.id && (p.a !== p.b || ends.length)) ends.push({ p: p, e: 1 });
      });
      var r = radiusAt(n);
      ends.forEach(function(q) {
        var pts = q.e ? q.p.pts.slice().reverse() : q.p.pts;
        q.c = Math.min(cleanFrom(q.p, q.e), pts.length - 1);
        var i = Math.min(pts.length - 1, Math.max(q.c, 8)), j = Math.min(pts.length - 1, i + 20);
        q.u = j > i + 3 ? unit(pts[j].x - pts[i].x, pts[j].y - pts[i].y) : unit(pts[j].x - n.x, pts[j].y - n.y);
        q.pt = pts[q.c];
      });
      // A fork: two branches leaving within 60 degrees of each other, the
      // trunk running back the other way. The branches leave the trunk's
      // own heading, at the last place it is still one line wide.
      var fork = null;
      if (ends.length === 3) for (var i = 0; i < 3; i++) {
        var a = ends[(i + 1) % 3], b = ends[(i + 2) % 3], t = ends[i];
        var ab = angleBetween(a.u, b.u);
        if (ab < 1.05 && angleBetween(t.u, a.u) > 1.9 && angleBetween(t.u, b.u) > 1.9) fork = { trunk: t, branches: [a, b] };
      }
      if (!fork) {
        ends.forEach(function(q) { q.p.trim[q.e] = Math.min(Math.max(r * 0.9, 4), q.p.pts.length * 0.4); });
        return;
      }
      n.fork = fork;
      ends.forEach(function(q) { q.p.trim[q.e] = Math.min(q.c, q.p.pts.length * 0.45); });
      fork.trunk.p.trim[fork.trunk.e] = Math.min(fork.trunk.c + 2, fork.trunk.p.pts.length * 0.45);
    });

    // Carry a path on up the middle of the ink, a millimetre at a time, for
    // as long as it is its full width
    function walkOn(pts, half) {
      for (var n = 0; n < half * 3 && pts.length > 6; n++) {
        var e = pts[pts.length - 1], u = tangentAt(pts, pts.length - 1, 14), nrm = { x: -u.y, y: u.x };
        var q = { x: e.x + u.x, y: e.y + u.y };
        if (!ink.has(q.x, q.y)) break;
        var a = ink.run(q, nrm, 60), b = ink.run(q, neg(nrm), 60);
        if (Math.abs(a + b - 2 * half) > Math.max(1, half * 0.15)) break;
        pts.push({ x: q.x + nrm.x * (a - b) / 2, y: q.y + nrm.y * (a - b) / 2 });
      }
      return pts;
    }

    // Each path: cut at corners, fit the pieces, measure
    g.paths.forEach(function(p) {
      var pts = p.pts.slice(Math.round(p.trim[0]), p.pts.length - Math.round(p.trim[1]));
      if (pts.length < 3) pts = p.pts.slice();
      var free = [g.nodes[p.a].paths.length === 1, g.nodes[p.b].paths.length === 1];
      // The skeleton hooks into one corner of a square end. Leave that part
      // out: the end is found again by following the ink (endPoint, below).
      var rr = radiusAt(pts[pts.length >> 1]), hook = Math.round(Math.min(rr * 1.6, pts.length * 0.6));
      var free0 = free[0] && !atEdge(g.nodes[p.a]), free1 = free[1] && !atEdge(g.nodes[p.b]);
      pts = pts.slice(free0 ? hook : 0, pts.length - (free1 ? hook : 0));
      if (free0) pts = walkOn(pts.reverse(), rr).reverse();
      if (free1) pts = walkOn(pts, rr);
      var skip = Math.round(rr * 0.8), cs = corners(pts, false, 12, skip, 0.68), from = 0;
      p.pieces = [];
      cs.concat([pts.length - 1]).forEach(function(c, i) {
        var a = from ? from + skip : 0, b = i < cs.length ? c - skip : c;
        if (b - a >= 3) {
          var part = pts.slice(a, b + 1), m = ink.measure(part);
          if (m.mids.length > 3 && m.mids.length > part.length * 0.2) part = m.mids;
          var pc = fitPiece(part.length > 3 && dist(part[0], part[1]) > 1.3 ? resample(part, 1) : part);
          pc.m = m; pc.len = pathLength(part);
          p.pieces.push(pc);
        }
        from = c;
      });
      p.free = free;
    });
    g.paths = g.paths.filter(function(p) { return p.pieces.length; });
    link();

    // Junction points: where the pieces' own lines cross
    g.nodes.forEach(function(n) {
      if (!n.paths.length) return;
      n.pt = { x: n.x, y: n.y };
      if (n.fork && !n.fork.trunk.p.pieces.length) n.fork = null;
      if (n.fork && n.fork.trunk.p.pieces.length) {
        var t = n.fork.trunk, e = pieceEnd(t.e ? t.p.pieces[t.p.pieces.length - 1] : t.p.pieces[0], t.e);
        n.pt = e.p; n.u = e.u;
        return;
      }
      if (n.paths.length < 2) return;
      var xx = 0, xy = 0, yy = 0, bx = 0, by = 0;
      n.paths.forEach(function(p) {
        [0, 1].forEach(function(e) {
          if ((e ? p.b : p.a) !== n.id) return;
          var q = pieceEnd(e ? p.pieces[p.pieces.length - 1] : p.pieces[0], e);
          var nx = -q.u.y, ny = q.u.x, c = nx * q.p.x + ny * q.p.y;
          xx += nx * nx; xy += nx * ny; yy += ny * ny; bx += nx * c; by += ny * c;
        });
      });
      var det = xx * yy - xy * xy;
      if (det > 0.15) {
        var P = { x: (bx * yy - by * xy) / det, y: (by * xx - bx * xy) / det };
        if (dist(P, n) < 25) n.pt = P;
      }
    });

    // Put the pieces end to end
    var out = [];
    g.paths.forEach(function(p) {
      var pcs = p.pieces, joints = [], i;
      function endPoint(e) {
        var n = g.nodes[e ? p.b : p.a], q = pieceEnd(e ? pcs[pcs.length - 1] : pcs[0], e);
        if (n.paths.length > 1) return n.pt;
        // A free end: on to where the ink stops, or the photo does
        var t = ink.run(q.p, q.u, 60);
        return { x: q.p.x + q.u.x * t, y: q.p.y + q.u.y * t };
      }
      joints.push(p.a === p.b && g.nodes[p.a].paths.length < 3 ? null : endPoint(0));
      for (i = 1; i < pcs.length; i++) {
        var a = pieceEnd(pcs[i - 1], 1), b = pieceEnd(pcs[i], 0);
        var m = meet(a.p, a.u, b.p, b.u);
        joints.push(m && dist(m, a.p) < 60 && dist(m, b.p) < 60 ? m : { x: (a.p.x + b.p.x) / 2, y: (a.p.y + b.p.y) / 2 });
      }
      joints.push(joints[0] === null ? null : endPoint(1));
      if (joints[0] === null) {                      // a closed loop
        var la = pieceEnd(pcs[pcs.length - 1], 1), fb = pieceEnd(pcs[0], 0);
        joints[0] = joints[pcs.length] = meet(la.p, la.u, fb.p, fb.u) || fb.p;
      }
      pcs.forEach(function(pc, i) {
        var A = joints[i], B = joints[i + 1], segs = null;
        [0, 1].forEach(function(e) {                 // a fork's branches ease off its trunk
          var n = g.nodes[e ? p.b : p.a];
          if (i !== (e ? pcs.length - 1 : 0) || !n.fork || n.fork.trunk.p === p && n.fork.trunk.e === e) return;
          var q = pieceEnd(pc, e), lead = biarc(n.pt, n.u, q.p, neg(q.u));
          if (!lead.length) return;
          lead = flatten(lead, 0.25);
          if (e) lead = lead.reverse().map(function(g2) { return { type: g2.type, a: g2.b, v: g2.v, b: g2.a }; });
          segs = segs || finish(pc, e ? A : q.p, e ? q.p : B);
          if (e && segs.length) { segs = finish2(segs, q.p); }
          segs = e ? segs.concat(lead) : lead.concat(segs);
        });
        segs = segs || finish(pc, A, B);
        segs.forEach(function(sg) {
          sg.width = pc.m.width; sg.colour = 'black';
          if (pc.m.one < 0.5) sg.noWhite = true;
          sg.m = pc.m; sg.len = pc.len;
          out.push(sg);
        });
      });
      p.ends = [joints[0], joints[joints.length - 1]];
    });
    function finish2(segs, B) { var l = segs[segs.length - 1]; if (l.type === 'line') l.b = B; return segs; }

    // Lines keep a line's width and have a white track either side. White
    // on one side only is an alignment bar: one straight piece and nothing
    // else, or shorelines, frames and boxes would do.
    var all = [];
    g.paths.forEach(function(p) { all = all.concat(p.pieces); });
    function lineLike(pc) {
      var W = pc.m.width;
      return W >= MM.minWidth && W <= MM.fat && pc.m.steady > 0.7 && pc.len >= W * (W > 35 ? 4 : MM.track) - W;
    }
    var good = all.some(function(pc) { return lineLike(pc) && pc.m.both > 0.5; }) ||
               (all.length === 1 && !!all[0].straight && lineLike(all[0]) && all[0].m.side > 0.75);
    if (!good) return null;

    var free = [];
    g.paths.forEach(function(p) {
      p.free.forEach(function(f, e) {
        if (!f) return;
        var q = pieceEnd(e ? p.pieces[p.pieces.length - 1] : p.pieces[0], e);
        free.push({ p: p.ends[e], u: q.u, width: (e ? p.pieces[p.pieces.length - 1] : p.pieces[0]).m.width,
                    // a line's own end, not the end of a stop bar's arm
                    line: (e ? p.pieces[p.pieces.length - 1] : p.pieces[0]).m.both > 0.5 });
      });
    });
    return { segs: out, free: free };
  }

  // ---- 6. colour ---------------------------------------------------------
  function hueName(c) {
    if (!c) return null;
    var hi = Math.max(c.r, c.g, c.b), lo = Math.min(c.r, c.g, c.b), d = hi - lo;
    if (hi < 50 || d < 50 || d / hi < 0.42) return null;
    var h = hi === c.r ? ((c.g - c.b) / d + 6) % 6 : (hi === c.g ? (c.b - c.r) / d + 2 : (c.r - c.g) / d + 4);
    h *= 60;
    if (h < 14 || h > 345) return 'red';
    if (h < 42) return 'orange';
    if (h < 72) return 'yellow';
    if (h < 175) return 'green';
    if (h < 250) return 'blue';
    return null;                                   // magenta marks wall pieces
  }
  function close(a, b) { return a && b && Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 70; }
  // How far one colour carries on from p
  function colourRun(ink, p, u, c, max) {
    var t = 0;
    while (t < max && close(ink.colour(p.x + u.x * (t + 0.5), p.y + u.y * (t + 0.5)), c)) t += 0.5;
    return t;
  }
  // A coloured strip straight across the end of a line: a stop bar. As deep
  // as a line is wide, wider than the line, and white on the line's side.
  function colourBar(ink, end) {
    var u = end.u, at = { x: end.p.x + u.x * 4, y: end.p.y + u.y * 4 };
    var c = ink.colour(at.x, at.y), name = hueName(c);
    if (!name) return null;
    var fwd = colourRun(ink, at, u, c, 60), back = colourRun(ink, at, neg(u), c, 8);
    var depth = fwd + back;
    if (depth < MM.minWidth || depth > 34) return null;
    var mid = { x: at.x + u.x * (fwd - back) / 2, y: at.y + u.y * (fwd - back) / 2 }, nrm = { x: -u.y, y: u.x };
    var a = colourRun(ink, mid, nrm, c, 900), b = colourRun(ink, mid, neg(nrm), c, 900);
    if (a + b < 45 || a < end.width / 2 || b < end.width / 2) return null;
    var white = 0, n = 0;
    for (var t = -b + 3; t < a - 3; t += 4) {
      if (Math.abs(t) < end.width / 2 + 3) continue;
      n++;
      var bx = mid.x + nrm.x * t - u.x * (depth / 2 + MM.white), by = mid.y + nrm.y * t - u.y * (depth / 2 + MM.white);
      if (ink.isWhite(bx, by)) white++;
    }
    if (!n || white / n < 0.6) return null;
    function at2(t, d) { return { x: mid.x + nrm.x * t + u.x * d, y: mid.y + nrm.y * t + u.y * d }; }
    return { mid: mid, a: at2(a, 0), b: at2(-b, 0), width: depth, colour: name,
             box: [at2(a, -depth / 2), at2(a, depth / 2), at2(-b, depth / 2), at2(-b, -depth / 2)] };
  }
  // Two line ends facing each other across one flat colour
  function bridges(ink, ends) {
    var out = [];
    for (var i = 0; i < ends.length; i++) for (var j = i + 1; j < ends.length; j++) {
      var a = ends[i], b = ends[j], d = dist(a.p, b.p);
      if (a.used || b.used || !a.line || !b.line || d < 8 || d > MM.bridge || Math.abs(a.width - b.width) > 4) continue;
      var u = unit(b.p.x - a.p.x, b.p.y - a.p.y);
      if (angleBetween(a.u, u) > 0.06 || angleBetween(b.u, neg(u)) > 0.06) continue;
      var c = ink.colour((a.p.x + b.p.x) / 2, (a.p.y + b.p.y) / 2), same = 0, n = 0;
      if (!hueName(c)) continue;
      for (var t = 1.5; t < d - 1.5; t += 1) { n++; if (close(ink.colour(a.p.x + u.x * t, a.p.y + u.y * t), c)) same++; }
      if (same < n * 0.92) continue;
      // A square printed on the line, not open ground between two bars:
      // it stops within reach either side
      var mid = { x: (a.p.x + b.p.x) / 2, y: (a.p.y + b.p.y) / 2 }, nrm = { x: -u.y, y: u.x };
      var sa = colourRun(ink, mid, nrm, c, 120), sb = colourRun(ink, mid, neg(nrm), c, 120);
      if (sa > 100 || sb > 100 || sa < a.width / 2 || sb < a.width / 2) continue;
      a.used = b.used = true;
      out.push({ type: 'line', a: a.p, b: b.p, width: a.width, colour: hueName(c), bridge: true });
    }
    return out;
  }

  // ---- 7. outlines -------------------------------------------------------
  // Follow the cracks between ink and not-ink, ink on the right
  function contours(L, id, comp, w, h) {
    var used = {}, out = [];
    function on(x, y) { return x >= 0 && y >= 0 && x < w && y < h && L[y * w + x] === id; }
    var DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
    for (var y = comp.y0; y <= comp.y1; y++) for (var x = comp.x0; x <= comp.x1; x++) {
      if (!on(x, y) || on(x, y - 1) || used[y * w + x]) continue;
      var cx = x, cy = y, d = 0, pts = [];
      do {
        if (d === 0) { if (used[cy * w + cx]) break; used[cy * w + cx] = true; }
        pts.push({ x: cx + DX[d] * 0.5, y: cy + DY[d] * 0.5 });
        cx += DX[d]; cy += DY[d];
        // ahead-left and ahead-right pixels of the crack just walked
        var l = d === 0 ? on(cx, cy - 1) : d === 1 ? on(cx, cy) : d === 2 ? on(cx - 1, cy) : on(cx - 1, cy - 1);
        var r = d === 0 ? on(cx, cy) : d === 1 ? on(cx - 1, cy) : d === 2 ? on(cx - 1, cy - 1) : on(cx, cy - 1);
        if (!r) d = (d + 1) % 4; else if (l) d = (d + 3) % 4;
      } while (cx !== x || cy !== y || d !== 0);
      if (pts.length > 12) out.push(pts);
    }
    return out;
  }
  function outline(pts, s, w, h) {
    var n0 = pts.length;
    // Even out the stairs, but not the sides of the photo
    pts = pts.map(function(p) { return { x: p.x / s, y: p.y / s }; });
    var closed = resample(pts.concat([pts[0]]), 1);
    closed.pop();
    if (closed.length < 16) return [];
    var n = closed.length, cs = corners(closed, true, 7, 1, 0.5);
    if (cs.length) {
      // Start again from the middle of the longest side, so no corner sits
      // on the seam
      var bestAt = 0, bestGap = -1;
      cs.forEach(function(c, i) {
        var gap = (i + 1 < cs.length ? cs[i + 1] : cs[0] + n) - c;
        if (gap > bestGap) { bestGap = gap; bestAt = (c + (gap >> 1)) % n; }
      });
      closed = closed.slice(bestAt).concat(closed.slice(0, bestAt));
      cs = corners(closed, true, 7, 1, 0.5);
    }
    var pieces = [], i;
    if (!cs.length) cs = [0];
    for (i = 0; i < cs.length; i++) {
      var a = cs[i], b = i + 1 < cs.length ? cs[i + 1] : cs[0] + n, part = [];
      var off = Math.min(3, Math.floor((b - a) / 3));
      for (var k = a + off; k <= b - off; k++) part.push(closed[k % n]);
      if (part.length < 3) { if (b - a < 3) continue; part = [closed[a % n], closed[((a + b) >> 1) % n], closed[b % n]]; }
      pieces.push(fitPiece(part));
    }
    var J = pieces.map(function(pc, i) {              // the joint BEFORE piece i
      var pv = pieces[(i + pieces.length - 1) % pieces.length];
      var a = pieceEnd(pv, 1), b = pieceEnd(pc, 0), m = meet(a.p, a.u, b.p, b.u);
      return m && dist(m, a.p) < 20 && dist(m, b.p) < 20 ? m : { x: (a.p.x + b.p.x) / 2, y: (a.p.y + b.p.y) / 2 };
    });
    var out = [], W = w / s, H = h / s, m = 1.2;
    pieces.forEach(function(pc, i) {
      var segs = finish(pc, J[i], J[(i + 1) % J.length]);
      segs.forEach(function(g) {
        // Not an edge of the line, the side of the photo
        if ((g.a.x < m && g.b.x < m) || (g.a.y < m && g.b.y < m) ||
            (g.a.x > W - m && g.b.x > W - m) || (g.a.y > H - m && g.b.y > H - m)) return;
        out.push(g);
      });
    });
    return n0 ? out : [];
  }

  // ---- all of it ---------------------------------------------------------
  function maskOf(img, test) {
    var d = img.data, w = img.width, h = img.height, m = new Uint8Array(w * h), size = img.light.size;
    for (var y = 0, i = 0, j = 0; y < h; y++) for (var x = 0; x < w;) {
      var white = whiteAt(img, x, y), end = Math.min(w, x + size - x % size);
      for (; x < end; x++, i++, j += 4) if (test(d[j], d[j + 1], d[j + 2], white)) m[i] = 1;
    }
    return m;
  }

  // Lines in one mask. `accept` can refuse a traced component.
  function linesIn(mask, img, accept) {
    var w = img.width, h = img.height, s = img.s, least = MM.minWidth * 24 * s * s, count = 0;
    for (var i = 0; i < mask.length; i++) count += mask[i];
    if (count < least) return { centres: [], edges: [], ends: [], ink: new Ink(mask, w, h, s, img) };
    mask = cleanMask(mask, w, h, s);
    var lab = label(mask, w, h, least), ink = new Ink(mask, w, h, s, img);
    var res = { centres: [], edges: [], ends: [], ink: ink };
    lab.comps.forEach(function(c) {
      var t = traceComponent(c, lab.L, w, h, s, ink);
      if (!t || (accept && !accept(t))) return;
      res.centres = res.centres.concat(t.segs);
      res.ends = res.ends.concat(t.free);
      if (t.edges) { res.edges = res.edges.concat(t.edges); return; }
      contours(lab.L, c.id, c, w, h).forEach(function(ct) { res.edges = res.edges.concat(outline(ct, s, w, h)); });
    });
    return res;
  }

  function detect(image, pxPerMm) {
    var img = { data: image.data, width: image.width, height: image.height, s: pxPerMm };
    img.light = lightField(img);
    var black = linesIn(maskOf(img, function(r, g, b, white) {
      var hi = r > g ? (r > b ? r : b) : (g > b ? g : b), lo = r < g ? (r < b ? r : b) : (g < b ? g : b);
      return hi < white * 0.29 && hi - lo < white * 0.14;
    }), img);
    var centres = black.centres, edges = black.edges, ink = black.ink;

    // Coloured stop bars: the stem runs on to the bar's middle, as it does
    // at a black one
    var bars = [];
    black.ends.forEach(function(e) {
      if (!e.line || !ink.inside(e.p)) return;
      var b = colourBar(ink, e);
      if (!b) return;
      e.used = true;
      // The very point object, so everything meeting there follows
      e.p.x = b.mid.x; e.p.y = b.mid.y;
      centres.push({ type: 'line', a: b.b, b: e.p, width: b.width, colour: b.colour });
      centres.push({ type: 'line', a: e.p, b: b.a, width: b.width, colour: b.colour });
      bars.push(b);
      for (var i = 0; i < 4; i++) edges.push({ type: 'line', a: b.box[i], b: b.box[(i + 1) % 4] });
    });
    centres = centres.concat(bridges(ink, black.ends));

    // Coloured lines (Future Engineers' orange and blue): only with white
    // down both sides, or every stripe of artwork would qualify
    ['orange', 'blue'].forEach(function(name) {
      var res = linesIn(maskOf(img, function(r, g, b) {
        if (name === 'orange' ? r < 150 || b > r * 0.6 || g > r * 0.75 : b < 90 || r > b * 0.6) return false;
        return hueName({ r: r, g: g, b: b }) === name;
      }), img, function(t) {
        // The long straights; whatever artwork they run into is left behind,
        // and then the outline has to be made from the width
        var keep = t.segs.filter(function(g) {
          return g.type === 'line' && g.m.both > 0.85 && g.width < 32 && dist(g.a, g.b) > 200;
        });
        if (keep.length && keep.length < t.segs.length) t.edges = keep.reduce(function(out, g) {
          var u = unit(g.b.x - g.a.x, g.b.y - g.a.y), k = g.width / 2, nx = -u.y * k, ny = u.x * k;
          var q = [{ x: g.a.x + nx, y: g.a.y + ny }, { x: g.b.x + nx, y: g.b.y + ny },
                   { x: g.b.x - nx, y: g.b.y - ny }, { x: g.a.x - nx, y: g.a.y - ny }];
          return out.concat(q.map(function(c, i) { return { type: 'line', a: c, b: q[(i + 1) % 4] }; }));
        }, []);
        t.segs = keep;
        return keep.length > 0;
      });
      res.centres.forEach(function(c) { c.colour = name; });
      centres = centres.concat(res.centres); edges = edges.concat(res.edges);
    });

    // Out of mm, one object per place so joined pieces stay joined
    var places = [];
    function place(p) {
      for (var i = 0; i < places.length; i++) if (hyp(places[i].mx, places[i].my, p.x, p.y) < 0.4) return places[i];
      var q = { mx: p.x, my: p.y, x: p.x * pxPerMm, y: p.y * pxPerMm };
      places.push(q);
      return q;
    }
    function done(list) {
      places = [];
      return list.map(function(g) {
        var o = { type: g.type, a: place(g.a), b: place(g.b) };
        // Ends moved to shared places: an arc's legs must still be equal
        if (g.type === 'arc') o.v = trueArc({ a: o.a, v: { x: g.v.x * pxPerMm, y: g.v.y * pxPerMm }, b: o.b }).v;
        ['width', 'colour', 'bridge', 'noWhite'].forEach(function(k) { if (g[k] !== undefined) o[k] = g[k]; });
        return o;
      }).filter(function(g) { return g.a !== g.b; });
    }
    return { centres: done(centres), edges: done(edges) };
  }

  return { detect: detect, MM: MM, segPoints: segPoints };
};
RP.LineDetect = RP.lineDetectFactory();
