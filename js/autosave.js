/* ========================================================================
   autosave.js - The project's file on disk: save, open, autosave.

   Nothing is kept in browser storage. In Chrome and Edge the File System
   Access API hands the page a handle to the .json you picked, and from
   then on that same file is overwritten as you work. Browsers without it
   (Firefox, Safari) keep the old behaviour - Save downloads a copy - and
   still get the unsaved-changes warning.

   Whether there is anything to save is found by COMPARING the project
   with what was last written, not by hooking every edit: there are dozens
   of places that change the project, several without an undo step, and a
   missed hook would be work silently not saved. It also means undoing
   back to the saved state counts as saved.
   ======================================================================== */
var RP = window.RP || {};

(function() {
  var TICK_MS = 1500;          // how often to look for changes
  var MAX_WAIT_MS = 10000;     // save at least this often while editing
  var RETRY_MS = 10000;        // after a failed write (USB stick pulled out)

  var file = null;             // the FileSystemFileHandle autosave writes to
  var link = {};               // about that file, a new object for each one:
                               //   stamp    its lastModified after our last read / write
                               //   problem  null | 'permission' | 'conflict' | 'error'
                               //   retryAt  when to try again after an error
  var saved = { state: null, image: null };
  var lastSeen = null;
  var dirtySince = 0;
  var writing = null;          // the write in progress, a promise
  var pointerDown = false;
  var savedOnce = false;       // this project has been saved or opened

  RP.projectName = null;

  // Config > General (Autosave). Off: the file is written only by an explicit save, so
  // nothing here may quietly write "just this once" either.
  RP.autosaveOn = true;
  RP.setAutosave = function(on) {
    RP.autosaveOn = !!on;
    var el = document.getElementById('autosave-mode');
    // Shows what actually happens. Where the browser cannot write to a file
    // that is 'off', but the project's own setting is left alone, so passing
    // through Firefox does not turn autosave off for Chrome.
    if (el) el.value = RP.autosaveOn && RP.canSaveInPlace() ? 'on' : 'off';
    RP.updateSaveStatus();
  };
  RP.willAutosave = function() { return !!file && RP.autosaveOn; };

  RP.canSaveInPlace = function() {
    return typeof window.showSaveFilePicker === 'function' &&
           typeof window.showOpenFilePicker === 'function';
  };

  var TYPES = [{ description: 'Route planner project', accept: { 'application/json': ['.json'] } }];

  // ---- what is saved ---------------------------------------------------
  function current() {
    return { state: JSON.stringify(RP.projectData()), image: RP.imgDataUrl };
  }
  function same(a, b) { return a.state === b.state && a.image === b.image; }

  RP.isDirty = function() {
    if (!RP.imgDataUrl && !RP.projectHasContent()) return false;
    return !same(current(), saved);
  };

  RP.markSaved = function(what) {
    saved = what || current();
    dirtySince = 0;
    lastSeen = null;
    RP.updateSaveStatus();
  };

  // Which file the project belongs to. null: none, so nothing is written
  // until the user saves.
  RP.setProjectFile = function(handle, lastModified) {
    file = handle || null;
    link = { stamp: lastModified != null ? lastModified : null, problem: null, retryAt: 0 };
    savedOnce = !!handle;
    RP.projectName = handle ? handle.name.replace(/\.json$/i, '') : null;
  };
  RP.projectFile = function() { return file; };

  // ---- writing ---------------------------------------------------------
  // createWritable() writes to a temporary file and swaps it in on
  // close(), so a crash half way leaves the previous save intact.
  //
  // The project is captured NOW, before anything asynchronous, so a caller
  // may go on to clear or replace it. Resolves to true once it is on disk.
  function write(force) {
    var target = file, on = link, what = current(), text = RP.projectText();
    var bar = RP.startJob ? RP.startJob('Saving').stage(0, 0.97, 200 + text.length / 20000) : null;
    var before = writing || Promise.resolve();
    var job = before.then(function() {
      return target.getFile();
    }).then(function(f) {
      if (!force && on.stamp != null && f.lastModified !== on.stamp) {
        var e = new Error('changed by something else'); e.name = 'Conflict'; throw e;
      }
      return target.createWritable();
    }).then(function(w) {
      return w.write(text).then(function() { return w.close(); }, function(err) {
        var fail = function() { throw err; };
        return w.abort().then(fail, fail);
      });
    }).then(function() { return target.getFile(); }).then(function(f) {
      on.stamp = f.lastModified;
      on.problem = null;
      if (on === link) {
        savedOnce = true;
        saved = what;
        dirtySince = 0;
      }
      return true;
    }).catch(function(err) {
      on.problem = err.name === 'Conflict' ? 'conflict'
                 : err.name === 'NotAllowedError' ? 'permission' : 'error';
      on.retryAt = Date.now() + RETRY_MS;
      console.warn('Save failed:', err);
      return false;
    }).then(function(ok) {
      if (bar) bar.done();
      if (writing === job) writing = null;
      RP.updateSaveStatus();
      return ok;
    });
    writing = job;
    RP.updateSaveStatus();
    return job;
  }

  // Get any changes into the file before the project is replaced.
  // Resolves to false when they were not: no file, autosave off, or failed.
  RP.flushSave = function() {
    if (!RP.isDirty()) return writing || Promise.resolve(true);
    if (!RP.willAutosave()) return Promise.resolve(false);
    return write(false);
  };

  // Needs a click to have just happened, or the browser refuses to ask.
  function askPermission(handle) {
    if (!handle.requestPermission) return Promise.resolve(true);
    return handle.requestPermission({ mode: 'readwrite' }).then(function(p) {
      return p === 'granted';
    }, function() { return false; });
  }

  RP.autosaveTick = function() {
    if (pointerDown) return;            // never mid-drag
    var now = current();
    var dirty = !same(now, saved) && (RP.imgDataUrl || RP.projectHasContent());
    if (!dirty) { dirtySince = 0; lastSeen = null; RP.updateSaveStatus(false); return; }
    if (!dirtySince) dirtySince = Date.now();
    var settled = lastSeen && same(now, lastSeen);
    lastSeen = now;
    RP.updateSaveStatus(true);
    if (!RP.willAutosave() || writing || link.problem === 'permission' || link.problem === 'conflict') return;
    if (link.problem === 'error' && Date.now() < link.retryAt) return;
    if (settled || Date.now() - dirtySince > MAX_WAIT_MS) return write(false);
  };

  // ---- save / open -----------------------------------------------------
  function cancelled(err) {
    if (err && err.name === 'AbortError') return false;     // picker closed
    RP.showMessage(String(err && err.message || err), { title: 'Could not save' });
    return false;
  }

  RP.saveProjectAs = function() {
    if (!RP.imgDataUrl) { RP.showMessage('Load an image first.'); return Promise.resolve(false); }
    RP.updateCodeConfigFromUI();
    if (!RP.canSaveInPlace()) return RP.downloadProject();
    var name = RP.projectName || 'WRO Project ' + new Date().toISOString().slice(0, 10);
    return window.showSaveFilePicker({ suggestedName: name + '.json', types: TYPES }).then(function(h) {
      RP.setProjectFile(h);
      return write(true).then(function(ok) {
        if (!ok) RP.showMessage('Could not write to ' + h.name + '. Try saving somewhere else.', { title: 'Could not save' });
        return ok;
      });
    }).catch(cancelled);
  };

  RP.saveProject = function() {
    if (!RP.imgDataUrl) { RP.showMessage('Load an image first.'); return Promise.resolve(false); }
    if (!file || !RP.canSaveInPlace()) return RP.saveProjectAs();
    RP.updateCodeConfigFromUI();
    if (link.problem === 'conflict') {
      return RP.openChoiceDialog({
        title: 'This file was changed somewhere else',
        text: file.name + ' is not the version this tab last saved. It may be open in another tab.',
        choices: [
          { id: 'as', label: 'Save as a new file…', primary: true },
          { id: 'over', label: 'Overwrite it', hint: 'The other version is lost.' }
        ]
      }).then(function(c) {
        if (c === 'as') return RP.saveProjectAs();
        return c === 'over' ? write(true) : false;
      });
    }
    return askPermission(file).then(function(ok) {
      if (!ok) { link.problem = 'permission'; RP.updateSaveStatus(); return false; }
      return write(false).then(function(done) {
        if (!done && link.problem === 'error') {
          RP.showMessage('Could not write to ' + file.name + '. If it was moved or deleted, use File > Save as.', { title: 'Could not save' });
        }
        return done;
      });
    });
  };

  // Resolves to true when it is fine to replace what is open.
  RP.confirmLeave = function(action) {
    if (!RP.isDirty()) return Promise.resolve(true);
    return RP.flushSave().then(function(ok) {
      if (ok) return true;
      return RP.openChoiceDialog({
        title: 'You have unsaved changes',
        text: 'They will be lost. Cancel and press Ctrl+S to keep them.',
        choices: [{ id: 'go', label: action, danger: true }]
      }).then(function(c) { return c === 'go'; });
    });
  };

  // In place where the browser can, otherwise through a plain file input.
  RP.pickProject = function() {
    return RP.confirmLeave('Open without saving').then(function(ok) {
      if (!ok) return;
      if (!RP.canSaveInPlace()) {
        var input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';
        input.onchange = function(e) { if (e.target.files[0]) RP.openProject(e.target.files[0]); };
        input.click();
        return;
      }
      return window.showOpenFilePicker({ types: TYPES }).then(function(hs) {
        var h = hs[0];
        // Asked for straight away: once the project is up, there may be no
        // click left to ask on. Refusing only leaves autosave off.
        return askPermission(h).then(function(granted) {
          return h.getFile().then(function(f) {
            return RP.openProject(f, h).then(function(opened) {
              if (opened && !granted) { link.problem = 'permission'; RP.updateSaveStatus(); }
            });
          });
        });
      }).catch(function(err) {
        if (err && err.name !== 'AbortError') RP.showMessage(err.message, { title: 'Could not open' });
      });
    });
  };

  // ---- status chip in the top bar --------------------------------------
  RP.saveStatus = function(dirty) {
    if (dirty === undefined) dirty = RP.isDirty();
    if (!RP.imgDataUrl) return { text: '', tone: '', title: '' };
    if (!RP.canSaveInPlace()) {
      return dirty ? { text: 'Unsaved changes', tone: 'warn', title: 'Click to download a copy (Ctrl+S)' }
                   : { text: savedOnce ? 'Saved' : '', tone: 'ok', title: 'This browser cannot autosave to a file; Chrome and Edge can' };
    }
    if (!file) return { text: 'Not saved', tone: 'warn', title: 'Click to choose a file' + (RP.autosaveOn ? '; it autosaves from then on' : '') + ' (Ctrl+S)' };
    if (link.problem === 'permission') return { text: 'Allow autosave', tone: 'warn', title: 'Click to let the planner write to ' + file.name };
    if (link.problem === 'conflict') return { text: 'File changed elsewhere', tone: 'bad', title: 'Autosave is paused. Click to choose what to do' };
    if (link.problem === 'error') return { text: 'Save failed', tone: 'bad', title: 'Could not write to ' + file.name + '. Click to try again' };
    if (!RP.autosaveOn && !writing) {
      return dirty ? { text: 'Unsaved changes', tone: 'warn', title: 'Autosave is off. Click to save to ' + file.name + ' (Ctrl+S)' }
                   : { text: 'Saved', tone: 'ok', title: file.name + ' · autosave is off' };
    }
    if (writing || dirty) return { text: 'Saving…', tone: '', title: file.name };
    return { text: 'Saved', tone: 'ok', title: 'Autosaving to ' + file.name };
  };

  RP.updateSaveStatus = function(dirty) {
    var el = document.getElementById('save-status');
    if (!el) return;
    var s = RP.saveStatus(dirty);
    if (el.textContent !== s.text) el.textContent = s.text;
    if (el.title !== s.title) el.title = s.title;
    RP.setTone(el, s.tone);
  };

  // A copy was handed to the browser to download; that is as saved as it
  // gets without file access.
  RP.markDownloaded = function(name) {
    RP.projectName = name;
    savedOnce = true;
    RP.markSaved();
  };

  // ---- wiring ----------------------------------------------------------
  RP.initAutosave = function() {
    window.addEventListener('mousedown', function() { pointerDown = true; }, true);
    window.addEventListener('mouseup', function() { pointerDown = false; }, true);
    window.addEventListener('blur', function() { pointerDown = false; });
    window.addEventListener('beforeunload', function(e) {
      if (!writing && !RP.isDirty()) return;
      e.preventDefault();
      e.returnValue = '';               // older Chrome needs this one
    });
    // Before the typing guard in events.js on purpose: saving should work
    // from inside a text field too.
    window.addEventListener('keydown', function(e) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || String(e.key).toLowerCase() !== 's') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat || document.getElementById('choice-dialog')) return;
      if (e.shiftKey) RP.saveProjectAs(); else RP.saveProject();
    }, true);
    var chip = document.getElementById('save-status');
    if (chip) chip.addEventListener('click', function() { RP.saveProject(); });
    var mode = document.getElementById('autosave-mode');
    if (mode) {
      mode.addEventListener('change', function() { RP.setAutosave(mode.value === 'on'); });
      if (!RP.canSaveInPlace()) {
        mode.disabled = true;
        mode.value = 'off';
        document.getElementById('autosave-hint').textContent =
          'This browser cannot autosave to a file, so Save downloads a copy. Use Chrome or Edge to autosave.';
      }
    }
    RP.markSaved();
    setInterval(RP.autosaveTick, TICK_MS);
  };
})();
