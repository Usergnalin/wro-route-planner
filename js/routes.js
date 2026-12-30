/* ========================================================================
   routes.js - Route graph: nodes + segments (branching allowed)
   WRO RoboMission Senior 2026 - Route Planner
   ======================================================================== */
var RP = window.RP || {};

RP.SEG_FORWARD = 'forward';
RP.SEG_BACKWARD = 'backward';
RP.SEG_MODE_NORMAL = 'normal';
RP.SEG_MODE_TELEPORT = 'teleport';
RP.SEG_MODE_LINETRACE_DIST = 'linetrace_dist';
RP.SEG_MODE_LINETRACE_JUNCT = 'linetrace_junct';
RP.SEG_MODE_WALL_ALIGN = 'wall_align';

// ---- Migration: old linear waypoints[] -> new nodes[]+segments[] ----
RP.migrateRoute = function(route) {
  if (!route.waypoints) return; // already new format
  var wps  = route.waypoints || [];
  var dirs = route.segmentDirections || [];
  var modes= route.segmentModes || [];
  var tpN  = route.segmentModeTeleportNames || [];
  var jct  = route.segmentModeJunctionCounts || [];
  route.nodes = [];
  route.segments = [];
  for (var i = 0; i < wps.length; i++) {
    route.nodes.push({ id: wps[i].id, x: wps[i].x, y: wps[i].y,
      isCheckpoint: wps[i].isCheckpoint || false,
      checkpointName: wps[i].checkpointName || null });
  }
  for (var j = 0; j < wps.length - 1; j++) {
    var dir  = dirs[j] || RP.SEG_FORWARD;
    var mode = modes[j] || RP.SEG_MODE_NORMAL;
    if (dir === 'teleport') { dir = RP.SEG_FORWARD; mode = RP.SEG_MODE_TELEPORT; }
    if ([RP.SEG_MODE_NORMAL, RP.SEG_MODE_TELEPORT,
         RP.SEG_MODE_LINETRACE_DIST, RP.SEG_MODE_LINETRACE_JUNCT,
         RP.SEG_MODE_WALL_ALIGN].indexOf(mode) < 0) {
      mode = RP.SEG_MODE_NORMAL;
    }
    route.segments.push({
      id: RP.nextSegId++,
      fromNodeId: wps[j].id, toNodeId: wps[j+1].id,
      direction: dir === RP.SEG_BACKWARD ? RP.SEG_BACKWARD : RP.SEG_FORWARD,
      mode: mode,
      teleportName: tpN[j] || null, junctionCount: jct[j] || null
    });
  }
  delete route.waypoints;
  delete route.segmentDirections;
  delete route.segmentModes;
  delete route.segmentModeTeleportNames;
  delete route.segmentModeJunctionCounts;
};

RP.migrateAllRoutes = function() {
  for (var i = 0; i < RP.routes.length; i++) RP.migrateRoute(RP.routes[i]);
};

// ---- Node / segment lookups ----
RP.findNode = function(route, nodeId) {
  for (var i = 0; i < route.nodes.length; i++)
    if (route.nodes[i].id === nodeId) return route.nodes[i];
  return null;
};

RP.findSegBetween = function(route, nodeId1, nodeId2) {
  for (var i = 0; i < route.segments.length; i++) {
    var s = route.segments[i];
    if ((s.fromNodeId === nodeId1 && s.toNodeId === nodeId2) ||
        (s.fromNodeId === nodeId2 && s.toNodeId === nodeId1)) return s;
  }
  return null;
};

// ---- Longest simple path (DFS, brute-force — fine for small graphs) ----
RP.computeLongestPath = function(route) {
  if (!route || !route.nodes || route.nodes.length === 0) return [];
  if (!route.segments || route.segments.length === 0) return [];

  var nodeById = {};
  for (var i = 0; i < route.nodes.length; i++) nodeById[route.nodes[i].id] = route.nodes[i];

  // Adjacency: nodeId -> [neighborId, ...]
  var adj = {};
  for (var ni = 0; ni < route.nodes.length; ni++) adj[route.nodes[ni].id] = [];
  for (var si = 0; si < route.segments.length; si++) {
    var s = route.segments[si];
    if (adj[s.fromNodeId]) adj[s.fromNodeId].push(s.toNodeId);
    if (adj[s.toNodeId])   adj[s.toNodeId].push(s.fromNodeId);
  }

  var bestPath = [];
  var bestDist = -1;
  var visited = {};

  function dfs(nodeId, path, dist) {
    if (path.length >= 2 && dist > bestDist) {
      bestDist = dist;
      bestPath = path.slice();
    }
    var nb = adj[nodeId] || [];
    for (var j = 0; j < nb.length; j++) {
      var nid = nb[j];
      if (visited[nid]) continue;
      var cur = nodeById[nodeId], next = nodeById[nid];
      if (!cur || !next) continue;
      visited[nid] = true;
      path.push(nid);
      dfs(nid, path, dist + RP.dist(cur.x, cur.y, next.x, next.y));
      path.pop();
      visited[nid] = false;
    }
  }

  // Always start from the first node placed (route.nodes[0])
  var startId = route.nodes[0].id;
  visited[startId] = true;
  dfs(startId, [startId], 0);

  if (bestPath.length < 2) return [];
  return bestPath.map(function(id) { return nodeById[id]; });
};

// ----------------------------------------------------------------------
// LEGACY ARC geometry — migration only
// ----------------------------------------------------------------------
// Pre-phase-8 saves stored an arc as a chord plus a signed "sagitta" (the
// perpendicular bulge, in px, of the arc's apex from the chord midpoint,
// toward n̂ = chord rotated +90°). Live arcs are real sketch entities now;
// this is only how migrateRoutesToActions turns an old bulge into a centre.
RP.arcPerp = function(ax, ay, bx, by) {
  var dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
  if (L < 1e-9) return { x: 0, y: 0, L: 0 };
  return { x: -dy / L, y: dx / L, L: L };
};

// Full arc geometry from endpoints + signed sagitta (px). Returns null when
// degenerate (near-zero chord or near-flat bulge -> treat as a straight line).
//   { cx, cy, radiusPx, sweepRad (signed, canvas math), a0 }
RP.computeArcGeom = function(ax, ay, bx, by, sag) {
  var p = RP.arcPerp(ax, ay, bx, by);
  var L = p.L;
  if (L < 1e-6 || Math.abs(sag) < 0.5) return null;
  var mx = (ax + bx) / 2, my = (ay + by) / 2;
  var half = L / 2;
  var R = (sag * sag + half * half) / (2 * Math.abs(sag));
  var t = (sag * sag - half * half) / (2 * sag); // center offset along n̂ from midpoint
  var cx = mx + p.x * t, cy = my + p.y * t;
  var apex = { x: mx + p.x * sag, y: my + p.y * sag };
  var a0 = Math.atan2(ay - cy, ax - cx);
  var a1 = Math.atan2(by - cy, bx - cx);
  var TAU = Math.PI * 2;
  var endCCW = ((a1 - a0) % TAU + TAU) % TAU;      // (0, 2π)
  var apexCCW = ((Math.atan2(apex.y - cy, apex.x - cx) - a0) % TAU + TAU) % TAU;
  // Pick the rotational direction (from a0) that sweeps through the apex.
  var sweep = (apexCCW > 0 && apexCCW < endCCW) ? endCCW : endCCW - TAU;
  return { cx: cx, cy: cy, radiusPx: R, sweepRad: sweep, a0: a0 };
};

// arcPolyline is gone — RP.Sketch.smoothPoints draws from the curve entity.

// The node/segment write path is gone. route.nodes / route.segments are
// derived READ-ONLY views (js/model/route.js), so the old mutators —
// removeSegment, removeNode, flipSegmentDirection, setSegmentMode,
// setSegmentTeleportName, setSegmentJunctionCount and the RP.selectedSegment
// they hung off — wrote to structures that the next rebuild discarded.
// Route mode's action panel is the real editor; see RP.setMoveProps.

// ---- Route CRUD ----
// There is exactly ONE route. Multi-route support bought complexity that
// was never needed; RP.routes stays an array purely so save files and the
// rendering loop keep their shape.
RP.getActiveRoute = function() {
  return RP.routes.length > 0 ? RP.routes[0] : null;
};

RP.ensureSingleRoute = function() {
  if (RP.routes.length > 1) RP.routes = RP.routes.slice(0, 1);
  if (RP.routes.length === 0) {
    RP.routes.push({
      id: RP.nextRouteId++, name: 'Route', visible: true,
      actions: []
    });
  }
  var r = RP.routes[0];
  if (!r.actions) r.actions = [];
  RP.activeRouteId = r.id;
  return r;
};

// Kept as call-site-safe no-ops: with a single route there is nothing to
// select between, and the sidebar list is now the layer list alone.
RP.updateRouteSelect = function() { RP.updateSideRouteList(); };
RP.updateSideRouteList = function() { RP.updateLayerList(); };

// Select a piece of construction geometry (line / arc / standalone point)
// in the layer list and make sure the row is actually ON SCREEN — a long
// list scrolls, and "select it in the list" is not much use if the row
// you wanted is still off the bottom. Un-collapses the panel too, since a
// collapsed list cannot show anything no matter how hard it is focused.
RP.focusGeometryInList = function(id) {
  if (id == null) return;
  RP.selectedLineId = id;
  RP.updateLayerList();
  if (RP.updateGeometryDetail) RP.updateGeometryDetail();
  var panel = document.getElementById('panel-geometry');
  if (panel) panel.classList.remove('collapsed');
  scrollToGeoRow(id);
};

// Bring a geometry row into view: its group's column scrolls to it, and the
// row of columns scrolls to that column. Only the list scrolls, never the
// page.
function scrollToGeoRow(id) {
  var el = typeof document !== 'undefined' && document.getElementById('layer-list');
  var row = el && el.querySelector && el.querySelector('[data-geo-id="' + id + '"]');
  if (!row) return;
  var body = row.closest ? row.closest('.geo-col-body') : null;
  // Glides there rather than jumping (RP.glideTo); a row already in view
  // stays put
  if (body) RP.glideIntoView('col' + body.getAttribute('data-col'), body, row, 'top', 6);
  var col = row.closest ? row.closest('.geo-col') : null;
  if (col) RP.glideIntoView('cols', el, col, 'left', 0);
}

// Geometry: one column per group, side by side (a + at the end for a new
// group; the route's eye sits in the panel header). The current group - where new geometry
// is drawn - is the lighter column; click a column's name to make it
// current, double-click to rename. Drag rows between columns to move them
// (the whole selection, if the row is part of it). The Obstacles column is
// what the collision sweep reads.
RP.updateLayerList = function() {
  var el = document.getElementById('layer-list');
  if (!el) return;
  // Rebuilding drops the row the cursor was over without firing its
  // mouseleave, so the preview has to be dropped with it or it sticks.
  RP.hoverGeoId = null;
  // Keep each column's scroll across the rebuild
  var keep = { left: el.scrollLeft || 0, cols: {} };
  if (el.querySelectorAll) {
    var oldBodies = el.querySelectorAll('.geo-col-body');
    for (var ob = 0; ob < oldBodies.length; ob++) keep.cols[oldBodies[ob].getAttribute('data-col')] = oldBodies[ob].scrollTop;
  }
  el.innerHTML = '';

  function column(key, title, opts) {
    var col = document.createElement('div');
    col.className = 'geo-col' + (opts.current ? ' is-current' : '');
    var head = document.createElement('div');
    head.className = 'geo-col-head';
    var body = document.createElement('div');
    body.className = 'geo-col-body';
    body.setAttribute('data-col', key);
    col.appendChild(head);
    col.appendChild(body);
    el.appendChild(col);
    return { col: col, head: head, body: body };
  }
  function eyeButton(on, title, onclick, disabled) {
    var eye = document.createElement('button');
    eye.className = 'layer-vis-btn';
    RP.setEye(eye, on);
    eye.title = title;
    if (disabled) eye.disabled = true;
    else eye.onclick = function(e) { e.stopPropagation(); onclick(); };
    return eye;
  }

  // ---- the route's eye, in the panel header ----
  // There is one route (RP.ensureSingleRoute), so a column for it would be
  // 180px for one switch. It hides the route in Sketch mode; it references
  // MAT geometry, so the robot document has none.
  var routeEye = document.getElementById('geo-route-eye');
  var route = RP.activeDocId !== RP.DOC_ROBOT ? RP.getActiveRoute() : null;
  if (routeEye) {
    routeEye.style.display = route ? '' : 'none';
    if (route) {
      routeEye.innerHTML = RP.icon(route.visible ? 'eye' : 'eye-off') + '<span>Route</span>';
      routeEye.classList.toggle('is-off', !route.visible);
      routeEye.title = route.visible ? 'Hide the route' : 'Show the route';
      routeEye.onclick = function(e) {
        e.stopPropagation();
        RP.pushHistory(route.visible ? 'Hide route' : 'Show route');
        route.visible = !route.visible;
        RP.updateLayerList(); RP.render();
      };
    }
  }

  // ---- geometry, by group ----
  // Each row is named by the tool that draws it (its icon) and its number
  // in that kind - the same numbers as the canvas tabs' L12 / C4
  var names = {};
  RP.lines.forEach(function(l, i) { names[l.id] = { icon: 'line', text: String(i + 1), kind: 'Line ' + (i + 1) }; });
  (RP.smooths || []).forEach(function(c, i) { names[c.id] = { icon: 'arc', text: String(i + 1), kind: 'Curve ' + (i + 1) }; });
  RP.points.forEach(function(p, i) { names[p.id] = { icon: 'point', text: p.name || String(i + 1), kind: p.name || ('Point ' + (i + 1)) }; });
  var views = RP.lines.concat(RP.smooths || [], RP.points);
  RP.ensureDefaultGroup();
  RP.ensureObstacleGroup();
  var home = RP.ensureDefaultGroup();
  var byGroup = {};
  views.forEach(function(v) {
    var gid = v.group != null && RP.findGroup(v.group) ? v.group : home.id;
    (byGroup[gid] = byGroup[gid] || []).push(v);
  });

  RP.groups.forEach(function(grp) {
    var members = byGroup[grp.id] || [];
    var isCurrent = grp.id === RP.currentGroupId;
    var gc = column('g' + grp.id, grp.name, { current: isCurrent });
    if (grp.visible === false) gc.col.classList.add('is-off');

    var title = document.createElement('span');
    title.className = 'geo-col-title';
    // The marker matters more than it looks: without it the classic
    // mistake is drawing ten lines into the wrong group and only finding
    // out when you hide it.
    title.innerHTML = RP.escapeHtml(grp.name) + '<small>' + members.length + '</small>';
    title.title = (isCurrent ? 'New geometry is drawn into this group' : 'Click to draw into this group') +
                  ' · double-click to rename' +
                  (grp.isObstacles ? ' · everything here is an obstacle for the collision check' : '');
    // Setting the current group is the FREQUENT action, so it gets the
    // plain click; renaming is rare and moves to double-click.
    title.onclick = function() {
      if (grp.id === RP.currentGroupId) return;
      RP.pushHistory('Set current group');
      RP.setCurrentGroup(grp.id);
      RP.updateLayerList(); RP.render();
      if (RP.updateDocUI) RP.updateDocUI();
    };
    title.ondblclick = function() {
      RP.askText({ title: 'Rename group', label: 'Name', value: grp.name, ok: 'Rename' }).then(function(name) {
        if (name === null) return;
        RP.pushHistory('Rename group');
        RP.renameGroup(grp.id, name || grp.name);
        RP.updateLayerList();
        if (RP.updateDocUI) RP.updateDocUI();
      });
    };
    // Its colour, left of the name: the group's own, or what its geometry is
    // drawn in without one. Obstacles' is the configured one.
    var sw = document.createElement('button');
    var own = grp.isObstacles ? null : grp.color || null;
    var shown = grp.isObstacles ? RP.colors.obstacle : own || RP.groupDefaultColor(members);
    // The group's marker, in its colour: the cone for Obstacles, the pencil
    // for the group new geometry goes into, a dot for the rest
    sw.className = 'geo-col-color' + (own || grp.isObstacles ? '' : ' is-auto');
    sw.innerHTML = grp.isObstacles ? RP.icon('obstacle') : isCurrent ? RP.icon('pencil') : '<i class="geo-col-dot"></i>';
    sw.style.color = shown;
    sw.title = grp.isObstacles ? 'Obstacles colour ' + shown + ' - click to change (also in Config > Appearance)'
             : own ? 'Colour ' + own + ' - click to change'
             : 'Drawn in the usual colours - click to give this group its own';
    sw.onclick = function(e) {
      e.stopPropagation();
      if (grp.isObstacles) {
        var wasOb = RP.colors.obstacle;
        RP.pickColor({ value: wasOb, title: 'Obstacles colour', anchor: sw,
                       onInput: function(hex) { RP.setColor('obstacle', hex); } })
          .then(function(hex) { RP.setColor('obstacle', hex || wasOb); RP.updateLayerList(); });
        return;
      }
      var was = grp.color || null;
      RP.pickColor({
        value: was || cssToHex(shown), title: grp.name + ' colour', anchor: sw, clearable: true,
        onInput: function(hex) { grp.color = hex; RP.render(); }
      }).then(function(hex) {
        // Back as it was, then (if kept) set it as one undo step
        if (was) grp.color = was; else delete grp.color;
        if (hex !== null && (hex || null) !== was) {
          RP.pushHistory(hex ? 'Group colour' : 'Clear group colour');
          RP.setGroupColor(grp.id, hex);
        }
        RP.updateLayerList(); RP.render();
      });
    };
    gc.head.appendChild(sw);
    gc.head.appendChild(title);

    // Eye then ✕, sliding in from the right on hover like the rows' (and
    // staying out while the group is hidden, so its closed eye shows)
    var tray = document.createElement('span');
    tray.className = 'geo-row-actions';
    tray.appendChild(eyeButton(grp.visible !== false, grp.visible === false ? 'Show group' : 'Hide group', function() {
      RP.pushHistory(grp.visible === false ? 'Show group' : 'Hide group');
      RP.setGroupVisible(grp.id, grp.visible === false);
      RP.updateLayerList(); RP.render();
    }));
    // Default is where everything falls back to and Obstacles is what
    // collisions read, so neither has a ✕
    if (!grp.isDefault && !grp.isObstacles) {
      var del = document.createElement('button');
      del.className = 'layer-del-btn';
      del.innerHTML = RP.icon('close');
      del.title = 'Delete the group (asks whether its geometry goes too)';
      del.onclick = function(e) {
        e.stopPropagation();
        function finish() { RP.updateLayerList(); RP.render(); if (RP.refreshSketchUI) RP.refreshSketchUI(); if (RP.updateDocUI) RP.updateDocUI(); }
        // An empty group just goes; one with geometry asks what happens to it
        if (!members.length) { RP.pushHistory('Delete group'); RP.removeGroup(grp.id); finish(); return; }
        var n = members.length;
        RP.openChoiceDialog({
          title: 'Delete the group "' + grp.name + '"?',
          text: 'It has ' + n + ' piece' + (n === 1 ? '' : 's') + ' of geometry in it.',
          choices: [
            { id: 'keep', label: 'Keep the geometry', hint: 'It moves to Default.', primary: true },
            { id: 'all', label: 'Delete the geometry too', hint: 'Constraints on it go with it. Ctrl+Z undoes.', danger: true }
          ]
        }).then(function(c) {
          if (c === 'keep') { RP.pushHistory('Delete group'); RP.removeGroup(grp.id); finish(); }
          else if (c === 'all') { RP.pushHistory('Delete group and its geometry'); RP.removeGroupAndGeometry(grp.id); finish(); }
        });
      };
      tray.appendChild(del);
    }
    gc.head.appendChild(tray);

    gc.col.dataset.gid = grp.id;       // a drop target for dragged rows (rowDrag)

    if (!members.length) {
      var empty = document.createElement('div');
      empty.className = 'geo-col-empty';
      empty.textContent = grp.isObstacles ? 'Drag geometry here to make it an obstacle' : 'Empty · drag geometry here';
      gc.body.appendChild(empty);
    }
    // Hidden geometry sinks to the bottom of its column
    var shown = members.filter(function(v) { var m = RP.constructionMeta[v.id]; return !(m && m.visible === false); });
    var hidden = members.filter(function(v) { var m = RP.constructionMeta[v.id]; return m && m.visible === false; });
    shown.concat(hidden).forEach(function(line) {
      gc.body.appendChild(geoRow(line, names[line.id] || { icon: 'line', text: '?', kind: 'Geometry' }));
    });
  });

  // ---- + : a new group ----
  var add = document.createElement('button');
  add.className = 'geo-col-add';
  add.innerHTML = RP.icon('plus');
  add.title = 'New group';
  add.onclick = function() {
    RP.askText({ title: 'New group', label: 'Name', placeholder: 'Group ' + (RP.groups.length + 1), ok: 'Add' }).then(function(name) {
      if (name === null) return;
      RP.pushHistory('Add group');
      var g = RP.groupByNameOrCreate(name || ('Group ' + (RP.groups.length + 1)));
      if (g) RP.setCurrentGroup(g.id);      // making one means you want to use it
      RP.updateLayerList(); RP.render();
      if (RP.updateDocUI) RP.updateDocUI();
      var list = document.getElementById('layer-list');
      if (list) RP.glideTo('cols', list, 'left', list.scrollWidth);
    });
  };
  el.appendChild(add);

  // Scroll back where it was, then to a selection that's new since the last
  // build (picked on the canvas, say) so it isn't highlighted out of view
  el.scrollLeft = keep.left;
  RP.resumeGlide('cols', el, 'left');
  var bodies = el.querySelectorAll ? el.querySelectorAll('.geo-col-body') : [];
  for (var nb = 0; nb < bodies.length; nb++) {
    var k = bodies[nb].getAttribute('data-col');
    if (keep.cols[k] != null) bodies[nb].scrollTop = keep.cols[k];
    RP.resumeGlide('col' + k, bodies[nb], 'top');
  }
  if (RP.selectedLineId != null && RP.selectedLineId !== RP._listShownSel) scrollToGeoRow(RP.selectedLineId);
  RP._listShownSel = RP.selectedLineId;
};

// '#rrggbb' or 'rgb(a)(r,g,b,...)' -> '#rrggbb' (the picker starts from it)
function cssToHex(c) {
  var m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(String(c));
  return m ? RP.rgbToHex(+m[1], +m[2], +m[3]) : (RP.parseHex(c) || '#ffffff');
}

// One geometry row: the tool's icon, its number and length; eye and ✕
// slide in from the right on hover. Draggable to another group.
function geoRow(line, name) {
  var div = document.createElement('div');
  div.className = 'layer-item' + (RP.selectedLineId === line.id ? ' active' : '');
  div.dataset.geoId = line.id;   // scroll target for RP.focusGeometryInList
  div.addEventListener('pointerdown', function(e) { rowDrag(e, line, name); });

  // `line.visible` is the EFFECTIVE value — the group gate is already
  // folded in by rebuildLines. So a line hidden by its group shows a
  // closed eye whose own flag is still true, and clicking it would set
  // true to true and silently do nothing. Say so instead.
  var hiddenByGroup = line.group != null && !RP.groupVisible(line.group);
  var ownMeta = RP.constructionMeta[line.id];
  var ownHidden = ownMeta && ownMeta.visible === false;

  var eye = document.createElement('button');
  eye.className = 'layer-vis-btn';
  RP.setEye(eye, line.visible !== false);
  if (hiddenByGroup) {
    eye.disabled = true;
    eye.title = 'Hidden with its group — show the group to get this back';
  } else {
    eye.title = ownHidden ? 'Show' : 'Hide';
    eye.onclick = function(e) {
      e.stopPropagation();
      // RP.lines is a rebuilt view — visibility lives on the metadata.
      RP.setConstructionVisible(line.id, !!ownHidden);
      RP.updateLayerList(); RP.render();
    };
  }

  var lbl = document.createElement('span');
  lbl.className = 'layer-item-label';
  lbl.innerHTML = RP.icon(name.icon) + '<b>' + RP.escapeHtml(name.text) + '</b>' +
                  (line.label ? '<span class="geo-len">' + RP.escapeHtml(line.label) + '</span>' : '');
  if (line.visible === false) lbl.classList.add('is-off');
  lbl.title = name.kind + (line.label ? '  ' + line.label : '');
  lbl.onclick = function() {
    // One selection with the canvas: in Sketch mode this picks it there too
    var off = RP.selectedLineId === line.id;
    if (RP.editMode !== 'route' && RP.refreshSketchUI) {
      RP.sketchSelection = off ? [] : [line.id];
      RP._listShownSel = off ? null : line.id;     // already in view: don't jump
      RP.refreshSketchUI();
      return;
    }
    RP.selectedLineId = off ? null : line.id;
    RP._listShownSel = RP.selectedLineId;
    RP.updateLayerList(); RP.render();
  };
  // Hover previews what a click would pick. Only the canvas is
  // re-rendered — rebuilding the list here would destroy the row the
  // cursor is currently on and the hover would flicker off.
  div.onmouseenter = function() { RP.hoverGeoId = line.id; RP.render(); };
  div.onmouseleave = function() {
    if (RP.hoverGeoId === line.id) { RP.hoverGeoId = null; RP.render(); }
  };

  var del = document.createElement('button');
  del.className = 'layer-del-btn';
  del.innerHTML = RP.icon('close');
  del.title = 'Delete';
  del.onclick = function(e) {
    e.stopPropagation();
    RP.removeConstructionLine(line.id);
  };

  // Into the current group (the selection with it, if this row is in it)
  var cur = RP.currentGroup();
  var mv = null;
  if (cur && line.group !== cur.id) {
    mv = document.createElement('button');
    mv.className = 'layer-vis-btn geo-move-btn';
    mv.innerHTML = RP.icon('folder-move');
    mv.title = 'Move to "' + cur.name + '" (the current group)';
    mv.onclick = function(e) {
      e.stopPropagation();
      moveRowsTo(dragTargets(line.id), cur);
    };
  }

  var tray = document.createElement('span');
  tray.className = 'geo-row-actions';
  tray.appendChild(eye);
  if (mv) tray.appendChild(mv);
  tray.appendChild(del);
  div.appendChild(lbl);
  div.appendChild(tray);
  return div;
}


// What a row's drag or move button acts on: the whole selection if the row
// is part of it, else just the row
function dragTargets(id) {
  var sel = RP.sketchSelection || [];
  return sel.indexOf(id) >= 0 ? sel.filter(function(x) { return RP.constructionMeta[x]; }) : [id];
}

function moveRowsTo(ids, grp) {
  ids = ids.filter(function(id) { var m = RP.constructionMeta[id]; return m && m.group !== grp.id; });
  if (!ids.length) return;
  RP.pushHistory(grp.isObstacles ? 'Mark obstacle' : 'Move to group');
  RP.setGeometryGroupMany(ids, grp.id);
  RP.updateLayerList(); RP.render();
  if (RP.updateDocUI) RP.updateDocUI();
}

// Drag rows to another group's column. Pointer events rather than the
// browser's drag-and-drop: the same in every browser, a label follows the
// cursor, and the row of columns scrolls when the cursor nears its left or
// right edge, so a column out of view can still be reached.
function rowDrag(e, line, name) {
  if (e.button !== 0 || (e.target.closest && e.target.closest('button'))) return;
  var sx = e.clientX, sy = e.clientY, ghost = null, over = null, raf = 0, lastX = sx, lastY = sy;
  var list = document.getElementById('layer-list');
  var ids = null;
  function targetCol(x, y) {
    var el = document.elementFromPoint(x, y);
    var col = el && el.closest ? el.closest('.geo-col') : null;
    return col && col.dataset.gid ? col : null;
  }
  function edgeScroll() {
    raf = 0;
    if (!ghost || !list) return;
    var r = list.getBoundingClientRect(), band = 48, v = 0;
    if (lastX < r.left + band) v = -Math.ceil(14 * (r.left + band - lastX) / band);
    else if (lastX > r.right - band) v = Math.ceil(14 * (lastX - (r.right - band)) / band);
    if (v) { list.scrollLeft += v; hover(lastX, lastY); raf = requestAnimationFrame(edgeScroll); }
  }
  function hover(x, y) {
    var col = targetCol(x, y);
    if (col !== over) {
      if (over) over.classList.remove('is-drop');
      over = col;
      if (over && Number(over.dataset.gid) !== line.group) over.classList.add('is-drop');
    }
  }
  function move(ev) {
    lastX = ev.clientX; lastY = ev.clientY;
    if (!ghost) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
      ids = dragTargets(line.id);
      ghost = document.createElement('div');
      ghost.className = 'geo-drag-ghost';
      ghost.innerHTML = RP.icon(name.icon) + '<b>' + RP.escapeHtml(name.text) + '</b>' +
                        (ids.length > 1 ? '<span>+' + (ids.length - 1) + ' more</span>' : '');
      document.body.appendChild(ghost);
      document.body.classList.add('geo-dragging');
    }
    ghost.style.left = (ev.clientX + 12) + 'px';
    ghost.style.top = (ev.clientY + 10) + 'px';
    hover(ev.clientX, ev.clientY);
    if (!raf) raf = requestAnimationFrame(edgeScroll);
  }
  function up(ev) {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    if (!ghost) return;                       // a click: the label's own
    ghost.remove();
    ghost = null;                             // ends the edge-scroll loop
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    ghost = null;                             // ends the edge-scroll loop
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    document.body.classList.remove('geo-dragging');
    if (over) over.classList.remove('is-drop');
    // The click that ends a drag isn't a selection click
    window.addEventListener('click', function swallow(c) { c.stopPropagation(); c.preventDefault(); }, { capture: true, once: true });
    var col = ev.type === 'pointerup' ? targetCol(ev.clientX, ev.clientY) : null;
    var grp = col && RP.findGroup(Number(col.dataset.gid));
    if (grp) moveRowsTo(ids, grp);
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}
