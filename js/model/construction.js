/* ========================================================================
   construction.js - Construction-geometry semantics over the sketch layer.

   The sketch owns POSITIONS (points, lines, constraints). This module owns
   what a construction line MEANS to the app: its label, its visibility, and
   the fact that it is a snap target rather than a route.

   RP.lines is kept alive as a flat, rebuilt view so render.js, computeSnap
   and the layer list keep working unchanged:

       [{ id, p1, p2, x1, y1, x2, y2, type, label, visible }]

   `id` is the sketch LINE entity id — there is no second id space. The view
   is ordered by entity id, which is stable, because computeSnap's
   `excludeLineIdx` and elementDrag's `lineIdx` are array indices held across
   a drag.

   TREAT THE VIEW AS READ-ONLY. Mutating RP.lines[i].x1 no longer does
   anything useful — the next rebuild discards it. Go through the helpers
   here instead.
   ======================================================================== */
var RP = window.RP || {};

RP.sketch = null;
RP.constructionMeta = {};     // line entity id -> { label, visible }
RP.autoConstrain = true;      // snap-derived constraints on draw

// ---- documents -------------------------------------------------------
// There are two sketch documents, in two different coordinate spaces:
//
//   mat    the competition field. Everything that already existed — route
//          geometry, field walls, obstacles — lives here, in mat pixels.
//   robot  the robot's own body, in ROBOT-LOCAL mm-ish pixels. Its origin
//          and facing come from the drive axis (see RP.robotFrame), not
//          from where the geometry happens to sit.
//
// They are deliberately separate sketches rather than one sketch with a
// role tag: the solver treats a sketch as one system, so a robot drawn
// into the mat would join the mat's DOF count, could be constrained to
// mat geometry, and would be dragged around by mat edits. A body and the
// field it drives over have nothing to solve together.
//
// RP.sketch / RP.constructionMeta always point at the ACTIVE document;
// the other one is parked in RP.documents. That keeps every existing
// reader (43 of them) working unchanged — they simply see whichever
// document is being edited.
RP.DOC_MAT = 'mat';
RP.DOC_ROBOT = 'robot';
RP.activeDocId = RP.DOC_MAT;
RP.documents = {};

function _freshDoc() {
  return { sketch: RP.Sketch.create({ charLength: 100 }), constructionMeta: {}, groups: [] };
}

// ---- groups ----------------------------------------------------------
// A named bag of geometry with one visibility switch. Hiding a group is
// EXACTLY hiding each of its members: invisible, unclickable, unsnappable,
// no presence at all. That is the whole feature — it is an organisation
// tool, not a second solver scope, so nothing here touches the sketch.
//
// The gate is applied once, in rebuildLines, where the `visible` field of
// the RP.lines/smooths/points view is computed. Every consumer already reads
// that field — render, snap, hit tests, selection, the layer list — so
// they all inherit group hiding without knowing groups exist.
RP.groups = [];
RP.nextGroupId = 1;
RP.currentGroupId = null;

// Every piece of geometry is in exactly ONE group — there is no
// "ungrouped" tier. A second kind of membership that behaves differently
// is a rule you have to carry in your head for no benefit, so a document
// always has a Default group and anything without one lands there.
RP.DEFAULT_GROUP_NAME = 'Default';

RP.ensureDefaultGroup = function() {
  if (!RP.groups) RP.groups = [];
  for (var i = 0; i < RP.groups.length; i++) {
    if (RP.groups[i].isDefault) return RP.groups[i];
  }
  var g = { id: RP.nextGroupId++, name: RP.DEFAULT_GROUP_NAME, visible: true, isDefault: true };
  RP.groups.unshift(g);
  if (RP.currentGroupId == null) RP.currentGroupId = g.id;
  return g;
};

// The mat document also always has an Obstacles group: being in it is what
// makes geometry an obstacle for the collision sweep (RP.obstacleSegments).
// The obstacle role is kept in step with membership (RP.syncObstacleGroup),
// so everything that reads the role - colouring, collisions - is as before,
// and RP.setGeometryRole(id, OBSTACLE_ROLE) moves geometry in. Like Default,
// it can't be deleted. The robot document has none (nothing to hit there).
RP.OBSTACLE_GROUP_NAME = 'Obstacles';

RP.obstacleGroup = function() {
  for (var i = 0; i < (RP.groups || []).length; i++) if (RP.groups[i].isObstacles) return RP.groups[i];
  return null;
};

RP.ensureObstacleGroup = function() {
  if (RP.activeDocId !== RP.DOC_MAT) return null;
  var g = RP.obstacleGroup();
  if (g) return g;
  RP.ensureDefaultGroup();
  g = { id: RP.nextGroupId++, name: RP.OBSTACLE_GROUP_NAME, visible: true, isObstacles: true };
  RP.groups.splice(1, 0, g);                 // right after Default
  return g;
};

// Role and membership in step: an obstacle (an older save's, or one marked
// from the menu) moves into the group; anything in the group is one.
RP.syncObstacleGroup = function() {
  if (RP.activeDocId !== RP.DOC_MAT) return;
  var og = RP.ensureObstacleGroup();
  for (var id in RP.constructionMeta) {
    var m = RP.constructionMeta[id];
    if (!m) continue;
    if (m.role === RP.OBSTACLE_ROLE && m.group !== og.id) m.group = og.id;
    else if (m.group === og.id && (m.role == null || m.role === 'construction')) m.role = RP.OBSTACLE_ROLE;
  }
};

// Leaving the Obstacles group stops it being one
function leaveObstacles(meta, groupId) {
  var og = RP.obstacleGroup();
  if (og && meta.group === og.id && groupId !== og.id && meta.role === RP.OBSTACLE_ROLE) meta.role = 'construction';
}

// The group new geometry is drawn into. Never null once a document has
// been touched, so drawing always has somewhere to go.
RP.currentGroup = function() {
  var g = RP.currentGroupId != null ? RP.findGroup(RP.currentGroupId) : null;
  return g || RP.ensureDefaultGroup();
};

// Setting a group current also SHOWS it. Otherwise the next line drawn
// vanishes the instant it is created, which reads as drawing being
// broken rather than as the group being hidden.
RP.setCurrentGroup = function(groupId) {
  var g = RP.findGroup(groupId);
  if (!g) return false;
  RP.currentGroupId = g.id;
  if (g.visible === false) g.visible = true;
  RP.rebuildLines();
  return true;
};

RP.findGroup = function(groupId) {
  for (var i = 0; i < RP.groups.length; i++) {
    if (RP.groups[i].id === groupId) return RP.groups[i];
  }
  return null;
};

// `groups` defaults to the ACTIVE document's, which is what the RP.lines
// view wants. Readers that name a document explicitly — obstacleSegments,
// robotFootprint — must pass that document's own groups, or they would
// consult whichever document happens to be open instead.
RP.groupVisible = function(groupId, groups) {
  if (groupId == null) return true;          // ungrouped geometry is always shown
  var list = groups || RP.groups || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === groupId) return list[i].visible !== false;
  }
  return true;                               // a dangling id must not hide anything
};

// A group's own colour for its geometry ('#rrggbb'), or null: drawn in the
// usual colours. The Obstacles group has its own (Config > Appearance).
RP.groupColor = function(groupId) {
  var g = groupId != null ? RP.findGroup(groupId) : null;
  return g && !g.isObstacles && g.color ? g.color : null;
};
// What a group's geometry is drawn in without a colour of its own, from
// what's in it (the most of): mat lines their reference colour (edges
// fainter), field walls and the drive axis theirs, drawn geometry the
// solver's status colour - dimmed in Route mode, as render.js draws them
RP.groupDefaultColor = function(members) {
  var route = RP.editMode === 'route';
  var count = {}, best = null;
  (members || []).forEach(function(v) {
    var k = v.role === RP.REFERENCE_ROLE ? ((RP.constructionMeta[v.id] || {}).refKind === 'edge' ? 'edge' : 'reference')
          : v.role === RP.FIELD_ROLE || v.role === RP.DRIVE_ROLE || v.role === RP.OBSTACLE_ROLE ? v.role : 'drawn';
    count[k] = (count[k] || 0) + 1;
    if (!best || count[k] > count[best]) best = k;
  });
  if (best === 'reference' || best === 'edge')
    return RP.colorAlpha(RP.colors.reference, (route ? 0.45 : 1) * (best === 'edge' ? 0.55 : 1));
  if (best === RP.FIELD_ROLE) return RP.colorAlpha(RP.colors.fieldWall, route ? 0.30 : 0.75);
  if (best === RP.DRIVE_ROLE) return RP.colors.driveAxis;
  if (best === RP.OBSTACLE_ROLE) return RP.colors.obstacle;
  if (route) return 'rgba(90,150,90,0.45)';
  return RP.sketchStatusColor ? RP.sketchStatusColor() : '#ffffff';
};
RP.setGroupColor = function(groupId, hex) {
  var g = RP.findGroup(groupId);
  if (!g) return false;
  var h = hex ? RP.parseHex(hex) : null;
  if (h) g.color = h; else delete g.color;
  return true;
};

RP.addGroup = function(name) {
  RP.ensureDefaultGroup();
  var g = { id: RP.nextGroupId++, name: String(name || 'Group ' + (RP.groups.length + 1)), visible: true };
  RP.groups.push(g);
  return g;
};

RP.renameGroup = function(groupId, name) {
  var g = RP.findGroup(groupId);
  if (!g) return false;
  g.name = String(name || g.name);
  return true;
};

RP.setGroupVisible = function(groupId, visible) {
  var g = RP.findGroup(groupId);
  if (!g) return false;
  g.visible = !!visible;
  RP.rebuildLines();
  return true;
};

// Deleting a group never deletes geometry — the members simply become
// ungrouped, and therefore visible again. Losing drawn work to a tidying
// action would be a very unpleasant surprise.
RP.removeGroup = function(groupId) {
  var at = -1;
  for (var i = 0; i < RP.groups.length; i++) if (RP.groups[i].id === groupId) { at = i; break; }
  if (at < 0) return false;
  // Default is the floor everything falls back to, so it cannot be the
  // thing that disappears; Obstacles is what collisions read.
  if (RP.groups[at].isDefault || RP.groups[at].isObstacles) return false;
  RP.groups.splice(at, 1);
  var home = RP.ensureDefaultGroup();
  for (var id in RP.constructionMeta) {
    if (RP.constructionMeta[id] && RP.constructionMeta[id].group === groupId) {
      RP.constructionMeta[id].group = home.id;
    }
  }
  if (RP.currentGroupId === groupId) RP.currentGroupId = home.id;
  RP.rebuildLines();
  return true;
};

// Delete a group AND everything in it (the caller pushes the one undo
// step). Lines and curves go with their ends unless other geometry is built
// on them; a standalone point that something is built on stays (in
// Default). -> how many pieces were deleted.
RP.removeGroupAndGeometry = function(groupId) {
  var g = RP.findGroup(groupId);
  if (!g || g.isDefault || g.isObstacles) return 0;
  var sk = RP.ensureSketch(), ids = RP.entitiesInGroup(groupId), n = 0;
  // lines and curves first, so points they used are free to go after
  ids.sort(function(a, b) { return (sk.entities[a] && sk.entities[a].type === 'point') - (sk.entities[b] && sk.entities[b].type === 'point'); });
  ids.forEach(function(id) {
    var e = sk.entities[id];
    if (!e) return;
    if (e.type === 'point') {
      if (RP.sketchPointInUse(sk, id)) return;
      RP.Sketch.removeEntity(sk, id);
    } else {
      var ends = RP.Sketch.pointsOf(sk, id);
      RP.Sketch.removeEntity(sk, id);
      ends.forEach(function(p) { if (sk.entities[p] && !RP.sketchPointInUse(sk, p)) RP.Sketch.removeEntity(sk, p); });
    }
    delete RP.constructionMeta[id];
    if (RP.selectedLineId === id) RP.selectedLineId = null;
    n++;
  });
  RP.sketchSelection = (RP.sketchSelection || []).filter(function(id) { return sk.entities[id]; });
  RP.removeGroup(groupId);           // anything left (in use) falls back to Default
  RP.solveSketch();
  if (RP.rebuildRouteViews) RP.rebuildRouteViews();
  return n;
};

RP.setGeometryGroup = function(entityId, groupId) {
  var meta = RP.constructionMeta[entityId];
  if (!meta) return false;
  groupId = (groupId == null) ? RP.ensureDefaultGroup().id : groupId;
  leaveObstacles(meta, groupId);
  meta.group = groupId;
  RP.rebuildLines();
  return true;
};

// Move geometry into a group in one action. `ids` is whatever the caller
// decided the target is — see RP.groupAssignmentTargets, which resolves
// "the thing I right-clicked" against "the things I had selected".
RP.setGeometryGroupMany = function(ids, groupId) {
  var n = 0;
  for (var i = 0; i < ids.length; i++) {
    if (RP.constructionMeta[ids[i]]) {
      leaveObstacles(RP.constructionMeta[ids[i]], groupId);
      RP.constructionMeta[ids[i]].group = groupId;
      n++;
    }
  }
  if (n) RP.rebuildLines();
  return n;
};

// Right-clicking geometry that is part of the current selection acts on
// the WHOLE selection; right-clicking outside it acts on just that one.
// That is what file managers do, and it means shift-clicking a dozen
// lines then assigning them is still two clicks rather than twenty-four.
RP.groupAssignmentTargets = function(clickedId) {
  var sel = RP.sketchSelection || [];
  if (clickedId != null && sel.indexOf(clickedId) < 0) return [clickedId];
  if (sel.length) return sel.slice();
  return clickedId != null ? [clickedId] : [];
};

// Find by name, or make it. This is what the "Group…" prompt uses, so
// typing a name that already exists joins it rather than making a second
// group with the same label.
RP.groupByNameOrCreate = function(name) {
  var want = String(name || '').trim();
  if (!want) return null;
  for (var i = 0; i < RP.groups.length; i++) {
    if (RP.groups[i].name.toLowerCase() === want.toLowerCase()) return RP.groups[i];
  }
  return RP.addGroup(want);
};

RP.entitiesInGroup = function(groupId) {
  var out = [];
  for (var id in RP.constructionMeta) {
    var m = RP.constructionMeta[id];
    if (m && (m.group == null ? null : m.group) === groupId) out.push(Number(id));
  }
  return out;
};

RP.ensureSketch = function() {
  if (!RP.sketch) RP.sketch = RP.Sketch.create({ charLength: 100 });
  return RP.sketch;
};

// Park the live document back into the map. Call before reading or
// replacing RP.documents wholesale, so the active one is never stale.
RP.parkActiveDoc = function() {
  RP.documents[RP.activeDocId] = {
    sketch: RP.ensureSketch(),
    constructionMeta: RP.constructionMeta,
    groups: RP.groups,
    nextGroupId: RP.nextGroupId,
    currentGroupId: RP.currentGroupId
  };
  return RP.documents;
};

RP.getDoc = function(id) {
  if (id === RP.activeDocId) {
    return { sketch: RP.ensureSketch(), constructionMeta: RP.constructionMeta,
             groups: RP.groups, nextGroupId: RP.nextGroupId,
             currentGroupId: RP.currentGroupId };
  }
  if (!RP.documents[id]) RP.documents[id] = _freshDoc();
  return RP.documents[id];
};

RP.setActiveDoc = function(id) {
  if (id !== RP.DOC_ROBOT) id = RP.DOC_MAT;
  if (id === RP.activeDocId && RP.sketch) return false;
  RP.parkActiveDoc();
  var doc = RP.documents[id] || (RP.documents[id] = _freshDoc());
  RP.sketch = doc.sketch;
  RP.constructionMeta = doc.constructionMeta;
  RP.groups = doc.groups || (doc.groups = []);
  RP.nextGroupId = doc.nextGroupId || 1;
  RP.currentGroupId = doc.currentGroupId != null ? doc.currentGroupId : null;
  RP.ensureDefaultGroup();
  RP.activeDocId = id;
  // Selections are per-document ids; carrying them across would highlight
  // an unrelated entity that happens to share a number.
  RP.selectedLineId = null;
  if (RP.clearSketchSelection) RP.clearSketchSelection();
  RP.hoverGeoId = null;
  RP.rebuildLines();
  return true;
};

RP.resetSketch = function() {
  RP.sketch = RP.Sketch.create({ charLength: 100 });
  RP.constructionMeta = {};
  RP.groups = [];
  RP.nextGroupId = 1;
  RP.currentGroupId = null;
  RP.ensureDefaultGroup();
  RP.activeDocId = RP.DOC_MAT;
  RP.documents = {};
  RP.lines = [];
  RP.smooths = [];
  RP.points = [];
  RP.selectedLineId = null;
};

// ---- the RP.lines view ----------------------------------------------
RP.rebuildLines = function() {
  var sk = RP.ensureSketch();
  RP.syncObstacleGroup();
  var ids = RP.Sketch.entityIds(sk);
  var out = [];
  var smoothsOut = [];
  var ptsOut = [];
  for (var i = 0; i < ids.length; i++) {
    var e = sk.entities[ids[i]];
    if (!e) continue;

    // A standalone point is a point that carries construction metadata of
    // its own. Points owned by a line or curve have none, which is what
    // keeps endpoints out of this view.
    if (e.type === 'point') {
      var pm = RP.constructionMeta[e.id];
      if (!pm || pm.role !== RP.POINT_ROLE) continue;
      ptsOut.push({
        id: e.id, x: e.x, y: e.y,
        role: RP.POINT_ROLE,
        group: pm.group != null ? pm.group : null,
        name: pm.label || null,
        visible: pm.visible !== false && RP.groupVisible(pm.group)
      });
      continue;
    }

    if (e.type === 'smooth') {
      var sm = RP.constructionMeta[e.id];
      if (!sm) continue;
      var s1 = sk.entities[e.p1], sv = sk.entities[e.vertex], s2 = sk.entities[e.p2];
      var sv2 = e.vertex2 != null ? sk.entities[e.vertex2] : null;
      if (!s1 || !sv || !s2 || (e.vertex2 != null && !sv2)) continue;
      var sgeo = RP.Sketch.smoothGeometry(sk, e);
      smoothsOut.push({
        id: e.id, p1: e.p1, vertex: e.vertex, vertex2: e.vertex2 != null ? e.vertex2 : null,
        p2: e.p2, ramp: RP.Sketch.smoothRamp(e),
        x1: s1.x, y1: s1.y, vx: sv.x, vy: sv.y, x2: s2.x, y2: s2.y,
        v2x: sv2 ? sv2.x : null, v2y: sv2 ? sv2.y : null,
        radius: sgeo ? sgeo.radius : 0,
        sweep: sgeo ? sgeo.sweep : 0,
        role: sm.role || 'construction',
        // Radius (the tightest, with a ramp), measured live like line lengths.
        label: sgeo ? ('R ' + RP.constructionLabel(0, 0, sgeo.radius, 0)) : null,
        group: sm.group != null ? sm.group : null,
        name: sm.label || null,
        visible: sm.visible !== false && RP.groupVisible(sm.group)
      });
      continue;
    }

    if (e.type !== 'line') continue;
    var meta = RP.constructionMeta[e.id];
    if (!meta) continue;              // not a construction line
    var a = sk.entities[e.p1], b = sk.entities[e.p2];
    if (!a || !b) continue;
    out.push({
      id: e.id, p1: e.p1, p2: e.p2,
      x1: a.x, y1: a.y, x2: b.x, y2: b.y,
      type: 'construction',
      role: meta.role || 'construction',
      // MEASURED LIVE from the solved coordinates. It used to be a string
      // captured at draw time, which meant every solver move left it
      // stale — constrain a length and the line moved while the mm text
      // kept reporting the old value.
      label: RP.constructionLabel(a.x, a.y, b.x, b.y),
      group: meta.group != null ? meta.group : null,
      name: meta.label || null,
      visible: meta.visible !== false && RP.groupVisible(meta.group)
    });
  }
  RP.lines = out;
  RP.smooths = smoothsOut;
  RP.points = ptsOut;
  return out;
};

// A point that exists in its own right rather than as the end of
// something. Useful for marking a mission object, a drop zone, or any
// reference you want to constrain other geometry against.
RP.POINT_ROLE = 'point';

// ---- reference geometry -------------------------------------------------
// Lines that are read, not drawn: the mat's printed lines, found in the
// photo (js/model/line-detect.js). Their points are LOCKED - left out of
// the solve altogether (RP.Sketch.buildIndex), so hundreds of them cost the
// solver nothing and need no fix constraints or lock badges. They can be
// snapped and constrained to, not dragged; "Convert to normal line" gives
// one its own free ends to edit.
RP.REFERENCE_ROLE = 'reference';
RP.REFERENCE_GROUP_NAME = 'Mat lines';
RP.REFERENCE_EDGE_GROUP_NAME = 'Mat line edges';

// The group for centres ('centre') or ink outlines ('edge')
RP.REFERENCE_KINDS = { centre: RP.REFERENCE_GROUP_NAME, edge: RP.REFERENCE_EDGE_GROUP_NAME, start: 'Start area' };

// The group for a kind of reference geometry: 'centre' (mat line centres),
// 'edge' (their outlines) or 'start' (the start area)
RP.referenceGroup = function(kind) {
  kind = RP.REFERENCE_KINDS[kind] ? kind : 'centre';
  for (var i = 0; i < RP.groups.length; i++) {
    var g0 = RP.groups[i];
    // (isReferenceEdge: how edges were marked before kinds had names)
    var k0 = g0.refKind || (g0.isReferenceEdge ? 'edge' : 'centre');
    if (g0.isReference && k0 === kind) return g0;
  }
  var g = RP.addGroup(RP.REFERENCE_KINDS[kind]);
  g.isReference = true;
  g.refKind = kind;
  return g;
};

// The start area (js/vision/start-area.js) as straight pieces: the outer
// square, the inner 250 mm one, and the centre cross between the outer
// square's mid-sides - corners shared, so the squares close
RP.startAreaPieces = function(sa) {
  if (!sa) return [];
  var out = [];
  function square(c) { for (var i = 0; i < 4; i++) out.push({ type: 'line', a: c[i], b: c[(i + 1) % 4] }); }
  square(sa.outer);
  square(sa.inner);
  var o = sa.outer, mid = function(p, q) { return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; };
  out.push({ type: 'line', a: mid(o[0], o[1]), b: mid(o[3], o[2]) });
  out.push({ type: 'line', a: mid(o[0], o[3]), b: mid(o[1], o[2]) });
  return out;
};

// What the list says about a piece that isn't a plain black line
function referenceNote(q) {
  if (q.bridge) return 'no line here: ' + q.colour + ' square';
  var out = [];
  if (q.colour && q.colour !== 'black') out.push(q.colour);
  if (q.width > 35) out.push(Math.round(q.width) + ' mm wide');
  if (q.noWhite) out.push('no white beside it');
  return out.length ? out.join(', ') : null;
}

// Mat lines as the detector gives them (js/vision/line-detect.js), in
// project coordinates: { type: 'line' | 'arc', a, b, v (arc corner), width
// (mm), colour, bridge, noWhite }. Pieces that meet share the same point
// OBJECT, and get one sketch point there. Arcs become curves (ramp 0).
// kind: 'centre' (what a line follower drives along) or 'edge' (the ink's
// outline). -> the new entity ids. The caller pushes the undo step.
RP.addReferenceLines = function(items, kind, opts) {
  opts = opts || {};
  kind = RP.REFERENCE_KINDS[kind] ? kind : 'centre';
  var sk = RP.ensureSketch(), g = RP.referenceGroup(kind), made = [];
  var byObj = typeof Map !== 'undefined' ? new Map() : null, pool = opts.pool || [];
  function pointFor(p) {
    if (byObj && byObj.has(p)) return byObj.get(p);
    var id = null;
    // an old mat point in the same place (detecting again), not yet taken
    for (var k = 0; k < pool.length && id == null; k++) {
      var q = pool[k], e = sk.entities[q.id];
      if (!q.taken && e && Math.hypot(e.x - p.x, e.y - p.y) < (opts.tol || 1)) { q.taken = true; id = q.id; e.x = p.x; e.y = p.y; }
    }
    if (id == null) id = RP.Sketch.addPoint(sk, p.x, p.y).id;
    sk.entities[id].locked = true;
    if (byObj) byObj.set(p, id);
    return id;
  }
  items.forEach(function(q) {
    var a = pointFor(q.a), b = pointFor(q.b);
    if (a === b) return;
    var ent;
    if (q.type === 'arc' && q.v) {
      var v = RP.Sketch.addPoint(sk, q.v.x, q.v.y);
      v.locked = true;
      ent = RP.Sketch.addSmooth(sk, a, v.id, b, 0);
    } else ent = RP.Sketch.addLine(sk, a, b);
    RP.constructionMeta[ent.id] = { label: kind === 'centre' ? referenceNote(q) : null, visible: true, group: g.id,
                                    role: RP.REFERENCE_ROLE, refKind: kind,
                                    width: q.width != null ? q.width : null, colour: q.colour || null, bridge: !!q.bridge };
    made.push(ent.id);
  });
  RP.rebuildLines();
  return made;
};

// Detecting again: found = { centres, edges } replaces the mat lines there
// are. A piece found again (same kind, both ends within `tol`) keeps its id
// and points, moved to where the photo now puts them, so constraints and the
// route on it carry on. An old piece not found again goes - unless a
// constraint or the route uses it; then it stays.
// -> { added, kept, removed, inUse }
RP.replaceReferenceLines = function(found, tol) {
  var sk = RP.ensureSketch();
  tol = tol != null ? tol : 15 * ((RP.calibration && RP.calibration.pixelsPerMm) || 1);
  var res = { added: 0, kept: 0, removed: 0, inUse: 0 };
  var routeIds = {};
  (RP.routes || []).forEach(function(r) { (r.actions || []).forEach(function(a) { if (a.entityId != null) routeIds[a.entityId] = true; }); });
  // found.start is the start area's pieces (RP.startAreaPieces), or
  // undefined to leave the start area there is alone
  ['centre', 'edge', 'start'].forEach(function(kind) {
    if (kind === 'start' && found.start === undefined) return;
    var list = (kind === 'edge' ? found.edges : (kind === 'start' ? found.start : found.centres)) || [];
    var old = RP.Sketch.entityIds(sk).filter(function(id) {
      var m = RP.constructionMeta[id];
      return m && m.role === RP.REFERENCE_ROLE && (m.refKind || 'centre') === kind;
    });
    var used = {}, fresh = [], movedPts = {};
    list.forEach(function(q) {
      var best = null, bd = Infinity, type = q.type === 'arc' ? 'smooth' : 'line';
      old.forEach(function(id) {
        var e = sk.entities[id];
        if (used[id] || !e || e.type !== type) return;
        var A = sk.entities[e.p1], B = sk.entities[e.p2];
        var d1 = Math.max(Math.hypot(A.x - q.a.x, A.y - q.a.y), Math.hypot(B.x - q.b.x, B.y - q.b.y));
        var d2 = Math.max(Math.hypot(A.x - q.b.x, A.y - q.b.y), Math.hypot(B.x - q.a.x, B.y - q.a.y));
        var d = Math.min(d1, d2);
        if (d < tol && d < bd) { bd = d; best = { id: id, flip: d2 < d1 }; }
      });
      if (!best) { fresh.push(q); return; }
      used[best.id] = true; res.kept++;
      var e2 = sk.entities[best.id];
      var pa = best.flip ? q.b : q.a, pb = best.flip ? q.a : q.b;
      [[e2.p1, pa], [e2.p2, pb]].forEach(function(pp) { var P = sk.entities[pp[0]]; P.x = pp[1].x; P.y = pp[1].y; movedPts[pp[0]] = true; });
      if (e2.type === 'smooth' && q.v) { var V = sk.entities[e2.vertex]; V.x = q.v.x; V.y = q.v.y; }
      var m2 = RP.constructionMeta[best.id];
      m2.width = q.width != null ? q.width : m2.width;
      m2.colour = q.colour || m2.colour;
      if (kind === 'centre') m2.label = referenceNote(q);
    });
    old.forEach(function(id) {
      if (used[id]) return;
      var e = sk.entities[id], refs = [id].concat(RP.Sketch.pointsOf(sk, id));
      var constrained = RP.Sketch.constraintIds(sk).some(function(cid) {
        return sk.constraints[cid].refs.some(function(r) { return refs.indexOf(r) >= 0; });
      });
      if (constrained || routeIds[id]) { res.inUse++; return; }
      var ends = RP.Sketch.pointsOf(sk, id);
      RP.Sketch.removeEntity(sk, id);
      delete RP.constructionMeta[id];
      ends.forEach(function(pid) { if (sk.entities[pid] && RP.sketchPointInUse && !RP.sketchPointInUse(sk, pid)) RP.Sketch.removeEntity(sk, pid); });
      res.removed++;
    });
    // New pieces join the old points they land on (the kept pieces' ends)
    var pool = Object.keys(movedPts).map(function(pid) { return { id: Number(pid), taken: false }; });
    res.added += RP.addReferenceLines(fresh, kind, { pool: pool, tol: Math.max(1, tol / 10) }).length;
  });
  RP.solveSketch();
  if (RP.rebuildRouteViews) RP.rebuildRouteViews();
  return res;
};

RP.isReferenceLine = function(id) {
  var m = RP.constructionMeta[id];
  return !!(m && m.role === RP.REFERENCE_ROLE);
};

// A reference line made ordinary: it gets its own free ends where it is, so
// it can be dragged and dimensioned. Constraints from other geometry stay
// on the locked points (the mat) they were made to. Keeps its id - routes
// driving it keep driving it. Moves to the current group.
RP.convertReferenceLine = function(id) {
  var sk = RP.ensureSketch(), e = sk.entities[id], m = RP.constructionMeta[id];
  if (!e || (e.type !== 'line' && e.type !== 'smooth') || !RP.isReferenceLine(id)) return false;
  var olds = RP.Sketch.pointsOf(sk, id);
  // Every defining point (ends, and a curve's corner points) gets a free copy
  ['p1', 'p2', 'vertex', 'vertex2'].forEach(function(k) {
    if (e[k] == null) return;
    var q = sk.entities[e[k]];
    e[k] = RP.Sketch.addPoint(sk, q.x, q.y).id;
  });
  // Old points no longer used by any line or constraint go
  olds.forEach(function(pid) {
    var used = RP.Sketch.entityIds(sk).some(function(oid) {
      var o = sk.entities[oid];
      return o && o.type !== 'point' && RP.Sketch.pointsOf(sk, oid).indexOf(pid) >= 0;
    }) || RP.Sketch.constraintIds(sk).some(function(cid) { return sk.constraints[cid].refs.indexOf(pid) >= 0; });
    if (!used) delete sk.entities[pid];
  });
  m.role = 'construction';
  m.group = RP.currentGroup().id;
  RP.solveSketch();
  return true;
};

RP.addConstructionPoint = function(x, y, opts) {
  opts = opts || {};
  var sk = RP.ensureSketch();
  var p = RP.Sketch.addPoint(sk, x, y);
  RP.constructionMeta[p.id] = {
    label: opts.name || null, visible: true, role: RP.POINT_ROLE,
    group: RP.currentGroup().id
  };
  var added = RP.autoConstrainPoint(p.id, opts.snap);
  var res = RP.solveSketch();
  if (res && res.status === 'conflict' && added.length) {
    for (var i = 0; i < added.length; i++) RP.Sketch.removeConstraint(sk, added[i].id);
    RP.solveSketch();
    added = [];
  }
  return { point: p, constraints: added };
};

// Create a construction curve (arc or smooth corner, js/sketch/smooth.js),
// drawn by its two ends like a line. Its corner points - where its tangents
// meet - are real sketch points you can drag or constrain:
//   - both ends snapped onto the ends of single lines: it joins them
//     smoothly - one corner point where the lines cross, or two (the U-turn
//     and anything else past 180 degrees) - and each line is made tangent
//     (its corner point on the line);
//   - otherwise a 90 degree arc to start with (corner point to the left of
//     the drawn chord, or wherever opts.vertex says).
// opts.ramp: its shape (default 0, an arc).
RP.addConstructionSmooth = function(x1, y1, x2, y2, opts) {
  opts = opts || {};
  var sk = RP.ensureSketch();
  var dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy);
  if (L < 1e-6) return null;
  var ramp = opts.ramp == null ? RP.Sketch.SMOOTH_DEFAULT_RAMP : opts.ramp;

  function lineAt(snap) {
    if (!snap || snap.kind !== 'endpoint' || snap.pointId == null) return null;
    var ls = RP.entitiesEndingAt(sk, snap.pointId, 'line');
    return ls.length === 1 ? ls[0] : null;
  }
  // A line's heading running INTO its end at `at` (or out of it, out = true)
  function headingAt(line, at, out) {
    var find = RP.Sketch.coincidenceClusters(sk);
    var nearId = find(line.p1) === find(at) ? line.p1 : line.p2;
    var farP = sk.entities[nearId === line.p1 ? line.p2 : line.p1], nearP = sk.entities[nearId];
    var h = Math.atan2(nearP.y - farP.y, nearP.x - farP.x);
    return out ? h + Math.PI : h;
  }
  var la = lineAt(opts.startSnap), lb = lineAt(opts.endSnap);
  var corners = null;    // [{x, y}] one or two
  if (opts.vertex) corners = [opts.vertex];
  if (!corners && la && lb) corners = joinCorners(headingAt(la, opts.startSnap.pointId),
                                                  headingAt(lb, opts.endSnap.pointId, true));
  // One end on a line: start (or end) along it, the corner point where the
  // legs come out equal - so the line already drawn need not move.
  if (!corners && (la || lb)) {
    var h = la ? headingAt(la, opts.startSnap.pointId) : headingAt(lb, opts.endSnap.pointId, true);
    var ux = Math.cos(h), uy = Math.sin(h), along = ux * dx + uy * dy;
    if (along > 1e-6) {
      var t = L * L / (2 * along);
      var v = la ? { x: x1 + t * ux, y: y1 + t * uy } : { x: x2 - t * ux, y: y2 - t * uy };
      if (RP.Sketch.smoothShapeOf([x1, y1, v.x, v.y, x2, y2], ramp)) corners = [v];
    }
  }
  if (!corners) corners = [{ x: (x1 + x2) / 2 - dy / 2, y: (y1 + y2) / 2 + dx / 2 }];

  // Corner points for a curve from (x1, y1) heading hA to (x2, y2) heading
  // hB: where the tangents cross if that makes a curve under 180 degrees,
  // else two corner points for the long way round.
  function joinCorners(hA, hB) {
    var ux = Math.cos(hA), uy = Math.sin(hA), wx = Math.cos(hB), wy = Math.sin(hB);
    var den = ux * wy - uy * wx;
    if (Math.abs(den) > 1e-6) {
      // v = start + t u = end + sB w: ahead of the start, behind the end
      var t = (dx * wy - dy * wx) / den, sB = (dx * uy - dy * ux) / den;
      var v = { x: x1 + t * ux, y: y1 + t * uy };
      if (t > 1e-6 && sB < -1e-6 &&
          RP.Sketch.smoothShapeOf([x1, y1, v.x, v.y, x2, y2], ramp)) return [v];
    }
    // The long way: turn towards the side the far end is on
    var side = (ux * dy - uy * dx) >= 0 ? 1 : -1;
    var sweep = hB - hA;
    while (sweep > Math.PI) sweep -= 2 * Math.PI;
    while (sweep <= -Math.PI) sweep += 2 * Math.PI;
    if ((sweep >= 0 ? 1 : -1) !== side) sweep += side * 2 * Math.PI;
    if (Math.abs(sweep) >= 2 * Math.PI - 1e-3) return null;
    var R = L / (2 * Math.max(Math.abs(Math.sin(sweep / 2)), 0.05));
    var ctl = RP.Sketch.smoothControls({ x: x1, y: y1 }, hA, sweep, R, ramp, true);
    return [ctl.vertex, ctl.vertex2];
  }

  var p1 = RP.Sketch.addPoint(sk, x1, y1);
  var pv = RP.Sketch.addPoint(sk, corners[0].x, corners[0].y);
  var pv2 = corners[1] ? RP.Sketch.addPoint(sk, corners[1].x, corners[1].y) : null;
  var p2 = RP.Sketch.addPoint(sk, x2, y2);
  var sm = RP.Sketch.addSmooth(sk, p1.id, pv.id, p2.id, ramp, pv2 ? pv2.id : null);
  RP.constructionMeta[sm.id] = { label: opts.name || null, visible: true, group: RP.currentGroup().id };

  var added = [];
  added = added.concat(RP.autoConstrainPoint(p1.id, opts.startSnap));
  added = added.concat(RP.autoConstrainPoint(p2.id, opts.endSnap));
  var res = RP.solveSketch();
  if (res && res.status === 'conflict' && added.length) {
    for (var i = 0; i < added.length; i++) RP.Sketch.removeConstraint(sk, added[i].id);
    RP.solveSketch();
    added = [];
  }
  // Tangency at each end that joins a line (smooth_tangent_at: oriented,
  // so the line can't fold back over the curve). Judged on its own, after
  // the joins, so a rejected tangent can't take them down.
  var tangents = [];
  [[la, p1], [lb, p2]].forEach(function(pair) {
    var line = pair[0];
    if (!RP.autoConstrain || !line) return;
    try {
      var c = RP.Sketch.addConstraint(sk, 'smooth_tangent_at', [line.id, sm.id, pair[1].id]);
      var r2 = RP.Sketch.solve(sk);
      if (r2.status === 'conflict' || r2.status === 'redundant') RP.Sketch.removeConstraint(sk, c.id);
      else tangents.push(c);
    } catch (err) { /* never fatal */ }
  });
  RP.solveSketch();
  return { smooth: sm, p1: p1, vertex: pv, vertex2: pv2, p2: p2, constraints: added, tangents: tangents };
};

// Split a one-corner-point curve where its heading has turned half way:
// the same curve, now with two corner points (so it can be dragged past
// 180 degrees, and its apex tangent constrained). Constraints that held the
// corner point on the END tangent line move to the new second corner point.
// The caller pushes history. -> true when split.
RP.splitCurve = function(entityId) {
  var sk = RP.ensureSketch();
  var e = sk.entities[entityId];
  if (!e || e.type !== 'smooth' || e.vertex2 != null) return false;
  var g = RP.Sketch.smoothGeometry(sk, e);
  if (!g) return false;
  var ctl = RP.Sketch.smoothControls(g.start, g.h0, g.sweep, g.radius, g.ramp, true);
  var v = sk.entities[e.vertex];
  var v2 = RP.Sketch.addPoint(sk, ctl.vertex2.x, ctl.vertex2.y);
  var h0 = g.h0, h1 = g.h0 + g.sweep;
  function off(line, h) {   // how far a line's direction is from heading h (mod 180)
    var a = sk.entities[line.p1], b = sk.entities[line.p2];
    var d = Math.atan2(b.y - a.y, b.x - a.x) - h;
    return Math.abs(Math.sin(d));
  }
  RP.Sketch.constraintsOn(sk, e.vertex).forEach(function(c) {
    if (c.type !== 'point_on_line') return;
    var line = sk.entities[c.refs[1]];
    if (line && off(line, h1) < off(line, h0)) c.refs[0] = v2.id;
  });
  v.x = ctl.vertex.x; v.y = ctl.vertex.y;
  e.vertex2 = v2.id;
  RP.solveSketch();
  return true;
};

// The reverse: back to one corner point, where the start and end tangents
// cross. Only for turns under JOIN_BELOW. Constraints on the second corner
// point move to the one that is left (duplicates are dropped).
RP.CURVE_JOIN_BELOW = 170 * Math.PI / 180;
RP.joinCurve = function(entityId) {
  var sk = RP.ensureSketch();
  var e = sk.entities[entityId];
  if (!e || e.type !== 'smooth' || e.vertex2 == null) return false;
  var g = RP.Sketch.smoothGeometry(sk, e);
  if (!g || Math.abs(g.sweep) >= RP.CURVE_JOIN_BELOW) return false;
  var ctl = RP.Sketch.smoothControls(g.start, g.h0, g.sweep, g.radius, g.ramp, false);
  var v = sk.entities[e.vertex], v2id = e.vertex2;
  var seen = {};
  RP.Sketch.constraintsOn(sk, e.vertex).forEach(function(c) { seen[c.type + ':' + c.refs.join(',')] = true; });
  RP.Sketch.constraintsOn(sk, v2id).forEach(function(c) {
    var refs = c.refs.map(function(r) { return r === v2id ? e.vertex : r; });
    var key = c.type + ':' + refs.join(',');
    if (seen[key] || refs[0] === refs[1]) { RP.Sketch.removeConstraint(sk, c.id); return; }
    seen[key] = true;
    c.refs = refs;
  });
  delete e.vertex2;
  v.x = ctl.vertex.x; v.y = ctl.vertex.y;
  if (!RP.sketchPointInUse(sk, v2id)) RP.Sketch.removeEntity(sk, v2id);
  RP.solveSketch();
  return true;
};

// Change a curve's ramp (0..1): its shape between the same points. The caller pushes history.
RP.setSmoothRamp = function(entityId, ramp) {
  var sk = RP.ensureSketch();
  var e = sk.entities[entityId];
  if (!e || e.type !== 'smooth') return false;
  var f = Number(ramp);
  if (!isFinite(f)) return false;
  e.ramp = Math.min(1, Math.max(0, f));
  RP.solveSketch();
  return true;
};

RP.solveSketch = function(opts) {
  var res = RP.Sketch.solve(RP.ensureSketch(), opts);
  RP.rebuildLines();
  return res;
};

RP.constructionLabel = function(x1, y1, x2, y2) {
  var px = RP.dist(x1, y1, x2, y2);
  var mm = RP.calibration ? px / RP.calibration.pixelsPerMm : px;
  return mm.toFixed(2) + ' mm';
};

// ---- auto-constraints from the snap system ---------------------------
// Snap stays a drawing aid; it merely OFFERS a constraint on commit. The
// two systems are never merged.
RP.autoConstrainPoint = function(pointId, snap) {
  if (!RP.autoConstrain || !snap) return [];
  var sk = RP.ensureSketch();
  var added = [];
  try {
    if (snap.kind === 'endpoint' && snap.pointId && snap.pointId !== pointId) {
      added.push(RP.Sketch.addConstraint(sk, 'coincident', [pointId, snap.pointId]));
    } else if (snap.kind === 'along-line' && snap.lineId) {
      added.push(RP.Sketch.addConstraint(sk, 'point_on_line', [pointId, snap.lineId]));
    } else if (snap.kind === 'intersection' && snap.lineIds) {
      for (var i = 0; i < snap.lineIds.length; i++) {
        added.push(RP.Sketch.addConstraint(sk, 'point_on_line', [pointId, snap.lineIds[i]]));
      }
    }
  } catch (err) { /* a rejected auto-constraint is never fatal */ }
  return added;
};

// Entities that END at the same place as this point (a curve's corner
// points do not count — they are control handles, not somewhere the curve
// reaches).
//
// Compared through the coincidence union-find, not by point id: two lines
// meeting at a corner keep their OWN endpoints and are joined by a
// coincident constraint, so an id comparison would see one line where
// there are two.
RP.entitiesEndingAt = function(sk, pointId, type) {
  var find = RP.Sketch.coincidenceClusters(sk);
  var key = find(pointId);
  var ids = RP.Sketch.entityIds(sk), out = [];
  for (var i = 0; i < ids.length; i++) {
    var e = sk.entities[ids[i]];
    if (!e || e.type !== type) continue;
    if (find(e.p1) === key || find(e.p2) === key) out.push(e);
  }
  return out;
};

// A straight drawn away from where a curve ends almost always wants to be
// TANGENT there — that is what makes the robot's path continuous instead
// of kinking. So offer it the same way snap offers coincident:
// smooth_tangent_at (js/sketch/smooth.js), which puts the curve's corner
// point next to that end on the line and keeps the line from folding back.
//
// Only applied when exactly one curve ends at the point: at a corner where
// more meet there is no way to guess which was meant.
//
// The line is swung onto the tangent first, about the shared end, keeping
// the length the user drew: tangency says nothing about length, so left to
// itself the solver would reach it by walking the far end sideways, which
// stretches or collapses the line as a side effect. Purely a starting
// guess: the constraint still goes on and the solver has the last word.
RP.seedTangentLine = function(sk, lineId, atPoint, cornerId) {
  var line = sk.entities[lineId], p = sk.entities[atPoint], v = sk.entities[cornerId];
  if (!line || !p || !v) return false;
  var find = RP.Sketch.coincidenceClusters(sk);
  var key = find(atPoint);
  var farId = (find(line.p1) === key) ? line.p2 : (find(line.p2) === key ? line.p1 : null);
  if (farId == null) return false;
  var q = sk.entities[farId];
  var tx = p.x - v.x, ty = p.y - v.y, tl = Math.hypot(tx, ty);
  var vx = q.x - p.x, vy = q.y - p.y, L = Math.hypot(vx, vy);
  if (tl < 1e-9 || L < 1e-9) return false;
  tx /= tl; ty /= tl;
  // Keep the far end on the side the user drew it, so the line swings the
  // short way round rather than flipping end-for-end.
  var s = (vx * tx + vy * ty) < 0 ? -1 : 1;
  q.x = p.x + s * L * tx;
  q.y = p.y + s * L * ty;
  return true;
};

// Swap which end of the drive axis is the nose, without redrawing it.
// Toggling metadata rather than the entity's point order keeps every
// constraint on that line measuring the same thing it did before.
RP.flipDriveAxis = function() {
  var frame = RP.robotFrame();
  if (!frame.ok) return false;
  var doc = RP.getDoc(RP.DOC_ROBOT);
  var m = doc.constructionMeta[frame.id];
  if (!m) return false;
  m.flipped = !m.flipped;
  RP.rebuildLines();
  return true;
};

// The robot's reach from its turning centre, in mm: how far the body
// sticks out ahead of, behind and either side of the point it pivots
// about. Used by the collision sweep, and reported in Config > General so the
// drive axis can be checked against the drawing.
//
// Returns null when there is no body or no calibration to convert with.
RP.robotExtentsMm = function() {
  if (!RP.calibration || !RP.calibration.pixelsPerMm) return null;
  var fp = RP.robotFootprint();
  if (!fp.ok || !fp.points.length) return null;
  var ppm = RP.calibration.pixelsPerMm;
  var maxX = -Infinity, minX = Infinity, maxY = -Infinity, minY = Infinity;
  for (var i = 0; i < fp.points.length; i++) {
    var q = fp.points[i];
    if (q.x > maxX) maxX = q.x;
    if (q.x < minX) minX = q.x;
    if (q.y > maxY) maxY = q.y;
    if (q.y < minY) minY = q.y;
  }
  // Forward is +x in the robot frame. A centre that sits outside the body
  // (a drive axis drawn ahead of the whole chassis) would give a negative
  // extent, which is not an overhang — clamp so it reads as "none".
  return {
    front: Math.max(0, maxX) / ppm,
    rear:  Math.max(0, -minX) / ppm,
    left:  Math.max(0, -minY) / ppm,
    right: Math.max(0, maxY) / ppm,
    length: (maxX - minX) / ppm,
    width:  (maxY - minY) / ppm
  };
};

RP.autoConstrainTangent = function(line, pointId, snap) {
  if (!RP.autoConstrain || !snap || snap.kind !== 'endpoint' || snap.pointId == null) return null;
  if (!line || line.type !== 'line') return null;
  var sk = RP.ensureSketch();
  var curves = RP.entitiesEndingAt(sk, snap.pointId, 'smooth');
  if (curves.length !== 1) return null;
  var cv = curves[0];
  var find = RP.Sketch.coincidenceClusters(sk);
  var atStart = find(cv.p1) === find(snap.pointId);
  var corner = atStart ? cv.vertex : (cv.vertex2 != null ? cv.vertex2 : cv.vertex);
  var end = atStart ? cv.p1 : cv.p2;

  try {
    var before = RP.Sketch.solve(sk);
    RP.seedTangentLine(sk, line.id, end, corner);
    var c = RP.Sketch.addConstraint(sk, 'smooth_tangent_at', [line.id, cv.id, end]);

    // Solve once with the curve pinned. Without this the solver is free to
    // satisfy tangency by reshaping the curve the user already drew, which
    // is alarming. Pinning steers it to the solution that moves the NEW
    // line instead. The pins come straight back off; the configuration it
    // lands on already satisfies everything.
    var pins = [];
    var pts = RP.Sketch.pointsOf(sk, cv.id) || [];
    for (var i = 0; i < pts.length; i++) {
      try { pins.push(RP.Sketch.addConstraint(sk, 'fix', [pts[i]])); } catch (e2) { /* skip */ }
    }
    var pinned = pins.length ? RP.Sketch.solve(sk) : null;
    for (var j = 0; j < pins.length; j++) RP.Sketch.removeConstraint(sk, pins[j].id);
    if (pinned && (pinned.status === 'conflict' || !pinned.ok)) RP.Sketch.solve(sk);

    var after = RP.Sketch.solve(sk);
    // An inferred constraint must never make the sketch worse than it was.
    // Redundant counts as worse here: it adds a badge and a row for an
    // equation that changes nothing.
    if (after.status === 'conflict' || after.status === 'redundant') {
      if (before.status !== after.status) {
        RP.Sketch.removeConstraint(sk, c.id);
        RP.Sketch.solve(sk);
        return null;
      }
    }
    return c;
  } catch (err) {
    return null;   // a rejected guess is never fatal
  }
};

// A 90deg snap means the user asked for an axis-aligned line; record that
// as a real horizontal/vertical constraint rather than leaving it implicit.
RP.autoConstrainAxis = function(lineId, snap) {
  if (!RP.autoConstrain || !snap || snap.kind !== '90deg') return null;
  var sk = RP.ensureSketch();
  var line = RP.Sketch.get(sk, lineId);
  if (!line) return null;
  var a = sk.entities[line.p1], b = sk.entities[line.p2];
  var dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
  try {
    if (dy < 1e-6 && dx > 1e-6) return RP.Sketch.addConstraint(sk, 'horizontal', [lineId]);
    if (dx < 1e-6 && dy > 1e-6) return RP.Sketch.addConstraint(sk, 'vertical', [lineId]);
  } catch (err) { /* ignore */ }
  return null;
};

// ---- create / remove / edit ------------------------------------------
RP.addConstructionLine = function(x1, y1, x2, y2, opts) {
  opts = opts || {};
  var sk = RP.ensureSketch();
  var a = RP.Sketch.addPoint(sk, x1, y1);
  var b = RP.Sketch.addPoint(sk, x2, y2);
  var line = RP.Sketch.addLine(sk, a.id, b.id);
  // No label stored — length is derived in rebuildLines(). `label` here is
  // reserved for an optional user-given name.
  RP.constructionMeta[line.id] = { label: opts.name || null, visible: true, group: RP.currentGroup().id };

  var added = [];
  added = added.concat(RP.autoConstrainPoint(a.id, opts.startSnap));
  added = added.concat(RP.autoConstrainPoint(b.id, opts.endSnap));
  var axis = RP.autoConstrainAxis(line.id, opts.endSnap);
  if (axis) added.push(axis);

  var res = RP.solveSketch();
  // An auto-constraint must never be able to break the sketch. If the guess
  // conflicts, drop it and keep the geometry the user actually drew.
  if (res && res.status === 'conflict' && added.length) {
    for (var i = 0; i < added.length; i++) RP.Sketch.removeConstraint(sk, added[i].id);
    RP.solveSketch();
    added = [];
  }

  // A straight drawn away from where a curve ends should leave that join
  // smooth too.
  var lineTangents = [];
  var lt1 = RP.autoConstrainTangent(line, a.id, opts.startSnap);
  if (lt1) lineTangents.push(lt1);
  var lt2 = RP.autoConstrainTangent(line, b.id, opts.endSnap);
  if (lt2) lineTangents.push(lt2);
  // Only re-solve if a tangent was actually added — autoConstrainTangent
  // already solves internally when it adds one, and when it adds none the
  // sketch is untouched since the solve above. On a mat-sized sketch that
  // redundant solve was most of the cost of drawing a plain line.
  if (lineTangents.length) RP.solveSketch();

  return { line: line, p1: a, p2: b, constraints: added, tangents: lineTangents };
};

// True if any OTHER entity is built on this point.
RP.sketchPointInUse = function(sk, pointId) {
  var ids = RP.Sketch.entityIds(sk);
  for (var i = 0; i < ids.length; i++) {
    var e = sk.entities[ids[i]];
    if (e && e.id !== pointId && RP.Sketch.referencesEntity(e, pointId)) return true;
  }
  return false;
};

RP.removeConstructionLine = function(lineId) {
  var sk = RP.ensureSketch();
  var line = RP.Sketch.get(sk, lineId);
  if (!line) return;
  // A standalone point has no sub-points to cascade, and deleting it is
  // only safe if nothing else was built on it.
  if (line.type === 'point') {
    if (RP.sketchPointInUse(sk, lineId)) return;
    RP.pushHistory('Delete point');
    RP.Sketch.removeEntity(sk, lineId);
    delete RP.constructionMeta[lineId];
    if (RP.selectedLineId === lineId) RP.selectedLineId = null;
    RP.solveSketch();
    if (RP.rebuildRouteViews) RP.rebuildRouteViews();
    if (RP.updateLayerList) RP.updateLayerList();
    if (RP.render) RP.render();
    return;
  }
  // pointsOf covers curves too, whose corner points would otherwise be orphaned.
  var ends = RP.Sketch.pointsOf(sk, lineId);

  RP.pushHistory('Delete construction geometry');
  RP.Sketch.removeEntity(sk, lineId);
  delete RP.constructionMeta[lineId];
  // Drop the endpoints too, unless something else is built on them.
  for (var i = 0; i < ends.length; i++) {
    if (!RP.sketchPointInUse(sk, ends[i])) RP.Sketch.removeEntity(sk, ends[i]);
  }
  if (RP.selectedLineId === lineId) RP.selectedLineId = null;

  RP.solveSketch();
  // A route move on the deleted geometry: its drawn segment goes with it
  // (the move stays, reported as referencing missing geometry)
  if (RP.rebuildRouteViews) RP.rebuildRouteViews();
  if (RP.updateLayerList) RP.updateLayerList();
  if (RP.render) RP.render();
};

// Move one end of a construction line. The point is pinned at the cursor
// and the rest of the sketch re-solves around it, so constrained geometry
// follows.
RP.moveConstructionEndpoint = function(lineId, which, x, y) {
  var sk = RP.ensureSketch();
  var line = RP.Sketch.get(sk, lineId);
  if (!line) return null;
  var pid = (which === 'start') ? line.p1 : line.p2;
  var res = RP.Sketch.dragPoint(sk, pid, x, y);
  RP.rebuildLines();
  return res;
};

RP.setConstructionVisible = function(lineId, visible) {
  var meta = RP.constructionMeta[lineId];
  if (meta) meta.visible = !!visible;
  RP.rebuildLines();
};

// Retag geometry. This is how a plain construction line becomes an
// obstacle, or how a line in the robot document becomes the drive axis.
// Field walls are deliberately excluded: they are generated as a fixed,
// named set and retagging one would leave wall_align pointing at
// something that is no longer a wall.
//
// The drive axis is unique per document — tagging a second line moves the
// role rather than leaving two frames to pick between.
RP.setGeometryRole = function(entityId, role) {
  var meta = RP.constructionMeta[entityId];
  if (!meta) return false;
  if (meta.role === RP.FIELD_ROLE || meta.role === RP.POINT_ROLE) return false;
  if (role === RP.DRIVE_ROLE) {
    var ids = RP.Sketch.entityIds(RP.ensureSketch());
    for (var i = 0; i < ids.length; i++) {
      var m = RP.constructionMeta[ids[i]];
      if (m && m.role === RP.DRIVE_ROLE) m.role = 'construction';
    }
  }
  var wasObstacle = meta.role === RP.OBSTACLE_ROLE;
  meta.role = role || 'construction';
  // An obstacle is a member of the Obstacles group (RP.syncObstacleGroup
  // moves it in); one that stops being one goes back to Default
  var og = RP.obstacleGroup();
  if (wasObstacle && meta.role !== RP.OBSTACLE_ROLE && og && meta.group === og.id) meta.group = RP.ensureDefaultGroup().id;
  RP.rebuildLines();
  return true;
};

// Every obstacle edge in the mat document, as plain segments the collision
// test can consume. Arcs are flattened here rather than at test time so a
// sweep does not re-flatten the same curve for every sampled pose.
RP.obstacleSegments = function() {
  var doc = RP.getDoc(RP.DOC_MAT);
  var sk = doc.sketch, meta = doc.constructionMeta;
  var segs = [];
  if (!sk) return segs;
  var obGroup = (doc.groups || []).filter(function(g) { return g.isObstacles; })[0];
  var ids = RP.Sketch.entityIds(sk);
  for (var i = 0; i < ids.length; i++) {
    var e = sk.entities[ids[i]];
    if (!e) continue;
    var m = meta[e.id];
    // An obstacle, or anything else put in the Obstacles group (field walls
    // keep their role there - wall aligns still find them)
    if (!m || !(m.role === RP.OBSTACLE_ROLE || (obGroup && m.group === obGroup.id && m.role !== RP.POINT_ROLE))) continue;
    // Hidden means inert, group or line — matching every other consumer.
    if (m.visible === false || !RP.groupVisible(m.group, doc.groups)) continue;
    if (e.type === 'line') {
      var a = sk.entities[e.p1], b = sk.entities[e.p2];
      if (a && b) segs.push({ id: e.id, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    } else if (e.type === 'smooth') {
      var sp = RP.Sketch.smoothPoints(sk, e, 32);
      for (var k = 0; k < sp.length - 1; k++) {
        segs.push({ id: e.id, x1: sp[k].x, y1: sp[k].y, x2: sp[k + 1].x, y2: sp[k + 1].y });
      }
    }
  }
  return segs;
};

// ---- field boundary --------------------------------------------------
// The walls the robot can physically hit, as REAL fixed sketch geometry.
// Once they exist, drawing a line to a wall snaps against it like anything
// else, and wall_align becomes a distance constraint rather than magic.
RP.FIELD_ROLE = 'field';
RP.FIELD_WALL_NAMES = ['top wall', 'right wall', 'bottom wall', 'left wall'];

// Geometry the robot must not drive through. Just a role on ordinary
// construction geometry, exactly like FIELD_ROLE — so obstacles are
// drawn, constrained and solved with the tools that already exist, and
// they move with the sketch instead of being a parallel world.
//
// An obstacle is a BARRIER, not a filled region: collision asks whether
// the robot's footprint crosses these edges. A solid block is its
// outline, which behaves correctly as long as the robot does not start
// inside it — see RP.simCollisions when that lands.
RP.OBSTACLE_ROLE = 'obstacle';

// The robot document's frame. One line, tagged 'drive', fixes both the
// origin and the facing: p1 is the point the robot rotates about (the
// drive-wheel axle midpoint) and p1->p2 is forward. One entity rather
// than two because an axle alone leaves "which way is forward?"
// ambiguous, and the answer cannot be guessed from a body outline.
RP.DRIVE_ROLE = 'drive';

// Roles that are structural rather than something the user drew freehand,
// so the UI can offer/deny the obstacle toggle sensibly.
RP.isTaggableRole = function(role) {
  return role !== RP.FIELD_ROLE && role !== RP.DRIVE_ROLE && role !== RP.POINT_ROLE && role !== RP.REFERENCE_ROLE;
};

// The robot's local frame, read out of the robot document.
// Returns { ox, oy, cos, sin, ok } — the rotation centre and the unit
// forward vector, in robot-document coordinates. Without a drive axis
// there is no way to know how the body is oriented, so this reports
// ok:false rather than guessing.
RP.robotFrame = function() {
  var doc = RP.getDoc(RP.DOC_ROBOT);
  var sk = doc.sketch, meta = doc.constructionMeta;
  if (!sk) return { ok: false };
  var ids = RP.Sketch.entityIds(sk);
  for (var i = 0; i < ids.length; i++) {
    var e = sk.entities[ids[i]];
    if (!e || e.type !== 'line') continue;
    var m = meta[e.id];
    if (!m || m.role !== RP.DRIVE_ROLE) continue;
    var a = sk.entities[e.p1], b = sk.entities[e.p2];
    if (!a || !b) continue;
    // Which end is the nose is a property of the ROLE, not of the line's
    // point order — so flipping it is a metadata toggle rather than
    // surgery on the sketch. Swapping p1/p2 on the entity itself would
    // silently negate any angle constraint measured against this line.
    if (m.flipped) { var t = a; a = b; b = t; }
    var dx = b.x - a.x, dy = b.y - a.y;
    var L = Math.hypot(dx, dy);
    if (L < 1e-9) continue;
    return { ok: true, id: e.id, flipped: !!m.flipped, ox: a.x, oy: a.y, cos: dx / L, sin: dy / L };
  }
  return { ok: false };
};

// The robot's outline as points in its own frame: origin at the rotation
// centre, +x forward. This is what the simulator sweeps along the route,
// so it is expressed once here and never recomputed per pose.
//
// Every visible line and curve in the robot document contributes, EXCEPT
// the drive axis itself — that is an annotation of the frame, not part of
// the body, and including it would put a phantom edge down the robot's
// centreline.
RP.robotFootprint = function() {
  var frame = RP.robotFrame();
  if (!frame.ok) return { ok: false, points: [] };
  var doc = RP.getDoc(RP.DOC_ROBOT);
  var sk = doc.sketch, meta = doc.constructionMeta;
  var pts = [];
  function push(x, y) {
    // Into the robot frame: translate to the rotation centre, then rotate
    // so forward is +x.
    var vx = x - frame.ox, vy = y - frame.oy;
    pts.push({ x: vx * frame.cos + vy * frame.sin, y: -vx * frame.sin + vy * frame.cos });
  }
  var ids = RP.Sketch.entityIds(sk);
  for (var i = 0; i < ids.length; i++) {
    var e = sk.entities[ids[i]];
    if (!e) continue;
    var m = meta[e.id];
    if (!m || m.visible === false || !RP.groupVisible(m.group, doc.groups) || m.role === RP.DRIVE_ROLE) continue;
    if (e.type === 'line') {
      var a = sk.entities[e.p1], b = sk.entities[e.p2];
      if (a && b) { push(a.x, a.y); push(b.x, b.y); }
    } else if (e.type === 'smooth') {
      var ap = RP.Sketch.smoothPoints(sk, e, 24);
      for (var j = 0; j < ap.length; j++) push(ap[j].x, ap[j].y);
    }
  }
  return { ok: pts.length > 0, points: pts };
};

RP.fieldLineIds = function() {
  var out = [];
  for (var id in RP.constructionMeta) {
    if (RP.constructionMeta[id] && RP.constructionMeta[id].role === RP.FIELD_ROLE) {
      out.push(Number(id));
    }
  }
  return out;
};

RP.hasFieldBoundary = function() { return RP.fieldLineIds().length > 0; };

RP.removeFieldBoundary = function() {
  var sk = RP.ensureSketch();
  var ids = RP.fieldLineIds();
  for (var i = 0; i < ids.length; i++) {
    var line = RP.Sketch.get(sk, ids[i]);
    delete RP.constructionMeta[ids[i]];
    if (!line) continue;
    var ends = [line.p1, line.p2];
    RP.Sketch.removeEntity(sk, ids[i]);
    for (var k = 0; k < ends.length; k++) {
      if (!RP.sketchPointInUse(sk, ends[k])) RP.Sketch.removeEntity(sk, ends[k]);
    }
  }
  RP.rebuildLines();
  if (RP.rebuildRouteViews) RP.rebuildRouteViews();
  return ids.length;
};

// Four corner points shared by four lines, each corner pinned — so the
// boundary contributes 8 parameters and 8 equations and is exactly rigid.
RP.createFieldBoundary = function(opts) {
  var sk = RP.ensureSketch();
  var w = (opts && opts.width) || RP.imgNaturalW;
  var h = (opts && opts.height) || RP.imgNaturalH;
  if (!w || !h) return null;

  RP.removeFieldBoundary();
  var corners = [
    RP.Sketch.addPoint(sk, 0, 0),
    RP.Sketch.addPoint(sk, w, 0),
    RP.Sketch.addPoint(sk, w, h),
    RP.Sketch.addPoint(sk, 0, h)
  ];
  var lines = [];
  for (var i = 0; i < 4; i++) {
    var ln = RP.Sketch.addLine(sk, corners[i].id, corners[(i + 1) % 4].id);
    RP.constructionMeta[ln.id] = {
      label: RP.FIELD_WALL_NAMES[i], visible: true, role: RP.FIELD_ROLE
    };
    lines.push(ln);
  }
  for (var j = 0; j < 4; j++) RP.Sketch.addConstraint(sk, 'fix', [corners[j].id]);
  RP.solveSketch();
  return lines;
};

// Nearest field wall to a point, used when an element becomes wall_align
// and nothing has said which wall it means.
RP.nearestFieldLine = function(pointId) {
  var sk = RP.ensureSketch();
  var p = sk.entities[pointId];
  if (!p) return null;
  var ids = RP.fieldLineIds();
  var best = null, bestD = Infinity;
  for (var i = 0; i < ids.length; i++) {
    var d = RP.Sketch.perpDistance(sk, pointId, ids[i]);
    if (d === null) continue;
    if (Math.abs(d) < bestD) { bestD = Math.abs(d); best = ids[i]; }
  }
  return best;
};

// Bring a loaded document up to the "everything is in exactly one group"
// rule. Files written before groups existed have none at all; files from
// the first groups build could leave geometry ungrouped.
RP.migrateGroups = function() {
  var home = RP.ensureDefaultGroup();
  for (var id in RP.constructionMeta) {
    var m = RP.constructionMeta[id];
    if (!m) continue;
    if (m.group == null || !RP.findGroup(m.group)) m.group = home.id;
  }
  if (RP.currentGroupId == null || !RP.findGroup(RP.currentGroupId)) {
    RP.currentGroupId = home.id;
  }
};

// ---- serialization ---------------------------------------------------
RP.serializeSketch = function() {
  var sk = RP.ensureSketch();
  return {
    entities: JSON.parse(JSON.stringify(sk.entities)),
    constraints: JSON.parse(JSON.stringify(sk.constraints)),
    nextEntityId: sk.nextEntityId,
    nextConstraintId: sk.nextConstraintId,
    charLength: sk.charLength
  };
};

// Document-aware serialization. RP.serializeSketch() reads whichever
// document is ACTIVE, which is exactly wrong for saving: with the robot
// open, the robot's geometry would be written into the mat's slot. These
// name the document explicitly instead.
RP._serializeDoc = function(doc) {
  var sk = doc.sketch;
  return {
    sketch: {
      entities: JSON.parse(JSON.stringify(sk.entities)),
      constraints: JSON.parse(JSON.stringify(sk.constraints)),
      nextEntityId: sk.nextEntityId,
      nextConstraintId: sk.nextConstraintId,
      charLength: sk.charLength
    },
    construction: JSON.parse(JSON.stringify(doc.constructionMeta || {})),
    groups: JSON.parse(JSON.stringify(doc.groups || [])),
    nextGroupId: doc.nextGroupId || 1,
    currentGroupId: doc.currentGroupId != null ? doc.currentGroupId : null
  };
};

RP._docFromData = function(data) {
  var sk = RP.Sketch.create({ charLength: (data && data.sketch && data.sketch.charLength) || 100 });
  if (data && data.sketch) {
    sk.entities = JSON.parse(JSON.stringify(data.sketch.entities || {}));
    sk.constraints = JSON.parse(JSON.stringify(data.sketch.constraints || {}));
    sk.nextEntityId = data.sketch.nextEntityId || 1;
    sk.nextConstraintId = data.sketch.nextConstraintId || 1;
    RP.Sketch.convertArcs(sk);         // old arcs -> curves
  }
  var groups = JSON.parse(JSON.stringify((data && data.groups) || []));
  var nextG = (data && data.nextGroupId) || 1;
  // An old file has no groups at all; everything in it is simply
  // ungrouped, which is exactly what an empty list means.
  for (var g = 0; g < groups.length; g++) nextG = Math.max(nextG, groups[g].id + 1);
  return {
    sketch: sk,
    constructionMeta: JSON.parse(JSON.stringify((data && data.construction) || {})),
    groups: groups,
    nextGroupId: nextG,
    currentGroupId: (data && data.currentGroupId != null) ? data.currentGroupId : null
  };
};

// The robot document, as it goes into a save file or an undo snapshot.
RP.serializeRobotDoc = function() {
  RP.parkActiveDoc();
  return RP._serializeDoc(RP.getDoc(RP.DOC_ROBOT));
};

// Restore the robot document without disturbing which one is active. A
// save file that predates the robot document simply has none, and gets a
// fresh empty one — the mat is unaffected either way.
RP.deserializeRobotDoc = function(data) {
  RP.parkActiveDoc();
  var doc = data ? RP._docFromData(data) : _freshDoc();
  if (RP.activeDocId === RP.DOC_ROBOT) {
    RP.sketch = doc.sketch;
    RP.constructionMeta = doc.constructionMeta;
    RP.groups = doc.groups || (doc.groups = []);
    RP.nextGroupId = doc.nextGroupId || 1;
    RP.currentGroupId = doc.currentGroupId != null ? doc.currentGroupId : null;
    RP.migrateGroups();
    RP.documents[RP.DOC_ROBOT] = doc;
    RP.rebuildLines();
  } else {
    RP.documents[RP.DOC_ROBOT] = doc;
  }
  return doc;
};

// Both documents at once, for undo snapshots. These are in-memory only,
// so unlike the save file there is no older shape to stay compatible
// with — which one was active is part of the state, since undoing a robot
// edit while looking at the mat would be baffling.
RP.serializeAllDocs = function() {
  RP.parkActiveDoc();
  return {
    mat: RP._serializeDoc(RP.getDoc(RP.DOC_MAT)),
    robot: RP._serializeDoc(RP.getDoc(RP.DOC_ROBOT)),
    activeDocId: RP.activeDocId
  };
};

RP.restoreAllDocs = function(docs) {
  RP.documents = {};
  RP.documents[RP.DOC_MAT] = RP._docFromData(docs && docs.mat);
  RP.documents[RP.DOC_ROBOT] = RP._docFromData(docs && docs.robot);
  RP.activeDocId = (docs && docs.activeDocId === RP.DOC_ROBOT) ? RP.DOC_ROBOT : RP.DOC_MAT;
  var doc = RP.documents[RP.activeDocId];
  RP.sketch = doc.sketch;
  RP.constructionMeta = doc.constructionMeta;
  RP.groups = doc.groups || (doc.groups = []);
  RP.nextGroupId = doc.nextGroupId || 1;
  RP.currentGroupId = doc.currentGroupId != null ? doc.currentGroupId : null;
  RP.migrateGroups();
  RP.rebuildLines();
};

RP.deserializeSketch = function(data) {
  var sk = RP.Sketch.create({ charLength: (data && data.charLength) || 100 });
  if (data) {
    sk.entities = JSON.parse(JSON.stringify(data.entities || {}));
    sk.constraints = JSON.parse(JSON.stringify(data.constraints || {}));
    sk.nextEntityId = data.nextEntityId || 1;
    sk.nextConstraintId = data.nextConstraintId || 1;
    RP.Sketch.convertArcs(sk);         // old arcs -> curves
  }
  RP.sketch = sk;
  return sk;
};

// Restore from a save payload of any vintage: v3 carries a real sketch,
// anything older only has flat lines and gets migrated.
RP.loadSketchFrom = function(data) {
  // Opening a project always lands you on the mat, whichever document the
  // file was saved from. Reset first so no document survives from the
  // project that was open a moment ago.
  RP.documents = {};
  RP.activeDocId = RP.DOC_MAT;
  if (data && data.sketch) {
    RP.deserializeSketch(data.sketch);
    RP.constructionMeta = JSON.parse(JSON.stringify(data.construction || {}));
    RP.groups = JSON.parse(JSON.stringify(data.groups || []));
    RP.nextGroupId = data.nextGroupId || 1;
    RP.currentGroupId = data.currentGroupId != null ? data.currentGroupId : null;
    for (var gi = 0; gi < RP.groups.length; gi++) {
      RP.nextGroupId = Math.max(RP.nextGroupId, RP.groups[gi].id + 1);
    }
    RP.migrateGroups();
    RP.rebuildLines();
  } else {
    RP.sketchFromLegacyLines((data && data.lines) || []);
  }
  // Absent in any file older than v6, which correctly yields an empty
  // robot rather than a missing one.
  RP.deserializeRobotDoc(data && data.robotDoc);
};

// ---- migration from pre-sketch saves ---------------------------------
// Builds an equivalent sketch from legacy RP.lines. Endpoints that were
// already exactly coincident (they came from endpoint snapping) get a real
// coincident constraint; a union-find keeps that to a spanning set so a
// cluster of N coincident points yields N-1 constraints, not N-choose-2.
//
// Nothing else is inferred — guessing horizontal/parallel from near
// alignment would silently reshape existing maps.
RP.sketchFromLegacyLines = function(lines) {
  RP.resetSketch();
  var sk = RP.sketch;
  var pts = [];
  var i, j;

  for (i = 0; i < (lines || []).length; i++) {
    var l = lines[i];
    var a = RP.Sketch.addPoint(sk, l.x1, l.y1);
    var b = RP.Sketch.addPoint(sk, l.x2, l.y2);
    var line = RP.Sketch.addLine(sk, a.id, b.id);
    RP.constructionMeta[line.id] = { label: null, visible: l.visible !== false };
    pts.push(a);
    pts.push(b);
  }

  var parent = {};
  function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
  function union(x, y) {
    var rx = find(x), ry = find(y);
    if (rx === ry) return false;
    parent[rx] = ry;
    return true;
  }
  for (i = 0; i < pts.length; i++) parent[pts[i].id] = pts[i].id;

  var EPS = 0.01;
  for (i = 0; i < pts.length; i++) {
    for (j = i + 1; j < pts.length; j++) {
      if (Math.abs(pts[i].x - pts[j].x) < EPS && Math.abs(pts[i].y - pts[j].y) < EPS) {
        if (union(pts[i].id, pts[j].id)) {
          RP.Sketch.addConstraint(sk, 'coincident', [pts[i].id, pts[j].id]);
        }
      }
    }
  }

  RP.rebuildLines();
  return sk;
};
