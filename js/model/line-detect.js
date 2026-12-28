/* ========================================================================
   line-detect.js - Find the mat's printed black lines in the photo.

   A pure function, pixels in, segments out (no canvas, no DOM), so it runs
   and is tested in node on small synthetic images:

     RP.detectLines({ data, width, height }, opts) -> { segments, stats }
       data: RGBA bytes. segments: [{ x1, y1, x2, y2, width }] in the
       image's own pixels (the caller scales them to project coordinates).

     RP.detectLinesSteps(...)  the same as a generator that yields between
       stages, so the page can stay responsive (RP.detectLinesAsync).

   Stages:
     1. dark mask - every channel dark (black ink; dark blue or green areas
        are not). opts.darkness is the cutoff, 0-255.
     2. drop small blobs - text, logos, specks (by their bounding box).
     3. thin to 1 px centrelines (Zhang-Suen), and a distance map for the
        line's width: one thick line gives ONE centreline, not two edges.
     4. trace the centrelines into paths between ends and junctions; short
        spurs off a junction are dropped.
     5. straighten each path (Douglas-Peucker). A path that stays curvy is
        skipped (counted), not returned as a chain of tiny lines.
     6. merge collinear pieces across short gaps (glare, folds, objects on
        the mat), but not across long ones, which are printed gaps.
     7. drop the image border (the mat's edge, or the photo's).
   Ends that meet at a junction get the same coordinates, so they join.
   Angles are never snapped to 0 / 90 degrees.
   ======================================================================== */
var RP = window.RP || {};

RP.LINE_DETECT_DEFAULTS = {
  darkness: 90,        // a channel above this is not black ink (0-255)
  minBlob: 40,         // px: blobs smaller than this across are dropped
  minLength: 25,       // px: shorter segments are dropped
  maxGap: 30,          // px: collinear pieces this far apart are joined
  straightTol: 1.5,    // px: how far a path may wander from its segment
  border: 6            // px: segments hugging the image edge are dropped
};

RP.detectLines = function(img, opts) {
  var it = RP.detectLinesSteps(img, opts), r;
  do { r = it.next(); } while (!r.done);
  return r.value;
};

// The same, yielding to the page between stages. Resolves to the result.
RP.detectLinesAsync = function(img, opts, onStage) {
  return new Promise(function(resolve, reject) {
    var it = RP.detectLinesSteps(img, opts);
    function step() {
      try {
        var r = it.next();
        if (r.done) { resolve(r.value); return; }
        if (onStage) onStage(r.value);
        setTimeout(step, 0);
      } catch (e) { reject(e); }
    }
    step();
  });
};

RP.detectLinesSteps = function* (img, opts) {
  var o = {}, k;
  for (k in RP.LINE_DETECT_DEFAULTS) o[k] = RP.LINE_DETECT_DEFAULTS[k];
  for (k in (opts || {})) if (opts[k] != null) o[k] = opts[k];
  var W = img.width, H = img.height, N = W * H, d = img.data, i, x, y;

  // ---- 1. dark mask ----
  var mask = new Uint8Array(N);
  for (i = 0; i < N; i++) {
    var p = i * 4;
    if (d[p] <= o.darkness && d[p + 1] <= o.darkness && d[p + 2] <= o.darkness && d[p + 3] > 127) mask[i] = 1;
  }
  // the outermost pixel ring is never ink (keeps neighbour lookups simple)
  for (x = 0; x < W; x++) { mask[x] = 0; mask[(H - 1) * W + x] = 0; }
  for (y = 0; y < H; y++) { mask[y * W] = 0; mask[y * W + W - 1] = 0; }
  yield 'mask';

  // ---- 2. drop small blobs ----
  var label = new Int32Array(N), stack = new Int32Array(N), blobs = 0, dropped = 0;
  for (i = 0; i < N; i++) {
    if (!mask[i] || label[i]) continue;
    blobs++;
    var sp = 0, minx = W, maxx = 0, miny = H, maxy = 0, members = [];
    stack[sp++] = i; label[i] = blobs;
    while (sp) {
      var c = stack[--sp]; members.push(c);
      var cx = c % W, cy = (c - cx) / W;
      if (cx < minx) minx = cx; if (cx > maxx) maxx = cx;
      if (cy < miny) miny = cy; if (cy > maxy) maxy = cy;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        var nb = c + dy * W + dx;
        if (mask[nb] && !label[nb]) { label[nb] = blobs; stack[sp++] = nb; }
      }
    }
    if (Math.max(maxx - minx, maxy - miny) < o.minBlob) {
      for (var m = 0; m < members.length; m++) mask[members[m]] = 0;
      dropped++;
    }
  }
  label = null;
  yield 'blobs';

  // ---- 3a. distance to the background (chamfer 3-4), for widths ----
  var dist = new Uint16Array(N), BIG = 65000;
  for (i = 0; i < N; i++) dist[i] = mask[i] ? BIG : 0;
  for (y = 1; y < H - 1; y++) for (x = 1; x < W - 1; x++) {
    i = y * W + x; if (!dist[i]) continue;
    var v = dist[i];
    v = Math.min(v, dist[i - 1] + 3, dist[i - W] + 3, dist[i - W - 1] + 4, dist[i - W + 1] + 4);
    dist[i] = v;
  }
  for (y = H - 2; y > 0; y--) for (x = W - 2; x > 0; x--) {
    i = y * W + x; if (!dist[i]) continue;
    var v2 = dist[i];
    v2 = Math.min(v2, dist[i + 1] + 3, dist[i + W] + 3, dist[i + W + 1] + 4, dist[i + W - 1] + 4);
    dist[i] = v2;
  }
  yield 'distance';

  // ---- 3b. thin (Zhang-Suen) ----
  var sk = mask;   // thinned in place
  var live = [];
  for (i = 0; i < N; i++) if (sk[i]) live.push(i);
  var changed = true, del = [];
  function nbrs(c) {
    // P2..P9 clockwise from north
    return [sk[c - W], sk[c - W + 1], sk[c + 1], sk[c + W + 1], sk[c + W], sk[c + W - 1], sk[c - 1], sk[c - W - 1]];
  }
  while (changed) {
    changed = false;
    for (var pass = 0; pass < 2; pass++) {
      del.length = 0;
      for (var li = 0; li < live.length; li++) {
        var q = live[li];
        if (!sk[q]) continue;
        var P = nbrs(q), B = 0, A = 0;
        for (var t = 0; t < 8; t++) { B += P[t]; if (!P[t] && P[(t + 1) % 8]) A++; }
        if (B < 2 || B > 6 || A !== 1) continue;
        if (pass === 0 ? (P[0] * P[2] * P[4] || P[2] * P[4] * P[6]) : (P[0] * P[2] * P[6] || P[0] * P[4] * P[6])) continue;
        del.push(q);
      }
      for (var di = 0; di < del.length; di++) sk[del[di]] = 0;
      if (del.length) changed = true;
    }
    live = live.filter(function(c) { return sk[c]; });
  }
  // Zhang-Suen can leave a line two pixels thick (even widths especially),
  // which would read as a junction every other pixel. Thin those to one: a
  // pixel in a full 2x2 block goes if that can't disconnect anything (one
  // branch around it) and it isn't an end.
  function inBlock(c) {
    return (sk[c + 1] && sk[c + W] && sk[c + W + 1]) || (sk[c - 1] && sk[c + W] && sk[c + W - 1]) ||
           (sk[c + 1] && sk[c - W] && sk[c - W + 1]) || (sk[c - 1] && sk[c - W] && sk[c - W - 1]);
  }
  changed = true;
  while (changed) {
    changed = false;
    for (var lj = 0; lj < live.length; lj++) {
      var qb = live[lj];
      if (!sk[qb] || !inBlock(qb)) continue;
      var Pb = nbrs(qb), Bb = 0, Ab = 0;
      for (var tb = 0; tb < 8; tb++) { Bb += Pb[tb]; if (!Pb[tb] && Pb[(tb + 1) % 8]) Ab++; }
      if (Ab === 1 && Bb >= 2 && Bb <= 6) { sk[qb] = 0; changed = true; }
    }
    live = live.filter(function(c) { return sk[c]; });
  }
  yield 'thin';

  // ---- 4. trace paths between nodes ----
  var OFF = [-W - 1, -W, -W + 1, -1, 1, W - 1, W, W + 1];
  // Branches leaving a pixel: the 0->1 steps round its 8 neighbours (the
  // crossing number), not the neighbour count - a thinned staircase has
  // pixels with 3 neighbours that are still mid-line, not junctions
  function degree(c) {
    var P2 = nbrs(c), n = 0, any = 0;
    for (var t = 0; t < 8; t++) { any += P2[t]; if (!P2[t] && P2[(t + 1) % 8]) n++; }
    return any === 0 ? 0 : (n === 0 ? 2 : n);
  }
  var deg = new Uint8Array(N), nodeOf = new Int32Array(N).fill(-1), nodes = [];
  for (var s = 0; s < live.length; s++) deg[live[s]] = degree(live[s]);
  // node pixels (ends: 1, junctions: 3+) in touching clusters = one node
  for (s = 0; s < live.length; s++) {
    var c0 = live[s];
    if (deg[c0] === 2 || nodeOf[c0] >= 0) continue;
    var id = nodes.length, px = [c0], sx = 0, sy = 0, pend = [c0];
    nodeOf[c0] = id;
    while (pend.length) {
      var c1 = pend.pop();
      for (var t2 = 0; t2 < 8; t2++) {
        var n2 = c1 + OFF[t2];
        if (sk[n2] && deg[n2] !== 2 && nodeOf[n2] < 0) { nodeOf[n2] = id; px.push(n2); pend.push(n2); }
      }
    }
    for (var pi = 0; pi < px.length; pi++) { sx += px[pi] % W; sy += (px[pi] - px[pi] % W) / W; }
    nodes.push({ x: sx / px.length + 0.5, y: sy / px.length + 0.5, end: px.length === 1 && deg[c0] === 1, edges: 0 });
  }
  var visited = new Uint8Array(N), paths = [];
  // Walk from a node along the centreline to the next node (or a dead end).
  // Never to a pixel next to the one just left (that would cut back across
  // a corner, onto another branch of the junction); straight steps before
  // diagonal ones; a node ends it as soon as it is in reach.
  var ORTHO = [1, 3, 4, 6], DIAG = [0, 2, 5, 7];
  function adj(a3, b3) { var ax = a3 % W, bx = b3 % W; return Math.abs(ax - bx) <= 1 && Math.abs((a3 - ax) / W - (b3 - bx) / W) <= 1; }
  function walk(fromNode, start, from) {
    var pts = [], prev = from, cur = start;
    while (true) {
      if (nodeOf[cur] >= 0) return { a: fromNode, b: nodeOf[cur], pts: pts };
      visited[cur] = 1;
      pts.push(cur);
      var next = -1, nodeNext = -1, order = ORTHO.concat(DIAG);
      for (var t3 = 0; t3 < 8; t3++) {
        var n3 = cur + OFF[order[t3]];
        if (!sk[n3] || n3 === prev || visited[n3]) continue;
        if (nodeOf[n3] >= 0) {
          if (nodeOf[n3] === fromNode && pts.length < 2) continue;      // straight back
          if (nodeNext < 0) nodeNext = n3;
          continue;
        }
        if (prev >= 0 && adj(n3, prev)) continue;                       // cutting a corner
        if (next < 0) next = n3;
      }
      if (nodeNext >= 0) next = nodeNext;
      if (next < 0) return { a: fromNode, b: -1, pts: pts };
      prev = cur; cur = next;
    }
  }
  for (s = 0; s < live.length; s++) {
    var cn = live[s];
    if (nodeOf[cn] < 0) continue;
    for (var t4 = 0; t4 < 8; t4++) {
      var st = cn + OFF[t4];
      if (sk[st] && nodeOf[st] < 0 && !visited[st]) paths.push(walk(nodeOf[cn], st, cn));
    }
  }
  // rings with no node at all: only from a pixel nothing traced passes by
  // (a staircase corner left over beside a traced path is not a ring)
  for (s = 0; s < live.length; s++) {
    var cr = live[s];
    if (visited[cr] || nodeOf[cr] >= 0) continue;
    var nearTraced = false;
    for (var t6 = 0; t6 < 8; t6++) if (visited[cr + OFF[t6]] || nodeOf[cr + OFF[t6]] >= 0) nearTraced = true;
    if (nearTraced) continue;
    var rid = nodes.length, rx = cr % W;
    nodes.push({ x: rx + 0.5, y: (cr - rx) / W + 0.5, end: false, edges: 0 });
    nodeOf[cr] = rid;
    for (var t5 = 0; t5 < 8; t5++) {
      var st2 = cr + OFF[t5];
      if (sk[st2] && nodeOf[st2] < 0 && !visited[st2]) { paths.push(walk(rid, st2, cr)); break; }
    }
  }
  paths.forEach(function(pa) { nodes[pa.a].edges++; if (pa.b >= 0) nodes[pa.b].edges++; });
  yield 'trace';

  // widths along a path, in px (chamfer units / 3, both sides)
  function pathWidth(pts) {
    if (!pts.length) return 1;
    var sum = 0; for (var q2 = 0; q2 < pts.length; q2++) sum += dist[pts[q2]];
    return Math.max(1, 2 * sum / pts.length / 3);
  }

  // ---- 5. straighten ----
  function simplify(P, tol) {
    if (P.length < 3) return P.slice();
    var keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1;
    var st3 = [[0, P.length - 1]];
    while (st3.length) {
      var se = st3.pop(), a = P[se[0]], b = P[se[1]], best = -1, bi = -1;
      var dx2 = b.x - a.x, dy2 = b.y - a.y, L = Math.hypot(dx2, dy2) || 1;
      for (var q3 = se[0] + 1; q3 < se[1]; q3++) {
        var dd = Math.abs((P[q3].x - a.x) * dy2 - (P[q3].y - a.y) * dx2) / L;
        if (dd > best) { best = dd; bi = q3; }
      }
      if (best > tol) { keep[bi] = 1; st3.push([se[0], bi], [bi, se[1]]); }
    }
    return P.filter(function(_, q4) { return keep[q4]; });
  }
  var segs = [], curves = 0, spurs = 0;
  paths.forEach(function(pa) {
    var w = pathWidth(pa.pts);
    var A = nodes[pa.a], Bn = pa.b >= 0 ? nodes[pa.b] : null;
    var pts = [{ x: A.x, y: A.y }];
    pa.pts.forEach(function(c) { var px2 = c % W; pts.push({ x: px2 + 0.5, y: (c - px2) / W + 0.5 }); });
    if (Bn) pts.push({ x: Bn.x, y: Bn.y });
    var len = 0; for (var q5 = 1; q5 < pts.length; q5++) len += Math.hypot(pts[q5].x - pts[q5 - 1].x, pts[q5].y - pts[q5 - 1].y);
    // a short stub off a junction that dies out: thinning noise
    var deadEnd = !Bn || Bn.end || A.end;
    var atJunction = (A.edges >= 3) || (Bn && Bn.edges >= 3);
    if (deadEnd && atJunction && len < Math.max(2.5 * w, 6)) { spurs++; return; }
    var simple = simplify(pts, Math.max(o.straightTol, w * 0.25));
    // a wobble in the centreline can split a straight run in two: points
    // where it hardly turns (under 4 degrees) go
    for (var q0 = simple.length - 2; q0 >= 1; q0--) {
      var a0 = simple[q0 - 1], m0 = simple[q0], b0 = simple[q0 + 1];
      var t0 = Math.atan2((m0.x - a0.x) * (b0.y - m0.y) - (m0.y - a0.y) * (b0.x - m0.x),
                          (m0.x - a0.x) * (b0.x - m0.x) + (m0.y - a0.y) * (b0.y - m0.y));
      if (Math.abs(t0) < 4 * Math.PI / 180) simple.splice(q0, 1);
    }
    var pieces = [];
    for (var q6 = 1; q6 < simple.length; q6++) {
      var p0 = simple[q6 - 1], p1 = simple[q6];
      pieces.push({ x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y, width: w, endA: q6 === 1 ? pa.a : -1, endB: q6 === simple.length - 1 ? pa.b : -1 });
    }
    // A curve straightens into a polygon: three or more pieces, each bend
    // small and all the same way. Skipped (the sketch draws curves as
    // curves), not returned as a chain of short lines. A real corner is one
    // sharp turn, and stays.
    if (pieces.length >= 3) {
      var sign = 0, gentle = true;
      for (var q9 = 1; q9 < pieces.length && gentle; q9++) {
        var u1 = pieces[q9 - 1], u2 = pieces[q9];
        var ang = Math.atan2((u1.x2 - u1.x1) * (u2.y2 - u2.y1) - (u1.y2 - u1.y1) * (u2.x2 - u2.x1),
                             (u1.x2 - u1.x1) * (u2.x2 - u2.x1) + (u1.y2 - u1.y1) * (u2.y2 - u2.y1));
        if (Math.abs(ang) > 45 * Math.PI / 180 || (sign && Math.sign(ang) !== sign)) gentle = false;
        sign = Math.sign(ang) || sign;
      }
      if (gentle) { curves++; return; }
    }
    pieces.forEach(function(s3) { segs.push(s3); });
  });
  yield 'straighten';

  // ---- 6. merge collinear pieces across short gaps (free ends only) ----
  function dirOf(s4) { var L2 = Math.hypot(s4.x2 - s4.x1, s4.y2 - s4.y1) || 1; return { x: (s4.x2 - s4.x1) / L2, y: (s4.y2 - s4.y1) / L2, L: L2 }; }
  // How many pieces still end at each node, now that spurs are gone: a
  // junction left with two is just a point on a line (where a spur was)
  var endsAt = {};
  segs.forEach(function(s9) { [s9.endA, s9.endB].forEach(function(n9) { if (n9 >= 0) endsAt[n9] = (endsAt[n9] || 0) + 1; }); });
  function freeEnd(s5, which) {
    var nid = which ? s5.endB : s5.endA;
    return nid >= 0 && nodes[nid] && (nodes[nid].end || endsAt[nid] === 2);
  }
  var merged = true, merges = 0;
  while (merged) {
    merged = false;
    outer:
    for (var a1 = 0; a1 < segs.length; a1++) {
      for (var b1 = a1 + 1; b1 < segs.length; b1++) {
        var S1 = segs[a1], S2 = segs[b1], d1 = dirOf(S1), d2 = dirOf(S2);
        if (Math.abs(d1.x * d2.y - d1.y * d2.x) > 0.07) continue;         // ~4 degrees
        var wTol = Math.max(S1.width, S2.width);
        // the closest pair of ends, both free
        var best2 = null;
        [[1, 0], [1, 1], [0, 0], [0, 1]].forEach(function(e) {
          var ax = e[0] ? S1.x2 : S1.x1, ay = e[0] ? S1.y2 : S1.y1, bx = e[1] ? S2.x2 : S2.x1, by = e[1] ? S2.y2 : S2.y1;
          var g = Math.hypot(bx - ax, by - ay);
          if (!best2 || g < best2.g) best2 = { g: g, e: e, ax: ax, ay: ay, bx: bx, by: by };
        });
        if (best2.g > o.maxGap || !freeEnd(S1, best2.e[0]) || !freeEnd(S2, best2.e[1])) continue;
        // and in line: the gap runs along them, not across
        var off = Math.abs((best2.bx - best2.ax) * d1.y - (best2.by - best2.ay) * d1.x);
        if (off > Math.max(wTol * 0.75, 2)) continue;
        var keepA = best2.e[0] ? { x: S1.x1, y: S1.y1, n: S1.endA } : { x: S1.x2, y: S1.y2, n: S1.endB };
        var keepB = best2.e[1] ? { x: S2.x1, y: S2.y1, n: S2.endA } : { x: S2.x2, y: S2.y2, n: S2.endB };
        var L1 = d1.L, Lb = d2.L;
        segs[a1] = { x1: keepA.x, y1: keepA.y, x2: keepB.x, y2: keepB.y, width: (S1.width * L1 + S2.width * Lb) / (L1 + Lb), endA: keepA.n, endB: keepB.n };
        segs.splice(b1, 1);
        merges++; merged = true;
        break outer;
      }
    }
  }
  yield 'merge';

  // ---- 6b. ends that meet: one point ----
  // Thinning can leave a junction as two or three small clusters a few px
  // apart. Ends within a line's width of each other become their average,
  // and a stub left joining them (now zero length) goes.
  var E = [];
  segs.forEach(function(s7, si) { E.push({ s: si, w: 0, x: s7.x1, y: s7.y1, r: s7.width }); E.push({ s: si, w: 1, x: s7.x2, y: s7.y2, r: s7.width }); });
  var par = E.map(function(_, q7) { return q7; });
  function fd(a2) { while (par[a2] !== a2) a2 = par[a2] = par[par[a2]]; return a2; }
  for (var e1 = 0; e1 < E.length; e1++) for (var e2 = e1 + 1; e2 < E.length; e2++) {
    if (E[e1].s === E[e2].s) continue;
    if (Math.hypot(E[e1].x - E[e2].x, E[e1].y - E[e2].y) <= Math.max(E[e1].r, E[e2].r)) par[fd(e1)] = fd(e2);
  }
  var groupsE = {};
  E.forEach(function(en, q8) { var r2 = fd(q8); (groupsE[r2] = groupsE[r2] || []).push(en); });
  Object.keys(groupsE).forEach(function(g2) {
    var gg = groupsE[g2]; if (gg.length < 2) return;
    var mx = 0, my = 0; gg.forEach(function(en) { mx += en.x; my += en.y; });
    mx /= gg.length; my /= gg.length;
    gg.forEach(function(en) { if (en.w) { segs[en.s].x2 = mx; segs[en.s].y2 = my; } else { segs[en.s].x1 = mx; segs[en.s].y1 = my; } });
  });
  segs = segs.filter(function(s8) { return Math.hypot(s8.x2 - s8.x1, s8.y2 - s8.y1) > 1e-6; });

  // ---- 7. length and border ----
  var out = [], border = 0, short = 0;
  segs.forEach(function(s6) {
    var L3 = Math.hypot(s6.x2 - s6.x1, s6.y2 - s6.y1);
    if (L3 < o.minLength) { short++; return; }
    var b2 = o.border;
    var hug = (s6.x1 < b2 && s6.x2 < b2) || (s6.x1 > W - b2 && s6.x2 > W - b2) ||
              (s6.y1 < b2 && s6.y2 < b2) || (s6.y1 > H - b2 && s6.y2 > H - b2);
    if (hug) { border++; return; }
    out.push({ x1: s6.x1, y1: s6.y1, x2: s6.x2, y2: s6.y2, width: Math.round(s6.width * 10) / 10 });
  });
  return { segments: out, stats: { blobs: blobs, droppedBlobs: dropped, paths: paths.length, spurs: spurs,
                                   curves: curves, merges: merges, short: short, border: border } };
};
