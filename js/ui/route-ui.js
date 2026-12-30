/* ========================================================================
   route-ui.js - Sketch/Route mode switching and the Route mode UI.

   Route mode is strictly REFERENCE-ONLY: it never creates or moves
   geometry. You pick existing sketch geometry and say what the robot does
   along it, then set the movement parameters.

   Drawing lives entirely in Sketch mode.
   ======================================================================== */
var RP = window.RP || {};

RP.editMode = 'sketch';          // 'sketch' | 'route'
RP._lastSketchTool = 'constrain';

// The selection is an ACTION of any type. `selectedMoveId` is a
// move-only view of it, which is what render and the move panel want: it
// reads through only when the selection really is a move, so selecting a
// turn correctly un-highlights every segment.
RP.selectedActionId = null;
Object.defineProperty(RP, 'selectedMoveId', {
  get: function() {
    var route = RP.getActiveRoute ? RP.getActiveRoute() : null;
    if (!route || RP.selectedActionId == null) return null;
    var act = RP.findAction(route, RP.selectedActionId);
    return RP.isMoveAction(act) ? act.id : null;
  },
  set: function(v) { RP.selectedActionId = v; },
  configurable: true
});

RP.getSelectedAction = function() {
  var route = RP.getActiveRoute();
  if (!route || RP.selectedActionId == null) return null;
  return RP.findAction(route, RP.selectedActionId);
};

// ---- mode switching --------------------------------------------------
// Switch which sketch document is being drawn on. The UI-level wrapper
// around RP.setActiveDoc: it also drops any in-flight drawing (a line
// half-drawn on the mat must not finish itself on the robot) and resets
// the view, since the two documents are in unrelated coordinate spaces
// and the mat's pan/zoom means nothing over a 200px robot.
RP.switchDoc = function(id) {
  if (id !== RP.DOC_ROBOT) id = RP.DOC_MAT;
  if (id === RP.activeDocId) return false;

  // Routes reference mat entity ids, so Route mode is only coherent over
  // the mat. Editing the robot is a Sketch-mode activity.
  if (id === RP.DOC_ROBOT && RP.editMode === 'route') RP.setEditMode('sketch');

  RP.lineDrawing = false;
  RP.lineDrawStart = null;
  RP.sketchDrag = null;
  RP.elementDrag = null;
  if (RP.sketch && RP.Sketch.endDrag) RP.Sketch.endDrag(RP.sketch);
  RP.hoverSnapPoint = null;

  RP._docViews = RP._docViews || {};
  RP._docViews[RP.activeDocId] = { scale: RP.scale, offsetX: RP.offsetX, offsetY: RP.offsetY };
  RP.setActiveDoc(id);
  var v = RP._docViews[id];
  if (v) { RP.scale = v.scale; RP.offsetX = v.offsetX; RP.offsetY = v.offsetY; }
  else if (RP.resetView) RP.resetView();

  RP.updateDocUI();
  RP.updateModeUI();
  if (RP.updateLayerList) RP.updateLayerList();
  if (RP.refreshSketchUI) RP.refreshSketchUI();
  if (RP.updateInfoPanel) RP.updateInfoPanel();
  if (RP.render) RP.render();
  return true;
};

RP.updateDocUI = function() {
  var btns = document.querySelectorAll('[data-doc]');
  for (var i = 0; i < btns.length; i++) {
    btns[i].classList.toggle('active', btns[i].dataset.doc === RP.activeDocId);
  }
  var hint = document.getElementById('doc-hint');
  if (hint) {
    // Where new geometry is going, always on screen. The alternative is
    // finding out ten lines later.
    var cg = RP.currentGroup ? RP.currentGroup() : null;
    var into = cg ? '  ·  drawing into "' + cg.name + '"' : '';
    hint.textContent = (RP.activeDocId === RP.DOC_ROBOT
      ? 'Robot body. Right-click a line to set the drive axis (its start is the turning centre, and it points forwards).'
      : 'Field geometry, routes and obstacles') + into;
  }
  // Route mode is meaningless over the robot document — see switchDoc.
  var br = document.getElementById('btn-mode-route');
  if (br) br.disabled = (RP.activeDocId === RP.DOC_ROBOT);
};

RP.setEditMode = function(mode) {
  if (mode !== 'route') mode = 'sketch';
  if (RP.editMode === mode) return;
  // Route mode only makes sense over the mat, which owns the geometry
  // routes point at.
  if (mode === 'route' && RP.activeDocId !== RP.DOC_MAT) RP.switchDoc(RP.DOC_MAT);

  if (mode === 'route') {
    RP._lastSketchTool = 'constrain';   // back in Sketch mode: the default mode, no tool
    // Leaving Sketch mode ends any drawing tool, as Esc would: a polyline
    // keeps what's drawn, a half-drawn line is dropped
    if (RP.poly && RP.finishPolyline) RP.finishPolyline(true);
    if (RP.activeTool !== 'constrain' && RP.setTool) RP.setTool('constrain');
    if (RP.clearSketchSelection) RP.clearSketchSelection();
    RP.sketchDrag = null;
    RP.elementDrag = null;
    if (RP.sketch && RP.Sketch.endDrag) RP.Sketch.endDrag(RP.sketch);
    RP.lineDrawing = false;
    RP.lineDrawStart = null;
    RP.hoverSnapPoint = null;
  } else {
    RP.selectedMoveId = null;
  }
  RP.editMode = mode;

  if (mode === 'sketch' && RP.setTool) RP.setTool(RP._lastSketchTool);
  RP.updateModeUI();
  RP.refreshRouteUI();
};

RP.updateModeUI = function() {
  var sketchOn = RP.editMode === 'sketch';
  var bs = document.getElementById('btn-mode-sketch');
  var br = document.getElementById('btn-mode-route');
  if (bs) bs.classList.toggle('active', sketchOn);
  if (br) br.classList.toggle('active', !sketchOn);

  var show = function(id, on) {
    var el = document.getElementById(id);
    if (el) el.style.display = on ? '' : 'none';
  };
  show('doc-section', sketchOn);
  show('tool-section', sketchOn);
  show('field-section', sketchOn);
  show('snap-section', sketchOn);
  show('sim-section', !sketchOn);                 // collision warnings, right
  show('route-mode-section', !sketchOn);          // action list, left
  show('action-params-section', !sketchOn);      // action detail, right

  // Bottom panels follow the mode, except the geometry list, which is
  // wanted in both: in Route mode it is how you hide lines that overlap
  // the one you are trying to click, and how you find a line you cannot
  // see. Constraints stay a Sketch-mode concern.
  show('panel-geometry', true);
  show('panel-constraints', sketchOn);
  show('instr-panel', !sketchOn && RP.instructionsVisible !== false);
  if (RP.updateDockSplit) RP.updateDockSplit();
  var instrBtn = document.getElementById('btn-instr-toggle');
  if (instrBtn) instrBtn.style.display = sketchOn ? 'none' : '';
  if (!sketchOn) {
    var cs = document.getElementById('constraint-section');
    if (cs) cs.style.display = 'none';
    var cd = document.getElementById('constraint-detail-section');
    if (cd) cd.style.display = 'none';
    var gd = document.getElementById('geometry-detail-section');
    if (gd) gd.style.display = 'none';
  } else {
    if (RP.updateConstraintDetail) RP.updateConstraintDetail();
    if (RP.updateGeometryDetail) RP.updateGeometryDetail();
  }
  var hint = document.getElementById('sidebar-tool-hint');
  if (hint && !sketchOn) hint.textContent = '';
};

RP.refreshRouteUI = function() {
  if (RP.rebuildRouteViews) RP.rebuildRouteViews();
  RP.updateRouteModePanel();
  // The sweep is recomputed HERE, on edits, and never in render() — which
  // runs on every hover and pan. ~20ms on a 100-action route.
  if (RP.runSim) { RP.runSim(); RP.updateSimPanel(); }
  // The geometry list is visible in Route mode, so it has to be kept
  // current here as well — otherwise it shows whatever existed when the
  // mode was last entered.
  if (RP.updateLayerList) RP.updateLayerList();
  if (RP.updateInfoPanel) RP.updateInfoPanel();
  if (RP.updateInstructions) RP.updateInstructions();
  if (RP.render) RP.render();
};

// ---- selection / hit testing ----------------------------------------
// Entities referenced by any route, so rendering can avoid drawing the
// same line twice and so route mode can tell "already used" from "free".
RP.routeReferencedEntities = function() {
  var set = {};
  for (var i = 0; i < RP.routes.length; i++) {
    var moves = RP.moveActions(RP.routes[i]);
    var segIdx2 = RP.segmentIndex(RP.routes[i]);
    for (var j = 0; j < moves.length; j++) {
      // A hidden move frees its entity to render as a construction-line
      // guide again — that is the whole point of hiding it: getting the
      // thick route line out of the way of whatever is underneath. A move
      // in a hidden SEGMENT is hidden for the same reason.
      if (!RP.moveVisible(RP.routes[i], moves[j], segIdx2)) continue;
      set[moves[j].entityId] = true;
    }
  }
  return set;
};

// Turn and checkpoint markers sit on points, so they need a radius rather
// than a distance-to-curve. Bigger than the drawn glyph, as ever.
RP.ACTION_POINT_HIT_PX = 13;

RP.routeHitTest = function(ix, iy) {
  var sk = RP.sketch;
  if (!sk) return null;
  var threshSq = Math.pow(RP.snapThresholdImg(8), 2);
  var route = RP.getActiveRoute();

  // Actions anchored to a point win over the geometry they sit on: they
  // are small targets, and the line underneath is always reachable a few
  // pixels away. Several actions can share one junction — a typed turn,
  // the geometric turn and a checkpoint all happen at the same corner —
  // so clicking again advances through them rather than sticking.
  if (route) {
    var ptThresh = RP.snapThresholdImg(RP.ACTION_POINT_HIT_PX);
    var acts = RP.routeActions(route);
    var best = null, bestD = Infinity;
    for (var p = 0; p < acts.length; p++) {
      var act = acts[p];
      if (RP.isMoveAction(act) || act.pointId == null) continue;
      var pt = sk.entities[act.pointId];
      if (!pt) continue;
      var d = RP.dist(ix, iy, pt.x, pt.y);
      if (d < ptThresh && d < bestD) { best = act; bestD = d; }
    }
    if (best) {
      var atPoint = RP.actionsAtPoint(route, best.pointId);
      var cur = atPoint.map(function(a) { return a.id; }).indexOf(RP.selectedActionId);
      var pick = cur >= 0 ? atPoint[(cur + 1) % atPoint.length] : best;
      return { kind: 'action', id: pick.id, actionType: pick.type };
    }
  }

  // Moves of the active route win — they are what you edit here.
  // Measured against the actual geometry, so an arc move is clickable
  // along its curve rather than only near its chord. Nearest wins, same
  // reasoning as construction geometry: two moves running close together
  // are exactly the case this needs to get right. A hidden move has no
  // presence to click, matching hidden construction geometry.
  if (route) {
    var moves = RP.moveActions(route);
    var near = [];
    var bestMoveSq = threshSq;
    var segIdx = RP.segmentIndex(route);
    for (var i = 0; i < moves.length; i++) {
      if (!RP.moveVisible(route, moves[i], segIdx)) continue;
      var mDSq = RP.entityDistSq(sk, moves[i].entityId, ix, iy);
      if (mDSq < threshSq) near.push({ move: moves[i], dSq: mDSq });
      if (mDSq < bestMoveSq) bestMoveSq = mDSq;
    }
    if (near.length) {
      // Everything within a hair of the nearest is a genuine candidate, so
      // clicking again advances through them — the same cycling the
      // junction actions above already do.
      //
      // Nearest-wins alone could not express the case that matters most:
      // driving out and back along ONE line is two moves on one entity, at
      // identical distance, so a strict comparison always kept the first
      // and the second could never be clicked at all.
      var tol = Math.max(bestMoveSq * 1.4, bestMoveSq + 1e-6);
      var tied = near.filter(function(c) { return c.dSq <= tol; })
                     .sort(function(a, b) { return a.dSq - b.dSq; })
                     .map(function(c) { return c.move; });
      var at = tied.map(function(m) { return m.id; }).indexOf(RP.selectedActionId);
      var pickM = at >= 0 ? tied[(at + 1) % tied.length] : tied[0];
      return { kind: 'move', id: pickM.id, entityId: pickM.entityId };
    }
  }
  // Nearest wins rather than first-in-entity-order. Where two lines
  // overlap, "first" is arbitrary and picks the wrong one half the time,
  // which is precisely the situation hiding exists to help with.
  var bestGeo = null, bestGeoSq = threshSq;
  for (var j = 0; j < RP.lines.length; j++) {
    var l = RP.lines[j];
    if (l.visible === false) continue;
    var dSqL = RP.pointToSegDistSq(ix, iy, l.x1, l.y1, l.x2, l.y2);
    if (dSqL < bestGeoSq) { bestGeoSq = dSqL; bestGeo = l.id; }
  }
  var smr = RP.smooths || [];
  for (var q = 0; q < smr.length; q++) {
    if (smr[q].visible === false) continue;
    var dSqS = RP.smoothHitDistSq(smr[q].id, ix, iy);
    if (dSqS < bestGeoSq) { bestGeoSq = dSqS; bestGeo = smr[q].id; }
  }
  return bestGeo === null ? null : { kind: 'geometry', id: bestGeo };
};

RP.getSelectedMove = function() {
  var route = RP.getActiveRoute();
  if (!route || RP.selectedMoveId == null) return null;
  return RP.findMove(route, RP.selectedMoveId);
};

// ---- adding geometry to the route ------------------------------------
// Named "add", not "append": RP.bestInsertionFor decides WHERE it goes,
// which is the end only when that is genuinely where it connects.
RP.addGeometryToRoute = function(entityId) {
  var route = RP.getActiveRoute();
  if (!route) return null;
  RP.pushHistory('Add move');
  var where = RP.bestInsertionFor(route, entityId);
  // No explicit move type: addMove picks one the geometry can actually
  // do (a curve must be driven as a curve).
  var el = RP.addMove(route.id, entityId, {
    index: where.index,
    flip: where.flip
  });
  if (!el) { RP.undoStack.pop(); return null; }
  RP.recomputeFlips(route);
  return el;
};

RP.removeSelectedMove = function() {
  var route = RP.getActiveRoute();
  if (!route || RP.selectedMoveId == null) return false;
  RP.pushHistory('Remove move');
  RP.removeMove(route.id, RP.selectedMoveId);
  RP.selectedMoveId = null;
  RP.recomputeFlips(route);
  RP.refreshRouteUI();
  return true;
};

RP.reorderSelectedMove = function(delta) {
  var route = RP.getActiveRoute();
  var el = RP.getSelectedMove();
  if (!route || !el) return false;
  var moves = RP.moveActions(route);
  var next = moves.indexOf(el) + delta;
  if (next < 0 || next >= moves.length) return false;
  RP.pushHistory('Reorder move');
  RP.reorderMove(route.id, el.id, next);
  // Reordering changes which end each move must enter from; without
  // this the route silently broke at the junction.
  RP.recomputeFlips(route);
  RP.refreshRouteUI();
  return true;
};

RP.reverseRoute = function() {
  var route = RP.getActiveRoute();
  if (!route || RP.moveActions(route).length === 0) return false;
  RP.pushHistory('Reverse route');
  RP.reverseRouteDirection(route);
  RP.refreshRouteUI();
  return true;
};

// ---- UI-level action operations (these push history) -----------------
RP.updateSelectedAction = function(props) {
  var route = RP.getActiveRoute();
  var act = RP.getSelectedAction();
  if (!route || !act) return false;
  if (RP.isMoveAction(act)) return RP.updateSelectedMove(props);
  RP.pushHistory('Edit ' + act.type);
  RP.setActionProps(route.id, act.id, props);
  RP.refreshRouteUI();
  return true;
};

RP.removeSelectedAction = function() {
  var route = RP.getActiveRoute();
  var act = RP.getSelectedAction();
  if (!route || !act) return false;
  if (RP.isMoveAction(act)) return RP.removeSelectedMove();
  RP.pushHistory('Remove ' + act.type);
  if (!RP.removeAction(route.id, act.id)) { RP.undoStack.pop(); return false; }
  RP.selectedActionId = null;
  RP.refreshRouteUI();
  return true;
};

// Insert in front of the current selection, or at the end when nothing is
// selected — the same "where the cursor is" rule the action list follows.
// `before` (an action id, or null for the end) overrides that: dragging a
// button onto the route (route-insert.js).
function insertBefore(before) { return before !== undefined ? before : RP.selectedActionId; }

RP.addTurnHere = function(before) {
  var route = RP.getActiveRoute();
  if (!route) return null;
  RP.pushHistory('Add turn');
  var turn = RP.insertFixedTurn(route.id, insertBefore(before), { angle: 90 });
  if (!turn) { RP.undoStack.pop(); return null; }
  RP.selectedActionId = turn.id;
  RP.refreshRouteUI();
  return turn;
};

RP.addCheckpointHere = function(before) {
  var route = RP.getActiveRoute();
  if (!route) return null;
  RP.pushHistory('Add trigger');
  var cp = RP.insertCheckpoint(route.id, insertBefore(before), 'trigger');
  if (!cp) { RP.undoStack.pop(); return null; }
  RP.selectedActionId = cp.id;
  RP.refreshRouteUI();
  return cp;
};

// Split the route at the selection: a new segment starts at the selected
// action, so the previous one ends just before it. One decision, not two
// that could contradict each other.
RP.splitSegmentHere = function(before) {
  var route = RP.getActiveRoute();
  if (!route) return null;
  RP.pushHistory('Split route');
  var m = RP.insertSegmentMarker(route.id, insertBefore(before), null);
  if (!m) { RP.undoStack.pop(); return null; }
  // Named at the moment it is created, while what it is for is still in
  // mind. Cancelling keeps the auto name rather than abandoning the split —
  // the cut is the thing that was asked for; the name is a detail.
  RP.refreshRouteUI();
  RP.askText({ title: 'Name this segment', label: 'Name', value: m.name, ok: 'Name it' }).then(function(name) {
    if (name) { RP.setSegmentProps(route.id, m.id, { name: name }); RP.refreshRouteUI(); }
  });
  return m;
};

// What each action actually emitted, keyed by action id. computeSteps
// tags every step it produces, so this is a lookup rather than a second,
// drift-prone walk of the same logic.
//
// A turn missing from the map emitted nothing: below the 0.5° threshold,
// or a heading the planner cannot know (arriving from a teleport).
RP.emittedStepsByAction = function(route) {
  var map = {};
  var steps = RP.computeSteps(route) || [];
  for (var i = 0; i < steps.length; i++) {
    var id = steps[i].actionId;
    if (id == null) continue;
    (map[id] = map[id] || []).push(steps[i]);
  }
  return map;
};

RP.turnAngleFor = function(emitted, turnAction) {
  var list = emitted[turnAction.id] || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].kind === 'turn') return list[i].deg;
  }
  return null;
};

// Picking a wall align's wall on the mat (the move panel's Pick): the move
// being picked for, or null
RP.wallPick = null;

// The line nearest (ix, iy) within a few pixels - any line, mat lines and
// walls included - or null
RP.wallPickAt = function(ix, iy) {
  var best = null, bestSq = Math.pow(RP.snapThresholdImg(8), 2);
  (RP.lines || []).forEach(function(l) {
    if (l.visible === false) return;
    var d = RP.entityDistSq(RP.sketch, l.id, ix, iy);
    if (d < bestSq) { bestSq = d; best = l.id; }
  });
  return best;
};

// Set the wall for the move being picked for; ends the pick either way
RP.finishWallPick = function(lineId) {
  var moveId = RP.wallPick;
  RP.wallPick = null;
  RP.wallPickHover = null;
  if (moveId != null && lineId != null) {
    var route = RP.getActiveRoute();
    RP.pushHistory('Pick wall');
    RP.setMoveProps(route.id, moveId, { wallId: lineId });
    RP.selectedActionId = moveId;
  }
  RP.refreshRouteUI();
};

RP.updateSelectedMove = function(props) {
  var route = RP.getActiveRoute();
  if (!route || RP.selectedMoveId == null) return false;
  RP.pushHistory('Edit move');
  // A checkpoint is its own action now; the move panel still offers it as
  // a field, so route that one key through the action call.
  if (Object.prototype.hasOwnProperty.call(props, 'checkpoint')) {
    RP.setMoveCheckpoint(route.id, RP.selectedMoveId, props.checkpoint);
    props = Object.assign({}, props);
    delete props.checkpoint;
  }
  RP.setMoveProps(route.id, RP.selectedMoveId, props);
  // A move switched to another movement keeps only the values that
  // movement also has a parameter for.
  if (props.move) {
    var mv = RP.findMove(route, RP.selectedMoveId);
    var key = RP.movementForAction(mv);
    if (key) RP.pruneParamsTo(mv, key); else if (mv) mv.params = {};
  }
  // Changing mode no longer touches the sketch. A wall align is a
  // statement about what the robot DOES at the end of this leg, not a
  // reason to move where the leg ends.
  RP.refreshRouteUI();
  return true;
};

// One parameter value on the selected action. '' (or null) clears it, so
// the parameter's default applies again.
RP.setSelectedParam = function(name, value) {
  var route = RP.getActiveRoute();
  var act = RP.getSelectedAction();
  if (!route || !act) return false;
  var cleared = value === '' || value == null;
  var cur = act.params ? act.params[name] : undefined;
  if (cleared ? cur === undefined : cur === value) return false;
  RP.pushHistory('Edit ' + name);
  if (!act.params) act.params = {};
  if (cleared) delete act.params[name]; else act.params[name] = value;
  RP.refreshRouteUI();
  return true;
};

// ---- panels ----------------------------------------------------------
RP.updateRouteModePanel = function() {
  var section = document.getElementById('route-mode-section');
  if (!section || RP.editMode !== 'route') return;

  var route = RP.getActiveRoute();
  var statusEl = document.getElementById('route-mode-status');
  if (statusEl) {
    if (!route) {
      statusEl.textContent = 'No route selected';
      RP.setTone(statusEl, 'muted');
    } else {
      var res = RP.resolveRoute(route);
      if (res.ok) {
        statusEl.textContent = res.moves.length + ' move' +
          (res.moves.length === 1 ? '' : 's') + ' · connected' + (RP.routeTimeText ? RP.routeTimeText() : '');
        statusEl.title = RP.routeTimeTitle ? RP.routeTimeTitle() : '';
        RP.setTone(statusEl, 'info');
      } else if (res.code === 'EMPTY') {
        statusEl.textContent = 'Empty — click geometry to add a move';
        RP.setTone(statusEl, 'muted');
      } else {
        // resolveRoute stops at the first break; say how many there are in
        // total, so fixing one does not come as a surprise a minute later.
        var nb = RP.routeBreaks ? RP.routeBreaks(route).length : 0;
        statusEl.textContent = res.message +
          (nb > 1 ? '  (' + nb + ' breaks in this route)' : '');
        RP.setTone(statusEl, 'bad');
      }
    }
  }
  RP.updateActionList();
  RP.updateActionParams();
};

RP.TURN_GLYPH = function(deg) {
  if (deg == null) return '↻';
  return deg >= 0 ? '↻' : '↺';     // clockwise / anticlockwise
};

// One row per ACTION, in walk order. Turns and checkpoints are indented
// under the move they lead into, so the list reads like the program.
// One row for a segment boundary: name, an eye, and an "in the code"
// checkbox. `marker` null means the leading span, whose switches live on
// the route (see RP.leadSegmentProps).
function renderSegmentRow(list, route, marker) {
  var segs = RP.routeSegments(route);
  var seg = null;
  for (var i = 0; i < segs.length; i++) {
    if (segs[i].id === (marker ? marker.id : null)) { seg = segs[i]; break; }
  }
  if (!seg) return;

  var row = document.createElement('div');
  row.className = 'layer-group-title seg-row';
  if (marker) row.dataset.aid = marker.id;   // a drop target (route-insert.js)

  var eye = document.createElement('button');
  eye.className = 'layer-vis-btn';
  RP.setEye(eye, seg.visible);
  eye.title = seg.visible ? 'Hide this segment on the canvas' : 'Show this segment';
  eye.onclick = function(e) {
    e.stopPropagation();
    RP.pushHistory(seg.visible ? 'Hide segment' : 'Show segment');
    RP.setSegmentProps(route.id, seg.id, { visible: !seg.visible });
    RP.refreshRouteUI();
  };

  // Separate from the eye on purpose: wanting to SEE a section you are not
  // currently running is completely ordinary.
  var inc = document.createElement('button');
  inc.className = 'layer-vis-btn';
  inc.innerHTML = RP.icon(seg.included ? 'check-box' : 'check-box-off');
  inc.classList.add(seg.included ? 'is-in' : 'is-out');
  inc.title = seg.included
    ? 'In the generated code — click to leave it out'
    : 'Left out of the generated code — click to put it back';
  inc.onclick = function(e) {
    e.stopPropagation();
    RP.pushHistory('Toggle segment in code');
    RP.setSegmentProps(route.id, seg.id, { included: !seg.included });
    RP.refreshRouteUI();
  };

  var lbl = document.createElement('span');
  lbl.className = 'layer-item-label';
  lbl.textContent = seg.name + '  (' + seg.moves.length + ')';
  lbl.title = 'Double-click to rename';
  if (!seg.visible) lbl.classList.add('is-off');
  if (!seg.included) lbl.classList.add('is-struck');
  lbl.ondblclick = function() {
    RP.askText({ title: 'Rename segment', label: 'Name', value: seg.name, ok: 'Rename' }).then(function(name) {
      if (name === null) return;
      RP.pushHistory('Rename segment');
      RP.setSegmentProps(route.id, seg.id, { name: name || seg.name });
      RP.refreshRouteUI();
    });
  };

  row.appendChild(eye);
  row.appendChild(inc);
  row.appendChild(lbl);

  // The leading span has no marker to delete — it is what is left over.
  if (seg.id != null) {
    var del = document.createElement('button');
    del.className = 'layer-del-btn';
    del.innerHTML = RP.icon('close');
    del.title = 'Remove this boundary — the actions merge into the segment above';
    del.onclick = function(e) {
      e.stopPropagation();
      RP.pushHistory('Remove segment boundary');
      RP.removeSegmentMarker(route.id, seg.id);
      RP.refreshRouteUI();
    };
    row.appendChild(del);
  }
  list.appendChild(row);
}

RP.updateActionList = function() {
  var list = document.getElementById('action-list');
  if (!list) return;
  // Rebuilding drops the row the cursor was over without firing its
  // mouseleave, so the preview has to be dropped with it or it sticks.
  RP.hoverActionId = null;
  list.innerHTML = '';
  var route = RP.getActiveRoute();
  var acts = (route && route.actions) || [];
  if (acts.length === 0) {
    var empty = document.createElement('div');
    empty.className = 'sidebar-hint';
    empty.textContent = 'No actions yet — click geometry to add a move';
    list.appendChild(empty);
    return;
  }

  var emitted = RP.emittedStepsByAction(route);
  // Every break, up front — a row that walked the route itself would
  // re-resolve once per action.
  var breaks = RP.breakIndexFor ? RP.breakIndexFor(route) : { before: {}, after: {} };
  var moveNo = 0;

  // The leading span has no marker of its own, so its header is drawn
  // here — but only once the route is actually segmented. An unsegmented
  // route shows no segment rows at all.
  if (RP.routeSegments(route).length > 1) renderSegmentRow(list, route, null);

  for (var i = 0; i < acts.length; i++) {
    (function(act) {
      var isMove = RP.isMoveAction(act);
      if (isMove) moveNo++;

      // A junction turn that emits nothing and carries no settings is
      // noise in the list — a straight joint, or the leading turn with no
      // start position. It stays clickable on the canvas, and reappears
      // here the moment it matters or is selected.
      if (RP.isTurnAction(act) && act.angleMode === RP.TURN_AUTO &&
          RP.selectedActionId !== act.id &&
          act.angle == null && !RP.ownParamSummary(act).length &&
          (!act.style || act.style === RP.DEFAULT_TURN_STYLE) &&
          RP.turnAngleFor(emitted, act) == null) {
        return;
      }

      // A segment marker is a HEADER, not an action in the walk — it gets
      // its own row shape and its two switches.
      if (RP.isSegmentAction(act)) {
        renderSegmentRow(list, route, act);
        return;
      }

      // The break lands BETWEEN two moves, so it gets a row between them
      // rather than a mark on either one — which of the pair is "wrong"
      // is exactly the thing that is not known.
      var brk = breaks.after[act.id];
      if (brk) {
        var brow = document.createElement('div');
        brow.className = 'layer-group-title break-row';
        brow.innerHTML = RP.icon('break') + RP.escapeHtml('Route breaks here — ' + RP.describeBreak(brk));
        brow.title = 'Move ' + brk.index + ' ends ' + brk.gapMm.toFixed(1) +
                     ' mm from where the next one starts. Join the two ' +
                     'endpoints in Sketch mode to close it.';
        brow.onclick = function() {
          RP.selectedActionId = brk.toMove.id;
          RP.refreshRouteUI();
        };
        list.appendChild(brow);
      }

      var row = document.createElement('div');
      row.className = (isMove ? 'layer-item' : 'action-sub') +
                      (RP.selectedActionId === act.id ? ' active' : '') +
                      (brk || breaks.before[act.id] ? ' at-break' : '');
      row.dataset.aid = act.id;   // a drop target (route-insert.js)

      var glyph = document.createElement('span');
      glyph.className = 'constraint-glyph';

      var lbl = document.createElement('span');
      lbl.className = 'layer-item-label';

      if (isMove) {
        // The tool's icon and the move's number, then what tells rows apart:
        // its length (a back-and-forth section is otherwise identical rows).
        // The movement only when it isn't what the geometry implies, and no
        // parameters - those are in the panel.
        var ent = RP.sketch && RP.sketch.entities[act.entityId];
        glyph.innerHTML = RP.icon(ent && ent.type === 'smooth' ? 'arc' : 'line');
        var bits = [];
        if (act.move !== RP.MOVE_FORWARD && act.move !== 'smooth') bits.push(RP.MOVE_LABELS[act.move] || act.move);
        var legMm = RP.moveLengthMm(act);
        if (legMm != null) bits.push(Math.round(legMm) + ' mm');
        if (act.reverse) bits.push('rev');
        if (act.visible === false) bits.push('hidden');
        lbl.innerHTML = '<b>' + moveNo + '</b>' + RP.escapeHtml(bits.join(' · '));
        if (act.visible === false) lbl.classList.add('is-off');
      } else if (RP.isTurnAction(act)) {
        var deg = RP.turnAngleFor(emitted, act);
        // "Typed" means the angle was typed, not that the action is a
        // standalone turn — an overridden junction turn is typed too, and
        // the canvas already marks it with an asterisk.
        var isTyped = act.angle != null;
        glyph.textContent = RP.TURN_GLYPH(deg);
        glyph.classList.add(isTyped ? 'tone-warn' : 'tone-info');
        if (deg == null) {
          // Not a failure: a straight junction needs no turn, and a
          // heading after a teleport is unknowable.
          lbl.textContent = 'no turn';
          lbl.classList.add('is-off');
        } else {
          var parts = [RP.formatDeg(deg) + '°'];
          if (isTyped) parts.push('typed');
          if (act.style && act.style !== RP.DEFAULT_TURN_STYLE) parts.push(act.style.replace('_', ' '));
          lbl.textContent = parts.join(' · ');
        }
      } else {
        glyph.innerHTML = RP.icon('checkpoint');
        glyph.classList.add('tone-checkpoint');
        lbl.textContent = act.name || 'trigger';
        lbl.classList.add('is-checkpoint');
      }
      lbl.title = lbl.textContent;
      lbl.onclick = function() {
        RP.selectedActionId = act.id;
        RP.refreshRouteUI();
      };
      // Hover previews what a click would pick. Canvas only — re-rendering
      // the list here would destroy the row the cursor is on.
      row.onmouseenter = function() { RP.hoverActionId = act.id; RP.render(); };
      row.onmouseleave = function() {
        if (RP.hoverActionId === act.id) { RP.hoverActionId = null; RP.render(); }
      };

      row.appendChild(glyph);
      row.appendChild(lbl);
      // How long it takes, from the robot bridge (js/ui/bridge.js)
      var tm = RP.actionTimeEl ? RP.actionTimeEl(act) : null;
      if (tm) row.appendChild(tm);
      // Eye and ✕ slide in from the right on hover, as in the geometry list
      var tray = document.createElement('span');
      tray.className = 'geo-row-actions';

      // A move's own rendering can be hidden — independent of whether the
      // CONSTRUCTION line underneath is hidden — so two overlapping route
      // moves (or a move and a not-yet-added line) can be told apart the
      // same way overlapping construction lines already can.
      if (isMove) {
        var eye = document.createElement('button');
        eye.className = 'layer-vis-btn';
        RP.setEye(eye, act.visible !== false);
        eye.title = act.visible === false ? 'Show this move\u2019s line' : 'Hide this move\u2019s line';
        eye.onclick = function(e) {
          e.stopPropagation();
          RP.pushHistory(act.visible === false ? 'Show move' : 'Hide move');
          RP.setMoveProps(route.id, act.id, { visible: act.visible === false });
          RP.refreshRouteUI();
        };
        tray.appendChild(eye);
      }

      // Auto turns belong to their move and cannot be deleted on their own.
      var deletable = !(RP.isTurnAction(act) && act.angleMode === RP.TURN_AUTO);
      if (deletable) {
        var del = document.createElement('button');
        del.className = 'layer-del-btn';
        del.innerHTML = RP.icon('close');
        del.title = isMove ? 'Remove from route (geometry is kept)' : 'Remove this action';
        del.onclick = function(e) {
          e.stopPropagation();
          RP.selectedActionId = act.id;
          RP.removeSelectedAction();
        };
        tray.appendChild(del);
      }
      if (tray.firstChild) row.appendChild(tray);
      list.appendChild(row);
    })(acts[i]);
  }
};

// Field widths live in style.css (.ap-row input / select). Dropdowns hold
// words, not numbers, so they are wider than the number fields — at 70px
// "Pivot left" rendered as "Pivot on ⌄".

function elpOn(id, evt, fn) {
  var node = document.getElementById(id);
  if (node) node.addEventListener(evt, fn);
}

RP.updateActionParams = function() {
  var host = document.getElementById('action-params');
  var title = document.getElementById('action-params-title');
  if (!host) return;
  var act = RP.getSelectedAction();
  if (!act) {
    if (title) title.textContent = 'Selected Action';
    host.innerHTML = '<div class="sidebar-hint">Select an action to edit it' +
                     '<br>Click a line for a move, a corner for its turn</div>';
    return;
  }
  if (RP.isTurnAction(act)) {
    if (title) title.textContent = 'Selected Turn';
    return RP.renderTurnParams(host, act);
  }
  if (RP.isCheckpointAction(act)) {
    if (title) title.textContent = 'Selected Trigger';
    return RP.renderCheckpointParams(host, act);
  }
  if (title) title.textContent = 'Selected Move';
  return RP.renderMoveParams(host, act);
};

// ---- turn panel ------------------------------------------------------
RP.renderTurnParams = function(host, act) {
  var route = RP.getActiveRoute();
  var emitted = RP.emittedStepsByAction(route);
  var deg = RP.turnAngleFor(emitted, act);
  var isAuto = act.angleMode === RP.TURN_AUTO;

  var derived = act.angle == null;

  var html = '<div class="ap-readout">';
  if (deg == null) {
    html += isAuto
      ? 'No turn here — the legs are in line, or the heading is unknown after a teleport.'
      : 'A turn of 0° emits nothing.';
  } else {
    html += '<b>' + RP.formatDeg(deg) + '°</b> ' + (deg >= 0 ? 'clockwise' : 'anticlockwise');
    html += '<br><span class="ap-sub">' +
            (derived ? 'derived from the geometry either side' : 'typed, overriding the geometry') +
            '</span>';
  }
  html += '</div>';

  // Only a junction turn has geometry to fall back to, so only it gets
  // the choice. A standalone turn is always a typed angle.
  if (isAuto) {
    html += '<label class="ap-row"><span>Angle</span><span class="seg-toggle">' +
            '<button type="button" id="ap-t-auto" class="seg-btn' + (derived ? ' active' : '') + '">Derived</button>' +
            '<button type="button" id="ap-t-fixed" class="seg-btn' + (!derived ? ' active' : '') + '">Typed</button>' +
            '</span></label>';
  }
  if (!derived || !isAuto) {
    html += '<label class="ap-row"><span>Degrees</span><input type="number" id="ap-t-angle" step="1" ' +
            'value="' + (act.angle != null ? act.angle : 0) + '"></label>';
  }
  html += '<label class="ap-row"><span>Style</span><select id="ap-t-style">';
  for (var i = 0; i < RP.TURN_STYLES.length; i++) {
    var st = RP.TURN_STYLES[i];
    html += '<option value="' + st + '"' + ((act.style || RP.DEFAULT_TURN_STYLE) === st ? ' selected' : '') + '>' +
            RP.TURN_STYLE_LABELS[st] + '</option>';
  }
  html += '</select></label>';
  html += '<div class="sidebar-hint">Each style has its own code template ' +
          '(a blank pivot template falls back to Turn in place).</div>';

  html += RP.paramRowsHTML(act);

  if (!isAuto) {
    html += '<div class="ap-actions">' +
            '<button id="ap-t-del" class="sidebar-small-btn danger">' + RP.icon('trash') + 'Remove turn</button></div>';
  }
  host.innerHTML = html;

  elpOn('ap-t-auto', 'click', function() {
    RP.updateSelectedAction({ angle: null });
  });
  elpOn('ap-t-fixed', 'click', function() {
    // Seed with what the geometry was already producing, so switching to
    // Typed does not jump the robot.
    // Seeded at FULL precision. Rounding here to 1dp was the other half of
    // the same bug: switching a 89.5312° junction to Typed stored 89.5 and
    // threw the remainder away before the user had changed anything.
    RP.updateSelectedAction({ angle: deg != null ? deg : 0 });
  });
  elpOn('ap-t-angle', 'change', function() {
    var v = parseFloat(this.value);
    RP.updateSelectedAction({ angle: isFinite(v) ? v : 0 });
  });
  elpOn('ap-t-style', 'change', function() {
    RP.updateSelectedAction({ style: this.value });
  });
  RP.wireParamRows(host, act);
  elpOn('ap-t-del', 'click', function() { RP.removeSelectedAction(); });
};

// ---- checkpoint panel ------------------------------------------------
RP.renderCheckpointParams = function(host, act) {
  host.innerHTML =
    '<label class="ap-row"><span>Name</span><input type="text" id="ap-c-name" ' +
    'value="' + (act.name || '') + '"></label>' +
    '<div class="sidebar-hint">Emitted where it sits in the list, using the ' +
    'trigger template.</div>' +
    RP.paramRowsHTML(act) +
    '<div class="ap-actions">' +
    '<button id="ap-c-del" class="sidebar-small-btn danger">' + RP.icon('trash') + 'Remove</button></div>';
  elpOn('ap-c-name', 'change', function() {
    RP.updateSelectedAction({ name: this.value || 'trigger' });
  });
  RP.wireParamRows(host, act);
  elpOn('ap-c-del', 'click', function() { RP.removeSelectedAction(); });
};

// ---- move panel ------------------------------------------------------
RP.renderMoveParams = function(host, el) {
  var route = RP.getActiveRoute();
  var sk = RP.sketch;
  var ent = sk ? sk.entities[el.entityId] : null;
  var moves = RP.movesForEntity(ent ? ent.type : 'line');

  var html = '<label class="ap-row"><span>Move</span><select id="ap-move">';
  for (var i = 0; i < moves.length; i++) {
    html += '<option value="' + moves[i] + '"' + (el.move === moves[i] ? ' selected' : '') + '>' +
            (RP.MOVE_LABELS[moves[i]] || moves[i]) + '</option>';
  }
  html += '</select></label>';

  // Travel direction is derived from the chain, so it is not offered here.
  // The only direction choice that is genuinely the user's is whether the
  // robot covers this move nose-first or tail-first. Two states, so one
  // toggle — and it is tinted to match the segment's colour on the canvas.
  html += '<label class="ap-row"><span>Drive</span>' +
          '<button type="button" id="ap-drive" class="drive-toggle' + (el.reverse ? ' rev' : '') + '" ' +
          'title="Click to drive the other way along this leg">' +
          (el.reverse ? RP.icon('backward') + 'Backwards' : RP.icon('forward') + 'Forwards') + '</button></label>';
  // Independent of the construction line's own show/hide — this is
  // whether the ROUTE draws its use of it, for getting an overlapping
  // move out of the way on canvas without touching the geometry itself.
  html += '<label class="ap-row"><span>On canvas</span>' +
          '<button type="button" id="ap-visible" class="drive-toggle' + (el.visible === false ? ' muted' : '') + '" ' +
          'title="Click to hide/show this move\u2019s line on the canvas">' +
          (el.visible === false ? RP.icon('eye-off') + 'Hidden' : RP.icon('eye') + 'Shown') + '</button></label>';
  if (el.move === 'forward' || el.move === 'linetrace_dist') {
    html += '<label class="ap-row"><span>Offset (mm)</span><input type="number" id="ap-offset" ' +
            'value="' + (el.offset || 0) + '"></label>';
  }
  if (el.move === 'smooth' && ent && ent.type === 'smooth') {
    var smg = RP.Sketch.smoothGeometry(sk, ent);
    var ppmS = RP.calibration ? RP.calibration.pixelsPerMm : 0;
    if (smg && ppmS) {
      html += '<div class="sidebar-hint">Curve: ' + Math.abs(smg.sweep * 180 / Math.PI).toFixed(1) + '°, ' +
              (smg.ramp > 0 ? 'tightest radius' : 'radius') + ' <b>' + (smg.radius / ppmS).toFixed(0) +
              ' mm</b>, ramp ' + smg.ramp.toFixed(2) + ', length ' + (smg.length / ppmS).toFixed(0) +
              ' mm. Shape it in Sketch mode (corner points, ramp).</div>';
    }
  }
  if (el.move === 'wall_align') {
    // The wall it squares against sets the heading it ends with, so it is
    // named here, highlighted on the mat, and can be picked when the guess
    // (a constraint, or the nearest wall) is the wrong one.
    var wId = RP.wallAlignTarget ? RP.wallAlignTarget(sk, el) : null;
    var picked = el.wallId != null && wId === el.wallId;
    var picking = RP.wallPick === el.id;
    html += '<div class="ap-row"><span>Wall</span><span class="ap-wall">' +
            '<b>' + (wId != null ? RP.geoShortName(wId) : 'none found') + '</b>' +
            (picked ? '' : ' <small>auto</small>') +
            '<button id="ap-wall-pick" class="sidebar-small-btn' + (picking ? ' active' : '') + '" title="Click the wall on the mat (Esc cancels)">' +
            (picking ? 'Click a line…' : 'Pick') + '</button>' +
            (picked ? '<button id="ap-wall-auto" class="sidebar-small-btn" title="Back to the wall it finds itself">Auto</button>' : '') +
            '</span></div>';
    html += '<div class="sidebar-hint">Ends exactly where you drew it, square to its wall - draw the ' +
            'end point where the turning centre should come to rest.</div>';
  }
  if (el.move === 'teleport') {
    html += '<label class="ap-row"><span>Name</span><input type="text" id="ap-teleport" ' +
            'value="' + (el.teleportName || '') + '"></label>';
  }
  var cpAct = RP.checkpointAfterMove(route, el.id);
  html += '<label class="ap-row"><span>Trigger</span><input type="text" id="ap-checkpoint" ' +
          'placeholder="none" value="' + (cpAct ? cpAct.name : '') + '"></label>';
  html += RP.paramRowsHTML(el);
  html += '<div class="ap-actions">' +
          '<button id="ap-up" class="sidebar-small-btn square" title="Move earlier in the route">' + RP.icon('arrow-up') + '</button>' +
          '<button id="ap-down" class="sidebar-small-btn square" title="Move later in the route">' + RP.icon('arrow-down') + '</button>' +
          '<button id="ap-del" class="sidebar-small-btn danger">' + RP.icon('trash') + 'Remove</button></div>';
  host.innerHTML = html;

  elpOn('ap-move', 'change', function() { RP.updateSelectedMove({ move: this.value }); });
  elpOn('ap-drive', 'click', function() { RP.updateSelectedMove({ reverse: !el.reverse }); });
  elpOn('ap-visible', 'click', function() {
    RP.updateSelectedMove({ visible: el.visible === false });
  });
  elpOn('ap-offset', 'change', function() {
    var v = parseFloat(this.value);
    RP.updateSelectedMove({ offset: isFinite(v) ? v : 0 });
  });
  elpOn('ap-wall-pick', 'click', function() {
    RP.wallPick = RP.wallPick === el.id ? null : el.id;
    RP.refreshRouteUI();
  });
  elpOn('ap-wall-auto', 'click', function() { RP.updateSelectedMove({ wallId: null }); });
  elpOn('ap-teleport', 'change', function() {
    RP.updateSelectedMove({ teleportName: this.value || null });
  });
  elpOn('ap-checkpoint', 'change', function() {
    RP.updateSelectedMove({ checkpoint: this.value || null });
  });
  RP.wireParamRows(host, el);
  elpOn('ap-up', 'click', function() { RP.reorderSelectedMove(-1); });
  elpOn('ap-down', 'click', function() { RP.reorderSelectedMove(1); });
  elpOn('ap-del', 'click', function() { RP.removeSelectedMove(); });
};

RP.wireModeSwitch = function() {
  var bs = document.getElementById('btn-mode-sketch');
  var br = document.getElementById('btn-mode-route');
  if (bs) bs.addEventListener('click', function() { RP.setEditMode('sketch'); });
  if (br) br.addEventListener('click', function() { RP.setEditMode('route'); });
  var rev = document.getElementById('btn-reverse-route');
  if (rev) rev.addEventListener('click', function() { RP.reverseRoute(); });
  var addTurn = document.getElementById('btn-add-turn');
  if (addTurn) addTurn.addEventListener('click', function() { RP.addTurnHere(); });
  var addCp = document.getElementById('btn-add-checkpoint');
  if (addCp) addCp.addEventListener('click', function() { RP.addCheckpointHere(); });
  var addSeg = document.getElementById('btn-add-segment');
  if (addSeg) addSeg.addEventListener('click', function() { RP.splitSegmentHere(); });
  if (RP.wireInsertButton) {
    RP.wireInsertButton(addTurn, 'turn');
    RP.wireInsertButton(addCp, 'trigger');
    RP.wireInsertButton(addSeg, 'split');
  }
  RP.updateModeUI();
  RP.updateRouteModePanel();
};
