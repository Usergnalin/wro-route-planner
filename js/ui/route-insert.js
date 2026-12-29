/* ========================================================================
   route-insert.js - Turn, Trigger and Split (route mode): show where they
   go, and drag them to where they should.

   Hovering one of the buttons draws a ghost of what a click would add,
   where it would add it: in front of the selected action, or at the end
   when nothing is selected (RP.addTurnHere and friends) - on the mat, and
   as a dashed placeholder row in the action list.

   Dragging from a button places it instead, onto either:
   - the mat: the ghost snaps to the nearest junction of the route - the
     start of a move, or the end of the route - and letting go there
     inserts it in front of that move;
   - the action list: the placeholder row follows the cursor between rows,
     and the ghost on the mat shows where that is.
   Letting go anywhere else, or Esc, adds nothing.
   ======================================================================== */
var RP = window.RP || {};

RP.insertPreview = null;     // { kind, before, x, y, heading } while one shows

var INSERT_SNAP_PX = 80;     // a drag snaps to a junction this close, on screen
var INSERT_DRAG_PX = 5;      // movement that turns a press into a drag

RP.INSERT_KINDS = {
  turn:    { label: 'Turn',    add: function(before) { return RP.addTurnHere(before); } },
  trigger: { label: 'Trigger', add: function(before) { return RP.addCheckpointHere(before); } },
  split:   { label: 'Split',   add: function(before) { return RP.splitSegmentHere(before); } }
};

// Every place an action can go, in route order: in front of each move (at
// its entry), and the end of the route (the last move's exit). A split
// can't start the route or come after the last move - there'd be nothing
// in front of it or nothing in it.
RP.insertSlots = function(route, kind) {
  var out = [];
  if (!route || !RP.sketch || !RP.resolveTimeline) return out;
  var tl = RP.resolveTimeline(route);
  if (!tl.ok) return out;
  var moves = tl.items.filter(function(it) { return it.kind === 'move'; });
  moves.forEach(function(it, i) {
    if (kind === 'split' && i === 0) return;
    out.push({ before: it.action.id, x: it.a.x, y: it.a.y, heading: it.entryHeading });
  });
  var last = moves[moves.length - 1];
  if (last && kind !== 'split')
    out.push({ before: null, x: last.b.x, y: last.b.y, heading: last.exitHeading });
  return out;
};

// Where a click on the button would put it: in front of `before` (an action
// id, or null for the end) - at the next move's entry, or failing that the
// last move's exit, as RP.anchorPointFor places it.
RP.insertSlotFor = function(route, before) {
  if (!route || !RP.sketch || !RP.resolveTimeline) return null;
  var tl = RP.resolveTimeline(route);
  if (!tl.ok) return null;
  var acts = RP.routeActions(route);
  var at = before != null ? RP.actionIndex(route, before) : -1;
  if (at < 0) at = acts.length;
  var pos = {};
  tl.items.forEach(function(it) { pos[it.action.id] = it; });
  for (var f = at; f < acts.length; f++) {
    var nx = pos[acts[f].id];
    if (nx && nx.kind === 'move') return { before: before, x: nx.a.x, y: nx.a.y, heading: nx.entryHeading };
  }
  for (var b = Math.min(at, acts.length) - 1; b >= 0; b--) {
    var pv = pos[acts[b].id];
    if (pv && pv.kind === 'move') return { before: before, x: pv.b.x, y: pv.b.y, heading: pv.exitHeading };
  }
  return null;
};

// The slot nearest an image point, if it is within INSERT_SNAP_PX on screen
RP.nearestInsertSlot = function(route, kind, ix, iy) {
  var best = null, bestD = INSERT_SNAP_PX / (RP.scale || 1);
  RP.insertSlots(route, kind).forEach(function(s) {
    var d = Math.hypot(s.x - ix, s.y - iy);
    if (d < bestD) { bestD = d; best = s; }
  });
  return best;
};

// Can a split go in front of `before`? Only with a move on both sides of it
RP.splitAllowedBefore = function(route, before) {
  var acts = RP.routeActions(route);
  var at = before != null ? RP.actionIndex(route, before) : acts.length;
  if (at < 0) return false;
  var movesBefore = acts.slice(0, at).some(RP.isMoveAction), movesAfter = acts.slice(at).some(RP.isMoveAction);
  return movesBefore && movesAfter;
};

// The gap in the action list nearest clientY: in front of the first row
// whose middle is below it, or after the last row. -> { before }. Rows are
// measured as if the placeholder weren't there, so it doesn't push the
// gap away from under the cursor as it moves.
RP.listInsertTarget = function(list, route, clientY) {
  var rows = list ? list.querySelectorAll('[data-aid]') : [];
  if (!route || !rows.length) return null;
  var ghost = list.querySelector('.insert-ghost');
  var gh = ghost ? ghost.getBoundingClientRect().height : 0;
  var byId = {};
  RP.routeActions(route).forEach(function(a) { byId[String(a.id)] = a; });
  for (var i = 0; i < rows.length; i++) {
    var rc = rows[i].getBoundingClientRect();
    var below = ghost && (ghost.compareDocumentPosition(rows[i]) & 4);   // after it
    var a = byId[rows[i].dataset.aid];
    if (a && clientY < rc.top - (below ? gh : 0) + rc.height / 2) return { before: a.id };
  }
  return { before: null };
};

// The placeholder row: in front of the first row at or after `before` in
// the route (it may be an action the list doesn't show), or at the end.
// kind null removes it.
RP.showListGhost = function(kind, before) {
  var list = document.getElementById('action-list');
  if (!list) return;
  var ghost = list.querySelector('.insert-ghost');
  var route = RP.getActiveRoute();
  if (!kind || !route) { if (ghost) ghost.remove(); return; }
  var acts = RP.routeActions(route);
  var at = before != null ? RP.actionIndex(route, before) : acts.length;
  var rows = list.querySelectorAll('[data-aid]'), ref = null;
  for (var i = 0; i < rows.length && !ref; i++) {
    var a = RP.findAction(route, isNaN(+rows[i].dataset.aid) ? rows[i].dataset.aid : +rows[i].dataset.aid);
    if (a && RP.actionIndex(route, a.id) >= at) ref = rows[i];
  }
  if (!ref && rows.length) ref = rows[rows.length - 1].nextSibling;
  if (!ghost) ghost = document.createElement('div');
  ghost.className = 'insert-ghost';
  ghost.innerHTML = RP.icon(kind === 'trigger' ? 'checkpoint' : kind);
  if (ghost.nextSibling !== ref || ghost.parentNode !== list) list.insertBefore(ghost, ref);
  if (ghost.scrollIntoView) ghost.scrollIntoView({ block: 'nearest' });
};

function setPreview(p) {
  var was = RP.insertPreview;
  RP.insertPreview = p;
  if (was || p) RP.render();
}

// A wall align's wall, while its move is selected, and the line under the
// cursor while picking one (route-ui.js RP.wallPick)
RP.drawWallTarget = function(ctx) {
  if (RP.editMode !== 'route' || !RP.sketch) return;
  var sk = RP.sketch, s = RP.scale || 1, ids = [];
  var el = RP.getSelectedMove ? RP.getSelectedMove() : null;
  if (el && el.move === 'wall_align') {
    var w = RP.wallAlignTarget(sk, el);
    if (w != null) ids.push({ id: w, dash: [] });
  }
  if (RP.wallPick != null && RP.wallPickHover != null) ids.push({ id: RP.wallPickHover, dash: [6 / s, 4 / s] });
  ids.forEach(function(it) {
    var w = sk.entities[it.id], a = w && sk.entities[w.p1], b = w && sk.entities[w.p2];
    if (!a || !b) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.setLineDash(it.dash);
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 8 / s;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.strokeStyle = '#ff9944';
    ctx.lineWidth = 4 / s;
    ctx.stroke();
    ctx.restore();
  });
};

// The ghost: dashed and see-through, so it reads as "would be", not "is"
RP.drawInsertPreview = function(ctx) {
  var p = RP.insertPreview;
  if (!p || RP.editMode !== 'route') return;
  var s = RP.scale || 1, r = (RP.ACTION_MARKER_R || 9) / s;
  var col = RP.HOVER_ROUTE_COLOR || '#ffcc44';
  var h = p.heading != null ? p.heading * Math.PI / 180 : 0;
  ctx.save();
  ctx.globalAlpha = 0.9;
  ctx.setLineDash([4 / s, 3 / s]);
  ctx.lineWidth = 2 / s;
  ctx.strokeStyle = col;
  ctx.fillStyle = 'rgba(20,20,24,0.6)';
  if (p.kind === 'turn') {
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // a quarter sweep from the heading: the 90° a new turn starts with
    ctx.beginPath(); ctx.arc(p.x, p.y, r + 5 / s, h, h + Math.PI / 2); ctx.stroke();
  } else if (p.kind === 'trigger') {
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - r); ctx.lineTo(p.x + r, p.y); ctx.lineTo(p.x, p.y + r); ctx.lineTo(p.x - r, p.y);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  } else {
    // a cut across the route
    var nx = -Math.sin(h), ny = Math.cos(h), L = r * 1.8;
    ctx.setLineDash([]);
    ctx.lineWidth = 3 / s;
    ctx.beginPath(); ctx.moveTo(p.x - nx * L, p.y - ny * L); ctx.lineTo(p.x + nx * L, p.y + ny * L); ctx.stroke();
  }
  ctx.setLineDash([]);
  var label = '+ ' + RP.INSERT_KINDS[p.kind].label;
  ctx.font = 'bold ' + (11 / s) + 'px -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3 / s;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(label, p.x + r * 2, p.y - r * 1.6);
  ctx.fillStyle = col;
  ctx.fillText(label, p.x + r * 2, p.y - r * 1.6);
  ctx.restore();
};

function over(node, e) {
  if (!node) return false;
  var rc = node.getBoundingClientRect();
  return e.clientX >= rc.left && e.clientX <= rc.right && e.clientY >= rc.top && e.clientY <= rc.bottom;
}



// Hover previews and drag-to-place for one button
RP.wireInsertButton = function(btn, kind) {
  if (!btn) return;
  var press = null, suppressClick = false;

  function hoverPreview() {
    if (press && press.dragging) return;
    var route = RP.getActiveRoute();
    var slot = RP.insertSlotFor(route, RP.selectedActionId);
    setPreview(slot ? Object.assign({ kind: kind }, slot) : null);
    RP.showListGhost(slot ? kind : null, RP.selectedActionId);
  }
  function end(e, drop) {
    if (!press) return;
    var was = press;
    press = null;
    document.body.classList.remove('insert-dragging');
    document.removeEventListener('keydown', onKey, true);
    if (!was.dragging) return;
    suppressClick = true;
    setTimeout(function() { suppressClick = false; }, 0);
    RP.showListGhost(null);
    setPreview(null);
    if (drop && was.target) {
      RP.INSERT_KINDS[kind].add(was.target.before);
      if (RP.updateRouteModePanel) RP.updateRouteModePanel();
    }
  }
  function onKey(e) {
    if (e.key === 'Escape' && press) { e.preventDefault(); e.stopPropagation(); end(e, false); }
  }

  btn.addEventListener('pointerenter', hoverPreview);
  btn.addEventListener('pointerleave', function() { if (!press) { setPreview(null); RP.showListGhost(null); } });
  btn.addEventListener('pointerdown', function(e) {
    if (e.button !== 0 || btn.disabled) return;
    press = { x: e.clientX, y: e.clientY, dragging: false, target: null };
    try { btn.setPointerCapture(e.pointerId); } catch (err) { /* old browsers */ }
    document.addEventListener('keydown', onKey, true);
  });
  btn.addEventListener('pointermove', function(e) {
    if (!press) return;
    if (!press.dragging) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < INSERT_DRAG_PX) return;
      press.dragging = true;
      document.body.classList.add('insert-dragging');
    }
    var route = RP.getActiveRoute(), list = document.getElementById('action-list');
    var slot = null, inList = false;
    if (over(list, e)) {
      // near the top or bottom edge, scroll the list
      var lr = list.getBoundingClientRect();
      if (e.clientY < lr.top + 24) list.scrollTop -= 8;
      else if (e.clientY > lr.bottom - 24) list.scrollTop += 8;
      var t = RP.listInsertTarget(list, route, e.clientY);
      if (t && (kind !== 'split' || RP.splitAllowedBefore(route, t.before))) {
        inList = true;
        slot = RP.insertSlotFor(route, t.before) || { before: t.before };
        slot.before = t.before;
      }
    } else if (over(RP.dom && RP.dom.wrap, e)) {
      var ip = RP.screenToImage(e.clientX, e.clientY);
      slot = RP.nearestInsertSlot(route, kind, ip.x, ip.y);
    }
    RP.showListGhost(inList ? kind : null, slot && slot.before);
    press.target = slot;
    setPreview(slot && slot.x != null ? Object.assign({ kind: kind }, slot) : null);
  });
  btn.addEventListener('pointerup', function(e) { end(e, true); });
  btn.addEventListener('pointercancel', function(e) { end(e, false); });
  // A drag ends in a click on the button in some browsers: that one isn't one
  btn.addEventListener('click', function(e) {
    if (suppressClick) { e.stopImmediatePropagation(); e.preventDefault(); return; }
    // after a click the selection moves to the new action: preview from there
    setTimeout(function() { if (btn.matches && btn.matches(':hover')) hoverPreview(); }, 0);
  }, true);
};
