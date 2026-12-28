/* ========================================================================
   linalg.js - Minimal linear algebra for the constraint solver.

   Deliberately not a library. The solver needs: an n×n solve, a numerical
   rank, and the normal equations JᵀJ / Jᵀr. Small sketches use the dense
   versions; a mat-sized one (hundreds of parameters) solves with the
   sparse LDLᵀ at the end of this file, keeping the dense solve as its
   fallback.
   ======================================================================== */
var RP = window.RP || {};

RP.LinAlg = {};

// Solve A x = b for dense n×n A. Gaussian elimination with partial
// pivoting on an augmented copy; A and b are left untouched.
// Returns x, or null if A is singular to working precision.
RP.LinAlg.luSolve = function(A, b, n) {
  var M = new Array(n);
  var i, j, col, r;
  for (i = 0; i < n; i++) {
    var row = new Array(n + 1);
    for (j = 0; j < n; j++) row[j] = A[i][j];
    row[n] = b[i];
    M[i] = row;
  }

  for (col = 0; col < n; col++) {
    var piv = col, best = Math.abs(M[col][col]);
    for (r = col + 1; r < n; r++) {
      var v = Math.abs(M[r][col]);
      if (v > best) { best = v; piv = r; }
    }
    if (best < 1e-14) return null;
    if (piv !== col) { var t = M[piv]; M[piv] = M[col]; M[col] = t; }
    var d = M[col][col];
    for (r = col + 1; r < n; r++) {
      var f = M[r][col] / d;
      if (f === 0) continue;
      for (j = col; j <= n; j++) M[r][j] -= f * M[col][j];
    }
  }

  var x = new Array(n);
  for (i = n - 1; i >= 0; i--) {
    var s = M[i][n];
    for (j = i + 1; j < n; j++) s -= M[i][j] * x[j];
    x[i] = s / M[i][i];
  }
  return x;
};

// Numerical rank of an m×n matrix, via row echelon with partial pivoting.
// Tolerance is relative to the largest magnitude in the matrix.
RP.LinAlg.rank = function(M, m, n) {
  if (m <= 0 || n <= 0) return 0;
  var A = new Array(m);
  var maxAbs = 0;
  var i, j, r, col;
  for (i = 0; i < m; i++) {
    A[i] = M[i].slice(0, n);
    for (j = 0; j < n; j++) {
      var a = Math.abs(A[i][j]);
      if (a > maxAbs) maxAbs = a;
    }
  }
  if (maxAbs === 0) return 0;
  var tol = 1e-9 * maxAbs;

  var rank = 0, row = 0;
  for (col = 0; col < n && row < m; col++) {
    var piv = -1, best = tol;
    for (r = row; r < m; r++) {
      var v = Math.abs(A[r][col]);
      if (v > best) { best = v; piv = r; }
    }
    if (piv < 0) continue;
    var t = A[piv]; A[piv] = A[row]; A[row] = t;
    var d = A[row][col];
    for (r = row + 1; r < m; r++) {
      var f = A[r][col] / d;
      if (f === 0) continue;
      for (j = col; j < n; j++) A[r][j] -= f * A[row][j];
    }
    row++;
    rank++;
  }
  return rank;
};

// Normal equations for the least-squares step: A = JᵀJ (n×n), g = Jᵀr (n).
// Exploits symmetry — only the upper triangle is accumulated, then mirrored.
RP.LinAlg.normalEquations = function(J, r, m, n) {
  var A = new Array(n), g = new Array(n);
  var i, j, k;
  for (i = 0; i < n; i++) {
    var row = new Array(n);
    for (j = 0; j < n; j++) row[j] = 0;
    A[i] = row;
    g[i] = 0;
  }
  for (k = 0; k < m; k++) {
    var Jk = J[k], rk = r[k];
    for (i = 0; i < n; i++) {
      var v = Jk[i];
      if (v === 0) continue;
      g[i] += v * rk;
      var Ai = A[i];
      for (j = i; j < n; j++) {
        var w = Jk[j];
        if (w !== 0) Ai[j] += v * w;
      }
    }
  }
  for (i = 0; i < n; i++) {
    for (j = 0; j < i; j++) A[i][j] = A[j][i];
  }
  return { A: A, g: g };
};

RP.LinAlg.maxAbs = function(v, n) {
  var best = 0;
  for (var i = 0; i < n; i++) {
    var a = Math.abs(v[i]);
    if (a > best) best = a;
  }
  return best;
};

RP.LinAlg.normSq = function(v, n) {
  var s = 0;
  for (var i = 0; i < n; i++) s += v[i] * v[i];
  return s;
};

RP.LinAlg.zeroMatrix = function(m, n) {
  var M = new Array(m);
  for (var i = 0; i < m; i++) {
    var row = new Array(n);
    for (var j = 0; j < n; j++) row[j] = 0;
    M[i] = row;
  }
  return M;
};

// ======================================================================
// SPARSE NORMAL EQUATIONS + CHOLESKY (LDLᵀ)
// ======================================================================
// A mat-sized sketch runs to 400+ parameters, where the dense solve above
// is O(n³) per step - most of the time between pressing a constraint and
// seeing it move. Yet each constraint touches a handful of coordinates, so
// JᵀJ is nearly all zeros, and with the solver's damping added it is
// positive definite: a sparse LDLᵀ factorisation solves it in a fraction
// of the time.
//
//   sp  = sparseNormal(J, r, m, n)    JᵀJ and Jᵀr from the (dense) Jacobian
//   sym = sparseSymbolic(sp, n)       ordering + fill pattern; reusable while
//                                     covers(sym, sp) holds
//   x   = sparseSolve(sym, sp, shift, b)   (JᵀJ + shift·I) x = b, or null
//
// The constraints still write a dense J (cheap: it's only filled, never
// factorised); the nonzeros are read out of it here.

RP.LinAlg.sparseNormal = function(J, r, m, n) {
  var diag = new Float64Array(n), g = new Float64Array(n);
  var off = new Array(n);               // off[i]: Map j -> (JᵀJ)ij, j != i, both halves
  var i, k, a, b;
  for (i = 0; i < n; i++) off[i] = new Map();
  var idx = new Int32Array(n), val = new Float64Array(n);
  for (k = 0; k < m; k++) {
    var Jk = J[k], rk = r[k], cnt = 0;
    for (i = 0; i < n; i++) {
      var v = Jk[i];
      if (v !== 0) { idx[cnt] = i; val[cnt] = v; cnt++; }
    }
    for (a = 0; a < cnt; a++) {
      var ia = idx[a], va = val[a];
      g[ia] += va * rk;
      diag[ia] += va * va;
      var oa = off[ia];
      for (b = 0; b < cnt; b++) {
        if (b === a) continue;
        var ib = idx[b];
        oa.set(ib, (oa.get(ib) || 0) + va * val[b]);
      }
    }
  }
  return { diag: diag, off: off, g: g, n: n };
};

// Minimum-degree ordering, and the pattern of L it leads to (fill
// included), found by playing the elimination out on the graph of JᵀJ.
RP.LinAlg.sparseSymbolic = function(sp, n) {
  var adj = new Array(n), i;
  for (i = 0; i < n; i++) adj[i] = new Set(sp.off[i].keys());
  var done = new Uint8Array(n), order = new Int32Array(n), nbrs = new Array(n);
  for (var k = 0; k < n; k++) {
    var best = -1, bestDeg = Infinity;
    for (i = 0; i < n; i++) {
      if (!done[i] && adj[i].size < bestDeg) { bestDeg = adj[i].size; best = i; }
    }
    var v = best, list = Array.from(adj[v]);
    order[k] = v;
    done[v] = 1;
    nbrs[v] = list;
    // Eliminating v joins all its neighbours to each other (the fill)
    for (var p = 0; p < list.length; p++) {
      var s = adj[list[p]];
      s.delete(v);
      for (var q = 0; q < list.length; q++) if (q !== p) s.add(list[q]);
    }
    adj[v] = null;
  }
  var pos = new Int32Array(n);
  for (k = 0; k < n; k++) pos[order[k]] = k;
  // Column k of L: the positions (all after k) its node was joined to
  var cols = new Array(n), slot = new Array(n);
  for (k = 0; k < n; k++) {
    var c = nbrs[order[k]].map(function(x) { return pos[x]; }).sort(function(x, y) { return x - y; });
    cols[k] = Int32Array.from(c);
    var sl = new Map();
    for (var t = 0; t < c.length; t++) sl.set(c[t], t);
    slot[k] = sl;
  }
  return { n: n, order: order, pos: pos, cols: cols, slot: slot };
};

// Does sym's pattern hold every nonzero of sp? (A Jacobian entry can be
// exactly zero on one step and not the next.)
RP.LinAlg.sparseCovers = function(sym, sp) {
  for (var i = 0; i < sp.n; i++) {
    var pi = sym.pos[i];
    var it = sp.off[i].keys();
    for (var e = it.next(); !e.done; e = it.next()) {
      var pj = sym.pos[e.value];
      if (pj > pi && !sym.slot[pi].has(pj)) return false;
    }
  }
  return true;
};

// Factorise JᵀJ + shift·I as L D Lᵀ in sym's order. null when a pivot isn't
// safely positive (the caller falls back to the dense solve). dropTol:
// instead, a row whose pivot falls under dropTol of its own diagonal
// depends on the rows before it, and is dropped (its unknown is 0) - for a
// consistent semidefinite system, where that leaves the answer as it is.
RP.LinAlg.sparseFactor = function(sym, sp, shift, dropTol) {
  var n = sym.n, cols = sym.cols, slot = sym.slot, pos = sym.pos, order = sym.order;
  var D = new Float64Array(n), L = new Array(n), i, k, t;
  for (k = 0; k < n; k++) L[k] = new Float64Array(cols[k].length);
  for (i = 0; i < n; i++) {
    var pi = pos[i];
    D[pi] = sp.diag[i] + shift;
    var it = sp.off[i].entries();
    for (var e = it.next(); !e.done; e = it.next()) {
      var pj = pos[e.value[0]];
      if (pj > pi) L[pi][slot[pi].get(pj)] = e.value[1];
    }
  }
  // Right-looking: column k scales, then updates the columns after it
  for (k = 0; k < n; k++) {
    var dk = D[k];
    var ck = cols[k], Lk = L[k], len = ck.length;
    if (dropTol && !(dk > dropTol * (sp.diag[order[k]] + shift))) {
      D[k] = Infinity;
      for (t = 0; t < len; t++) Lk[t] = 0;
      continue;
    }
    if (!(dk > 1e-14)) return null;
    for (t = 0; t < len; t++) {
      var raw = Lk[t], lik = raw / dk, ri = ck[t];
      D[ri] -= lik * raw;
      var Li = L[ri], si = slot[ri];
      for (var u = t + 1; u < len; u++) Li[si.get(ck[u])] -= lik * Lk[u];
    }
    for (t = 0; t < len; t++) Lk[t] /= dk;
  }
  return { D: D, L: L };
};

// x from a factorisation: L D Lᵀ x = b
RP.LinAlg.sparseSubst = function(sym, F, b) {
  var n = sym.n, cols = sym.cols, pos = sym.pos, D = F.D, L = F.L, i, k, t;
  var y = new Float64Array(n);
  for (i = 0; i < n; i++) y[pos[i]] = b[i];
  for (k = 0; k < n; k++) {
    var yk = y[k], c = cols[k], l = L[k];
    if (yk !== 0) for (t = 0; t < c.length; t++) y[c[t]] -= l[t] * yk;
  }
  for (k = 0; k < n; k++) y[k] /= D[k];
  for (k = n - 1; k >= 0; k--) {
    var s = y[k], c2 = cols[k], l2 = L[k];
    for (t = 0; t < c2.length; t++) s -= l2[t] * y[c2[t]];
    y[k] = s;
  }
  var x = new Array(n);
  for (i = 0; i < n; i++) x[i] = y[pos[i]];
  return x;
};

// Solve (JᵀJ + shift·I) x = b, or null (see sparseFactor)
RP.LinAlg.sparseSolve = function(sym, sp, shift, b, dropTol) {
  var F = RP.LinAlg.sparseFactor(sym, sp, shift, dropTol);
  return F ? RP.LinAlg.sparseSubst(sym, F, b) : null;
};

// The dense matrix JᵀJ + shift·I, for the fallback
RP.LinAlg.sparseToDense = function(sp, shift) {
  var n = sp.n, A = RP.LinAlg.zeroMatrix(n, n);
  for (var i = 0; i < n; i++) {
    A[i][i] = sp.diag[i] + shift;
    sp.off[i].forEach(function(v, j) { A[i][j] = v; });
  }
  return A;
};

// A symbolic factorisation kept between solves (a drag re-solves the same
// structure on every mouse move; key it by size, as a drag alternates
// between solves with the point pinned and without). Reused while it covers the new pattern:
// elimination fill only grows with the graph, so an ordering whose pattern
// holds every nonzero also holds all the fill.
RP.LinAlg.cachedSymbolic = function(holder, key, sp) {
  var c = holder[key];
  if (c && c.n === sp.n && RP.LinAlg.sparseCovers(c, sp)) return c;
  c = RP.LinAlg.sparseSymbolic(sp, sp.n);
  holder[key] = c;
  return c;
};

// Numerical rank of the m x n matrix M by elimination on its nonzeros only:
// the same method and cutoff as RP.LinAlg.rank (column by column, the
// largest remaining entry as pivot, 1e-9 of the largest entry as zero), so
// the same answer, in time that follows the nonzeros instead of m x n. Not
// done through JᵀJ like the sparse solve: squaring the matrix squares how
// small a nearly-zero pivot looks, past what a double can tell from zero,
// and the rank gets one try (it labels the sketch), not a next iteration.
// A sketch's Jacobian has a handful of entries per row; pinned points one.
RP.LinAlg.sparseRank = function(M, m, n) {
  if (m <= 0 || n <= 0) return 0;
  var rows = new Array(m), byCol = new Array(n), maxAbs = 0, i, j;
  for (j = 0; j < n; j++) byCol[j] = null;
  for (i = 0; i < m; i++) {
    var src = M[i], row = new Map();
    for (j = 0; j < n; j++) {
      var v = src[j];
      if (v !== 0) {
        row.set(j, v);
        (byCol[j] || (byCol[j] = new Set())).add(i);
        var a = Math.abs(v);
        if (a > maxAbs) maxAbs = a;
      }
    }
    rows[i] = row;
  }
  if (maxAbs === 0) return 0;
  var tol = 1e-9 * maxAbs, used = new Uint8Array(m), rank = 0;
  for (var col = 0; col < n; col++) {
    var cands = byCol[col];
    if (!cands || !cands.size) continue;
    var piv = -1, best = tol;
    cands.forEach(function(r) {
      if (used[r]) return;
      var a = Math.abs(rows[r].get(col) || 0);
      if (a > best) { best = a; piv = r; }
    });
    if (piv < 0) continue;
    used[piv] = 1;
    rank++;
    var prow = rows[piv], d = prow.get(col);
    var others = [];
    cands.forEach(function(r) { if (!used[r]) others.push(r); });
    for (var k = 0; k < others.length; k++) {
      var r = others[k], rrow = rows[r], f = (rrow.get(col) || 0) / d;
      if (f === 0) continue;
      prow.forEach(function(pv, pj) {
        if (pj < col) return;
        var nv = (rrow.get(pj) || 0) - f * pv;
        if (pj === col || nv === 0) {
          rrow.delete(pj);
          if (byCol[pj]) byCol[pj].delete(r);
        } else {
          if (!rrow.has(pj)) (byCol[pj] || (byCol[pj] = new Set())).add(r);
          rrow.set(pj, nv);
        }
      });
    }
  }
  return rank;
};
