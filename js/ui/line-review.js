/* ========================================================================
   line-review.js - Detect mat lines: run the detector (js/vision/
   line-detect.js) on the photo, show what it found over the mat, let the
   user leave pieces out, then add them as reference geometry
   (RP.replaceReferenceLines, js/model/construction.js) in one undo step.

   - The photo is read from RP.img - the photo itself, not the canvas, so
     the muted-mat setting doesn't change what is found - at 1-2 px per mm,
     and the result is scaled to project coordinates (RP.imgNaturalW x H,
     which is the mat's size even after a photo of another resolution
     replaced the first).
   - The detector takes a few seconds on a full mat, so it runs in a
     worker made from its own source (RP.lineDetectFactory), which works
     from a file opened from disk too; where a worker can't start, it runs
     on the page instead.
   - While reviewing, a click on the canvas toggles the nearest piece in or
     out; Esc cancels. "Include edges" adds the ink's outlines as well as
     the centres.
   - Detecting again keeps what is found again (ids, so constraints and the
     route carry on); see RP.replaceReferenceLines.
   ======================================================================== */
var RP = window.RP || {};

RP.lineReview = null;     // { centres, edges, edgesOn, running }

// The detector wants 1 to 2 pixels a millimetre: enough for a fraction of a
// millimetre, without reading a 40 megapixel print file whole
RP.matLineScale = function(photoW, matW, matH, pxPerMm) {
  var wide = matW / pxPerMm, high = matH / pxPerMm;
  var s = Math.min(2, Math.max(1, photoW / wide));
  return Math.min(s, Math.sqrt(16e6 / (wide * high)));
};

function samplePhoto() {
  var ppm = (RP.calibration && RP.calibration.pixelsPerMm) || (RP.imgNaturalW / 2362), img = RP.img;
  var s = RP.matLineScale(img.naturalWidth || img.width, RP.imgNaturalW, RP.imgNaturalH, ppm);
  var c = document.createElement('canvas');
  c.width = Math.round(RP.imgNaturalW / ppm * s);
  c.height = Math.round(RP.imgNaturalH / ppm * s);
  var g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  return { image: g.getImageData(0, 0, c.width, c.height), s: s, f: ppm / s };
}

// The detector, off the page where a worker can start
var workerUrl = null;
// The mat lines and the start area (js/vision/start-area.js) in one go
function detectAll(image, s) {
  var found = RP.LineDetect.detect(image, s);
  try { found.start = RP.StartArea.find(image, s); } catch (e) { found.start = null; }
  return found;
}

function detectInWorker(image, s) {
  return new Promise(function(resolve, reject) {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || !RP.lineDetectFactory || !RP.startAreaFactory) { reject(new Error('no worker')); return; }
    var w;
    try {
      if (!workerUrl) {
        var src = 'var RP = {}; RP.LineDetect = (' + RP.lineDetectFactory.toString() + ')();\n' +
                  'RP.StartArea = (' + RP.startAreaFactory.toString() + ')();\n' +
                  'onmessage = function(e) { try { postMessage({ ok: true, found: detectAll(e.data.image, e.data.s) }); }' +
                  ' catch (err) { postMessage({ ok: false, error: String(err && err.message || err) }); } };\n' +
                  'var detectAll = ' + detectAll.toString() + ';';
        workerUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      }
      w = new Worker(workerUrl);
    } catch (e) { reject(e); return; }
    w.onmessage = function(e) { w.terminate(); if (e.data.ok) resolve(e.data.found); else reject(new Error(e.data.error)); };
    w.onerror = function(e) { w.terminate(); e.preventDefault && e.preventDefault(); reject(new Error('worker failed')); };
    w.postMessage({ image: { data: image.data, width: image.width, height: image.height }, s: s });
  });
}

RP.startLineDetection = function() {
  if (!RP.img) { RP.showMessage('Load an image first.'); return; }
  if (RP.activeDocId === RP.DOC_ROBOT) { RP.showMessage('Mat lines are found on the mat - switch to the Mat document.'); return; }
  if (RP.setTool) RP.setTool('constrain');
  var rv = RP.lineReview = { centres: [], edges: [], start: null, edgesOn: true, startOn: true, running: true };
  // Progress: reading the photo, then the detector (no progress of its own:
  // timed by the size of the image - about 3 s for a full mat at 2 px/mm)
  rv.job = RP.startJob('Finding the mat lines', { immediate: true }).stage(0, 0.12, 900);
  showPanel();
  // Let the panel and the bar paint before reading the photo (which blocks)
  RP.afterPaint(function() {
    var sample;
    try { sample = samplePhoto(); } catch (e) { rv.job.done(); setStatus('Could not read the photo: ' + e.message); return; }
    var t0 = Date.now();
    rv.job.stage(0.12, 0.97, 600 + 2800 * sample.image.width * sample.image.height / (4724 * 2286));
    detectInWorker(sample.image, sample.s).catch(function() {
      setStatus('Looking for lines… (the page pauses for a few seconds)');
      return new Promise(function(res) { setTimeout(function() { res(detectAll(sample.image, sample.s)); }, 30); });
    }).then(function(found) {
      if (RP.lineReview !== rv) return;
      // Back to project pixels, each shared point once
      var seen = typeof Set !== 'undefined' ? new Set() : null;
      function sc(p) { if (p && !(seen && seen.has(p))) { if (seen) seen.add(p); p.x *= sample.f; p.y *= sample.f; } }
      found.centres.concat(found.edges).forEach(function(q) { sc(q.a); sc(q.b); sc(q.v); q.off = false; });
      if (found.start) { found.start.outer.concat(found.start.inner, [found.start.centre]).forEach(sc); }
      rv.centres = found.centres; rv.edges = found.edges; rv.running = false;
      rv.start = found.start || null;
      rv.startPieces = RP.startAreaPieces(rv.start);
      rv.job.done();
      rv.ms = Date.now() - t0;
      updatePanel();
      RP.render();
    }).catch(function(err) {
      rv.running = false;
      rv.job.done();
      setStatus('Detection failed: ' + (err && err.message || err));
    });
  });
};

RP.cancelLineDetection = function() {
  if (RP.lineReview && RP.lineReview.job) RP.lineReview.job.done();
  RP.lineReview = null;
  var p = document.getElementById('line-review');
  if (p) p.remove();
  RP.render();
};

RP.acceptLineDetection = function() {
  var rv = RP.lineReview;
  if (!rv || rv.running) return;
  var keep = function(l) { return l.filter(function(q) { return !q.off; }); };
  RP.pushHistory('Detect mat lines');
  // The start area: only touched when one was found and it is switched on
  var start = rv.start && rv.startOn ? rv.startPieces : undefined;
  var res = RP.replaceReferenceLines({ centres: keep(rv.centres), edges: rv.edgesOn ? keep(rv.edges) : [], start: start });
  RP.cancelLineDetection();
  RP.refreshSketchUI();
  if (RP.updateLayerList) RP.updateLayerList();
  if (res.inUse || res.removed) {
    RP.showMessage(res.added + ' added, ' + res.kept + ' kept' + (res.removed ? ', ' + res.removed + ' old piece' + (res.removed === 1 ? '' : 's') + ' removed' : '') +
      (res.inUse ? '. ' + res.inUse + ' old piece' + (res.inUse === 1 ? ' was' : 's were') + ' not found again but ' + (res.inUse === 1 ? 'is' : 'are') +
       ' used by constraints or the route, so ' + (res.inUse === 1 ? 'it stays' : 'they stay') : '') + '.', { title: 'Mat lines' });
  }
};

function pieceDist(q, ix, iy) {
  if (q.type === 'arc' && q.v) {
    var best = Infinity, prev = q.a;
    for (var i = 1; i <= 16; i++) {
      var t = i / 16, u = 1 - t;
      var p = { x: u * u * q.a.x + 2 * u * t * q.v.x + t * t * q.b.x, y: u * u * q.a.y + 2 * u * t * q.v.y + t * t * q.b.y };
      best = Math.min(best, RP.pointToSegDistSq(ix, iy, prev.x, prev.y, p.x, p.y));
      prev = p;
    }
    return Math.sqrt(best);
  }
  return Math.sqrt(RP.pointToSegDistSq(ix, iy, q.a.x, q.a.y, q.b.x, q.b.y));
}

// Toggle the piece nearest (ix, iy) in or out. true if there was one.
RP.lineReviewClick = function(ix, iy) {
  var rv = RP.lineReview;
  if (!rv || rv.running) return false;
  var best = null, bd = 10 / (RP.scale || 1);
  rv.centres.concat(rv.edgesOn ? rv.edges : []).forEach(function(q) {
    var d = pieceDist(q, ix, iy);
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
  function trace(q) {
    ctx.beginPath();
    ctx.moveTo(q.a.x, q.a.y);
    if (q.type === 'arc' && q.v) ctx.quadraticCurveTo(q.v.x, q.v.y, q.b.x, q.b.y);
    else ctx.lineTo(q.b.x, q.b.y);
  }
  ctx.save();
  ctx.lineCap = 'round';
  if (rv.start && rv.startOn) (rv.startPieces || []).forEach(function(q) {
    trace(q);
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.lineWidth = 4 / s; ctx.stroke();
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2 / s; ctx.stroke();
  });
  if (rv.edgesOn) rv.edges.forEach(function(q) {
    trace(q);
    ctx.setLineDash(q.off ? [4 / s, 4 / s] : []);
    ctx.strokeStyle = q.off ? 'rgba(255,90,90,0.7)' : RP.colorAlpha(RP.colors.reference, 0.7);
    ctx.lineWidth = 1.5 / s;
    ctx.stroke();
  });
  rv.centres.forEach(function(q) {
    trace(q);
    if (q.off) {
      ctx.setLineDash([5 / s, 5 / s]);
      ctx.strokeStyle = 'rgba(255,90,90,0.85)';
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
    '<div class="lr-status" id="lr-status">Looking for lines… a few seconds on a full mat</div>' +
    '<label class="lr-check"><input type="checkbox" id="lr-edges" checked><span>Include the lines’ edges</span></label>' +
    '<label class="lr-check" id="lr-start-row"><input type="checkbox" id="lr-start" checked><span id="lr-start-text">Include the start area</span></label>' +
    '<div class="lr-hint">Centres are what a line follower drives along, split at every junction; edges are the ink’s outline. ' +
    'Click a piece on the mat to leave it out (or bring it back). Esc cancels.</div>' +
    '<div class="vd-actions"><button type="button" class="pill-btn" id="lr-cancel">Cancel</button>' +
    '<button type="button" class="pill-btn primary" id="lr-ok" disabled>Add</button></div>';
  (RP.dom.wrap || document.body).appendChild(p);
  p.querySelector('#lr-edges').addEventListener('change', function(e) {
    if (RP.lineReview) { RP.lineReview.edgesOn = e.target.checked; updatePanel(); RP.render(); }
  });
  p.querySelector('#lr-start').addEventListener('change', function(e) {
    if (RP.lineReview) { RP.lineReview.startOn = e.target.checked; updatePanel(); RP.render(); }
  });
  p.querySelector('#lr-cancel').addEventListener('click', RP.cancelLineDetection);
  p.querySelector('#lr-ok').addEventListener('click', RP.acceptLineDetection);
  p.addEventListener('mousedown', function(e) { e.stopPropagation(); });
}

function setStatus(t) {
  var el = document.getElementById('lr-status');
  if (el) el.textContent = t;
}

function updatePanel() {
  var rv = RP.lineReview;
  if (!rv || rv.running) return;
  var on = function(l) { return l.filter(function(q) { return !q.off; }).length; };
  var nc = on(rv.centres), ne = rv.edgesOn ? on(rv.edges) : 0;
  var arcs = rv.centres.filter(function(q) { return q.type === 'arc' && !q.off; }).length;
  var off = rv.centres.length - nc + (rv.edgesOn ? rv.edges.length - ne : 0);
  setStatus(nc + ' centre' + (nc === 1 ? '' : 's') + (arcs ? ' (' + arcs + ' curved)' : '') +
            (rv.edgesOn ? ' and ' + ne + ' edge' + (ne === 1 ? '' : 's') : '') +
            (off ? ' · ' + off + ' left out' : '') + (rv.ms ? ' · found in ' + (rv.ms / 1000).toFixed(1) + ' s' : ''));
  var stxt = document.getElementById('lr-start-text'), sbox = document.getElementById('lr-start');
  if (stxt) stxt.textContent = rv.start ? 'Include the start area (' + Math.round(rv.start.sizeMm.inner) + ' mm square, found)' : 'No start area found';
  if (sbox) sbox.disabled = !rv.start;
  var ok = document.getElementById('lr-ok');
  if (ok) {
    ok.disabled = false;
    var existing = RP.lines.concat(RP.smooths || []).some(function(l) { return l.role === RP.REFERENCE_ROLE; });
    ok.textContent = existing ? 'Update mat lines' : 'Add ' + (nc + ne);
  }
}
