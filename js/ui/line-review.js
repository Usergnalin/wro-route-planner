/* ========================================================================
   line-review.js - Detect mat lines: run the detector on the photo, show
   what it found over the mat, let the user leave lines out, then add them
   as reference geometry (js/model/construction.js RP.addReferenceLines) in
   one undo step.

   - The photo is read from RP.img - the photo itself, not the canvas, so
     the muted-mat setting doesn't change what is found - at up to
     DETECT_SIZE px across, and results are scaled to project coordinates
     (RP.imgNaturalW x H, which is the mat's size even after the photo was
     replaced by one of another resolution).
   - Detection runs in stages with the page redrawn between them.
   - While reviewing, a click on the canvas toggles the nearest line in or
     out; Esc cancels; the sliders run it again.
   - Detecting again with mat lines already there: a line found again
     keeps its id (and moves if the photo moved it); old ones nothing uses
     go; old ones a constraint or route uses are kept, and counted.
   ======================================================================== */
var RP = window.RP || {};

RP.DETECT_SIZE = 2000;
RP.lineReview = null;     // { segs: [{x1,y1,x2,y2,width,off}], opts, running }

// The detector's settings in mm, turned into detection pixels
function detectOpts(k, darkness, minLenMm) {
  var ppm = (RP.calibration && RP.calibration.pixelsPerMm) || (RP.imgNaturalW / 2362);
  var mm = function(v) { return v * ppm / k; };
  return { darkness: darkness, minBlob: mm(25), minLength: mm(minLenMm), maxGap: mm(30), border: mm(6) };
}

function samplePhoto() {
  var w = RP.imgNaturalW, h = RP.imgNaturalH;
  var k = Math.max(1, Math.max(w, h) / RP.DETECT_SIZE);
  var dw = Math.max(1, Math.round(w / k)), dh = Math.max(1, Math.round(h / k));
  var c = document.createElement('canvas');
  c.width = dw; c.height = dh;
  var g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(RP.img, 0, 0, dw, dh);
  return { img: g.getImageData(0, 0, dw, dh), kx: w / dw, ky: h / dh, k: k };
}

RP.startLineDetection = function() {
  if (!RP.img) { RP.showMessage('Load an image first.'); return; }
  if (RP.activeDocId === RP.DOC_ROBOT) { RP.showMessage('Mat lines are found on the mat - switch to the Mat document.'); return; }
  if (RP.setTool) RP.setTool('constrain');
  var sample = samplePhoto();
  RP.lineReview = { sample: sample, segs: [], darkness: RP.LINE_DETECT_DEFAULTS.darkness, minLen: 20, running: false, again: false };
  showPanel();
  runDetection();
};

function runDetection() {
  var rv = RP.lineReview;
  if (!rv) return;
  if (rv.running) { rv.again = true; return; }
  rv.running = true;
  setStatus('Looking for lines…');
  var s = rv.sample;
  RP.detectLinesAsync(s.img, detectOpts(s.k, rv.darkness, rv.minLen)).then(function(res) {
    if (RP.lineReview !== rv) return;
    rv.running = false;
    if (rv.again) { rv.again = false; runDetection(); return; }
    var prevOff = (rv.segs || []).filter(function(q) { return q.off; });
    rv.segs = res.segments.map(function(q) {
      var seg = { x1: q.x1 * s.kx, y1: q.y1 * s.ky, x2: q.x2 * s.kx, y2: q.y2 * s.ky, width: q.width * s.kx, off: false };
      // a line left out stays left out across a re-run
      seg.off = prevOff.some(function(o) { return segNear(o, seg, 8 * s.kx); });
      return seg;
    });
    rv.stats = res.stats;
    updatePanel();
    RP.render();
  }).catch(function(err) {
    rv.running = false;
    setStatus('Detection failed: ' + err.message);
  });
}

function segNear(a, b, tol) {
  return (Math.hypot(a.x1 - b.x1, a.y1 - b.y1) < tol && Math.hypot(a.x2 - b.x2, a.y2 - b.y2) < tol) ||
         (Math.hypot(a.x1 - b.x2, a.y1 - b.y2) < tol && Math.hypot(a.x2 - b.x1, a.y2 - b.y1) < tol);
}

RP.cancelLineDetection = function() {
  RP.lineReview = null;
  var p = document.getElementById('line-review');
  if (p) p.remove();
  RP.render();
};

RP.acceptLineDetection = function() {
  var rv = RP.lineReview;
  if (!rv || rv.running) return;
  var keep = rv.segs.filter(function(q) { return !q.off; });
  RP.pushHistory('Detect mat lines');
  var res = RP.replaceReferenceLines(keep);
  RP.cancelLineDetection();
  RP.refreshSketchUI();
  if (RP.updateLayerList) RP.updateLayerList();
  var msg = res.added + ' mat line' + (res.added === 1 ? '' : 's') + ' added' +
            (res.kept ? ', ' + res.kept + ' kept as they were' : '') +
            (res.removed ? ', ' + res.removed + ' old one' + (res.removed === 1 ? '' : 's') + ' removed' : '') +
            (res.inUse ? '. ' + res.inUse + ' old line' + (res.inUse === 1 ? ' was' : 's were') + ' not found again but ' + (res.inUse === 1 ? 'is' : 'are') + ' used by constraints or the route, so ' + (res.inUse === 1 ? 'it stays' : 'they stay') : '') + '.';
  if (res.inUse || res.removed) RP.showMessage(msg, { title: 'Mat lines' });
};

// Toggle the line nearest (ix, iy) in or out of the review. true if one was.
RP.lineReviewClick = function(ix, iy) {
  var rv = RP.lineReview;
  if (!rv) return false;
  var best = null, bd = 12 / (RP.scale || 1);
  rv.segs.forEach(function(q) {
    var d = Math.sqrt(RP.pointToSegDistSq(ix, iy, q.x1, q.y1, q.x2, q.y2));
    if (d < bd) { bd = d; best = q; }
  });
  if (!best) return false;
  best.off = !best.off;
  updatePanel();
  RP.render();
  return true;
};

RP.drawLineReview = function(ctx) {
  var rv = RP.lineReview;
  if (!rv) return;
  var s = RP.scale || 1;
  ctx.save();
  ctx.lineCap = 'round';
  rv.segs.forEach(function(q) {
    ctx.beginPath();
    ctx.moveTo(q.x1, q.y1); ctx.lineTo(q.x2, q.y2);
    if (q.off) {
      ctx.setLineDash([5 / s, 5 / s]);
      ctx.strokeStyle = 'rgba(255,90,90,0.8)';
      ctx.lineWidth = 2 / s;
    } else {
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.lineWidth = 5 / s;
      ctx.stroke();
      ctx.strokeStyle = RP.colors.reference;
      ctx.lineWidth = 3 / s;
    }
    ctx.stroke();
  });
  ctx.restore();
};

// ---- the review panel -------------------------------------------------
function showPanel() {
  var old = document.getElementById('line-review');
  if (old) old.remove();
  var p = document.createElement('div');
  p.id = 'line-review';
  p.innerHTML =
    '<h3>Detect mat lines</h3>' +
    '<div class="lr-status" id="lr-status"></div>' +
    '<label class="lr-row"><span>Darkness</span><input type="range" id="lr-dark" min="30" max="200" step="5"><output id="lr-dark-v"></output></label>' +
    '<label class="lr-row"><span>Shortest line</span><input type="range" id="lr-min" min="5" max="150" step="5"><output id="lr-min-v"></output></label>' +
    '<div class="lr-hint">Click a line on the mat to leave it out (or bring it back). Raise Darkness if lines are missing, lower it if dark areas show up. Esc cancels.</div>' +
    '<div class="vd-actions"><button type="button" class="pill-btn" id="lr-cancel">Cancel</button>' +
    '<button type="button" class="pill-btn primary" id="lr-ok">Add</button></div>';
  (RP.dom.wrap || document.body).appendChild(p);
  var rv = RP.lineReview, dark = p.querySelector('#lr-dark'), min = p.querySelector('#lr-min');
  dark.value = rv.darkness; min.value = rv.minLen;
  var timer = 0;
  function rerun() { clearTimeout(timer); timer = setTimeout(runDetection, 250); }
  dark.addEventListener('input', function() { rv.darkness = Number(dark.value); updatePanel(); rerun(); });
  min.addEventListener('input', function() { rv.minLen = Number(min.value); updatePanel(); rerun(); });
  p.querySelector('#lr-cancel').addEventListener('click', RP.cancelLineDetection);
  p.querySelector('#lr-ok').addEventListener('click', RP.acceptLineDetection);
  // Keys stay in the panel's controls; Esc anywhere is handled in events.js
  p.addEventListener('mousedown', function(e) { e.stopPropagation(); });
  updatePanel();
}

function setStatus(t) {
  var el = document.getElementById('lr-status');
  if (el) el.textContent = t;
  var ok = document.getElementById('lr-ok');
  if (ok) ok.disabled = !!(RP.lineReview && RP.lineReview.running);
}

function updatePanel() {
  var rv = RP.lineReview;
  if (!rv) return;
  var dv = document.getElementById('lr-dark-v'), mv = document.getElementById('lr-min-v');
  if (dv) dv.textContent = rv.darkness;
  if (mv) mv.textContent = rv.minLen + ' mm';
  if (rv.running) { setStatus('Looking for lines…'); return; }
  var n = rv.segs.filter(function(q) { return !q.off; }).length, off = rv.segs.length - n;
  var st = rv.stats || {};
  setStatus(n + ' line' + (n === 1 ? '' : 's') + ' to add' + (off ? ', ' + off + ' left out' : '') +
            (st.curves ? ' · ' + st.curves + ' curve' + (st.curves === 1 ? '' : 's') + ' skipped (draw those with the Curve tool)' : ''));
  var ok = document.getElementById('lr-ok');
  if (ok) {
    ok.textContent = 'Add ' + n + ' line' + (n === 1 ? '' : 's');
    var existing = RP.lines.some(function(l) { return l.role === RP.REFERENCE_ROLE; });
    if (existing) ok.textContent = 'Update mat lines (' + n + ')';
  }
}
