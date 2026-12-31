/* ========================================================================
   hotkeys.js - Keyboard shortcuts you can change (Config > Controls).

   Each action has a default key (RP.HOTKEY_DEFS); the user's changes are
   saved with the project (RP.hotkeys holds only what differs). events.js
   asks RP.hotkeyAction(e, context) which action a key press is, instead of
   comparing letters itself. A few keys stay fixed: Esc, Enter, the arrow
   keys, Ctrl (snap off while held), Ctrl+S.

   A key is written like it reads: "D", "Tab", "Delete", "Ctrl+Z",
   "Ctrl+Shift+Z", "+". Shift only counts for letters and named keys - for
   "+" it's how you type it.
   ======================================================================== */
var RP = window.RP || {};

// context: where the key works. 'constrain' = Sketch mode's default
// (constrain) tool; 'polyline' = while drawing a polyline; 'any' = always.
RP.HOTKEY_DEFS = [
  { id: 'c.coincident', group: 'Constraints', label: 'Coincident',              def: 'C', context: 'constrain', constraint: 'coincident' },
  { id: 'c.distance',   group: 'Constraints', label: 'Dimension (distance, radius, angle)', def: 'D', context: 'constrain', constraint: 'distance' },
  { id: 'c.align',      group: 'Constraints', label: 'Horizontal or vertical (the closer)', def: 'A', context: 'constrain', constraint: 'align' },
  { id: 'c.horizontal', group: 'Constraints', label: 'Horizontal',              def: 'H', context: 'constrain', constraint: 'horizontal' },
  { id: 'c.vertical',   group: 'Constraints', label: 'Vertical',                def: 'V', context: 'constrain', constraint: 'vertical' },
  { id: 'c.angle',      group: 'Constraints', label: 'Angle',                   def: 'N', context: 'constrain', constraint: 'angle' },
  { id: 'c.fix',        group: 'Constraints', label: 'Lock',                    def: 'L', context: 'constrain', constraint: 'fix' },
  { id: 'c.tangent',    group: 'Constraints', label: 'Tangent',                 def: 'T', context: 'constrain', constraint: 'tangent' },
  { id: 'c.equal',      group: 'Constraints', label: 'Equal',                   def: 'E', context: 'constrain', constraint: 'equal' },
  { id: 'delete',       group: 'Editing',     label: 'Delete the selection',    def: 'Delete', alt: ['Backspace'], context: 'constrain' },
  { id: 'undo',         group: 'Editing',     label: 'Undo',                    def: 'Ctrl+Z', context: 'any' },
  { id: 'redo',         group: 'Editing',     label: 'Redo',                    def: 'Ctrl+Y', alt: ['Ctrl+Shift+Z'], context: 'any' },
  { id: 'polyline.mode', group: 'Drawing',    label: 'Polyline: next segment straight / curve', def: 'M', context: 'polyline' },
  { id: 'mode.sketch',  group: 'Modes',       label: 'Sketch mode',             def: '1', context: 'any' },
  { id: 'mode.route',   group: 'Modes',       label: 'Route mode',              def: '2', context: 'any' },
  { id: 'mode.flip',    group: 'Modes',       label: 'Switch between them',     def: 'Tab', context: 'any' },
  { id: 'view.zoomIn',  group: 'View',        label: 'Zoom in',                 def: '+', alt: ['='], context: 'any' },
  { id: 'view.zoomOut', group: 'View',        label: 'Zoom out',                def: '-', context: 'any' },
  { id: 'view.fit',     group: 'View',        label: 'Fit to view',             def: 'F', context: 'any' },
  { id: 'view.original', group: 'View',       label: 'Mat photo as taken (while muted)', def: 'O', context: 'any' }
];

// Keys that can't be changed, for the list
RP.HOTKEY_FIXED = [
  ['Esc', 'Cancel, deselect, close'], ['Enter', 'Finish drawing'], ['Arrow keys', 'Pan'],
  ['Ctrl (held)', 'Snap off while drawing'], ['Ctrl+S / Ctrl+Shift+S', 'Save / save as']
];

RP.hotkeys = {};   // id -> combo, only where it differs from the default

function hkDef(id) { return RP.HOTKEY_DEFS.filter(function(d) { return d.id === id; })[0]; }

// The key now bound to an action ('' = none)
RP.hotkeyFor = function(id) {
  var d = hkDef(id);
  if (!d) return '';
  return Object.prototype.hasOwnProperty.call(RP.hotkeys, id) ? RP.hotkeys[id] : d.def;
};

// Normalise a written combo: "ctrl+shift+z" -> "Ctrl+Shift+Z"
RP.normalizeCombo = function(s) {
  if (!s) return '';
  var parts = String(s).split('+'), key = parts.pop();
  if (key === '' && parts.length) { parts.pop(); key = '+'; }   // "Ctrl++"
  var mods = { Ctrl: false, Alt: false, Shift: false };
  parts.forEach(function(p) {
    p = p.trim().toLowerCase();
    if (p === 'ctrl' || p === 'control' || p === 'cmd' || p === 'meta') mods.Ctrl = true;
    else if (p === 'alt' || p === 'option') mods.Alt = true;
    else if (p === 'shift') mods.Shift = true;
  });
  key = key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1);
  if (key === 'Esc') key = 'Escape';
  if (key === ' ') key = 'Space';
  return (mods.Ctrl ? 'Ctrl+' : '') + (mods.Alt ? 'Alt+' : '') + (mods.Shift ? 'Shift+' : '') + key;
};

// The combo a key event is, or '' for a lone modifier
RP.comboOf = function(e) {
  var k = e.key;
  if (!k || k === 'Control' || k === 'Shift' || k === 'Alt' || k === 'Meta' || k === 'Dead') return '';
  if (k === ' ') k = 'Space';
  var letterOrNamed = k.length > 1 || /[a-z]/i.test(k);
  var key = k.length === 1 ? k.toUpperCase() : k.charAt(0).toUpperCase() + k.slice(1);
  return ((e.ctrlKey || e.metaKey) ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') +
         (e.shiftKey && letterOrNamed ? 'Shift+' : '') + key;
};

function contextLive(ctx, state) {
  if (ctx === 'any') return true;
  if (ctx === 'constrain') return state.mode !== 'route' && state.tool === 'constrain';
  if (ctx === 'polyline') return state.mode !== 'route' && state.tool === 'polyline';
  return false;
}

// Which action a key press is, where it is pressed: the definition, or null.
// state: { mode, tool } (defaults: the app's).
RP.hotkeyAction = function(e, state) {
  var combo = RP.comboOf(e);
  if (!combo) return null;
  state = state || { mode: RP.editMode, tool: RP.activeTool };
  var hit = null;
  // An action's own key first, then its built-in alternatives (= for +),
  // as long as nothing has been bound to that key on purpose
  RP.HOTKEY_DEFS.forEach(function(d) {
    if (!hit && contextLive(d.context, state) && RP.hotkeyFor(d.id) === combo) hit = d;
  });
  if (!hit) RP.HOTKEY_DEFS.forEach(function(d) {
    if (!hit && contextLive(d.context, state) && (d.alt || []).indexOf(combo) >= 0 &&
        !RP.hotkeyTakenBy(combo, d.id)) hit = d;
  });
  return hit;
};

// Another action using this combo where it could clash (shared contexts), or null
RP.hotkeyTakenBy = function(combo, exceptId) {
  if (!combo) return null;
  var me = hkDef(exceptId);
  return RP.HOTKEY_DEFS.filter(function(d) {
    if (d.id === exceptId || RP.hotkeyFor(d.id) !== combo) return false;
    return !me || d.context === 'any' || me.context === 'any' || d.context === me.context;
  })[0] || null;
};

// Change one ('' unbinds it; the default clears the override)
RP.setHotkey = function(id, combo) {
  var d = hkDef(id);
  if (!d) return false;
  combo = RP.normalizeCombo(combo);
  if (combo === d.def) delete RP.hotkeys[id];
  else RP.hotkeys[id] = combo;
  RP.hotkeysChanged();
  return true;
};

RP.setHotkeys = function(map) {
  RP.hotkeys = {};
  if (map) Object.keys(map).forEach(function(id) {
    var d = hkDef(id);
    if (d) { var c = RP.normalizeCombo(map[id]); if (c !== d.def) RP.hotkeys[id] = c; }
  });
  RP.hotkeysChanged();
};

// Tooltips and hints that name a key: an element with data-hotkey="id" and
// data-title="... {key} ..." gets its title filled in; data-hotkey-text
// does the same for the text
RP.applyHotkeyLabels = function() {
  if (typeof document === 'undefined' || !document.querySelectorAll) return;
  var els = document.querySelectorAll('[data-hotkey-title], [data-hotkey-text]');
  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    var fill = function(tpl) {
      return tpl.replace(/\{([a-zA-Z.]+)\}/g, function(m, id) { return RP.hotkeyFor(id) || '—'; });
    };
    if (el.getAttribute('data-hotkey-title')) el.title = fill(el.getAttribute('data-hotkey-title'));
    if (el.getAttribute('data-hotkey-text')) el.textContent = fill(el.getAttribute('data-hotkey-text'));
  }
};

RP.hotkeysChanged = function() {
  RP.applyHotkeyLabels();
  if (RP.renderHotkeySettings && !RP._capturing) RP.renderHotkeySettings();
};

// ---- Config > Controls -----------------------------------------------------------
RP.renderHotkeySettings = function() {
  var host = typeof document !== 'undefined' && document.getElementById('hotkey-settings');
  if (!host) return;
  var html = '', groups = [];
  RP.HOTKEY_DEFS.forEach(function(d) { if (groups.indexOf(d.group) < 0) groups.push(d.group); });
  groups.forEach(function(g) {
    html += '<h4 class="modal-section">' + RP.escapeHtml(g) + '</h4><div class="hk-grid">';
    RP.HOTKEY_DEFS.forEach(function(d) {
      if (d.group !== g) return;
      var k = RP.hotkeyFor(d.id), clash = RP.hotkeyTakenBy(k, d.id), changed = k !== d.def;
      html += '<div class="hk-row">' +
        '<span class="hk-label">' + RP.escapeHtml(d.label) + (d.context === 'constrain' ? '' : '') + '</span>' +
        '<button class="hk-key' + (clash ? ' is-clash' : '') + '" data-hk="' + d.id + '" title="' +
          (clash ? 'Also ' + RP.escapeHtml(clash.label) + ' - only one of them works' : 'Click, then press the new key') + '">' +
          (k ? RP.escapeHtml(k) : '<i>none</i>') + '</button>' +
        '<button class="hk-reset" data-hk-reset="' + d.id + '" title="Back to ' + RP.escapeHtml(d.def) + '"' +
          (changed ? '' : ' style="visibility:hidden"') + '>' + RP.icon('undo') + '</button>' +
        '</div>';
    });
    html += '</div>';
  });
  html += '<h4 class="modal-section">Fixed</h4><div class="hk-grid">' +
    RP.HOTKEY_FIXED.map(function(f) { return '<div class="hk-row"><span class="hk-label">' + RP.escapeHtml(f[1]) +
      '</span><span class="hk-key is-fixed">' + RP.escapeHtml(f[0]) + '</span><span></span></div>'; }).join('') + '</div>';
  html += '<div class="hint">Click a key, then press the new one (with Ctrl, Alt or Shift if you like). Esc cancels, ' +
          'Backspace leaves the action without a key. Constraint keys work with the default tool in Sketch mode. Saved with the project.</div>' +
          '<div class="btn-row"><button id="btn-hotkeys-reset" class="pill-btn">Reset all to defaults</button></div>';
  host.innerHTML = html;

  Array.prototype.forEach.call(host.querySelectorAll('[data-hk]'), function(btn) {
    btn.addEventListener('click', function() { captureKey(btn, btn.getAttribute('data-hk')); });
  });
  Array.prototype.forEach.call(host.querySelectorAll('[data-hk-reset]'), function(btn) {
    btn.addEventListener('click', function() {
      var id = btn.getAttribute('data-hk-reset');
      RP.setHotkey(id, hkDef(id).def);
    });
  });
  var all = document.getElementById('btn-hotkeys-reset');
  if (all) all.addEventListener('click', function() { RP.setHotkeys(null); });
};

// Wait for the next key on this button: it becomes the action's key
function captureKey(btn, id) {
  if (RP._capturing) return;
  RP._capturing = true;
  btn.classList.add('is-capturing');
  btn.textContent = 'Press a key…';
  function done() {
    RP._capturing = false;
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onAway, true);
    RP.renderHotkeySettings();
  }
  function onKey(e) {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') { done(); return; }
    if (e.key === 'Backspace' && !e.ctrlKey && !e.altKey && !e.shiftKey) { RP._capturing = false; RP.setHotkey(id, ''); done(); return; }
    var combo = RP.comboOf(e);
    if (!combo) return;                     // a modifier on its own: keep waiting
    RP._capturing = false;
    RP.setHotkey(id, combo);
    done();
  }
  function onAway(e) { if (e.target !== btn) done(); }
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onAway, true);
}
