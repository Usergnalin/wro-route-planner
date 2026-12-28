/* ========================================================================
   edge-pan.js - While drawing (Line / Curve, Polyline) or dragging a point:
   the end being placed stays inside the view, and bringing the cursor to an
   edge pans the view that way, faster the nearer it is.

   A browser can't hold the cursor itself in (only by hiding it), so the
   mouse events are: a move or release outside the view is handed on with
   its position held to the view's edge, and while the cursor sits in the
   edge band a frame loop pans and replays the move, so whatever follows
   the cursor (the line, the snap, the dragged point) follows the pan.

   With a button held (a drag) it pans past the edge too. Without one
   (click-click drawing, Polyline) it only pans inside the band - reaching
   for the sidebar mid-polyline must not scroll the mat away.
   Config > General > Drawing turns it off (RP.drawPrefs.edgePan).
   ======================================================================== */
var RP = window.RP || {};

(function() {
  if (typeof window === 'undefined' || !window.addEventListener || typeof document === 'undefined') return;
  var BAND = 28;          // px from the edge where panning starts
  var SPEED = 14;         // px per frame at the very edge (and beyond)
  var last = null, raf = 0, buttons = 0;

  function active() {
    return RP.drawPrefs && RP.drawPrefs.edgePan !== false && RP.img &&
           ((RP.lineDrawing && RP.lineDrawStart) || RP.poly || (RP.sketchDrag && RP.sketchDrag.moved) || RP.elementDrag);
  }
  function rect() { return RP.dom.wrap.getBoundingClientRect(); }
  function clamp(x, y, r) {
    return { x: Math.max(r.left + 1, Math.min(r.right - 1, x)), y: Math.max(r.top + 1, Math.min(r.bottom - 1, y)) };
  }
  // Pan speed along one axis: 0 outside the band, up to SPEED at the edge
  function speed(p, lo, hi, held) {
    if (p < lo + BAND) return (p < lo && !held) ? 0 : SPEED * Math.min(1, (lo + BAND - p) / BAND);
    if (p > hi - BAND) return (p > hi && !held) ? 0 : -SPEED * Math.min(1, (p - (hi - BAND)) / BAND);
    return 0;
  }
  function replay(type, x, y) {
    var ev = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0, buttons: buttons });
    ev._rpHeld = true;
    window.dispatchEvent(ev);
  }
  function tick() {
    raf = 0;
    if (!last || !active()) return;
    var r = rect(), held = buttons !== 0;
    var vx = speed(last.x, r.left, r.right, held), vy = speed(last.y, r.top, r.bottom, held);
    if (!vx && !vy) return;
    RP.offsetX += vx;
    RP.offsetY += vy;
    var c = clamp(last.x, last.y, r);
    replay('mousemove', c.x, c.y);          // the drawing follows the pan
    raf = requestAnimationFrame(tick);
  }

  // Capture phase: before the canvas handlers see the event
  window.addEventListener('mousemove', function(e) {
    if (e._rpHeld) return;
    buttons = e.buttons;
    if (!active()) { last = null; return; }
    last = { x: e.clientX, y: e.clientY };
    var r = rect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
      // Outside the view: the drawing sees the nearest point on its edge.
      // Not while just moving to the sidebar mid-polyline (no button held).
      if (buttons !== 0 || (RP.lineDrawing && RP.drawPrefs.lineMode === 'click')) {
        e.stopImmediatePropagation();
        var c = clamp(e.clientX, e.clientY, r);
        replay('mousemove', c.x, c.y);
      }
    }
    if (!raf) raf = requestAnimationFrame(tick);
  }, true);

  // A drag released outside the view ends at its edge
  window.addEventListener('mouseup', function(e) {
    buttons = 0;
    if (e._rpHeld || !active()) return;
    var r = rect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return;
    if (!((RP.lineDrawing && RP.lineDrawStart) || RP.sketchDrag || RP.elementDrag)) return;
    e.stopImmediatePropagation();
    var c = clamp(e.clientX, e.clientY, r);
    replay('mouseup', c.x, c.y);
  }, true);
  window.addEventListener('mousedown', function(e) { buttons = e.buttons || 1; }, true);
})();

// ---- Config > General > Drawing ------------------------------------------
RP.syncDrawPrefControls = function() {
  if (typeof document === 'undefined' || !document.getElementById) return;
  var m = document.getElementById('draw-line-mode'), p = document.getElementById('draw-edge-pan');
  if (m) m.value = RP.drawPrefs.lineMode;
  if (p) p.value = RP.drawPrefs.edgePan ? 'on' : 'off';
  // The Line / Curve tool tips say how they are drawn
  var hint = RP.drawPrefs.lineMode === 'click' ? 'click the start, then the end' : 'drag from one end to the other';
  var bl = document.getElementById('btn-sidebar-construction'), bc = document.getElementById('btn-sidebar-smooth');
  if (bl) bl.title = 'Line: ' + hint;
  if (bc) bc.title = 'Curve: an arc or a smooth corner, drawn by its two ends - ' + hint;
};
RP.wireDrawPrefs = function() {
  if (typeof document === 'undefined' || !document.getElementById) return;
  var m = document.getElementById('draw-line-mode'), p = document.getElementById('draw-edge-pan');
  if (m) m.addEventListener('change', function() { RP.setDrawPrefs({ lineMode: m.value, edgePan: RP.drawPrefs.edgePan }); });
  if (p) p.addEventListener('change', function() { RP.setDrawPrefs({ lineMode: RP.drawPrefs.lineMode, edgePan: p.value === 'on' }); });
  RP.syncDrawPrefControls();
};
