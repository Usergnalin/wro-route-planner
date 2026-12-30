/* ========================================================================
   colors-ui.js - Config > Appearance > Colours: a hex code per colour
   (RP.COLOR_DEFS in core.js), with a swatch of it. A code that isn't a
   colour is marked and left unapplied; Reset puts every one back.
   ======================================================================== */
var RP = window.RP || {};

RP.renderColorSettings = function() {
  var host = typeof document !== 'undefined' && document.getElementById('color-settings');
  if (!host) return;
  var html = '';
  ['Sketch', 'Route'].forEach(function(group) {
    html += '<h4 class="modal-section">' + group + ' colours</h4><div class="color-grid">';
    RP.COLOR_DEFS.forEach(function(d) {
      if (d.group !== group) return;
      html += '<label class="color-row"><span>' + RP.escapeHtml(d.label) + '</span>' +
              '<input type="text" data-color="' + d.key + '" value="' + RP.colors[d.key] + '" spellcheck="false" maxlength="7">' +
              '<button type="button" class="color-swatch" data-swatch="' + d.key + '" title="Pick a colour" style="background:' + RP.colors[d.key] + '"></button></label>';
    });
    html += '</div>';
  });
  html += '<div class="hint">A hex code, like <code>#66ccff</code> or <code>#6cf</code>. Sketch colours are what the solver says about the geometry (Sketch mode); route colours are how a leg is driven (Route mode). Saved with the project.</div>' +
          '<div class="btn-row"><button id="btn-colors-reset" class="pill-btn">Reset colours to defaults</button></div>';
  host.innerHTML = html;

  var inputs = host.querySelectorAll('input[data-color]');
  for (var i = 0; i < inputs.length; i++) {
    inputs[i].addEventListener('input', function() {
      var key = this.getAttribute('data-color'), hex = RP.parseHex(this.value);
      this.classList.toggle('bad', !hex);
      if (!hex) return;
      host.querySelector('[data-swatch="' + key + '"]').style.background = hex;
      RP.setColor(key, hex);
    });
    // Leaving a bad code puts back the colour in use
    inputs[i].addEventListener('change', function() {
      var key = this.getAttribute('data-color');
      if (!RP.parseHex(this.value)) { this.value = RP.colors[key]; this.classList.remove('bad'); }
      else this.value = RP.colors[key];
    });
  }
  // The swatch opens the picker; the colour follows it live, and goes back
  // if it's cancelled
  var swatches = host.querySelectorAll('[data-swatch]');
  for (var w = 0; w < swatches.length; w++) {
    swatches[w].addEventListener('click', function(e) {
      e.preventDefault();
      var key = this.getAttribute('data-swatch'), was = RP.colors[key], sw = this;
      var input = host.querySelector('input[data-color="' + key + '"]');
      var label = (RP.COLOR_DEFS.filter(function(d) { return d.key === key; })[0] || {}).label;
      function show(hex) { sw.style.background = hex; if (input) { input.value = hex; input.classList.remove('bad'); } RP.setColor(key, hex); }
      RP.pickColor({ value: was, title: label || 'Colour', anchor: sw, onInput: show }).then(function(hex) {
        show(hex || was);
      });
    });
  }
  var reset = document.getElementById('btn-colors-reset');
  if (reset) reset.addEventListener('click', function() {
    RP.setColors(null);
    RP.colorsChanged();
    RP.renderColorSettings();
  });
};

RP.setColor = function(key, hex) {
  var saved = {};
  RP.COLOR_DEFS.forEach(function(d) { saved[d.key] = RP.colors[d.key]; });
  saved[key] = hex;
  RP.setColors(saved);
  RP.colorsChanged();
};

// Redraw with them (autosave sees the change in the project data)
RP.colorsChanged = function() {
  if (RP.refreshSketchUI && RP.sketch) RP.refreshSketchUI();
  else if (RP.render) RP.render();
};

// ---- Mat photo (Config > Appearance) ----------------------------------
RP.syncMatAdjustControls = function() {
  if (typeof document === 'undefined') return;
  Object.keys(RP.MAT_ADJUST_LIMITS).forEach(function(k) {
    var el = document.getElementById('mat-' + k), out = document.getElementById('mat-' + k + '-val');
    if (el) el.value = RP.matAdjust[k];
    if (out) out.textContent = RP.matAdjust[k] + '%';
  });
  // The flip button only means something while the photo is muted
  var btn = document.getElementById('btn-mat-original');
  if (btn) {
    btn.style.display = RP.matAdjusted() ? '' : 'none';
    btn.classList.toggle('active', RP.matOriginal);
  }
};

RP.toggleMatOriginal = function() {
  if (!RP.matAdjusted()) return;
  RP.matOriginal = !RP.matOriginal;
  RP.syncMatAdjustControls();
  if (RP.render) RP.render();
};

RP.wireMatAdjust = function() {
  if (typeof document === 'undefined') return;
  Object.keys(RP.MAT_ADJUST_LIMITS).forEach(function(k) {
    var el = document.getElementById('mat-' + k);
    if (!el) return;
    el.addEventListener('input', function() {
      var v = {}; Object.keys(RP.matAdjust).forEach(function(q) { v[q] = RP.matAdjust[q]; });
      v[k] = Number(el.value);
      RP.setMatAdjust(v);
      RP.matOriginal = false;            // moving a slider: see what it does
      RP.syncMatAdjustControls();
      if (RP.render) RP.render();
    });
  });
  var reset = document.getElementById('btn-mat-reset');
  if (reset) reset.addEventListener('click', function() {
    RP.setMatAdjust(null);
    RP.matOriginal = false;
    RP.syncMatAdjustControls();
    if (RP.render) RP.render();
  });
  var btn = document.getElementById('btn-mat-original');
  if (btn) btn.addEventListener('click', RP.toggleMatOriginal);
  RP.syncMatAdjustControls();
};
