/* ========================================================================
   events.js - Mouse events, touch, wheel, keyboard, button handlers
   WRO RoboMission Senior 2026 - Route Planner
   ======================================================================== */
var RP = window.RP || {};

RP.initEvents = function() {
  var wrap = RP.dom.wrap;

  // ======================================================================
  // MOUSE EVENTS
  // ======================================================================
  // Line / curve drawing ends here: at the release of a drag, or the second
  // click in click-click mode (RP.drawPrefs.lineMode). Too short: dropped.
  function lineEnd(cx, cy) {
    var pUp = RP.screenToImage(cx, cy);
    var snapUp = RP.computeSnap(pUp.x, pUp.y, { kind: 'line-end', anchor: RP.lineDrawStart });
    return snapUp || pUp;
  }
  function lineMovedFar(cx, cy) {
    var p = lineEnd(cx, cy);
    return RP.dist(RP.lineDrawStart.x, RP.lineDrawStart.y, p.x, p.y) > 2 / RP.scale;
  }
  function finishLine(cx, cy) {
    var endPt = lineEnd(cx, cy);
    var movedFar = lineMovedFar(cx, cy);
    if ((RP.activeTool === 'construction' || RP.activeTool === 'smooth') && movedFar) {
      var drawOpts = {
        startSnap: RP.lineDrawStart.snap,
        endSnap: (endPt && endPt.kind) ? endPt : null
      };
      var madeD;
      if (RP.activeTool === 'smooth') {
        RP.pushHistory('Draw curve');
        madeD = RP.addConstructionSmooth(
          RP.lineDrawStart.x, RP.lineDrawStart.y, endPt.x, endPt.y, drawOpts);
        madeD = madeD && madeD.smooth;
      } else {
        RP.pushHistory('Draw construction line');
        madeD = RP.addConstructionLine(
          RP.lineDrawStart.x, RP.lineDrawStart.y, endPt.x, endPt.y, drawOpts);
        madeD = madeD && madeD.line;
      }
      RP.lineDrawing = false;
      RP.lineDrawStart = null;
      RP.hoverSnapPoint = null;
      wrap.classList.remove('drawing-route');
      // One-shot, like FreeCAD: back to the default mode with it selected
      RP.finishDrawing(madeD ? [madeD.id] : []);
      return;
    }
    RP.lineDrawing = false;
    RP.lineDrawStart = null;
    RP.hoverSnapPoint = null;
    wrap.classList.remove('drawing-route');
    RP.render();
  }

  wrap.addEventListener('mousedown', function(e) {
    // Reviewing detected mat lines: a click toggles the nearest one; a drag
    // still pans
    if (RP.lineReview && e.button === 0) {
      var pr = RP.screenToImage(e.clientX, e.clientY);
      if (RP.lineReviewClick(pr.x, pr.y)) return;
    }
    if (e.button === 1) {
      e.preventDefault();
      RP.isDragging = true;
      wrap.classList.add('dragging');
      RP.dragStartX = e.clientX;
      RP.dragStartY = e.clientY;
      RP.dragStartOffX = RP.offsetX;
      RP.dragStartOffY = RP.offsetY;
      return;
    }
    if (e.button !== 0) return;
    RP.mouseDownClient = { x: e.clientX, y: e.clientY };
    RP.mouseMovedSinceDown = false;

    if (RP.dom.infoClick && RP.img) {
      var cip = RP.screenToImage(e.clientX, e.clientY);
      RP.dom.infoClick.textContent = '(' + cip.x.toFixed(1) + ', ' + cip.y.toFixed(1) + ')';
    }

    // Robot start marker placement
    if (RP.startMarkerPlacing) {
      var sp = RP.screenToImage(e.clientX, e.clientY);
      var sStart = RP.computeSnap(sp.x, sp.y, { kind: 'point' });
      var fin = sStart || sp;
      RP.robotConfig.startPos = { x: fin.x, y: fin.y };
      RP.robotConfig.startHeading = 0;
      RP.startMarkerPlacing = false;
      RP.startMarkerPlacingHeading = true;
      RP.startMarkerPlacedPoint = { x: fin.x, y: fin.y };
      RP.setLabel(RP.dom.btnSetStart, 'map-marker', 'Click on map to set');
      RP.updateRobotUI();
      RP.render();
      return;
    }

    // ---- ROUTE MODE ----
    // Reference-only: pick geometry to add it to the route, or pick an
    // action to edit it. Nothing here creates or moves geometry.
    if (RP.editMode === 'route') {
      if (!RP.img) return;
      var pRM = RP.screenToImage(e.clientX, e.clientY);
      var hitRM = RP.routeHitTest(pRM.x, pRM.y);
      if (hitRM) {
        if (hitRM.kind === 'action' || hitRM.kind === 'move') {
          // A turn or checkpoint at a junction point, or a move's geometry.
          RP.selectedActionId = hitRM.id;
          if (hitRM.kind === 'move') RP.focusGeometryInList(hitRM.entityId);
        } else {
          var added = RP.addGeometryToRoute(hitRM.id);
          RP.selectedActionId = added ? added.id : null;
          RP.focusGeometryInList(hitRM.id);
        }
        RP.refreshRouteUI();
        return;
      }
      // Empty space deselects and falls back to panning.
      RP.selectedActionId = null;
      RP.refreshRouteUI();
      RP.isDragging = true;
      wrap.classList.add('dragging');
      RP.dragStartX = e.clientX;
      RP.dragStartY = e.clientY;
      RP.dragStartOffX = RP.offsetX;
      RP.dragStartOffY = RP.offsetY;
      return;
    }

    // ---- POINT TOOL ----
    // A click, not a drag: a standalone point is a reference mark, and it
    // snaps like any other drawn geometry so it can land exactly on a
    // corner or an intersection.
    if (RP.activeTool === 'point') {
      if (!RP.img) return;
      var pPt = RP.screenToImage(e.clientX, e.clientY);
      var sPt = RP.computeSnap(pPt.x, pPt.y, { kind: 'point' });
      var finPt = sPt || pPt;
      RP.pushHistory('Add point');
      var madePt = RP.addConstructionPoint(finPt.x, finPt.y, { snap: sPt || null });
      if (!madePt) { RP.undoStack.pop(); return; }
      RP.hoverSnapPoint = null;
      RP.finishDrawing([madePt.point.id]);   // one-shot: back to the default mode
      return;
    }

    // ---- POLYLINE TOOL ----
    // Clicks, not drags: each click ends a segment and starts the next.
    if (RP.activeTool === 'polyline') {
      if (!RP.img) return;
      var pPl = RP.screenToImage(e.clientX, e.clientY);
      RP.polylineClick(pPl.x, pPl.y, e.detail);
      return;
    }

    // ---- CONSTRUCTION MODE ----
    // Curves are drawn by their ends, exactly like a line; the corner point
    // is then a normal sketch point you can drag or constrain.
    if (RP.activeTool === 'construction' || RP.activeTool === 'smooth') {
      // Click-click drawing (Config > General): the second click ends it
      if (RP.lineDrawing && RP.lineDrawStart && RP.drawPrefs.lineMode === 'click') {
        finishLine(e.clientX, e.clientY);
        return;
      }
      var p2 = RP.screenToImage(e.clientX, e.clientY);
      var sC = RP.computeSnap(p2.x, p2.y, { kind: 'point' });
      var startC = sC || p2;
      RP.lineDrawing = true;
      // Keep the snap itself, not just its coordinates — the auto-constraint
      // applied on commit needs to know WHICH feature was snapped to.
      RP.lineDrawStart = { x: startC.x, y: startC.y, snap: sC || null };
      RP.hoverSnapPoint = null;
      wrap.classList.add('drawing-route');
      return;
    }


    // ---- DEFAULT MODE (no drawing tool): select, drag, constrain, pan ----
    // Like FreeCAD's sketcher with no tool active. A press picks what is
    // under it (shift adds) and a point starts dragging at once; a press on
    // something ALREADY selected only deselects it on release, and only if
    // it didn't drag - so a selected point can be grabbed again. A press on
    // empty space pans; released without moving it deselects.
    if (RP.activeTool === 'constrain') {
      if (!RP.img) return;
      var pCon = RP.screenToImage(e.clientX, e.clientY);
      // A pick tab selects its geometry, like clicking that geometry
      var tab = RP.pickTabAt(pCon.x, pCon.y);
      if (tab) {
        if (!e.shiftKey) RP.sketchSelection = [tab.id];
        else if (RP.isSketchSelected(tab.id)) RP.sketchSelection.splice(RP.sketchSelection.indexOf(tab.id), 1);
        else RP.sketchSelection.push(tab.id);
        RP.refreshSketchUI();
        if (RP.selectedLineId === tab.id) RP.focusGeometryInList(tab.id);
        return;
      }
      // Constraint badges are clickable, which highlights them in the list.
      var badgeId = RP.badgeHitTest ? RP.badgeHitTest(pCon.x, pCon.y) : null;
      if (badgeId != null) {
        // Double-click a dimension to change its value or range
        if (e.detail === 2 && RP.editConstraintValue && RP.editConstraintValue(badgeId)) {
          RP.selectConstraint(badgeId);
          return;
        }
        RP.selectConstraint(RP.selectedConstraintId === badgeId ? null : badgeId);
        return;
      }
      var hitCon = RP.sketchHitTest(pCon.x, pCon.y);
      if (!hitCon) {
        RP.isDragging = true;
        RP.panDeselects = !e.shiftKey;
        wrap.classList.add('dragging');
        RP.dragStartX = e.clientX;
        RP.dragStartY = e.clientY;
        RP.dragStartOffX = RP.offsetX;
        RP.dragStartOffY = RP.offsetY;
        return;
      }
      var wasSel = RP.isSketchSelected(hitCon.id);
      if (!wasSel) {
        if (e.shiftKey) RP.sketchSelection.push(hitCon.id);
        else RP.sketchSelection = [hitCon.id];
      }
      RP.pressPick = { id: hitCon.id, wasSelected: wasSel };
      // Dragging a point re-solves with it pinned, so constrained geometry
      // follows the cursor. History is pushed on first movement, not here,
      // so a plain click does not litter the undo stack.
      if (hitCon.kind === 'point') RP.sketchDrag = { pointId: hitCon.id, moved: false };
      RP.refreshSketchUI();
      if (RP.selectedLineId === hitCon.id) RP.focusGeometryInList(hitCon.id);   // scroll its row into view
      return;
    }

    // Fallback: pan
    RP.isDragging = true;
    wrap.classList.add('dragging');
    RP.dragStartX = e.clientX;
    RP.dragStartY = e.clientY;
    RP.dragStartOffX = RP.offsetX;
    RP.dragStartOffY = RP.offsetY;
  });

  window.addEventListener('mousemove', function(e) {
    RP.lastMouseImg = RP.screenToImage(e.clientX, e.clientY);


    if (RP.lineDrawing && RP.lineDrawStart) {
      RP.mouseMovedSinceDown = true;
      var p = RP.screenToImage(e.clientX, e.clientY);
      var snapP = RP.computeSnap(p.x, p.y, { kind: 'line-end', anchor: RP.lineDrawStart });
      if (!snapP) snapP = { x: p.x, y: p.y, kind: null };
      RP.hoverSnapPoint = (snapP.x !== p.x || snapP.y !== p.y) ? { x: snapP.x, y: snapP.y } : null;
      RP.render();
      return;
    }

    if (RP.sketchDrag) {
      var pSD = RP.screenToImage(e.clientX, e.clientY);
      if (!RP.sketchDrag.moved) {
        // A click jitters a pixel or two: only a real move is a drag
        var dc = RP.mouseDownClient || { x: e.clientX, y: e.clientY };
        if (Math.hypot(e.clientX - dc.x, e.clientY - dc.y) < 4) return;
        RP.pushHistory('Move point');
        RP.sketchDrag.moved = true;
        RP.sketchDrag.own = RP.dragOwnPoints(RP.sketchDrag.pointId);
      }
      // Snaps like drawing does (Ctrl = off) - but never onto the dragged
      // point's own geometry, which would just fold it up
      var snapSD = RP.computeSnap(pSD.x, pSD.y, { kind: 'point' });
      if (snapSD && snapSD.pointId != null && RP.sketchDrag.own[snapSD.pointId]) snapSD = null;
      var toSD = snapSD || pSD;
      RP.hoverSnapPoint = snapSD ? { x: snapSD.x, y: snapSD.y } : null;
      RP.Sketch.dragPoint(RP.sketch, RP.sketchDrag.pointId, toSD.x, toSD.y);
      RP.rebuildLines();
      RP.render();
      return;
    }

    if (RP.poly) {
      // The preview follows the cursor, snapping where a click would
      var sPl = RP.polylineSnap(RP.lastMouseImg.x, RP.lastMouseImg.y);
      RP.hoverSnapPoint = sPl ? { x: sPl.x, y: sPl.y } : null;
      RP.render();
      return;
    }

    if (RP.elementDrag) {
      if (!RP.elementDrag.pushed) {
        // pushHistory snapshots the CURRENT state, so it has to run before
        // the first mutation. Doing it on mouseup recorded the post-move
        // state, which made the first undo a no-op.
        RP.elementDrag.pushed = true;
        RP.pushHistory('Move ' + RP.elementDrag.type);
      }
      var pED = RP.screenToImage(e.clientX, e.clientY);
      var snapED = null;
      if (RP.elementDrag.type === 'line-endpoint') {
        snapED = RP.computeSnap(pED.x, pED.y, { kind: 'point', excludeLineIdx: RP.elementDrag.lineIdx });
      } else {
        snapED = RP.computeSnap(pED.x, pED.y, { kind: 'point' });
      }
      var fED = snapED || pED;
      RP.hoverSnapPoint = snapED ? { x: snapED.x, y: snapED.y } : null;
      if (RP.elementDrag.type === 'node') {
        // A route node IS a sketch point now (the view carries the point
        // entity id), so dragging one goes through the solver like any
        // other geometry. The old wall_align re-snap and follow_path
        // endpoint sync are gone with the model that needed them.
        RP.Sketch.dragPoint(RP.sketch, RP.elementDrag.nodeId, fED.x, fED.y);
        RP.rebuildLines();
        RP.rebuildRouteViews();
      } else if (RP.elementDrag.type === 'line-endpoint') {
        var lED = RP.lines[RP.elementDrag.lineIdx];
        // The sketch owns positions now: move the underlying point and let
        // the solver drag any constrained geometry along with it.
        if (lED) RP.moveConstructionEndpoint(lED.id, RP.elementDrag.which, fED.x, fED.y);
      }
      RP.render();
      return;
    }

    if (RP.isDragging) {
      RP.offsetX = RP.dragStartOffX + (e.clientX - RP.dragStartX);
      RP.offsetY = RP.dragStartOffY + (e.clientY - RP.dragStartY);
      RP.hoverSnapPoint = null;
      RP.render();
      return;
    }

    if (RP.startMarkerPlacingHeading && RP.robotConfig.startPos) {
      var p3 = RP.screenToImage(e.clientX, e.clientY);
      var dx = p3.x - RP.robotConfig.startPos.x;
      var dy = p3.y - RP.robotConfig.startPos.y;
      if (Math.abs(dx) > 0.5 / RP.scale || Math.abs(dy) > 0.5 / RP.scale) {
        RP.robotConfig.startHeading = RP.toDeg(Math.atan2(dy, dx));
        RP.render();
      }
      return;
    }

    if (RP.img) {
      var p4 = RP.screenToImage(e.clientX, e.clientY);
      var s4 = RP.computeSnap(p4.x, p4.y, { kind: 'point' });
      if (s4 && RP.screenDist(s4.x, s4.y, p4.x, p4.y) > 1) {
        if (!RP.hoverSnapPoint || RP.hoverSnapPoint.x !== s4.x || RP.hoverSnapPoint.y !== s4.y) {
          RP.hoverSnapPoint = { x: s4.x, y: s4.y };
          RP.render();
        }
      } else if (RP.hoverSnapPoint) {
        RP.hoverSnapPoint = null;
        RP.render();
      }

      // Geometry under the cursor (no tool, sketch mode): highlighted, and
      // shows its badges and values when they're set to 'On hover'. Its
      // tab counts too (js/ui/pick-tabs.js).
      var geoHover = null;
      if (RP.editMode !== 'route' && RP.activeTool === 'constrain' && wrap.contains(e.target)) {
        var tabH = RP.pickTabAt(p4.x, p4.y), gh = tabH ? null : RP.sketchHitTest(p4.x, p4.y);
        geoHover = tabH ? tabH.id : (gh ? gh.id : null);
      }
      if (geoHover !== RP.canvasHoverId) {
        RP.canvasHoverId = geoHover;
        RP.render();
      }

      // Node hover detection
      var newHover = null;
      outer: for (var hri = 0; hri < RP.routes.length; hri++) {
        var hr = RP.routes[hri];
        if (!hr.visible || !hr.nodes) continue;
        for (var hni = 0; hni < hr.nodes.length; hni++) {
          var hn = hr.nodes[hni];
          if (RP.screenDist(p4.x, p4.y, hn.x, hn.y) < 12) {
            newHover = { routeId: hr.id, nodeId: hn.id };
            break outer;
          }
        }
      }
      var prevHover = RP.hoveredNode;
      var changed = (!prevHover && newHover) || (prevHover && !newHover) ||
        (prevHover && newHover && (prevHover.nodeId !== newHover.nodeId || prevHover.routeId !== newHover.routeId));
      if (changed) {
        RP.hoveredNode = newHover;
        RP.render();
      }
    }

    if (RP.dom.infoHover) {
      var hp = RP.screenToImage(e.clientX, e.clientY);
      RP.dom.infoHover.textContent = '(' + hp.x.toFixed(1) + ', ' + hp.y.toFixed(1) + ')';
    }
  });

  window.addEventListener('mouseup', function(e) {
    if (e.button === 1) {
      if (RP.isDragging) { RP.isDragging = false; wrap.classList.remove('dragging'); }
      return;
    }
    if (e.button !== 0) return;

    if (RP.startMarkerPlacingHeading && RP.robotConfig.startPos) {
      var p = RP.screenToImage(e.clientX, e.clientY);
      var dx = p.x - RP.robotConfig.startPos.x;
      var dy = p.y - RP.robotConfig.startPos.y;
      if (Math.abs(dx) > 1 / RP.scale || Math.abs(dy) > 1 / RP.scale) {
        RP.robotConfig.startHeading = RP.toDeg(Math.atan2(dy, dx));
      }
      RP.startMarkerPlacingHeading = false;
      RP.startMarkerPlacedPoint = null;
      RP.pushHistory('Set robot start & heading');
      RP.updateRobotUI();
      RP.render();
      return;
    }


    // Finish line drawing. Click-click mode: a release near the start is
    // the first click, and the line waits for the second; one far from it
    // was a drag, which ends it as usual.
    if (RP.lineDrawing && RP.lineDrawStart) {
      if (RP.drawPrefs.lineMode === 'click' && !lineMovedFar(e.clientX, e.clientY)) return;
      finishLine(e.clientX, e.clientY);
      return;
    }

    // Finish a press in the default mode: a point drag, or a click that
    // deselects what was already selected
    if (RP.sketchDrag || RP.pressPick) {
      var moved = RP.sketchDrag && RP.sketchDrag.moved;
      if (RP.sketchDrag) {
        RP.sketchDrag = null;
        RP.hoverSnapPoint = null;
        if (moved) { RP.Sketch.endDrag(RP.sketch); RP.solveSketch(); }
      }
      if (!moved && RP.pressPick && RP.pressPick.wasSelected) {
        var atP = RP.sketchSelection.indexOf(RP.pressPick.id);
        if (atP >= 0) RP.sketchSelection.splice(atP, 1);
      }
      RP.pressPick = null;
      RP.refreshSketchUI();
      return;
    }

    // Finish element drag
    if (RP.elementDrag) {
      // Lengths are measured live in rebuildLines(); nothing to refresh.
      RP.elementDrag = null;
      RP.Sketch.endDrag(RP.sketch);
      RP.render();
      if (RP.updateInstructions) RP.updateInstructions();
      return;
    }

    if (RP.isDragging) {
      RP.isDragging = false;
      wrap.classList.remove('dragging');
      // Default mode: a click on empty canvas (no drag) deselects
      var still = Math.hypot(e.clientX - RP.dragStartX, e.clientY - RP.dragStartY) < 4;
      if (RP.panDeselects && still && (RP.sketchSelection.length || RP.selectedLineId != null)) {
        RP.clearSketchSelection();
        RP.selectedLineId = null;
        RP.refreshSketchUI();
      }
    }
    RP.panDeselects = false;
  });

  // ======================================================================
  // CONTEXT MENU (right-click)
  // ======================================================================
  var ctxMenu       = document.getElementById('ctx-menu');
  var ctxTitle      = document.getElementById('ctx-menu-title');
  var ctxDelBtn     = document.getElementById('ctx-menu-delete');
  var ctxHideBtn    = document.getElementById('ctx-menu-hide');
  // Only construction geometry is right-clickable. The node and segment
  // entries deleted here mutated route.nodes / route.segments, which are
  // derived views — Route mode's element list is the real editor.
  var ctxTarget     = null; // { kind: 'line', lineId } | { kind: 'move', routeId, moveId }

  function hideCtxMenu() {
    if (ctxMenu) ctxMenu.style.display = 'none';
    ctxTarget = null;
  }

  function showCtxMenu(x, y, title, target) {
    if (!ctxMenu) return;
    ctxTitle.textContent = title;
    ctxTarget = target;
    // Removing a MOVE only drops the route's reference to it — the
    // construction line is kept, same as everywhere else in Route mode.
    // Wording it as Delete would read as "delete the line".
    RP.setLabel(ctxDelBtn, 'trash', target.kind === 'move' ? 'Remove from route' : 'Delete');

    // Obstacles are a mat idea, the drive axis a robot one, so each entry
    // only appears in the document where it means something. Field walls
    // are generated geometry and cannot be retagged at all.
    var grpBtn = document.getElementById('ctx-menu-group');
    if (grpBtn) {
      var canGroup = target.kind === 'line';
      grpBtn.style.display = canGroup ? '' : 'none';
      if (canGroup) {
        var gm = RP.constructionMeta[target.lineId];
        var cg = RP.currentGroup();
        var n = RP.groupAssignmentTargets(target.lineId).length;
        // Say what will happen, including how many — moving twelve lines
        // by accident because they were still selected is worth naming.
        RP.setLabel(grpBtn, 'folder-move', (gm && gm.group === cg.id && n === 1)
          ? 'Already in "' + cg.name + '"'
          : 'Add ' + (n > 1 ? (n + ' to ') : 'to ') + '"' + cg.name + '"');
        grpBtn.disabled = (gm && gm.group === cg.id && n === 1);
      }
    }
    var dBtn = document.getElementById('ctx-menu-drive');
    var role = (target.kind === 'line') ? ctxRoleOf(target.lineId) : null;
    var cvBtn = document.getElementById('ctx-menu-convert');
    if (cvBtn) cvBtn.style.display = (target.kind === 'line' && role === RP.REFERENCE_ROLE) ? '' : 'none';
    if (dBtn) {
      var driveOk = target.kind === 'line' && RP.activeDocId === RP.DOC_ROBOT &&
                    (role === RP.DRIVE_ROLE || RP.isTaggableRole(role));
      dBtn.style.display = driveOk ? '' : 'none';
      RP.setLabel(dBtn, 'drive', role === RP.DRIVE_ROLE ? 'Clear drive axis' : 'Set as drive axis');
    }
    ctxMenu.style.left = (x + 4) + 'px';
    ctxMenu.style.top  = (y + 4) + 'px';
    ctxMenu.style.display = 'block';
    // Keep menu on screen
    var mr = ctxMenu.getBoundingClientRect();
    if (mr.right  > window.innerWidth)  ctxMenu.style.left = (x - mr.width  - 4) + 'px';
    if (mr.bottom > window.innerHeight) ctxMenu.style.top  = (y - mr.height - 4) + 'px';
  }

  if (ctxHideBtn) {
    ctxHideBtn.addEventListener('click', function() {
      // Right-clicking only ever finds VISIBLE geometry, so this is
      // always a hide. Unhiding is the geometry/action list's job — a
      // hidden line (construction or route) has no clickable presence on
      // the canvas by design.
      if (ctxTarget && ctxTarget.kind === 'move') {
        RP.pushHistory('Hide move');
        RP.setMoveProps(ctxTarget.routeId, ctxTarget.moveId, { visible: false });
        if (RP.selectedActionId === ctxTarget.moveId) RP.selectedActionId = null;
        RP.refreshRouteUI();
      } else if (ctxTarget && ctxTarget.kind === 'line') {
        RP.pushHistory('Hide geometry');
        RP.setConstructionVisible(ctxTarget.lineId, false);
        if (RP.selectedLineId === ctxTarget.lineId) RP.selectedLineId = null;
        if (RP.updateLayerList) RP.updateLayerList();
        RP.render();
      }
      hideCtxMenu();
    });
  }

  // Retagging geometry: the drive axis toggles, so the same item that set
  // it takes it back. (Obstacles are a group now - drag geometry into it, or
  // make it current and use "Add to".)
  var ctxDriveBtn    = document.getElementById('ctx-menu-drive');

  // A reference (mat) line made into an ordinary, editable one
  var ctxConvertBtn = document.getElementById('ctx-menu-convert');
  if (ctxConvertBtn) {
    ctxConvertBtn.addEventListener('click', function() {
      if (ctxTarget && ctxTarget.kind === 'line' && RP.isReferenceLine(ctxTarget.lineId)) {
        RP.pushHistory('Convert to normal line');
        RP.convertReferenceLine(ctxTarget.lineId);
        RP.sketchSelection = [ctxTarget.lineId];
        RP.refreshSketchUI();
      }
      hideCtxMenu();
    });
  }

  function ctxRoleOf(id) {
    var m = RP.constructionMeta[id];
    return (m && m.role) || 'construction';
  }

  // One click, no typing: geometry joins whatever group is current. Acts
  // on the whole SELECTION when the right-clicked line is part of it, so
  // shift-clicking a dozen lines then filing them is still two clicks.
  var ctxGroupBtn = document.getElementById('ctx-menu-group');
  if (ctxGroupBtn) {
    ctxGroupBtn.addEventListener('click', function() {
      if (ctxTarget && ctxTarget.kind === 'line') {
        var targets = RP.groupAssignmentTargets(ctxTarget.lineId);
        var g = RP.currentGroup();
        RP.pushHistory('Add to group');
        RP.setGeometryGroupMany(targets, g.id);
        if (RP.updateLayerList) RP.updateLayerList();
        RP.render();
      }
      hideCtxMenu();
    });
  }

  if (ctxDriveBtn) {
    ctxDriveBtn.addEventListener('click', function() {
      if (ctxTarget && ctxTarget.kind === 'line') {
        var isDrive = ctxRoleOf(ctxTarget.lineId) === RP.DRIVE_ROLE;
        RP.pushHistory(isDrive ? 'Clear drive axis' : 'Set drive axis');
        RP.setGeometryRole(ctxTarget.lineId, isDrive ? 'construction' : RP.DRIVE_ROLE);
        if (RP.updateLayerList) RP.updateLayerList();
        RP.render();
      }
      hideCtxMenu();
    });
  }

  if (ctxDelBtn) {
    ctxDelBtn.addEventListener('click', function() {
      if (ctxTarget && ctxTarget.kind === 'move') {
        // Reuse the exact path the action list's own ✕ button uses —
        // one remove-a-move implementation, not two that can drift apart.
        RP.selectedActionId = ctxTarget.moveId;
        RP.removeSelectedAction();
      } else if (ctxTarget && ctxTarget.kind === 'line') {
        RP.removeConstructionLine(ctxTarget.lineId);
      }
      hideCtxMenu();
    });
  }

  // Hide on any click outside the menu or on scroll/escape
  document.addEventListener('click', function(e) {
    if (ctxMenu && ctxMenu.style.display !== 'none' && !ctxMenu.contains(e.target)) hideCtxMenu();
  });
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') hideCtxMenu();
    if (e.key === 'Escape' && RP.lineReview) RP.cancelLineDetection();
  });
  var btnDetect = document.getElementById('btn-detect-lines');
  if (btnDetect) btnDetect.addEventListener('click', function() { RP.startLineDetection(); });
  wrap.addEventListener('scroll', hideCtxMenu);

  wrap.addEventListener('contextmenu', function(e) {
    e.preventDefault();
    hideCtxMenu();
    if (!RP.img) return;
    // With a drawing tool: right-click ends it (a polyline keeps what's drawn)
    if (RP.editMode !== 'route' && RP.activeTool !== 'constrain') {
      if (RP.poly) RP.finishPolyline();
      else RP.cancelDrawing();
      return;
    }
    var p = RP.screenToImage(e.clientX, e.clientY);
    var geoThreshSq = Math.pow(RP.snapThresholdImg(8), 2);

    // In Route mode, the route's own use of a line is the more specific
    // target — hiding or removing THAT is what overlapping route lines
    // need. Falls through to raw construction geometry, below, exactly
    // mirroring left-click's priority in routeHitTest.
    if (RP.editMode === 'route') {
      var rmRoute = RP.getActiveRoute();
      if (rmRoute) {
        var rmMoves = RP.moveActions(rmRoute);
        var rmBestId = null, rmBestSq = geoThreshSq, rmBestNo = 0;
        for (var mi = 0; mi < rmMoves.length; mi++) {
          if (rmMoves[mi].visible === false) continue;
          var mSq = RP.entityDistSq(RP.sketch, rmMoves[mi].entityId, p.x, p.y);
          if (mSq < rmBestSq) { rmBestSq = mSq; rmBestId = rmMoves[mi].id; rmBestNo = mi + 1; }
        }
        if (rmBestId !== null) {
          showCtxMenu(e.clientX, e.clientY, 'Route move ' + rmBestNo,
            { kind: 'move', routeId: rmRoute.id, moveId: rmBestId });
          return;
        }
      }
    }

    // Construction geometry is the only remaining right-click target, and
    // only while it is visible — a hidden line has no presence to click.
    // Points first: they are the smallest target and sit on top.
    var ptThresh = RP.snapThresholdImg(RP.ACTION_POINT_HIT_PX || 13);
    for (var pi = 0; pi < RP.points.length; pi++) {
      var sp = RP.points[pi];
      if (sp.visible === false) continue;
      if (RP.dist(p.x, p.y, sp.x, sp.y) < ptThresh) {
        showCtxMenu(e.clientX, e.clientY, sp.name || ('Point ' + (pi + 1)),
          { kind: 'line', lineId: sp.id });
        return;
      }
    }
    // Nearest wins among lines and curves. First-in-order would pick an
    // arbitrary one of two overlapping lines, and hiding the wrong one is
    // worse than useless.
    var bestId = null, bestTitle = null, bestSq = geoThreshSq;
    var smCtx = RP.smooths || [];
    for (var si2 = 0; si2 < smCtx.length; si2++) {
      var smc2 = smCtx[si2];
      if (smc2.visible === false) continue;
      var dSqS = RP.smoothHitDistSq(smc2.id, p.x, p.y);
      if (dSqS < bestSq) {
        bestSq = dSqS; bestId = smc2.id;
        bestTitle = smc2.name || (smc2.label ? ('Curve: ' + smc2.label) : ('Curve ' + (si2 + 1)));
      }
    }
    for (var li = 0; li < RP.lines.length; li++) {
      var l = RP.lines[li];
      if (l.visible === false) continue;
      var ldSq = RP.pointToSegDistSq(p.x, p.y, l.x1, l.y1, l.x2, l.y2);
      if (ldSq < bestSq) {
        bestSq = ldSq; bestId = l.id;
        bestTitle = l.label ? ('Line: ' + l.label) : ('Line ' + (li + 1));
      }
    }
    if (bestId !== null) {
      showCtxMenu(e.clientX, e.clientY, bestTitle, { kind: 'line', lineId: bestId });
    }
  });

  // ======================================================================
  // WHEEL ZOOM
  // ======================================================================
  wrap.addEventListener('wheel', function(e) {
    e.preventDefault();
    if (!RP.img) return;
    var factor = e.deltaY < 0 ? 1.15 : 0.87;
    RP.zoomAt(factor, e.clientX, e.clientY);
    RP.dom.zoomHint.classList.remove('hidden');
    clearTimeout(RP.dom.zoomHint._hideTimer);
    RP.dom.zoomHint._hideTimer = setTimeout(function() { RP.dom.zoomHint.classList.add('hidden'); }, 1500);
  }, { passive: false });

  // ======================================================================
  // TOUCH SUPPORT
  // ======================================================================
  wrap.addEventListener('touchstart', function(e) {
    if (e.touches.length === 1) {
      RP.touchPanStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, ox: RP.offsetX, oy: RP.offsetY };
    } else if (e.touches.length === 2) {
      var t = e.touches;
      RP.lastTouchDist = Math.hypot(t[1].clientX - t[0].clientX, t[1].clientY - t[0].clientY);
      RP.lastTouchCenter = { x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 };
    }
  }, { passive: true });

  wrap.addEventListener('touchmove', function(e) {
    e.preventDefault();
    if (e.touches.length === 1 && RP.touchPanStart) {
      RP.offsetX = RP.touchPanStart.ox + (e.touches[0].clientX - RP.touchPanStart.x);
      RP.offsetY = RP.touchPanStart.oy + (e.touches[0].clientY - RP.touchPanStart.y);
      RP.render();
    } else if (e.touches.length === 2 && RP.lastTouchCenter) {
      var t = e.touches;
      var dist_ = Math.hypot(t[1].clientX - t[0].clientX, t[1].clientY - t[0].clientY);
      if (RP.lastTouchDist > 0) {
        var factor = dist_ / RP.lastTouchDist;
        RP.zoomAt(factor, (t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2);
      }
      RP.lastTouchDist = dist_;
    }
  }, { passive: false });

  wrap.addEventListener('touchend', function() {
    RP.touchPanStart = null; RP.lastTouchDist = 0; RP.lastTouchCenter = null;
  });

  // ======================================================================
  // FILE INPUT
  // ======================================================================
  // Reading a photo: the progress bar runs from reading the file (real
  // progress) on through decoding it (RP.photoJob, finished where the
  // photo is taken in, js/persist.js)
  function readPhoto(file) {
    var job = RP.photoJob = RP.startJob('Reading the photo').stage(0, 0.4, 300 + file.size / 30000);
    var reader = new FileReader();
    reader.onprogress = function(ev) { if (ev.lengthComputable) job.set(0.4 * ev.loaded / ev.total); };
    reader.onload = function(ev) {
      job.stage(0.4, 0.97, 400 + file.size / 3000);
      RP.openImage(ev.target.result);
      // a choice dialog may come first, or nothing (cancelled): don't hold
      // the bar open waiting
      setTimeout(function() { if (RP.photoJob === job && !RP.photoJobTaken) { job.done(); RP.photoJob = null; } }, 0);
      RP.photoJobTaken = false;
    };
    reader.onerror = function() { job.done(); RP.photoJob = null; };
    reader.readAsDataURL(file);
  }
  RP.dom.fileInput.addEventListener('change', function(e) {
    var file = e.target.files[0];
    if (!file) return;
    readPhoto(file);
    RP.dom.fileInput.value = '';
  });

  wrap.addEventListener('mouseleave', function() {
    if (RP.hoveredNode) { RP.hoveredNode = null; RP.render(); }
  });

  wrap.addEventListener('dragover', function(e) { e.preventDefault(); });
  wrap.addEventListener('drop', function(e) {
    e.preventDefault();
    var file = e.dataTransfer.files[0];
    if (!file || !file.type.startsWith('image/')) return;
    readPhoto(file);
  });

  // ======================================================================
  // BUTTON HANDLERS
  // ======================================================================
  RP.dom.btnZoomIn.addEventListener('click', function() { RP.zoomAt(1.3); });
  RP.dom.btnZoomOut.addEventListener('click', function() { RP.zoomAt(0.77); });
  RP.dom.btnFit.addEventListener('click', RP.resetView);

  // Every tool button carries data-tool, which setTool already reads to
  // decide which one lights up — so bind from the same attribute rather
  // than hand-wiring each id. The old per-button list meant adding a
  // button and forgetting to wire it produced a control that highlighted
  // correctly and did nothing, which is exactly what happened to Point.
  var toolBtns = document.querySelectorAll('[data-tool]');
  for (var tb = 0; tb < toolBtns.length; tb++) {
    (function(btn) {
      btn.addEventListener('click', function() {
        // The active tool's button again ends it, like Esc (a polyline
        // keeps what's drawn)
        if (btn.dataset.tool === RP.activeTool && RP.activeTool !== 'constrain') {
          if (RP.poly) RP.finishPolyline();
          else RP.cancelDrawing();
          return;
        }
        RP.setTool(btn.dataset.tool);
      });
    })(toolBtns[tb]);
  }

  // Same attribute-driven binding as the tool buttons above, for the same
  // reason: a button that highlights and does nothing is the failure mode.
  var docBtns = document.querySelectorAll('[data-doc]');
  for (var db = 0; db < docBtns.length; db++) {
    (function(btn) {
      btn.addEventListener('click', function() { RP.switchDoc(btn.dataset.doc); });
    })(docBtns[db]);
  }

  if (RP.wireConstraintPanel) RP.wireConstraintPanel();
  if (RP.wireModeSwitch) RP.wireModeSwitch();

  var btnField = document.getElementById('btn-field-boundary');
  if (btnField) {
    btnField.addEventListener('click', function() {
      if (!RP.imgNaturalW || !RP.imgNaturalH) { RP.showMessage('Load an image first.'); return; }
      (RP.hasFieldBoundary()
        ? RP.askConfirm({ title: 'Replace the field walls?', text: 'The existing walls are removed and new ones drawn round the mat.', ok: 'Replace' })
        : Promise.resolve(true)).then(function(ok) {
        if (!ok) return;
        RP.pushHistory('Add field walls');
        RP.createFieldBoundary();
        if (RP.updateLayerList) RP.updateLayerList();
        RP.refreshSketchUI();
      });
    });
  }

  function toggleSnap() {
    RP.snapEnabled = !RP.snapEnabled;
    if (RP.dom.btnSnap) RP.dom.btnSnap.classList.toggle('active', RP.snapEnabled);
    if (RP.dom.btnSidebarSnap) {
      RP.dom.btnSidebarSnap.classList.toggle('active', RP.snapEnabled);
      // A switch shows its own state, so the caption stays put.
      RP.dom.btnSidebarSnap.setAttribute('aria-pressed', RP.snapEnabled ? 'true' : 'false');
    }
    if (RP.dom.infoSnap) RP.dom.infoSnap.textContent = RP.snapEnabled ? 'On' : 'Off';
    if (!RP.snapEnabled) { RP.hoverSnapPoint = null; RP.render(); }
  }
  if (RP.dom.btnSnap) RP.dom.btnSnap.addEventListener('click', toggleSnap);
  if (RP.dom.btnSidebarSnap) RP.dom.btnSidebarSnap.addEventListener('click', toggleSnap);

  if (RP.dom.btnRobotConfig) {
    RP.dom.btnRobotConfig.addEventListener('click', function() {
      RP.setRobotOverlay(!RP.robotOverlayVisible);
    });
  }
  if (RP.dom.btnRobotClose) {
    RP.dom.btnRobotClose.addEventListener('click', function() { RP.setRobotOverlay(false); });
  }
  if (RP.dom.robotBackdrop) {
    RP.dom.robotBackdrop.addEventListener('click', function() { RP.setRobotOverlay(false); });
  }

  if (RP.dom.btnSetStart) {
    RP.dom.btnSetStart.addEventListener('click', function() {
      if (RP.startMarkerPlacing || RP.startMarkerPlacingHeading) {
        RP.startMarkerPlacing = false;
        RP.startMarkerPlacingHeading = false;
        RP.startMarkerPlacedPoint = null;
        RP.setLabel(RP.dom.btnSetStart, 'map-marker', 'Click on map to set');
        return;
      }
      RP.startMarkerPlacing = true;
      RP.setLabel(RP.dom.btnSetStart, 'close', 'Click the canvas… (click to cancel)');
      // Placing the marker means clicking the canvas, which the modal
      // covers — so get out of the way rather than sitting on top of it.
      RP.setRobotOverlay(false);
    });
  }

  if (RP.dom.btnClearStart) {
    RP.dom.btnClearStart.addEventListener('click', function() {
      RP.pushHistory('Clear robot start');
      RP.robotConfig.startPos = null;
      RP.robotConfig.startHeading = 0;
      RP.updateRobotUI();
      RP.render();
    });
  }

  // (Route create/switch/delete handlers removed — there is one route.)

  if (RP.dom.btnSaveProject) RP.dom.btnSaveProject.addEventListener('click', function() { RP.saveProject(); });
  var btnSaveAs = document.getElementById('btn-save-project-as');
  if (btnSaveAs) btnSaveAs.addEventListener('click', function() { RP.saveProjectAs(); });

  if (RP.dom.btnOpenProject) {
    RP.dom.btnOpenProject.addEventListener('click', function() { RP.pickProject(); });
  }

  if (RP.dom.btnInstrToggle) {
    RP.dom.btnInstrToggle.addEventListener('click', function() {
      RP.instructionsVisible = !RP.instructionsVisible;
      RP.dom.btnInstrToggle.classList.toggle('active', RP.instructionsVisible);
      var instrPanel = document.getElementById('instr-panel');
      if (instrPanel) instrPanel.style.display = RP.instructionsVisible ? '' : 'none';
      if (RP.updateDockSplit) RP.updateDockSplit();
      if (RP.instructionsVisible) RP.updateInstructions();
      else if (RP.dom.codeOutput) RP.dom.codeOutput.textContent = '';
    });
  }

  if (RP.dom.btnUndo) RP.dom.btnUndo.addEventListener('click', RP.undo);
  if (RP.dom.btnRedo) RP.dom.btnRedo.addEventListener('click', RP.redo);

  if (RP.dom.btnClearAll) {
    RP.dom.btnClearAll.addEventListener('click', function() {
      RP.askConfirm({
        title: 'Clear everything?',
        text: 'All lines, routes, calibration, robot config and code templates.' +
              (RP.projectFile() ? '\n' + RP.projectFile().name + ' is kept' + (RP.isDirty() && !RP.willAutosave() ? ' as you last saved it' : '') +
               '; this becomes a new project.' : ''),
        ok: 'Clear all', danger: true
      }).then(function(ok) {
      if (!ok) return;
      // Finish saving, then let go of the file: autosaving an empty project
      // over it would turn an undoable clear into a permanent one.
      var closing = RP.willAutosave() && RP.projectFile();
      if (closing) RP.flushSave().then(function(ok) {
        if (!ok) RP.showMessage('Your last changes could not be saved to ' + closing.name + '. Press Ctrl+Z to undo the clear.', { title: 'Could not save' });
      });
      RP.setProjectFile(null);
      RP.pushHistory('Clear all');
      RP.resetSketch();
      RP.calibration = null;
      RP.routes = [];
      RP.activeRouteId = null;
      RP.nextWpId = 1;
      RP.nextSegId = 1;
      RP.nextRouteId = 1;
      RP.selectedActionId = null;
      RP.ensureSingleRoute();
      RP.robotConfig = RP.freshRobotConfig();
      RP.codeConfig = RP.freshCodeConfig();
      RP.updateRobotUI();
      RP.updateCodeConfigUI();
      RP.updateRouteSelect();
      RP.updateSideRouteList();
      RP.render();
      RP.markSaved();
      });
    });
  }

  if (RP.dom.btnCopyCode) {
    RP.dom.btnCopyCode.addEventListener('click', function() {
      var text = RP.dom.codeOutput ? RP.dom.codeOutput.textContent : '';
      if (text) {
        navigator.clipboard.writeText(text).then(function() {
          RP.setLabel(RP.dom.btnCopyCode, 'check', 'Copied');
          setTimeout(function() { RP.setLabel(RP.dom.btnCopyCode, 'copy', 'Copy'); }, 2000);
        });
      }
    });
  }

  ['robot-drift'].forEach(function(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', RP.updateRobotConfigFromUI);
    el.addEventListener('input', RP.updateRobotConfigFromUI);
  });

  // Driven by RP.CODE_CONFIG_FIELDS (core.js) — every code-config input
  // gets wired automatically, so a new field never needs a matching entry
  // here. (This list used to be hand-maintained and separate from the
  // field table; a field added to one and not the other silently did
  // nothing when typed into, with no error anywhere.)
  RP.CODE_CONFIG_FIELDS.forEach(function(f) {
    var el = document.getElementById(f.id);
    if (!el) return;
    el.addEventListener('change', RP.updateCodeConfigFromUI);
    el.addEventListener('input', RP.updateCodeConfigFromUI);
  });

  // ======================================================================
  // KEYBOARD SHORTCUTS
  // ======================================================================
  function isTypingTarget(t) {
    if (!t) return false;
    var tag = t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (t.isContentEditable) return true;
    return false;
  }

  window.addEventListener('keydown', function(e) {
    if (e.key === 'Control') { RP.ctrlHeld = true; return; }

    // Escape closes the modal even from inside one of its fields — every
    // control in that dialog is a text input, so the typing guard below
    // would otherwise swallow the only key that dismisses it.
    if (e.key === 'Escape' && RP.robotOverlayVisible) {
      RP.setRobotOverlay(false);
      if (e.target && e.target.blur) e.target.blur();
      e.preventDefault();
      return;
    }

    if (isTypingTarget(e.target)) return;

    // Drawing: Esc / Enter end the tool (a polyline keeps what's drawn),
    // M switches a polyline's next segment between straight and curve
    if (RP.editMode !== 'route' && RP.activeTool !== 'constrain' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        if (RP.poly) RP.finishPolyline();
        else RP.cancelDrawing();
        return;
      }
      if (RP.activeTool === 'polyline' && String(e.key).toLowerCase() === 'm') {
        e.preventDefault();
        RP.polylineToggleMode();
        return;
      }
    }

    // Default mode: Delete removes the selected constraint, or else the
    // selected geometry
    if (RP.editMode !== 'route' && RP.activeTool === 'constrain' &&
        (e.key === 'Delete' || e.key === 'Backspace')) {
      if (RP.selectedConstraintId != null && RP.sketch && RP.sketch.constraints[RP.selectedConstraintId]) {
        e.preventDefault();
        RP.deleteConstraint(RP.selectedConstraintId);
        RP.selectedConstraintId = null;
        if (RP.updateConstraintDetail) RP.updateConstraintDetail();
        return;
      }
      if (RP.deleteSelectedGeometry && RP.deleteSelectedGeometry()) { e.preventDefault(); return; }
    }

    // Constraint shortcuts, constrain tool only so they cannot collide with
    // anything else. Modifier combos (Ctrl+V etc.) are left alone.
    if (RP.activeTool === 'constrain' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Panning moved to the arrow keys only, freeing WASD entirely — 'a'
      // and 'd' now match FreeCAD: 'a' is the merged horizontal/vertical
      // head (see RP.CONSTRAINT_MERGED.align — it picks whichever the
      // selected line is already closer to), 'd' is the merged dimension
      // head (length, gap to a line, radius, or angle between two lines).
      // 'c' is the merged coincident head (point-point / point-line /
      // point-arc). 'n' keeps the line-to-horizontal angle reachable on
      // its own, since the merged dimension can't express it.
      var CONSTRAINT_KEYS = {
        c: 'coincident', d: 'distance', a: 'align', h: 'horizontal',
        v: 'vertical', n: 'angle', l: 'fix',
        t: 'tangent', e: 'equal'
      };
      var ckType = CONSTRAINT_KEYS[String(e.key).toLowerCase()];
      if (ckType) {
        e.preventDefault();
        var ckRes = RP.promptConstraint(ckType);
        if (ckRes && !ckRes.ok && !ckRes.cancelled && ckRes.message) RP.showMessage(ckRes.message);
        return;
      }
    }

    if (e.key === 'Escape') {
      var didCancel = false;
      if (RP.lineDrawing) { RP.lineDrawing = false; RP.lineDrawStart = null; didCancel = true; }
      if (RP.startMarkerPlacing || RP.startMarkerPlacingHeading) {
        RP.startMarkerPlacing = false;
        RP.startMarkerPlacingHeading = false;
        RP.startMarkerPlacedPoint = null;
        if (RP.dom.btnSetStart) RP.setLabel(RP.dom.btnSetStart, 'map-marker', 'Click on map to set');
        didCancel = true;
      }
      if (RP.sketchSelection && RP.sketchSelection.length) {
        RP.clearSketchSelection();
        RP.refreshSketchUI();
        didCancel = true;
      }
      if (didCancel) {
        RP.hoverSnapPoint = null;
        wrap.classList.remove('drawing-route');
        RP.render();
        e.preventDefault();
      }
      return;
    }

    // Mode switching. Digits pick a mode directly, Tab flips between them
    // — none of these collide with arrow-key panning or the constraint letters.
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === '1') { e.preventDefault(); RP.setEditMode('sketch'); return; }
      if (e.key === '2') { e.preventDefault(); RP.setEditMode('route'); return; }
      if (e.key === 'Tab') {
        e.preventDefault();
        RP.setEditMode(RP.editMode === 'sketch' ? 'route' : 'sketch');
        return;
      }
    }

    if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) { e.preventDefault(); RP.undo(); return; }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) { e.preventDefault(); RP.redo(); return; }

    if (e.key === '+' || e.key === '=') { if (e.ctrlKey || e.metaKey) e.preventDefault(); RP.zoomAt(1.3); return; }
    if (e.key === '-') { if (e.ctrlKey || e.metaKey) e.preventDefault(); RP.zoomAt(0.77); return; }
    if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey) { RP.resetView(); return; }
    // The mat photo as taken, while it's muted (Config > Appearance)
    if ((e.key === 'o' || e.key === 'O') && !e.ctrlKey && !e.metaKey && RP.matAdjusted && RP.matAdjusted()) { RP.toggleMatOriginal(); return; }

    if (!e.ctrlKey && !e.metaKey) {
      var panStep = 30 / RP.scale;
      // Arrow keys only — WASD was freed up so 'a' and 'd' could become
      // constraint hotkeys (see CONSTRAINT_KEYS above) without colliding
      // with panning. Unconditional: no tool may claim the arrow keys.
      switch (e.key.toLowerCase()) {
        case 'arrowup':    RP.offsetY += panStep; RP.render(); e.preventDefault(); return;
        case 'arrowdown':  RP.offsetY -= panStep; RP.render(); e.preventDefault(); return;
        case 'arrowleft':  RP.offsetX += panStep; RP.render(); e.preventDefault(); return;
        case 'arrowright': RP.offsetX -= panStep; RP.render(); e.preventDefault(); return;
      }
    }
  });

  window.addEventListener('keyup', function(e) {
    if (e.key === 'Control') { RP.ctrlHeld = false; }
  });

  window.addEventListener('blur', function() {
    RP.ctrlHeld = false;
  });
};
