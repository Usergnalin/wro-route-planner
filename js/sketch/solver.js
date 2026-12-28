/* ========================================================================
   solver.js - Levenberg-Marquardt constraint solver.

   Assembles the residual vector r and Jacobian J from the sketch's
   constraints (and any entity-contributed equations), then iterates

       (JᵀJ + λ·diag(JᵀJ)) Δ = −Jᵀr

   Systems are small, so the normal equations plus a dense solve are both
   fast enough and far simpler than a sparse factorisation.
   ======================================================================== */
var RP = window.RP || {};

RP.Sketch = RP.Sketch || {};

// How many damped retries one LM iteration may try before giving up on
// finding a downhill step. Each retry costs a full O(n³) factorisation and
// damping only shrinks the step, so a step the first few cannot find, more
// of them cannot either. See the retry loop for the full reasoning.
RP.Sketch.MAX_LM_RETRIES = 16;
// From this many free parameters up, each step solves with the sparse LDLᵀ
// (RP.LinAlg.sparseSolve) instead of dense elimination.
RP.Sketch.SPARSE_MIN = 80;
RP.Sketch.LM_LAMBDA0 = 1e-12;
RP.Sketch.LM_LAMBDA_UP = 10;

// Ordered list of equation blocks: every constraint, then every entity
// that contributes its own equations (curves), then any SOFT
// rows the caller passed in (see dragPoint). A soft row is
// { eqs, residual(g, obj, r, row), jacobian(g, obj, J, row) } and is only
// ever used for a shaping pass that an exact solve then follows.
RP.Sketch.buildPlan = function(sk, soft) {
  var items = [];
  var m = 0;
  var i, def;

  var cids = RP.Sketch.constraintIds(sk);
  for (i = 0; i < cids.length; i++) {
    var c = sk.constraints[cids[i]];
    def = RP.Sketch.constraintDefs[c.type];
    if (!def) continue;
    var ranged = !!def.hasValue && RP.Sketch.isRange(c);
    if (ranged) def = RP.Sketch.rangedDef(def);
    items.push({ obj: c, def: def, row: m, eqs: def.equations, weight: def.weight, ranged: ranged });
    m += def.equations;
  }

  var eids = RP.Sketch.entityIds(sk);
  for (i = 0; i < eids.length; i++) {
    var e = sk.entities[eids[i]];
    def = RP.Sketch.entityDefs[e.type];
    if (!def) continue;
    // A curve's count depends on how many corner points it has
    var neq = typeof def.equations === 'function' ? def.equations(e) : def.equations;
    items.push({ obj: e, def: def, row: m, eqs: neq, weight: def.weight });
    m += neq;
  }

  if (soft) {
    for (i = 0; i < soft.length; i++) {
      items.push({ obj: soft[i], def: soft[i], row: m, eqs: soft[i].eqs, weight: 'position' });
      m += soft[i].eqs;
    }
  }

  var ranges = 0;
  for (i = 0; i < items.length; i++) if (items[i].ranged) ranges += items[i].eqs;
  return { items: items, m: m, ranges: ranges };
};

// ---- ranges -----------------------------------------------------------
// A constraint with a value can instead hold it within a RANGE: c.min
// and / or c.max (same units as c.value; either may be absent for "at
// least" / "at most"). c.value is kept for switching back.
//
// Its row is zero anywhere inside the range and pushes back only outside
// it, by how far outside - the constraint's own residual measured against
// the nearer limit, so the same maths serves every kind of value (lengths,
// distances to lines, angles - wrapped about the middle of the range -
// curve radii). Inside the range it removes no freedom: geometry stays
// wherever it is put, and dragging moves freely up to a limit and then
// slides along it.
RP.Sketch.isRange = function(c) {
  return !!c && ((c.min != null && isFinite(c.min)) || (c.max != null && isFinite(c.max)));
};
RP.Sketch.RANGE_SLACK = 1e-9;    // inside by this much counts as inside
var rangedDefs = {};
RP.Sketch.rangedDef = function(base) {
  var key = base.label + '|' + base.weight;
  if (rangedDefs[key] && rangedDefs[key].base === base) return rangedDefs[key];
  // How far outside the range the value is: 0 inside, signed outside.
  function outside(g, c) {
    var lo = (c.min != null && isFinite(c.min)) ? c.min : null;
    var hi = (c.max != null && isFinite(c.max)) ? c.max : null;
    var ref = (lo != null && hi != null) ? (lo + hi) / 2 : (lo != null ? lo : hi);
    var saved = c.value, tmp = [0];
    c.value = ref;
    base.residual(g, c, tmp, 0);
    c.value = saved;
    var d = tmp[0], slack = RP.Sketch.RANGE_SLACK * (1 + Math.abs(ref));
    if (lo != null && hi != null) {
      var half = (hi - lo) / 2;
      if (Math.abs(d) <= half + slack) return 0;
      return d > 0 ? d - half : d + half;
    }
    if (lo != null) return d < -slack ? d : 0;
    return d > slack ? d : 0;
  }
  var def = {
    base: base, label: base.label, glyph: base.glyph, hasValue: true,
    equations: base.equations, weight: base.weight,
    residual: function(g, c, r, row) { r[row] = outside(g, c); },
    jacobian: function(g, c, J, row) {
      if (outside(g, c) !== 0) base.jacobian(g, c, J, row);
    }
  };
  rangedDefs[key] = def;
  return def;
};

// A range clamped at one of its limits: for the rest of this solve it is
// an equation holding the value AT that limit (the constraint's own row,
// with the limit as its value).
function clampedDef(base, limit) {
  return {
    base: base, label: base.label, glyph: base.glyph, hasValue: true,
    equations: base.equations, weight: base.weight, limit: limit,
    residual: function(g, c, r, row) {
      var saved = c.value;
      c.value = limit;
      base.residual(g, c, r, row);
      c.value = saved;
    },
    jacobian: function(g, c, J, row) { base.jacobian(g, c, J, row); }
  };
}

// Clamp every range in the plan that is outside its limits at the
// parameters `g` sees, at the limit it is past. -> how many were clamped.
//
// Why: a range's row is zero inside and grows outside, and the solver's
// linear model cannot see that coming - it proposes a step that carries a
// range past its limit, the step is rejected, the damping grows, and the
// solve crawls to a stop short of the answer (a drag then gives up and
// the point sticks). Held as an equation at the limit instead, the same
// solve converges like any other. Plans are built afresh for every solve,
// so the next one - the next mouse move - starts with every range free
// again, and dragging back inside just works.
function clampViolated(plan, g, threshold) {
  var n = 0, tmp = [0];
  for (var k = 0; k < plan.items.length; k++) {
    var it = plan.items[k];
    if (!it.ranged || it.clamped) continue;
    tmp[0] = 0;
    it.def.residual(g, it.obj, tmp, 0);
    if (Math.abs(tmp[0]) <= threshold) continue;
    var c = it.obj, lo = (c.min != null && isFinite(c.min)) ? c.min : null;
    var hi = (c.max != null && isFinite(c.max)) ? c.max : null;
    var limit = tmp[0] > 0 ? (hi != null ? hi : lo) : (lo != null ? lo : hi);
    it.def = clampedDef(it.def.base, limit);
    it.clamped = true;
    n++;
  }
  return n;
}

// Fill r (and optionally J) at the parameter values visible through `g`.
// Angular rows are scaled by wAngle so radians and pixels are comparable.
function assemble(plan, g, r, J, n, wAngle, withJ) {
  var i, j, k, q;
  for (i = 0; i < plan.m; i++) {
    r[i] = 0;
    if (withJ) {
      var Jz = J[i];
      for (j = 0; j < n; j++) Jz[j] = 0;
    }
  }
  for (k = 0; k < plan.items.length; k++) {
    var it = plan.items[k];
    it.def.residual(g, it.obj, r, it.row);
    if (withJ) it.def.jacobian(g, it.obj, J, it.row);
    if (it.weight === 'angle') {
      for (q = 0; q < it.eqs; q++) {
        var row = it.row + q;
        r[row] *= wAngle;
        if (withJ) {
          var Jr = J[row];
          for (j = 0; j < n; j++) Jr[j] *= wAngle;
        }
      }
    }
  }
}

// Solve the sketch in place.
//
//   opts.fixedPoints  point ids held constant (this is how dragging pins
//                     the point under the cursor)
//   opts.maxIter      default 60
//   opts.tol          iteration keeps refining until max|r| is under this,
//                     default 1e-9 — full float precision when the system
//                     can actually reach it
//   opts.conflictTol  looser threshold used only to LABEL the result,
//                     default 1e-6 — see below
//
// Returns { ok, status, dof, rank, residual, iterations, n, m }.
// Parameters are written back to the entities even on failure, so geometry
// follows as far as it can and the UI can colour it as conflicting.
//
// Two separate thresholds on purpose. An EXACTLY-determined cluster (say,
// a curve tangent to a line at a point that is also pinned by
// point_on_line, with its other end coincident to a separately-tangent
// line) has zero slack: any float noise at all, from a save/load
// round-trip or an earlier drag, leaves a residual the iteration can
// never fully zero out. Using one tight tolerance for both "keep
// refining" and "is this a conflict" meant such a sketch — already
// solved to 10 significant figures — was permanently painted red. Now
// the iteration still chases full precision (tol), but only a residual
// past conflictTol gets called a conflict; a genuine contradiction
// (mismatched dimensions, etc.) misses by orders of magnitude more than
// that, so real conflicts are still caught just as reliably.
function solveCore(sk, opts) {
  opts = opts || {};
  var maxIter = opts.maxIter || 60;
  var tol = opts.tol || 1e-9;
  var conflictTol = opts.conflictTol || 1e-6;
  var wAngle = sk.charLength || 100;

  var fixedSet = {};
  if (opts.fixedPoints) {
    for (var fi = 0; fi < opts.fixedPoints.length; fi++) fixedSet[opts.fixedPoints[fi]] = true;
  }

  // Old saves' arcs become curves before anything is solved, whichever
  // way the sketch was loaded (see RP.Sketch.convertArcs).
  if (RP.Sketch.hasArcs(sk)) RP.Sketch.convertArcs(sk);
  var idx = RP.Sketch.buildIndex(sk, fixedSet);
  var n = idx.n;
  var plan = RP.Sketch.buildPlan(sk, opts.soft);
  var m = plan.m;
  var i;

  // Range rows still free (not clamped at a limit): zero rows, not counted
  function freeRanges() {
    var f = 0;
    for (var q = 0; q < plan.items.length; q++) if (plan.items[q].ranged && !plan.items[q].clamped) f += plan.items[q].eqs;
    return f;
  }

  function finish(ok, iterations, resid, rank) {
    var dof = n - rank;
    var status;
    if (n === 0) status = ok ? 'full' : 'conflict';
    else if (!ok) status = 'conflict';
    // A range sitting inside its limits is a zero row: it states nothing
    // yet, so it is not redundant either.
    else if (m - freeRanges() > rank) status = 'redundant';
    else if (dof > 0) status = 'under';
    else status = 'full';
    sk.status = status;
    sk.dof = dof;
    sk.rank = rank;
    sk.residual = resid;
    return {
      ok: ok, status: status, dof: dof, rank: rank,
      residual: resid, iterations: iterations, n: n, m: m
    };
  }

  // Nothing to satisfy — every free parameter is a degree of freedom.
  if (m === 0) return finish(true, 0, 0, 0);

  var params = new Array(n);
  for (i = 0; i < idx.pids.length; i++) {
    var pid = idx.pids[i], base = idx.index[pid], ent = sk.entities[pid];
    params[base] = ent.x;
    params[base + 1] = ent.y;
  }

  // Below this, a step is indistinguishable from float noise at the
  // geometry's own magnitude, so it cannot move the sketch. Derived from
  // the actual coordinates rather than charLength, which is a fixed 100
  // and says nothing about a sketch laid out over a competition mat.
  var coordScale = 1;
  for (i = 0; i < n; i++) {
    var av = Math.abs(params[i]);
    if (av > coordScale) coordScale = av;
  }
  var stepFloor = coordScale * 1e-13;
  // "Solved" is relative to the sketch's size too. A mat-sized sketch runs
  // to ~2e4 px, and near-duplicate constraints (a vertical stub line that
  // is also tangent to a curve: two rows saying the same direction) settle
  // to ~1e-6 px and no further. A fixed 1e-6 px called that a failure, so
  // a drag threw a perfectly good step away and the point stuck. 1e-9 of
  // the sketch's extent is still far below anything visible or real.
  if (!opts.conflictTol) conflictTol = Math.max(conflictTol, coordScale * 1e-9);

  var g = RP.Sketch.makeAccess(sk, idx, params);
  var r = new Array(m);
  var J = RP.LinAlg.zeroMatrix(m, n);
  var clampAt = tol * 10;

  // Ranges already outside their limits start clamped (see clampViolated)
  if (plan.ranges) clampViolated(plan, g, clampAt);
  assemble(plan, g, r, J, n, wAngle, true);

  // Everything pinned: nothing to solve, just report whether it holds.
  if (n === 0) {
    var residFixed = RP.LinAlg.maxAbs(r, m);
    return finish(residFixed < conflictTol, 0, residFixed, 0);
  }

  var f = RP.LinAlg.normSq(r, m);
  var lambda = RP.Sketch.LM_LAMBDA0;
  var iter = 0;
  var residPrev = RP.LinAlg.maxAbs(r, m);
  var ok = residPrev < tol;

  var trial = new Array(n);
  var rTrial = new Array(m);
  var gTrial = RP.Sketch.makeAccess(sk, idx, trial);
  var diag = new Array(n);
  var useSparse = n >= RP.Sketch.SPARSE_MIN, sym = null;

  // Passes: solve; if that pushed a free range past a limit, clamp it
  // there and solve again from where it got to. At most one pass per range.
  for (var pass = 0; ; pass++) {
  for (iter = 0; iter < maxIter && !ok; iter++) {
    var A = null, grad, sp = null;
    if (useSparse) {
      sp = RP.LinAlg.sparseNormal(J, r, m, n);
      grad = sp.g;
      for (i = 0; i < n; i++) diag[i] = sp.diag[i];
      // The ordering is worked out once and kept while it still fits
      if (!sym || !RP.LinAlg.sparseCovers(sym, sp)) sym = RP.LinAlg.cachedSymbolic(symbolicCache(sk), 'lm' + n, sp);
    } else {
      var ne = RP.LinAlg.normalEquations(J, r, m, n);
      A = ne.A; grad = ne.g;
      for (i = 0; i < n; i++) diag[i] = A[i][i];
    }

    var neg = new Array(n);
    for (i = 0; i < n; i++) neg[i] = -grad[i];

    // UNIFORM (Levenberg) damping, scaled to the problem's magnitude.
    //
    // Marquardt's per-parameter damping (lambda * diag) is wrong here:
    // sketches are routinely rank-deficient, and scaling the damping by
    // each parameter's own gradient amplifies the weakly-constrained
    // directions. A single distance constraint on a near-horizontal line
    // would demand a step of r/(4*gy) in y — hundreds of pixels — which
    // breaks the linearisation, gets rejected, and ratchets lambda up
    // until the solve stalls. Uniform damping yields the minimum-norm
    // step, which moves along the gradient as intended.
    var maxDiag = 0;
    for (i = 0; i < n; i++) if (diag[i] > maxDiag) maxDiag = diag[i];
    var dampScale = maxDiag > 1e-12 ? maxDiag : 1;

    // Each retry is a fresh O(n³) factorisation, so the cost of looking for
    // a step that helps is what dominates a big sketch. Two guards keep
    // that bounded without changing which answer we land on:
    //
    //   - a hard retry cap. Damping only ever SHRINKS the step, so once
    //     lambda is large the trial point sits essentially on top of the
    //     current one and f_trial can no longer drop below f. Grinding
    //     lambda all the way to 1e12 (≈30 factorisations) never rescues a
    //     step that the first dozen could not.
    //   - a step-size floor. If the damped step is already negligible
    //     against the geometry's own scale, no larger lambda will make it
    //     meaningful, so stop immediately rather than confirming it 20
    //     more times.
    //
    // Both matter because `tol` is ABSOLUTE while coordinates are not: a
    // mat-sized sketch runs to six figures of pixels, where 1e-9 is below
    // what doubles can represent. Such a sketch is solved as well as it
    // ever will be, yet still entered this loop on every solve and paid
    // full price to rediscover that. It now finds that out in a few
    // factorisations instead of thirty-odd.
    var accepted = false;
    for (var retry = 0; retry < RP.Sketch.MAX_LM_RETRIES; retry++) {
      var dx = null;
      if (sp) {
        dx = RP.LinAlg.sparseSolve(sym, sp, lambda * dampScale, neg);
        if (!dx) A = RP.LinAlg.sparseToDense(sp, 0);   // no safe pivot: dense, as before
      }
      if (!dx) {
        for (i = 0; i < n; i++) {
          A[i][i] = diag[i] + lambda * dampScale;
        }
        dx = RP.LinAlg.luSolve(A, neg, n);
      }
      if (dx) {
        var stepMax = RP.LinAlg.maxAbs(dx, n);
        for (i = 0; i < n; i++) trial[i] = params[i] + dx[i];
        assemble(plan, gTrial, rTrial, null, n, wAngle, false);
        var fT = RP.LinAlg.normSq(rTrial, m);
        if (fT < f) {
          for (i = 0; i < n; i++) params[i] = trial[i];
          f = fT;
          accepted = true;
          break;
        }
        if (stepMax < stepFloor) break;   // damped into the noise; give up
      }
      lambda *= RP.Sketch.LM_LAMBDA_UP;
      if (lambda > 1e12) break;
    }

    if (!accepted) break;

    assemble(plan, g, r, J, n, wAngle, true);
    var resid = RP.LinAlg.maxAbs(r, m);
    ok = resid < tol;

    // Diminishing-returns exit.
    //
    // `tol` is an ABSOLUTE residual, but coordinates are not: a sketch
    // laid out over a competition mat runs to six figures of pixels,
    // where 1e-9 is finer than a double can represent. `ok` therefore
    // never trips and the loop spent its whole iteration budget on every
    // solve. The cost was not subtle — a drag converged to 1.9e-7 in five
    // iterations and then spent twenty-five more taking it to 1.7e-7, for
    // five times the time and no visible difference.
    //
    // So: once the residual is under conflictTol the sketch is solved for
    // every practical purpose (a millionth of a pixel), and we only keep
    // iterating while iterations still earn their keep. Real convergence
    // moves in orders of magnitude per step — 1e-2, 1e-3, 1e-5, 1e-7 —
    // so a step that cannot manage 10% has clearly hit the floor of what
    // this system's conditioning allows, and stopping loses nothing.
    if (!ok && resid < conflictTol && resid > residPrev * 0.9) { iter++; break; }
    // A soft pass can never reach zero — the cursor may be out of reach —
    // so it stops as soon as an iteration buys less than 1%.
    if (opts.soft && resid > residPrev * 0.99) { iter++; break; }
    // A drag asks for something the sketch may simply not allow. Reachable
    // targets converge in a few large steps; one still crawling (under 10%
    // per iteration) is out of reach, and the drag has a better way to
    // handle that than spending the rest of the budget proving it.
    if (opts.giveUp && resid > residPrev * 0.9) { iter++; break; }
    residPrev = resid;
    lambda = Math.max(lambda / 3, 1e-12);
  }

  if (!plan.ranges || pass >= plan.ranges || !clampViolated(plan, g, clampAt)) break;
  assemble(plan, g, r, J, n, wAngle, true);
  f = RP.LinAlg.normSq(r, m);
  residPrev = RP.LinAlg.maxAbs(r, m);
  ok = residPrev < tol;
  lambda = RP.Sketch.LM_LAMBDA0;
  }

  RP.Sketch.writeBack(sk, idx, params);

  var resid = RP.LinAlg.maxAbs(r, m);
  // The rank is a full factorisation — on a mat-sized sketch it costs more
  // than the whole iteration loop — and only labels the result (under,
  // full, redundant). Intermediate passes that another solve follows, and
  // every solve during a drag, skip it: they only need to know whether it
  // worked. The full solve on mouseup labels the sketch properly.
  if (opts.skipRank || opts.soft) {
    var okQ = resid < conflictTol;
    var prev = sk.status;
    sk.status = okQ ? (prev && prev !== 'conflict' ? prev : 'under') : 'conflict';
    sk.residual = resid;
    return { ok: okQ, status: sk.status, dof: sk.dof, rank: sk.rank,
             residual: resid, iterations: iter, n: n, m: m };
  }
  // The rank on the nonzeros only from SPARSE_MIN up (the same answer):
  // the dense one scans all of m x n, which dominates once there are
  // hundreds of points - pinned ones especially, where there is nothing to
  // solve and the rank was the whole cost
  var rankOf = n >= RP.Sketch.SPARSE_MIN ? RP.LinAlg.sparseRank : RP.LinAlg.rank;
  return finish(resid < conflictTol, iter, resid, rankOf(J, m, n));
}

// The solve everyone calls. Shapes are protected here, not only while
// dragging: any solve that has to swing geometry a long way — adding
// `horizontal` to a line drawn steeply tangent to a curve, say — finds that
// shrinking a line is the cheapest way to
// turn it. A line squeezed to nothing has no direction, so the tangent on
// it can no longer be stated and the solve stalls in conflict.
//
// So: solve, and if a line collapsed below DRAG_MIN_LENGTH of what it
// was, start again with the soft floors
// that dragging uses, then settle it exactly. When nothing collapses —
// nearly always — this costs one cheap check after the solve.
RP.Sketch.solve = function(sk, opts) {
  opts = opts || {};
  if (opts.soft || opts.unguarded) return solveCore(sk, opts);
  var before = savePoints(sk);
  // A drag measures collapse against the shape it started with, not the
  // previous mouse event (see dragPoint).
  var lens = opts.shapeRef ? opts.shapeRef.lengths : lineLengths(sk);
  var res = solveCore(sk, opts);
  if (!collapsed(sk, lens)) return res;
  restorePoints(sk, before);
  var shaped = {};
  for (var k in opts) shaped[k] = opts[k];
  shaped.soft = minLengthRows(sk, lens, RP.Sketch.DRAG_SOFT_WEIGHT);
  solveCore(sk, shaped);
  var settled = solveCore(sk, opts);
  // Keep whichever is better; the guard must never make a solve worse.
  if (!settled.ok && res.ok) { restorePoints(sk, before); return solveCore(sk, opts); }
  return settled;
};

function collapsed(sk, lens) {
  var f = RP.Sketch.DRAG_MIN_LENGTH;
  var nowL = lineLengths(sk);
  for (var id in lens) if (nowL[id] != null && nowL[id] < lens[id] * f) return true;
  return false;
}

// ---- dragging ---------------------------------------------------------
//
// Modelled on how FreeCAD drags (Sketch::moveGeometry + planegcs' two
// priority levels): the sketch's own constraints always come first, and
// what the cursor wants is satisfied only as far as they allow.
//
// One drag is a SESSION, from the first move until RP.Sketch.endDrag(): it
// remembers every line's length as the drag began. That memory is what
// stops a free line from being squeezed to nothing. Dragging a curve's end
// towards the far end of the line tangent to it used to shorten that line
// a little on every mouse move — nothing tells the solver the far end may
// move too — until it reached ~1e-7, where its direction is numerically
// meaningless; the solve then stalled there and the sketch stayed red.
//
// Each move is then:
//
//   1. PINNED  the dragged point pinned at the cursor. If that squeezed a
//              line below DRAG_MIN_LENGTH of its length at the start of the
//              drag, RP.Sketch.solve redoes it
//              with soft rows resisting exactly that — zero above the
//              floor, so lines behave as they always did, free ends staying
//              put, until one gets short and its far end is pushed ahead
//              instead of the line collapsing. This is the answer if it
//              solves.
//   3. LAG     the cursor is somewhere the constraints cannot follow, or
//              following it would break a curve in one move. The
//              cursor becomes a soft target too, from where this move
//              started, and an exact solve with nothing pinned settles it.
//              The point gets as close as the sketch allows and the status
//              reported is the sketch's own, never the drag's.
RP.Sketch.DRAG_MIN_LENGTH = 0.1;   // of each line's length when the drag began
RP.Sketch.DRAG_SOFT_WEIGHT = 1;

function lineLengths(sk) {
  var out = {};
  for (var id in sk.entities) {
    var e = sk.entities[id];
    if (!e || e.type !== 'line') continue;
    var a = sk.entities[e.p1], b = sk.entities[e.p2];
    if (a && b) out[id] = Math.hypot(b.x - a.x, b.y - a.y);
  }
  return out;
}

// One-sided: zero above the floor, so it never moves anything that is not
// about to collapse.
function minLengthRows(sk, start, w) {
  var rows = [];
  for (var id in start) {
    var line = sk.entities[id];
    var floor = start[id] * RP.Sketch.DRAG_MIN_LENGTH;
    if (!line || !(floor > 0)) continue;
    rows.push({
      eqs: 1,
      residual: function(line, floor) { return function(g, o, r, row) {
        var L = Math.hypot(g.px(line.p2) - g.px(line.p1), g.py(line.p2) - g.py(line.p1));
        r[row] = L < floor ? w * (floor - L) : 0;
      }; }(line, floor),
      jacobian: function(line, floor) { return function(g, o, J, row) {
        var dx = g.px(line.p2) - g.px(line.p1), dy = g.py(line.p2) - g.py(line.p1);
        var L = Math.hypot(dx, dy);
        if (L >= floor || L < 1e-12) return;
        var ux = -w * dx / L, uy = -w * dy / L;     // d(floor − L)
        var cb = g.cx(line.p2), ca = g.cx(line.p1);
        if (cb >= 0) { J[row][cb] += ux; J[row][cb + 1] += uy; }
        if (ca >= 0) { J[row][ca] -= ux; J[row][ca + 1] -= uy; }
      }; }(line, floor)
    });
  }
  return rows;
}

function cursorRows(pointId, x, y, w) {
  return [{
    eqs: 2,
    residual: function(g, o, r, row) {
      r[row] = w * (g.px(pointId) - x);
      r[row + 1] = w * (g.py(pointId) - y);
    },
    jacobian: function(g, o, J, row) {
      var c = g.cx(pointId);
      if (c >= 0) { J[row][c] += w; J[row + 1][c + 1] += w; }
    }
  }];
}

function savePoints(sk) {
  var out = {};
  for (var id in sk.entities) {
    var e = sk.entities[id];
    if (e && e.type === 'point') out[id] = [e.x, e.y];
  }
  return out;
}
function restorePoints(sk, saved) {
  for (var id in saved) {
    var e = sk.entities[id];
    if (e) { e.x = saved[id][0]; e.y = saved[id][1]; }
  }
}

// Did a curve break, or swing an end round by more than a right angle, in
// one move? A corner point jumping past its end does that, and it folds
// the line tangent there back over the curve - too fast for anything to
// steer back. The end directions come straight off the corner points
// (start -> first corner, last corner -> end), so they exist even while a
// one-corner-point curve passes through straight: dragging its corner
// point across the chord flips which way it turns, which is fine. A
// two-corner-point curve whose halves turn opposite ways is broken.
function curveState(sk) {
  var out = {};
  for (var id in sk.entities) {
    var e = sk.entities[id];
    if (!e || e.type !== 'smooth') continue;
    var ids = RP.Sketch.smoothDefPoints(e), P = ids.map(function(q) { return sk.entities[q]; });
    var a = P[0], v1 = P[1], vn = P[P.length - 2], b = P[P.length - 1];
    if (!a || !v1 || !vn || !b) { out[id] = null; continue; }
    var l0 = Math.hypot(v1.x - a.x, v1.y - a.y), l1 = Math.hypot(b.x - vn.x, b.y - vn.y);
    var broken = l0 < 1e-9 || l1 < 1e-9 ||
                 (ids.length === 4 && !RP.Sketch.smoothGeometry(sk, e));
    out[id] = broken ? null : { h0: Math.atan2(v1.y - a.y, v1.x - a.x), h1: Math.atan2(b.y - vn.y, b.x - vn.x) };
  }
  return out;
}
function curveBroke(sk, before) {
  var now = curveState(sk);
  function swung(a, b) { return Math.cos(a - b) < 0; }
  for (var id in before) {
    var b = before[id], n = now[id];
    if (!b) continue;
    if (!n || swung(n.h0, b.h0) || swung(n.h1, b.h1)) return true;
  }
  return false;
}

// Every point NOT connected to `pointId` through an entity or a
// constraint. Moving a point cannot affect geometry it shares no equation
// with, so a drag freezes all of it and solves only the piece being
// dragged — what FreeCAD's solver does by splitting a sketch into
// independent subsystems. On a mat sketch with ~400 unknowns this is the
// difference between solving all of them on every mouse event and solving
// a handful.
RP.Sketch.pointsOutsideComponent = function(sk, pointId) {
  var parent = {};
  function find(a) {
    while (parent[a] !== undefined && parent[a] !== a) a = parent[a] = (parent[parent[a]] !== undefined ? parent[parent[a]] : parent[a]);
    return a;
  }
  function union(a, b) {
    if (parent[a] === undefined) parent[a] = a;
    if (parent[b] === undefined) parent[b] = b;
    var ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  }
  function pointsOfRef(ref) {
    var e = sk.entities[ref];
    if (!e) return [];
    return e.type === 'point' ? [ref] : RP.Sketch.pointsOf(sk, ref);
  }
  // Locked points are constants: two drawings constrained to the same
  // reference line stay separate components, so dragging one leaves the
  // other alone
  function unionAll(pts) {
    pts = pts.filter(function(p) { return !(sk.entities[p] && sk.entities[p].locked); });
    for (var i = 1; i < pts.length; i++) union(pts[0], pts[i]);
  }
  var id;
  for (id in sk.entities) {
    var e = sk.entities[id];
    if (e.type === 'point') { if (parent[e.id] === undefined) parent[e.id] = e.id; }
    else unionAll(RP.Sketch.pointsOf(sk, e.id));
  }
  for (id in sk.constraints) {
    var c = sk.constraints[id], pts = [];
    for (var r = 0; r < c.refs.length; r++) pts = pts.concat(pointsOfRef(c.refs[r]));
    unionAll(pts);
  }
  var mine = find(pointId), out = [];
  for (id in sk.entities) {
    var p = sk.entities[id];
    if (p.type === 'point' && find(p.id) !== mine) out.push(p.id);
  }
  return out;
};

// Sparse orderings kept with the sketch between solves (not saved: a
// non-enumerable property, so it never reaches JSON or an undo snapshot)
function symbolicCache(sk) {
  if (!sk._sym) Object.defineProperty(sk, '_sym', { value: {}, writable: true, enumerable: false });
  return sk._sym;
}

// Ends the current drag session (mouseup). Harmless to call when none is
// running.
RP.Sketch.endDrag = function(sk) { if (sk) delete sk._drag; };

// Where the dragged point can go: the part of the motion (vx, vy) it can
// make without breaking any constraint, to first order. Minimises
// |dp - v|^2 (plus a whisker of |d params|^2, so free directions take the
// least motion) subject to J d = 0, as one KKT system. Ranges sitting on a
// limit count as equations when `atLimits` (a range only lets go inward,
// and a first-order step cannot tell in from out). -> { dx, dy } or null.
function projectDrag(sk, pointId, frozen, vx, vy, atLimits) {
  var fixedSet = {};
  for (var f = 0; f < frozen.length; f++) fixedSet[frozen[f]] = true;
  var idx = RP.Sketch.buildIndex(sk, fixedSet);
  var col = idx.index[pointId];
  if (col === undefined) return null;
  var plan = RP.Sketch.buildPlan(sk), n = idx.n, i, j, k;
  var params = new Array(n);
  for (i = 0; i < idx.pids.length; i++) {
    var pe = sk.entities[idx.pids[i]], b0 = idx.index[pe.id];
    params[b0] = pe.x; params[b0 + 1] = pe.y;
  }
  var g = RP.Sketch.makeAccess(sk, idx, params);
  var scale = 1;
  for (i = 0; i < n; i++) scale = Math.max(scale, Math.abs(params[i]));
  if (atLimits) {
    // Ranges on a limit become that limit's equation for this projection
    var near = scale * 1e-7, tmp = [0];
    for (k = 0; k < plan.items.length; k++) {
      var it = plan.items[k];
      if (!it.ranged) continue;
      var c = it.obj, base = it.def.base;
      [c.min, c.max].forEach(function(lim) {
        if (it.clamped || lim == null || !isFinite(lim)) return;
        var cd = clampedDef(base, lim);
        tmp[0] = 0; cd.residual(g, c, tmp, 0);
        if (Math.abs(tmp[0]) < near) { it.def = cd; it.clamped = true; }
      });
    }
  }
  var m = plan.m, r = new Array(m), J = RP.LinAlg.zeroMatrix(m, n);
  assemble(plan, g, r, J, n, sk.charLength || 100, true);
  if (n >= RP.Sketch.SPARSE_MIN) {
    var sd = projectDragSparse(sk, J, m, n, col, vx, vy);
    if (sd) return sd;
  }
  var N = n + m, A = RP.LinAlg.zeroMatrix(N, N), rhs = new Array(N);
  for (i = 0; i < N; i++) rhs[i] = 0;
  for (i = 0; i < n; i++) A[i][i] = 1e-9;
  A[col][col] += 1; A[col + 1][col + 1] += 1;
  rhs[col] = vx; rhs[col + 1] = vy;
  for (k = 0; k < m; k++) {
    var Jk = J[k], any = false;
    for (j = 0; j < n; j++) if (Jk[j] !== 0) { A[n + k][j] = Jk[j]; A[j][n + k] = Jk[j]; any = true; }
    // a zero row (a free range) or a duplicate: keep the system solvable
    A[n + k][n + k] = any ? -1e-12 : -1;
  }
  var sol = RP.LinAlg.luSolve(A, rhs, N);
  if (!sol || !isFinite(sol[col]) || !isFinite(sol[col + 1])) return null;
  return { dx: sol[col], dy: sol[col + 1] };
}

// projectDrag's system without the dense solve. Its parameter block is
// diagonal (M: 1 + eps for the dragged point, eps for the rest), so the
// parameters eliminate out, leaving the multipliers:
//   (J M⁻¹ Jᵀ + δ) λ = J M⁻¹ E v,    d = M⁻¹ (E v - Jᵀ λ)
// - positive semidefinite, and as sparse as the constraints, so the sparse
// LDLᵀ solves it, with the dense version's δ = 1e-12. A redundant
// constraint leaves a pivot of rounding noise: that row is dropped (zero
// multiplier), which changes nothing as the system is consistent. Real
// pivots can be small too (8e-14 of their row has been seen), so the cut
// sits just above the noise (3e-15), and if the answer still breaks the
// constraints the dense solve decides. A zero
// row (a free range) gets a full diagonal and so a zero multiplier too.
// δ can't be made relative to the matrix: rows on the dragged point alone
// are ~1e9 smaller than the rest (M⁻¹), and it would swamp them. Only the dragged point's d is needed.
// -> { dx, dy }, or null to fall back to the dense solve.
function projectDragSparse(sk, J, m, n, col, vx, vy) {
  var EPS = 1e-9, i, k, t;
  var minv = function(j) { return (j === col || j === col + 1) ? 1 / (1 + EPS) : 1 / EPS; };
  // J's rows as sparse lists, and which rows touch each parameter
  var rows = new Array(m), byParam = new Array(n);
  for (i = 0; i < n; i++) byParam[i] = [];
  for (k = 0; k < m; k++) {
    var Jk = J[k], ix = [], vs = [];
    for (i = 0; i < n; i++) if (Jk[i] !== 0) { ix.push(i); vs.push(Jk[i]); byParam[i].push(k); }
    rows[k] = { ix: ix, vs: vs };
  }
  var sp = { n: m, diag: new Float64Array(m), off: new Array(m), g: null };
  var rhs = new Array(m), maxD = 0;
  for (k = 0; k < m; k++) {
    var rk = rows[k], o = new Map(), dsum = 0, b = 0;
    for (t = 0; t < rk.ix.length; t++) {
      var j = rk.ix[t], w = rk.vs[t] * minv(j);
      dsum += rk.vs[t] * w;
      if (j === col) b += w * vx;
      if (j === col + 1) b += w * vy;
      var others = byParam[j];
      for (var q = 0; q < others.length; q++) {
        var k2 = others[q];
        if (k2 === k) continue;
        o.set(k2, (o.get(k2) || 0) + w * J[k2][j]);
      }
    }
    sp.diag[k] = dsum;
    sp.off[k] = o;
    rhs[k] = b;
    if (dsum > maxD) maxD = dsum;
  }
  if (maxD === 0) return null;
  for (k = 0; k < m; k++) if (!rows[k].ix.length) sp.diag[k] = maxD;
  var sym = RP.LinAlg.cachedSymbolic(symbolicCache(sk), 'drag' + m, sp);
  var F = RP.LinAlg.sparseFactor(sym, sp, 1e-12, 3e-15);
  if (!F) return null;
  // d from λ, and how far d still breaks the constraints (J d): the
  // M⁻¹ = 1/eps scaling costs digits, so a few rounds of refinement - each
  // only a substitution - win them back
  var lam = RP.LinAlg.sparseSubst(sym, F, rhs), d = new Array(n), res = new Array(m);
  function update() {
    for (var j = 0; j < n; j++) d[j] = 0;
    d[col] = vx; d[col + 1] = vy;
    for (var kk = 0; kk < m; kk++) {
      var rr = rows[kk], lk = lam[kk];
      if (lk) for (var tt = 0; tt < rr.ix.length; tt++) d[rr.ix[tt]] -= rr.vs[tt] * lk;
    }
    for (j = 0; j < n; j++) d[j] *= minv(j);
    for (kk = 0; kk < m; kk++) {
      var rw = rows[kk], acc = 0;
      for (tt = 0; tt < rw.ix.length; tt++) acc += rw.vs[tt] * d[rw.ix[tt]];
      res[kk] = acc;
    }
  }
  update();
  for (var round = 0; round < 3; round++) {
    var corr = RP.LinAlg.sparseSubst(sym, F, res);
    for (k = 0; k < m; k++) lam[k] += corr[k];
    update();
  }
  // Still breaking the constraints: a row dropped as redundant wasn't (see
  // sparseFactor) - the dense solve decides instead
  var jc = 0;
  for (k = 0; k < m; k++) jc = Math.max(jc, Math.abs(J[k][col]), Math.abs(J[k][col + 1]));
  if (RP.LinAlg.maxAbs(res, m) > 1e-6 * jc * Math.hypot(vx, vy) + 1e-12) return null;
  var dx = d[col], dy = d[col + 1];
  if (!isFinite(dx) || !isFinite(dy)) return null;
  return { dx: dx, dy: dy };
}

// Slide the dragged point as far towards (x, y) as the sketch lets it:
// project the motion onto what the constraints allow, solve exactly there,
// and repeat from the new spot (the allowed directions turn as it moves).
// -> the last good solve, or null if it could not move at all.
function slideTowards(sk, pointId, x, y, frozen, pin, curvesBefore) {
  var e = sk.entities[pointId], good = null;
  for (var step = 0; step < 4; step++) {
    var vx = x - e.x, vy = y - e.y;
    if (Math.hypot(vx, vy) < 1e-6) break;
    var keep = savePoints(sk), res = null;
    for (var tryLimits = 0; tryLimits < 2 && !res; tryLimits++) {
      var d = projectDrag(sk, pointId, frozen, vx, vy, tryLimits === 1);
      if (!d || Math.hypot(d.dx, d.dy) < 1e-6) continue;
      e.x += d.dx; e.y += d.dy;
      var r1 = RP.Sketch.solve(sk, pin);
      if (r1.ok && !curveBroke(sk, curvesBefore)) res = r1;
      else restorePoints(sk, keep);
    }
    if (!res) break;
    good = res;
  }
  return good;
}

RP.Sketch.dragPoint = function(sk, pointId, x, y, opts) {
  var e = sk.entities[pointId];
  if (!e || e.type !== 'point') return null;
  if (e.locked) return { ok: true, status: sk.status, dof: sk.dof, rank: sk.rank, residual: sk.residual || 0, locked: true };
  // A drag of a different point, or a call with no session, starts one.
  if (!sk._drag || sk._drag.pointId !== pointId) {
    sk._drag = { pointId: pointId, lengths: lineLengths(sk),
                 frozen: RP.Sketch.pointsOutsideComponent(sk, pointId) };
  }
  var frozen = sk._drag.frozen;
  var maxIter = (opts && opts.maxIter) || 30;
  var w = RP.Sketch.DRAG_SOFT_WEIGHT;
  var before = savePoints(sk);
  var curvesBefore = curveState(sk);
  var wasSolvable = sk.status !== 'conflict';

  // 1 + 2: the point at the cursor. RP.Sketch.solve reshapes (the soft
  // floors) only if this collapsed something relative to the drag's start.
  var pin = { fixedPoints: [pointId].concat(frozen), maxIter: maxIter, shapeRef: sk._drag,
              giveUp: true, skipRank: true };
  if (opts && opts.tol) pin.tol = opts.tol;
  e.x = x; e.y = y;
  var pinned = RP.Sketch.solve(sk, pin);
  if (pinned.ok && !curveBroke(sk, curvesBefore)) return pinned;

  // 2b: the cursor is somewhere the point cannot go. Slide it as far that
  // way as the constraints allow - along a line it is held on, up to a
  // range's limit - rather than stopping dead.
  restorePoints(sk, before);
  var slid = slideTowards(sk, pointId, x, y, frozen, pin, curvesBefore);
  if (slid) { slid.laggedCursor = true; return slid; }

  // 3: unreachable. Start again from where this move began, let the
  // cursor pull rather than pin, then settle the sketch exactly. Both get
  // a small budget: if this does not come together quickly, the point
  // stays put for this mouse event and the next one tries again.
  restorePoints(sk, before);
  var shape = minLengthRows(sk, sk._drag.lengths, w);
  RP.Sketch.solve(sk, { maxIter: 15, fixedPoints: frozen, soft: shape.concat(cursorRows(pointId, x, y, w)) });
  var free = { maxIter: 15, fixedPoints: frozen, shapeRef: sk._drag, skipRank: true };
  if (opts && opts.tol) free.tol = opts.tol;
  var released = RP.Sketch.solve(sk, free);
  // Even pulled gently it would break a curve, or it found no valid
  // configuration at all: stay put. A drag never turns a solvable sketch
  // red.
  if (curveBroke(sk, curvesBefore) || (!released.ok && wasSolvable)) {
    restorePoints(sk, before);
    released = RP.Sketch.solve(sk, { maxIter: maxIter, fixedPoints: frozen, unguarded: true, skipRank: true });
  }
  released.laggedCursor = true;   // the point did not reach where it was asked
  return released;
};
