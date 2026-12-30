/* ========================================================================
   persist.js - Project file contents, opening projects and images.
   Where the file lives and when it is written: autosave.js

   Projects live on disk, never in the browser. localStorage briefly held
   whole projects (mat photo + routes + calibration + robot config) but
   the photos are large enough that only one project fit under its ~5 MB
   quota at a time -- defeating the point of "saved projects", plural.
   A file has no such ceiling, and it is also the only kind of save that
   actually travels with you: localStorage belongs to the BROWSER, not to
   any particular HTML file, so it never left the machine you saved on.
   ======================================================================== */
var RP = window.RP || {};

// ======================================================================
// SAVE / OPEN PROJECT
// ======================================================================
// Everything in a project file except the photo, which is megabytes and
// compared separately (js/autosave.js).
RP.projectData = function() {
  // `sketch`/`construction` remain the MAT document, so a v5 reader still
  // opens this file. Serialized by name, not from whatever is active —
  // saving with the robot open must not write the robot in here.
  var mat = RP._serializeDoc(RP.getDoc(RP.DOC_MAT));
  return {
    calibration: RP.calibration || null,
    // The mat's size in project pixels. Only differs from the photo's own
    // size once the photo has been replaced by one of another resolution.
    imageSize: { w: RP.imgNaturalW, h: RP.imgNaturalH },
    sketch: mat.sketch,
    construction: mat.construction,
    groups: mat.groups,
    nextGroupId: mat.nextGroupId,
    robotDoc: RP.serializeRobotDoc(),
    routes: RP.serializeRoutes(),
    robotConfig: RP.robotConfig,
    codeConfig: RP.codeConfig,
    autosave: RP.autosaveOn,
    display: { badges: RP.display.badges, values: RP.display.values, tabs: RP.display.tabs },
    colors: Object.assign({}, RP.colors),
    matAdjust: Object.assign({}, RP.matAdjust),
    drawing: { lineMode: RP.drawPrefs.lineMode, edgePan: RP.drawPrefs.edgePan },
    bridge: RP.bridgeSettings ? RP.bridgeSettings() : undefined,
    hotkeys: RP.hotkeys && Object.keys(RP.hotkeys).length ? JSON.parse(JSON.stringify(RP.hotkeys)) : undefined,
    nextIds: { wp: RP.nextWpId, seg: RP.nextSegId, route: RP.nextRouteId,
               action: RP.nextActionId },
    activeRouteId: RP.activeRouteId
  };
};

// The file's full text.
RP.projectText = function(name) {
  var data = { version: '6.0', name: name || RP.projectName || 'WRO Project',
               imageData: RP.imgDataUrl };
  var rest = RP.projectData();
  for (var k in rest) data[k] = rest[k];
  return JSON.stringify(data, null, 2);
};

// Is there anything drawn or planned that would be missed?
RP.projectHasContent = function() {
  function drawn(id) { return Object.keys(RP.getDoc(id).sketch.entities).length > 0; }
  if (drawn(RP.DOC_MAT) || drawn(RP.DOC_ROBOT)) return true;
  return (RP.routes || []).some(function(r) { return (r.actions || []).length > 0; });
};

// Save for browsers that cannot write to a chosen file: download a copy.
// Resolves to whether it downloaded.
RP.downloadProject = function() {
  return RP.askText({ title: 'Save project', label: 'Project name', ok: 'Download', required: true,
                      value: RP.projectName || 'WRO Project ' + new Date().toLocaleDateString() })
    .then(function(name) { return name ? download(name) : false; });
};
function download(name) {
  var blob = new Blob([RP.projectText(name)], { type: 'application/json' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = (name.replace(/[^a-zA-Z0-9_-]/g, '_') || 'wro-project') + '.json';
  document.body.appendChild(a);
  a.click();
  // Delay revoke so Safari/iOS can actually start the download.
  setTimeout(function() {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1500);
  RP.markDownloaded(name);
  return true;
}

// Opens a project file. With a handle (Chrome, Edge) the project goes on
// autosaving to it. Resolves to whether it opened.
RP.openProject = function(file, handle) {
  return new Promise(function(resolve) {
  // Progress: reading the file (real), decoding its photo, setting it up
  var job = RP.startJob ? RP.startJob('Opening the project', { immediate: true }).stage(0, 0.3, 300 + (file.size || 0) / 30000)
                        : { set: function() {}, stage: function() { return this; }, done: function() {} };
  function fail(msg) { job.done(); RP.showMessage(msg, { title: 'Could not open the project' }); resolve(false); }
  var reader = new FileReader();
  reader.onprogress = function(ev) { if (ev && ev.lengthComputable) job.set(0.3 * ev.loaded / ev.total); };
  reader.onload = function(e) {
    // parsing and setting up block the page: let it show the bar first
    if (RP.afterPaint) RP.afterPaint(function() { opened(e); }); else opened(e);
  };
  function opened(e) {
    try {
      var data = JSON.parse(e.target.result);
      if (!data.imageData) { fail('Invalid file: no image data.'); return; }
      job.stage(0.3, 0.9, 400 + data.imageData.length / 4000);
      var loaded = new Image();
      loaded.onerror = function() { fail('Invalid file: its image could not be read.'); };
      loaded.onload = function() { job.stage(0.9, 0.99, 500); RP.afterPaint ? RP.afterPaint(setUp) : setUp(); };
      function setUp() {
        // Let go of the previous project's file BEFORE touching anything,
        // so autosave can never write this project over that one.
        RP.setProjectFile(null);
        RP.img = loaded;
        RP.imgDataUrl = data.imageData;
        var size = data.imageSize || {};
        RP.imgNaturalW = size.w || loaded.naturalWidth || loaded.width;
        RP.imgNaturalH = size.h || loaded.naturalHeight || loaded.height;
        RP.calibration = data.calibration || { pixelsPerMm: RP.imgNaturalW / 2362 };
        RP.loadSketchFrom(data);
        RP.routes = data.routes || [];
        RP.migrateAllRoutes();            // v1 waypoints -> nodes/segments
        RP.migrateRoutesToActions();   // nodes/segments -> actions
        RP.migrateArcMoves();          // arc moves -> curve moves
        RP.normalizeAllActionParams(); // speed/extraArgs/junctions -> params
        RP.selectedActionId = null;

        if (data.nextIds) {
          RP.nextWpId = data.nextIds.wp || 1;
          RP.nextActionId = data.nextIds.action || data.nextIds.element || 1;
          RP.nextSegId = data.nextIds.seg || data.nextSegId || 1;
          RP.nextRouteId = data.nextIds.route || 1;
        } else {
          RP.nextWpId = data.nextWpId || 1;
          RP.nextSegId = data.nextSegId || 1;
          RP.nextRouteId = data.nextRouteId || 1;
        }

        RP.activeRouteId = data.activeRouteId || (RP.routes.length > 0 ? RP.routes[0].id : null);
        // Nothing picked or hovered carries over from the project before
        RP.sketchSelection = [];
        RP.selectedLineId = null;
        RP.hoverActionId = null;
        RP.hoverGeoId = null;
        RP.canvasHoverId = null;
        RP.wallPick = null;
        RP.insertPreview = null;
        RP.robotConfig = data.robotConfig ? JSON.parse(JSON.stringify(data.robotConfig)) : RP.freshRobotConfig();
        // Older projects had a start marker; the route's first move is the start now
        delete RP.robotConfig.startPos;
        delete RP.robotConfig.startHeading;
        RP.codeConfig = data.codeConfig ? JSON.parse(JSON.stringify(data.codeConfig)) : RP.freshCodeConfig();
        if (data.display) {
          RP.display = { badges: 'hover', values: 'hover', tabs: 'on' };
          if (RP.setDisplay) ['badges', 'values', 'tabs'].forEach(function(k) { RP.setDisplay(k, data.display[k]); });
        }
        if (data.drawing) RP.setDrawPrefs(data.drawing);
        if (data.matAdjust) {
          RP.setMatAdjust(data.matAdjust);
          RP.matOriginal = false;
          if (RP.syncMatAdjustControls) RP.syncMatAdjustControls();
        }
        if (data.colors) {
          RP.setColors(data.colors);
          if (RP.renderColorSettings) RP.renderColorSettings();
        }
        RP.setAutosave(data.autosave !== false);   // absent in older files: on
        // A project without one keeps whatever bridge is connected
        if (data.bridge && RP.applyBridgeSettings) RP.applyBridgeSettings(data.bridge);
        if (RP.setHotkeys) RP.setHotkeys(data.hotkeys || null);   // none saved: the defaults
        RP.ensureCodeConfig();  // backfill any fields missing from old saves
        RP.setRobotOverlay(false);
        RP.undoStack = [];
        RP.redoStack = [];

        RP.ensureSingleRoute();
        RP.updateRouteSelect();
        RP.updateSideRouteList();
        RP.updateRobotUI();
        RP.updateCodeConfigUI();
        // Solve once so the status is known (it read "Empty" until the first
        // edit), and fill the constraint panel (it read "No constraints yet")
        if (RP.solveSketch) RP.solveSketch();
        if (RP.refreshSketchUI) RP.refreshSketchUI();
        // and the Route mode side: the action list and the selected action's
        // panel showed the previous project until something redrew them
        if (RP.refreshRouteUI) RP.refreshRouteUI();
        if (RP.updateDocUI) RP.updateDocUI();
        RP.resetView();
        RP.render();
        if (handle) RP.setProjectFile(handle, file.lastModified);
        else RP.projectName = data.name || null;
        RP.markSaved();
        job.done();
        resolve(true);
      }
      loaded.src = data.imageData;
    } catch (err) {
      fail('Failed to parse JSON: ' + err.message);
    }
  }
  reader.onerror = function() { fail('Could not read the file.'); };
  reader.readAsText(file);
  });
};

// ======================================================================
// IMAGE LOADING
// ======================================================================
// What opening or dropping an image does. With a project open it asks,
// because the two things you might mean are opposites: a better photo of
// the same mat, or a different mat altogether.
RP.openImage = function(dataUrl) {
  if (!RP.projectHasContent() && !RP.projectFile()) {
    RP.loadImageFromDataUrl(dataUrl);
    return Promise.resolve('new');
  }
  if (!RP.img) {                       // a robot drawn before any photo
    return RP.replacePhoto(dataUrl).then(function() { return 'replace'; });
  }
  var unsaved = RP.isDirty() && !RP.willAutosave();
  return RP.openChoiceDialog({
    title: 'Use this image for…',
    choices: [
      { id: 'replace', label: 'This project: replace the photo', primary: true,
        hint: 'Keeps your drawing, routes and settings. The new photo is scaled to the same width, ' +
              'so it lines up if both are cropped to the mat the same way.' },
      { id: 'new', label: 'A new project', danger: unsaved,
        hint: unsaved ? 'Your unsaved drawing, robot body and routes will be lost.'
                      : 'Starts empty. The project you have open stays in its file.' }
    ]
  }).then(function(choice) {
    if (choice === 'replace') return RP.replacePhoto(dataUrl).then(function() { return choice; });
    if (choice !== 'new') return null;
    if (unsaved) { RP.loadImageFromDataUrl(dataUrl); return choice; }
    return RP.confirmLeave('Start new without saving').then(function(ok) {
      if (!ok) return null;
      RP.loadImageFromDataUrl(dataUrl);
      return choice;
    });
  });
};

// Swap the photo under the project. Geometry is stored in photo pixels, so
// rather than rescale every point and dimension, the new photo is drawn at
// the old one's width (RP.imgNaturalW is the mat's size, not the file's).
// The progress bar for decoding a photo: carries on the job that read the
// file, if there is one (js/events.js), else its own
function photoJob(dataUrl) {
  var j = RP.photoJob;
  if (j) { RP.photoJobTaken = true; RP.photoJob = null; return j; }
  return RP.startJob ? RP.startJob('Reading the photo').stage(0, 0.97, 400 + dataUrl.length / 4000) : { done: function() {}, stage: function() { return this; } };
}

RP.replacePhoto = function(dataUrl) {
  return new Promise(function(resolve) {
    var loaded = new Image(), job = photoJob(dataUrl);
    loaded.onerror = function() { job.done(); RP.showMessage('That image could not be read.'); resolve(false); };
    loaded.onload = function() {
      job.done();
      var w = loaded.naturalWidth || loaded.width, h = loaded.naturalHeight || loaded.height;
      var first = !RP.img;
      if (!first) RP.pushHistory('Replace photo');
      // Mat lines found in the old photo may not match the new one
      var hadMatLines = !first && RP.lines.some(function(l) { return l.role === RP.REFERENCE_ROLE; });
      if (hadMatLines && RP.askConfirm) setTimeout(function() {
        RP.askConfirm({ title: 'Detect the mat lines again?', text: 'The photo changed. Lines that are found again keep their place in your constraints and route; old ones that nothing uses are removed.', ok: 'Detect again' })
          .then(function(ok) { if (ok) RP.startLineDetection(); });
      }, 0);
      RP.img = loaded;
      RP.imgDataUrl = dataUrl;
      if (RP.imgNaturalW) h = h * RP.imgNaturalW / w; else RP.imgNaturalW = w;
      RP.imgNaturalH = h;
      if (!RP.calibration) RP.calibration = { pixelsPerMm: RP.imgNaturalW / 2362 };
      if (first) RP.resetView();
      RP.render();
      resolve(true);
    };
    loaded.src = dataUrl;
  });
};

// Start a new, unsaved project on this photo.
RP.loadImageFromDataUrl = function(dataUrl) {
  var loaded = new Image(), job = photoJob(dataUrl);
  loaded.onerror = function() { job.done(); RP.showMessage('That image could not be read.'); };
  loaded.onload = function() {
    job.done();
    RP.setProjectFile(null);           // the old project keeps its file
    RP.setAutosave(true);
    RP.img = loaded;
    RP.imgDataUrl = dataUrl;
    RP.imgNaturalW = loaded.naturalWidth || loaded.width;
    RP.imgNaturalH = loaded.naturalHeight || loaded.height;
    RP.resetSketch();
    RP.calibration = { pixelsPerMm: RP.imgNaturalW / 2362 };
    RP.routes = [];
    RP.activeRouteId = null;
    RP.nextWpId = 1;
    RP.nextSegId = 1;
    RP.nextRouteId = 1;
    RP.selectedActionId = null;
    RP.ensureSingleRoute();
    RP.undoStack = [];
    RP.redoStack = [];
    RP.updateRobotUI();
    RP.resetView();
    RP.render();
    RP.markSaved();                    // just a photo: nothing to lose yet
  };
  loaded.src = dataUrl;
};
